// An oracle for `windingInside` (mesh_gait.ts): its verdict against the exact winding sum, on samples chosen NEXT TO
// 0.5, where the far-field bound is the only thing between the estimate and a wrong answer.
//
// Why (PR 1731's review). PR 1731 sped `windingInside` up for the mortar clearance gate. Its verdict rule is unchanged
// (an estimate is trusted only while |est - 0.5| > its summed bound), but no gate row could see that guard: dropping
// the bound left every launcher_clearance and launcher_arms row green, because a gate's samples sit far from 0.5 almost
// always, and the 7M-sample old-vs-new comparison that showed 0 mismatches was never committed. This spec is that
// comparison, small and deterministic: every sample is asked of both `windingInside` and `windingNumber(p) > 0.5`.
//
// The samples. Along fixed pseudo-random lines through each soup, the exact winding number is read at 48 steps, every
// crossing of 0.5 is bisected on the exact sum, and the points at relative offsets 1e-3 .. 1e-9 either side of it are
// kept (as well as the 48 steps). On a CLOSED mesh the winding number is an integer off the surface, so its crossings
// are the surface itself: those samples are "just inside / just outside", read 0 or 1, and test the near field. On an
// OPEN shell (the welded chest, whose missing back makes a sample beside it read 0.2-0.8) and a curved cap, the
// crossings are in free space, where the estimate is within its bound of 0.5 and the guard decides.
//
// The fixtures are built in code (a UV sphere, an open square tube, a 100-degree spherical cap) plus one shipped soup:
// mortar_team.glb's crew0 body at `idle`'s first key, skinned exactly as `measureMountedPartInBody` reads it, sampled
// along lines through his own carbine's vertices.
//
// Each sample set is also held against the bound itself: at every 16th sample, every far node's term (`farTerm`, the
// one function `windingInside` computes it with) against the exact sum over that node's own triangles.
//
// What it found (22 Nov 2026). The bound was not one. A far node's term was the dipole S.D/d^3 alone, bounded by the
// second-order Taylor remainder (6 area r^2 / (d-r)^4): right for a FLAT node, but a small curved node far away errs
// by its first-order part, which falls as d^-3. On the mortar gunner's trunk a node at d = 32 r erred 2.1x over its
// bound, and once the tau floor let such nodes be accepted, five verdicts flipped on samples 2e-9 from 0.5 (no gate
// row read differently: their samples are never that close). The term now carries its first-order part, tr(M J) with
// M the node's first moment (see `windingInside`); the worst node then reads ~0.08 of its bound (five probe points),
// and the five read right.
//
// Falsified (22 Nov 2026), each a one-line mutation of mesh_gait.ts, restored by copy and confirmed with `cmp`
// (verdict mismatches, tube / cap / mortar):
//   - the bound dropped from the verdict rule (`> bound + 1e-9` -> `> 1e-9`): 106 / 44 / 29;
//   - the bound scaled by 0.01 (`> 0.01 * bound + 1e-9`): 84 / 42 / 3;
//   - an opened node's far term counted twice (its `far -= heapF[0]` removed): 201 / 84 / 155;
//   - a far term counted twice in the descent (`far += f + f`): those three and the closed sphere, 141 of its samples
//     (the sphere never reads near 0.5, which is what makes it the near-field row);
//   - the first-order term dropped (the old far term): mortar, 5 verdicts; and, with verdicts still right, the mortar's
//     nodes over their bound with one moment component zeroed 11, the x offset zeroed 90, its sign flipped 638, the 3
//     in J made 2 69 (the in-code fixtures, a unit across, stay green under all five: only the shipped soup has small
//     curved nodes far enough away);
//   - the tau floor removed: the degenerate-node row reads tau 0.
// Survivors, disclosed: the node bound's 6 made 3 or 2. 3 is the proven remainder (6 is twice it), and the measured
// error is ~0.08 of the bound, so neither is wrong on any sample; an oracle cannot see a bound that is still a bound.
// Reached through `WINDING_TEST_HOOK` (mesh_gait.ts), which nothing else imports.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeSkinMats, nodeWorlds, readAccessor, readClip, readGlb, skinPoint, WINDING_TEST_HOOK,
} from './mesh_gait';

const { buildTriChunks, windingInside, windingNumber, farTerm, FAR_NODE_BOUND, TAU_FLOOR } = WINDING_TEST_HOOK;
type V3 = readonly [number, number, number];

/** A hand-rolled 32-bit PRNG (mulberry32), so the sample set is the same on every machine. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pushes the quad a-b-c-d as two triangles, wound a-b-c and a-c-d. */
function quad(out: number[], a: V3, b: V3, c: V3, d: V3): void {
  out.push(...a, ...b, ...c, ...a, ...c, ...d);
}

/** A point on the unit sphere at polar angle `th` (from +y) and azimuth `ph`, scaled by `r`. */
function sph(r: number, th: number, ph: number): V3 {
  return [r * Math.sin(th) * Math.cos(ph), r * Math.cos(th), r * Math.sin(th) * Math.sin(ph)];
}

/** The band of a UV sphere from the pole to polar angle `thMax`, wound so the centre reads positive. */
function sphereBand(r: number, thMax: number, nTh: number, nPh: number): Float64Array {
  const out: number[] = [];
  for (let i = 0; i < nTh; i++) {
    const t0 = (thMax * i) / nTh, t1 = (thMax * (i + 1)) / nTh;
    for (let j = 0; j < nPh; j++) {
      const p0 = (2 * Math.PI * j) / nPh, p1 = (2 * Math.PI * (j + 1)) / nPh;
      quad(out, sph(r, t0, p0), sph(r, t0, p1), sph(r, t1, p1), sph(r, t1, p0));
    }
  }
  return Float64Array.from(out);
}

/** A unit square tube along y with its two ends open (four walls of `n` x `n` quads), wound so the middle reads positive. */
function openTube(n: number): Float64Array {
  const out: number[] = [];
  // Each wall: a fixed coordinate on one axis, spanning the other horizontal axis and y in [-0.5, 0.5].
  const walls: ((u: number, v: number) => V3)[] = [
    (u, v) => [0.5, v, -u], (u, v) => [-0.5, v, u], (u, v) => [u, v, 0.5], (u, v) => [-u, v, -0.5],
  ];
  for (const w of walls) {
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const u0 = -0.5 + i / n, u1 = -0.5 + (i + 1) / n, v0 = -0.5 + j / n, v1 = -0.5 + (j + 1) / n;
      quad(out, w(u0, v0), w(u1, v0), w(u1, v1), w(u0, v1));
    }
  }
  return Float64Array.from(out);
}

/** The bounding box of a flat triangle list, and its diagonal. */
function box(tri: Float64Array): { lo: V3; hi: V3; diag: number } {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.length; i += 3) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], tri[i + k]); hi[k] = Math.max(hi[k], tri[i + k]);
  }
  return { lo: [lo[0], lo[1], lo[2]], hi: [hi[0], hi[1], hi[2]], diag: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) };
}

const STEPS = 48;
const OFFSETS = [1e-3, 1e-5, 1e-7, 1e-9];

/** Samples along each line `o + t u`, t in [-half, half]: the steps, and both sides of every exact crossing of 0.5. */
function nearHalfSamples(tri: Float64Array, lines: readonly (readonly [V3, V3])[], half: number, scale: number): V3[] {
  const w = (o: V3, u: V3, t: number): number => windingNumber([o[0] + u[0] * t, o[1] + u[1] * t, o[2] + u[2] * t], tri);
  const out: V3[] = [];
  for (const [o, u] of lines) {
    const at = (t: number): V3 => [o[0] + u[0] * t, o[1] + u[1] * t, o[2] + u[2] * t];
    let tPrev = -half, wPrev = w(o, u, tPrev);
    out.push(at(tPrev));
    for (let k = 1; k <= STEPS; k++) {
      const t = -half + (2 * half * k) / STEPS, wt = w(o, u, t);
      out.push(at(t));
      if (wPrev - 0.5 !== 0 && wt - 0.5 !== 0 && (wPrev > 0.5) !== (wt > 0.5)) {
        let a = tPrev, b = t;
        const aAbove = wPrev > 0.5;
        for (let it = 0; it < 48; it++) {
          const m = 0.5 * (a + b);
          if ((w(o, u, m) > 0.5) === aAbove) a = m; else b = m;
        }
        const tc = 0.5 * (a + b);
        for (const d of OFFSETS) { out.push(at(tc - d * scale)); out.push(at(tc + d * scale)); }
      }
      tPrev = t; wPrev = wt;
    }
  }
  return out;
}

/** `n` lines through points drawn in the box (grown by `grow` of its size), in drawn unit directions. */
function linesInBox(tri: Float64Array, n: number, seed: number, grow = 0.25): [V3, V3][] {
  const { lo, hi } = box(tri);
  const rnd = prng(seed);
  const lines: [V3, V3][] = [];
  for (let i = 0; i < n; i++) {
    const o: V3 = [0, 1, 2].map((k) => lo[k] - grow * (hi[k] - lo[k]) + (1 + 2 * grow) * (hi[k] - lo[k]) * rnd()) as unknown as V3;
    lines.push([o, unitDir(rnd)]);
  }
  return lines;
}

function unitDir(rnd: () => number): V3 {
  const z = 2 * rnd() - 1, ph = 2 * Math.PI * rnd(), s = Math.sqrt(1 - z * z);
  return [s * Math.cos(ph), z, s * Math.sin(ph)];
}

interface OracleReading {
  readonly samples: number;
  /** Samples whose exact winding number lies within 1e-3 of 0.5: the ones only the bound guard can place. */
  readonly nearHalf: number;
  readonly mismatches: number;
  readonly firstMismatch: string;
  /** Every 16th sample: (sample, far node) pairs read, and those whose far term erred by more than its bound. */
  readonly farNodes: number;
  readonly overBound: number;
  readonly worstOver: string;
}

/** Asks every sample of `windingInside` and of the exact sum, in order (the tree's `tau` carries between them). */
function oracle(flat: Float64Array, samples: readonly V3[]): OracleReading {
  const soup = buildTriChunks(flat);
  let nearHalf = 0, mismatches = 0, firstMismatch = '';
  for (const p of samples) {
    const exact = windingNumber(p, soup.tri);
    if (Math.abs(exact - 0.5) < 1e-3) nearHalf++;
    const got = windingInside(p[0], p[1], p[2], soup);
    if (got !== exact > 0.5) {
      mismatches++;
      if (!firstMismatch) firstMismatch = `(${p.join(', ')}) exact ${exact} inside ${got}`;
    }
  }
  // The bound itself, node by node: a far node's term against the exact sum over its own triangles.
  const ft = new Float64Array(2);
  let farNodes = 0, overBound = 0, worstOver = '', worst = 1;
  for (let i = 0; i < samples.length; i += 16) {
    const p = samples[i];
    for (let nd = 0; nd < soup.count; nd++) {
      if (!farTerm(soup, nd, p[0], p[1], p[2], Infinity, ft)) continue;
      farNodes++;
      const err = Math.abs(windingNumber(p, soup.tri.subarray(soup.ab[nd * 2] * 9, soup.ab[nd * 2 + 1] * 9)) - ft[0]);
      if (err > ft[1] + 1e-12) {   // (the slack is float noise: a zero-area node at a UV pole reads 1e-17 against 0)
        overBound++;
        if (err / ft[1] > worst) { worst = err / ft[1]; worstOver = `node ${nd} at (${p.join(', ')}): error ${err} over bound ${ft[1]}`; }
      }
    }
  }
  return { samples: samples.length, nearHalf, mismatches, firstMismatch, farNodes, overBound, worstOver };
}

describe('windingInside agrees with the exact winding sum next to 0.5', () => {
  it('a closed sphere: just inside and just outside its surface', () => {
    const tri = sphereBand(1, Math.PI, 24, 48);
    expect(windingNumber([0, 0, 0], tri), 'the centre reads 1 (the winding is outward)').toBeCloseTo(1, 9);
    // Lines through the ball, so every one crosses the surface twice.
    const rnd = prng(11);
    const lines: [V3, V3][] = [];
    for (let i = 0; i < 40; i++) lines.push([[0.6 * (rnd() - 0.5), 0.6 * (rnd() - 0.5), 0.6 * (rnd() - 0.5)], unitDir(rnd)]);
    const r = oracle(tri, nearHalfSamples(tri, lines, 1.6, 2));
    expect(r.samples, 'samples').toBeGreaterThan(40 * (STEPS + 1 + 2 * 2 * OFFSETS.length) - 1);
    expect(r.mismatches, r.firstMismatch).toBe(0);
    expect(r.farNodes, 'far nodes read against their bound').toBeGreaterThan(1000);
    expect(r.overBound, r.worstOver).toBe(0);
  });

  it('an open square tube (the welded chest\'s shape): crossings in free space at its open ends', () => {
    const tri = openTube(12);
    const mid = windingNumber([0, 0, 0], tri);
    expect(mid, 'the middle reads between 0.5 and 1 (an open shell, wound inward-positive)').toBeGreaterThan(0.5);
    expect(mid).toBeLessThan(1);
    const lines = [...linesInBox(tri, 50, 23), ...[0, 1, 2, 3, 4, 5].map((i): [V3, V3] => [[0.07 * i - 0.2, 0, 0.05 * i - 0.1], [0, 1, 0]])];
    const r = oracle(tri, nearHalfSamples(tri, lines, 1.2, 1));
    expect(r.nearHalf, 'samples within 1e-3 of 0.5 (not a vacuous pass)').toBeGreaterThan(200);
    expect(r.mismatches, r.firstMismatch).toBe(0);
    expect(r.farNodes, 'far nodes read against their bound').toBeGreaterThan(1000);
    expect(r.overBound, r.worstOver).toBe(0);
  });

  it('a curved cap (a 100-degree spherical cap): crossings near its centre and its rim', () => {
    const th = (100 * Math.PI) / 180;
    const tri = sphereBand(1, th, 20, 48);
    expect(windingNumber([0, 0, 0], tri), 'the centre reads (1 - cos 100) / 2').toBeCloseTo((1 - Math.cos(th)) / 2, 3);
    const lines = [...linesInBox(tri, 50, 37), ...[0, 1, 2, 3, 4, 5].map((i): [V3, V3] => [[0.05 * i, 0, -0.04 * i], [0, 1, 0]])];
    const r = oracle(tri, nearHalfSamples(tri, lines, 1.5, 1));
    expect(r.nearHalf, 'samples within 1e-3 of 0.5 (not a vacuous pass)').toBeGreaterThan(60);
    expect(r.mismatches, r.firstMismatch).toBe(0);
    expect(r.farNodes, 'far nodes read against their bound').toBeGreaterThan(1000);
    expect(r.overBound, r.worstOver).toBe(0);
  });

  const MORTAR = fileURLToPath(new URL('../../art/meshes/mortar_team.glb', import.meta.url));
  it('a shipped open shell: mortar_team crew0\'s welded body beside his own carbine, idle', () => {
    expect(existsSync(MORTAR), MORTAR).toBe(true);
    const { tri, carbine } = mortarCrew0Idle(MORTAR);
    expect(tri.length / 9, 'body triangles').toBeGreaterThan(500);
    expect(carbine.length, 'carbine vertices').toBeGreaterThan(20);
    // Lines through the carbine vertices that read nearest 0.5 (every 8th vertex read), the open band beside the chest.
    const { diag } = box(tri);
    const read = carbine.filter((_, i) => i % 8 === 0).map((c) => [Math.abs(windingNumber(c, tri) - 0.5), c] as const);
    read.sort((a, b) => a[0] - b[0]);
    const rnd = prng(53);
    const lines = read.slice(0, 24).map(([, c]): [V3, V3] => [c, unitDir(rnd)]);
    const r = oracle(tri, nearHalfSamples(tri, lines, 0.15 * diag, diag));
    expect(r.nearHalf, 'samples within 1e-3 of 0.5 (not a vacuous pass)').toBeGreaterThan(40);
    expect(r.mismatches, r.firstMismatch).toBe(0);
    expect(r.farNodes, 'far nodes read against their bound').toBeGreaterThan(1000);
    expect(r.overBound, r.worstOver).toBe(0);
  });
});

/** mortar_team.glb's crew0 body (the launcher_clearance carbine row's body set) and his carbine's vertices, skinned at
 *  `idle`'s first key the way `measureMountedPartInBody` skins them (dominant joint per vertex, every body triangle
 *  whose three vertices the body set owns). */
function mortarCrew0Idle(path: string): { tri: Float64Array; carbine: V3[] } {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const meshes = glb.json.meshes ?? [];
  const { tracks, start } = readClip(glb, 'idle');
  const worlds = nodeWorlds(glb, tracks, start);
  const body = /^mtr_crew0_(?!hand|forearm|weapon|round|tube|plate|bag)/;
  const tri: number[] = [];
  const carbine: V3[] = [];
  for (const node of nodes) {
    if (node.mesh === undefined || node.skin === undefined) continue;
    const skin = glb.json.skins?.[node.skin];
    if (!skin) continue;
    const role = node.name ?? meshes[node.mesh]?.name ?? '';
    const isPart = role === 'weapon' || role === 'metal';
    for (const prim of meshes[node.mesh].primitives) {
      if (prim.indices === undefined) continue;
      const pos = readAccessor(glb, prim.attributes.POSITION);
      const joints = readAccessor(glb, prim.attributes.JOINTS_0);
      const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
      const ibm = skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices);
      const mats = computeSkinMats(skin, worlds, ibm);
      const dom: string[] = [];
      for (let v = 0; v < pos.count; v++) {
        let best = -1, bw = 0;
        for (let k = 0; k < 4; k++) if (weights.data[v * 4 + k] > bw) { bw = weights.data[v * 4 + k]; best = joints.data[v * 4 + k]; }
        dom.push(best < 0 ? '' : (nodes[skin.joints[best]]?.name ?? ''));
      }
      if (isPart) {
        for (let v = 0; v < pos.count; v++) if (dom[v] === 'mtr_crew0_weapon') carbine.push(skinPoint(pos, joints, weights, v, mats));
        continue;
      }
      const idx = readAccessor(glb, prim.indices).data;
      for (let i = 0; i + 2 < idx.length; i += 3) {
        if (!body.test(dom[idx[i]]) || !body.test(dom[idx[i + 1]]) || !body.test(dom[idx[i + 2]])) continue;
        for (let k = 0; k < 3; k++) tri.push(...skinPoint(pos, joints, weights, idx[i + k], mats));
      }
    }
  }
  return { tri: Float64Array.from(tri), carbine };
}

describe('windingInside\'s descent threshold `tau` survives a degenerate node', () => {
  // A soup built so that one query opens its only accepted node with a positive bound and leaves a node of ZERO area
  // (eight triangles collapsed to one far point: its bound is exactly 0) on top of the heap. Before the floor, that
  // query set tau = heapE[0] = 0; every later query then accepted nothing (e < 0 is never true), opened nothing, and
  // doubled 0 to 0, so the rest of the instant was summed exactly.
  //   tree: root -> [ M, N ], D   (M: an 8-triangle open patch at x = -10; N: a flat 8-triangle square under the query
  //   point, reading just under 0.5 there; D: 16 zero-area triangles at x = +100). The query sits where N + M reads
  //   1e-7 over 0.5: M is accepted far (bound ~2e-6), cannot place it, and is opened; D (bound 0) is left on top.
  function soupWithDegenerateNode(): Float64Array {
    const out: number[] = [];
    // N: the square x, z in [-1, 1] at y = 0, 2 x 2 quads, wound so a point above it reads positive.
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      const x0 = -1 + i, x1 = x0 + 1, z0 = -1 + j, z1 = z0 + 1;
      quad(out, [x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]);
    }
    // M: a 2 x 2 patch, half a unit on a side, in the plane x = -10, wound so the origin reads it positive (~2e-4).
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      const y0 = -0.25 + 0.25 * i, y1 = y0 + 0.25, z0 = -0.25 + 0.25 * j, z1 = z0 + 0.25;
      quad(out, [-10, y0, z0], [-10, y0, z1], [-10, y1, z1], [-10, y1, z0]);
    }
    // D: sixteen triangles collapsed onto (100, 0, 0).
    for (let i = 0; i < 16; i++) out.push(100, 0, 0, 100, 0, 0, 100, 0, 0);
    return Float64Array.from(out);
  }

  it('a query that leaves a zero-bound node on the heap does not pin tau at 0, and tau climbs back', () => {
    const flat = soupWithDegenerateNode();
    const soup = buildTriChunks(flat);
    // The fixture is what it says: a node of zero area and zero radius exists.
    let zero = 0;
    for (let n = 0; n < soup.count; n++) if (soup.area[n] === 0 && soup.r[n] === 0) zero++;
    expect(zero, 'zero-area, zero-radius nodes').toBeGreaterThan(0);
    // The query point: on the y axis, at the height where the exact sum sits 1e-7 above 0.5 (bisected on the exact sum).
    const w = (h: number): number => windingNumber([0, h, 0], soup.tri);
    let lo = 1e-6, hi = 1;
    expect(w(lo), 'the square alone reads above 0.5 just over it').toBeGreaterThan(0.5);
    expect(w(hi)).toBeLessThan(0.5);
    for (let it = 0; it < 80; it++) { const m = 0.5 * (lo + hi); if (w(m) > 0.5 + 1e-7) lo = m; else hi = m; }
    const h = lo;
    expect(w(h) - 0.5, 'the query reads just above 0.5').toBeGreaterThan(1e-9);
    expect(w(h) - 0.5).toBeLessThan(1e-6);
    expect(windingInside(0, h, 0, soup), 'the verdict is the exact one').toBe(true);
    expect(soup.tau, 'tau after the query that left the zero-bound node on top').toBeGreaterThan(0);
    expect(soup.tau).toBeGreaterThanOrEqual(TAU_FLOOR);
    // Queries far from 0.5 (well above the square, reading ~0.1) open nothing and double tau back to the cap.
    for (let k = 0; k < 40; k++) expect(windingInside(0, 2 + 0.01 * k, 0, soup)).toBe(w(2 + 0.01 * k) > 0.5);
    expect(soup.tau, 'tau climbs back to FAR_NODE_BOUND').toBe(FAR_NODE_BOUND);
  });
});
