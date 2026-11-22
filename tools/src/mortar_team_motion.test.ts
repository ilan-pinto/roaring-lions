// The 60 mm Mortar Team's fire drill and carry, measured on the exported bytes (the Opus infantry review of the Mortar +
// Spike uplift, round 1, 20 Nov 2026: its B3, B4, B5, B7 and F1). Every bar is a literal from the review; every reading
// is the GLB's own skinning (`computeSkinMats`/`skinPoint`), never the motion pass's tables.
//
//   B7  the bore line: the deployed tube's own cross-sections (triangle cuts, idle t 0) sit within 10 mm of the line
//       `rl_mortar.set` stores (socket -> muzzle); `rl_fire.muzzle` within 10 mm of the mouth's centroid; at the hang
//       (0.10 s) the round's centroid within 10 mm of the tube's own axis, and through the drop (to 0.125 s, when it is
//       gone) every point of it below the mouth's plane inside the bore.
//   B3  after the drop the loader's support fist (its vertices' centroid, and the hand bone) is at least 300 mm below the
//       muzzle's height from 0.30 s to 1.10 s.
//   B4  from the regrip (1.42 s) to the loop's close (1.6 s) the loader's firing fist never moves away from the round's
//       fin boom (its distance to it never rises more than 10 mm over the closest it has come, read every 1/120 s; see the
//       row).
//   B5  the carried tube is pitched at least 25 deg up in every key of `move` and `moveFire` (the plan's carry is 30; seated at 26, see CARRY_WORLD_PITCH_DEG).
//   F1  the loader rises off his knee for the hang at no more than 2 m/s (his pelvis bone, sampled at 240 Hz).
//
// Falsified on the round-1 bytes (fd12619be): B7 the sections 46 / 49 / 52 / 53 mm off the stored line at 0.75 / 0.85 /
// 0.95 / 0.98 of it, rl_fire.muzzle 52 mm from the mouth, the round 61 mm off the axis at the hang; B3 the fist 158 mm
// below the muzzle at 0.30 s and 8 mm ABOVE it at 0.80; B4 the fist 34 mm from the boom at 1.43 s and 365 at 1.51; B5
// 9.8-17.8 deg; F1 3.85 m/s.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeSkinMats, nodeWorlds, readAccessor, readClip, readGlb, skinPoint } from './mesh_gait';

const FILE = process.env.RL_MORTAR_GLB ?? fileURLToPath(new URL('../../art/meshes/mortar_team.glb', import.meta.url));

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sc = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V): V => sc(a, 1 / len(a));
const mean = (ps: readonly V[]): V => sc(ps.reduce((s, p) => add(s, p), [0, 0, 0] as V), 1 / ps.length);
const offLine = (p: V, a: V, d: V): number => { const q = sub(p, a); return len(sub(q, sc(d, dot(q, d)))); };

function pca(ps: readonly V[]): { c: V; axis: V } {
  const c = mean(ps);
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of ps) { const d = sub(p, c); for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) m[i * 3 + k] += d[i] * d[k]; }
  let v: V = [0.3, 1, 0.2];
  for (let it = 0; it < 100; it++) v = norm([m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]);
  return { c, axis: v };
}

/** The file, read once: its skinned primitives (dominant joint per vertex), its clips, its extras. */
function load(path: string) {
  const glb = readGlb(path);
  const nodes = glb.json.nodes ?? [];
  const nodeIdx = new Map(nodes.map((n, i) => [n.name ?? '', i]));
  const parts = [] as { pos: ReturnType<typeof readAccessor>; joints: ReturnType<typeof readAccessor>; weights: ReturnType<typeof readAccessor>; skin: { joints: number[] }; ibm: ReturnType<typeof readAccessor> | null; dom: string[]; role: string; idx: Float64Array }[];
  for (const node of nodes) {
    if (node.mesh === undefined || node.skin === undefined) continue;
    const skin = glb.json.skins![node.skin];
    for (const prim of glb.json.meshes![node.mesh].primitives) {
      const pos = readAccessor(glb, prim.attributes.POSITION);
      const joints = readAccessor(glb, prim.attributes.JOINTS_0);
      const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
      const ibm = skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices);
      const dom: string[] = [];
      for (let v = 0; v < pos.count; v++) {
        let best = -1, bw = 0;
        for (let k = 0; k < 4; k++) { const w = weights.data[v * 4 + k]; if (w > bw) { bw = w; best = joints.data[v * 4 + k]; } }
        dom.push(best < 0 ? '' : (nodes[skin.joints[best]]?.name ?? ''));
      }
      parts.push({ pos, joints, weights, skin, ibm, dom, role: node.name ?? '', idx: readAccessor(glb, prim.indices!).data });
    }
  }
  const clips = new Map<string, ReturnType<typeof readClip>>();
  const clip = (c: string) => { if (!clips.has(c)) clips.set(c, readClip(glb, c)); return clips.get(c)!; };
  const worlds = (c: string, t: number) => { const k = clip(c); return nodeWorlds(glb, k.tracks, k.start + t); };
  const skinned = (c: string, t: number, joint: (n: string) => boolean): V[] => {
    const w = worlds(c, t);
    const out: V[] = [];
    for (const p of parts) {
      const mats = computeSkinMats(p.skin, w, p.ibm);
      for (let v = 0; v < p.pos.count; v++) if (joint(p.dom[v])) out.push(skinPoint(p.pos, p.joints, p.weights, v, mats) as V);
    }
    return out;
  };
  const triangles = (c: string, t: number, joint: (n: string) => boolean): [V, V, V][] => {
    const w = worlds(c, t);
    const out: [V, V, V][] = [];
    for (const p of parts) {
      const mats = computeSkinMats(p.skin, w, p.ibm);
      const at = (v: number) => skinPoint(p.pos, p.joints, p.weights, v, mats) as V;
      for (let i = 0; i + 2 < p.idx.length; i += 3) {
        const a = p.idx[i], b = p.idx[i + 1], d = p.idx[i + 2];
        if (joint(p.dom[a]) && joint(p.dom[b]) && joint(p.dom[d])) out.push([at(a), at(b), at(d)]);
      }
    }
    return out;
  };
  const bone = (c: string, t: number, name: string): V => { const m = worlds(c, t)[nodeIdx.get(name)!]; return [m[12], m[13], m[14]]; };
  const mat = (c: string, t: number, name: string): Float64Array => worlds(c, t)[nodeIdx.get(name)!];
  const keys = (c: string): number[] => { const k = clip(c); return [...new Set([...k.tracks.values()].flatMap((tr) => Array.from(tr.times)))].sort((a, b) => a - b).map((x) => x - k.start); };
  const extras = (glb.json.scenes?.[0]?.extras ?? {}) as { rl_mortar: { set: Record<string, V> }; rl_fire: { muzzle: V } };
  return { clip, skinned, triangles, bone, mat, keys, extras };
}

/** The tube's cross-section centroid at fraction `f` of the line `o + d * f * L`: the deployed mortar's triangles cut by
 *  the plane, the cuts' midpoints within 0.07 m of the (re-centred) centre, weighted by length. */
function section(tris: readonly [V, V, V][], o: V, d: V, at: number): V | null {
  const p0 = add(o, sc(d, at));
  const segs: [V, V][] = [];
  for (const tri of tris) {
    const s = tri.map((q) => dot(sub(q, p0), d));
    const pts: V[] = [];
    for (let k = 0; k < 3; k++) {
      const a = tri[k], b = tri[(k + 1) % 3], da = s[k], db = s[(k + 1) % 3];
      if ((da < 0) !== (db < 0)) pts.push(add(a, sc(sub(b, a), da / (da - db))));
    }
    if (pts.length === 2) segs.push([pts[0], pts[1]]);
  }
  let c = p0;
  for (let it = 0; it < 10; it++) {
    let w = 0; let acc: V = [0, 0, 0];
    for (const [a, b] of segs) { const m = sc(add(a, b), 0.5); if (len(sub(m, c)) > 0.07) continue; const l = len(sub(b, a)); w += l; acc = add(acc, sc(m, l)); }
    if (w === 0) return null;
    c = sc(acc, 1 / w);
  }
  return c;
}

const M = load(FILE);
const set = M.extras.rl_mortar.set;
const sock = set.socket, mz = set.muzzle;
const L = len(sub(mz, sock));
const ax0 = norm(sub(mz, sock));
const propTris = M.triangles('idle', 0, (n) => n === 'prop');
const FR = [0.75, 0.8, 0.85, 0.9, 0.95, 0.98];
const secs = FR.map((f) => section(propTris, sock, ax0, f * L));
const real = (() => { const s = secs.filter((x): x is V => !!x); return { c: mean(s), axis: pca(s).axis[1] > 0 ? pca(s).axis : sc(pca(s).axis, -1) }; })();
const propPts = M.skinned('idle', 0, (n) => n === 'prop');
const topT = Math.max(...propPts.map((p) => dot(sub(p, real.c), real.axis)));
const mouth = mean(propPts.filter((p) => dot(sub(p, real.c), real.axis) > topT - 0.012));
const fistC = (t: number, hand: string): V => mean(M.skinned('fire', t, (n) => n === hand));
const BORE_R = 0.031;

describe('B7: the bore line is the tube\'s own', () => {
  it('every section of the upper tube sits within 10 mm of the stored line', () => {
    const off = secs.map((s) => (s ? offLine(s, sock, ax0) : Infinity));
    expect(Math.max(...off) * 1000, `mm off at ${FR.join('/')}: ${off.map((x) => (x * 1000).toFixed(0)).join(' / ')}`).toBeLessThanOrEqual(10);
  });
  it('rl_fire.muzzle is within 10 mm of the mouth', () => {
    expect(len(sub(M.extras.rl_fire.muzzle, mouth)) * 1000).toBeLessThanOrEqual(10);
  });
  it('at the hang the round is on the tube\'s axis, and through the drop it goes down the bore', () => {
    const r = M.skinned('fire', 0.1, (n) => n === 'mtr_crew1_round');
    expect(r.length).toBeGreaterThan(50);
    expect(offLine(mean(r), mouth, real.axis) * 1000, 'the round\'s centroid off the axis at 0.10 s, mm').toBeLessThanOrEqual(10);
    for (const t of [0.1, 0.105, 0.11, 0.115, 0.12, 0.1249]) {
      const below = M.skinned('fire', t, (n) => n === 'mtr_crew1_round').filter((p) => dot(sub(p, mouth), real.axis) < 0);
      const worst = below.length ? Math.max(...below.map((p) => offLine(p, mouth, real.axis))) : 0;
      expect(worst * 1000, `at ${t} s the round below the mouth reaches this far off the axis, mm (the bore is ${BORE_R * 2000})`).toBeLessThanOrEqual(BORE_R * 1000);
    }
  });
});

describe('B3: the loader\'s support fist comes down after the drop', () => {
  it('at least 300 mm below the muzzle from 0.30 s to 1.10 s', () => {
    const rows: string[] = [];
    let worst = -Infinity;
    for (let t = 0.3; t <= 1.1 + 1e-9; t += 1 / 60) {
      const h = Math.max(fistC(t, 'mtr_crew1_hand_R')[1], M.bone('fire', t, 'mtr_crew1_hand_R')[1]) - mouth[1];
      worst = Math.max(worst, h);
      rows.push(`${t.toFixed(2)} ${(h * 1000).toFixed(0)}`);
    }
    expect(worst * 1000, `height over the muzzle, mm: ${rows.join(', ')}`).toBeLessThanOrEqual(-300);
  });
});

describe('B4: the loader\'s firing fist closes on the boom monotonically', () => {
  it('its distance to the fin boom never grows from 1.42 s to 1.6 s', () => {
    const boomOf = (t: number): V => {
      const r = M.skinned('fire', t, (n) => n === 'mtr_crew1_round');
      const k = pca(r);
      const s = r.map((p) => dot(sub(p, k.c), k.axis));
      const lo = Math.min(...s), hi = Math.max(...s);
      const nLo = s.filter((x) => x < lo + 0.1 * (hi - lo)).length, nHi = s.filter((x) => x > hi - 0.1 * (hi - lo)).length;
      return mean(r.filter((_, i) => { const u = nLo >= nHi ? (s[i] - lo) / (hi - lo) : (hi - s[i]) / (hi - lo); return u > 0.1 && u < 0.22; }));
    };
    const d: number[] = [];
    for (let t = 1.42; t <= 1.6 + 1e-9; t += 1 / 120) d.push(len(sub(fistC(t, 'mtr_crew1_hand_L'), boomOf(t))));
    // against the closest it has come so far (a per-step bound would pass a slow drift away): 10 mm, not 0, because the
    // fist rolls on the boom back to its first key's roll and its centroid moves round it (these bytes: 24 mm as it lands at
    // 1.42 s, 31 at 1.48, 27 at the close); the flick this row exists for went 285 mm away and back
    let lo = Infinity, drift = 0;
    for (const x of d) { lo = Math.min(lo, x); drift = Math.max(drift, x - lo); }
    expect(drift * 1000, `fist to boom, mm, every 1/120 s: ${d.map((x) => (x * 1000).toFixed(0)).join(' ')}`).toBeLessThanOrEqual(10);
    // ...and it is ON the boom: its centroid within 35 mm of the boom's (the round-2 review: the fist is about 80 mm across,
    // so a closed fist reads 21-32 mm off the boom's centre)
    expect(Math.max(...d) * 1000, 'fist to boom from the regrip, mm').toBeLessThanOrEqual(35);
  });
});

describe('B5: the carried tube is pitched up', () => {
  for (const clip of ['move', 'moveFire']) {
    it(`${clip}: at least 25 deg in every key`, () => {
      const k = M.clip(clip);
      const times = [...new Set([...k.tracks.values()].flatMap((tr) => Array.from(tr.times)))].sort((a, b) => a - b);
      const els = times.map((t) => {
        const a = pca(M.skinned(clip, t - k.start, (n) => n === 'mtr_crew0_tube')).axis;
        return (Math.asin(Math.abs(a[1])) * 180) / Math.PI;
      });
      expect(Math.min(...els), `${times.length} keys, ${Math.min(...els).toFixed(1)}-${Math.max(...els).toFixed(1)} deg`).toBeGreaterThanOrEqual(25);
    });
  }
});

describe('F1: the loader rises for the hang at a man\'s speed', () => {
  it('his pelvis moves up or down at no more than 2 m/s in fire', () => {
    let worst = 0, at = 0;
    const dt = 1 / 240;
    for (let t = 0; t < 1.6 - dt; t += dt) {
      const v = Math.abs(M.bone('fire', t + dt, 'mtr_crew1_pelvis')[1] - M.bone('fire', t, 'mtr_crew1_pelvis')[1]) / dt;
      if (v > worst) { worst = v; at = t; }
    }
    expect(worst, `m/s, at ${at.toFixed(3)} s`).toBeLessThanOrEqual(2);
  });
});

// ---- round 3 of the review (R3-B1) and its exit bar ------------------------------------------------------------------
/** A world matrix's rotation, as a 3x3 with its scale divided out (column-major, glTF). */
function rot(m: Float64Array): number[] {
  const cols = [0, 1, 2].map((c) => [m[c * 4], m[c * 4 + 1], m[c * 4 + 2]]);
  const n = cols.map((v) => Math.hypot(v[0], v[1], v[2]) || 1);
  return cols.flatMap((v, i) => v.map((x) => x / n[i]));
}
/** The angle (degrees) between two rotations given as column-major 3x3s. */
function angleDeg(a: number[], b: number[]): number {
  // trace(A^T B)
  let tr = 0;
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) tr += a[c * 3 + r] * b[c * 3 + r];
  return (Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * 180) / Math.PI;
}
/** R_spine^T R_weapon, column-major. */
function relative(spine: number[], weapon: number[]): number[] {
  const out: number[] = [];
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) {
    let x = 0;
    for (let k = 0; k < 3; k++) x += spine[r * 3 + k] * weapon[c * 3 + k];
    out.push(x);
  }
  return out;
}
const MEN = ['mtr_crew0', 'mtr_crew1', 'mtr_no3'] as const;
/** The bar (the review's R3-B1): a carbine turns at most this much a key in its owner's spine frame, the step INTO the last
 *  key included (the last key is a copy of the first, so the loop's own seam reads 0 and proves nothing). Round 2 read
 *  7.6 deg at worst; the shipped Rifle Squad 1.5. */
export const CARBINE_STEP_MAX_DEG = 10;
/** Every slung carbine hangs muzzle-down: its muzzle at least this far (metres) below its butt at every key. */
export const CARBINE_HANG_MIN_M = 0.15;

describe('R3-B1: the carbines do not snap, and hang muzzle-down', () => {
  for (const p of MEN) {
    for (const clip of ['idle', 'fire', 'pinned']) {
      it(`${p} ${clip}: at most ${CARBINE_STEP_MAX_DEG} deg a key in his spine frame, into the last key too`, () => {
        const ks = M.keys(clip);
        const rel = ks.map((t) => relative(rot(M.mat(clip, t, `${p}_spine`)), rot(M.mat(clip, t, `${p}_weapon`))));
        const steps = rel.slice(1).map((r, i) => angleDeg(rel[i], r));
        const worst = Math.max(...steps);
        const at = ks[steps.indexOf(worst) + 1];
        expect(worst, `${ks.length} keys; worst step ${worst.toFixed(1)} deg into ${at.toFixed(3)} s; over 10: ${steps.filter((x) => x > 10).length}`).toBeLessThanOrEqual(CARBINE_STEP_MAX_DEG);
      });
    }
  }
  // the muzzle: the carbine's vertex farthest from its bone (the butt), read at the clip's first key
  for (const p of MEN) {
    for (const clip of ['idle', 'fire', 'pinned']) {
      if (p === 'mtr_no3' && clip === 'pinned') continue;   // held in his fists in the huddle, not slung
      it(`${p} ${clip}: the slung carbine's muzzle at least ${CARBINE_HANG_MIN_M * 1000} mm below its butt at every key`, () => {
        const ks = M.keys(clip);
        let worst = Infinity, at = 0;
        for (const t of ks) {
          const gun = M.skinned(clip, t, (n) => n === `${p}_weapon`);
          const butt = M.bone(clip, t, `${p}_weapon`);
          const far = gun.reduce((a, q) => (len(sub(q, butt)) > len(sub(a, butt)) ? q : a));
          const drop = butt[1] - far[1];
          if (drop < worst) { worst = drop; at = t; }
        }
        expect(worst * 1000, `the muzzle below the butt, mm, at worst (${at.toFixed(3)} s)`).toBeGreaterThanOrEqual(CARBINE_HANG_MIN_M * 1000);
      }, 60_000);
    }
  }
});

/** The carried tube ON the shoulder, never floated off it: its nearest point to the gunner's head, neck, spine and upper
 *  arms at most this far (metres) at every key (the clearance rows hold it at 0 inside). Round 3 read 13-27 mm. */
export const TUBE_GAP_MAX_M = 0.03;
describe('R3: the carried tube rests on the shoulder', () => {
  for (const clip of ['move', 'moveFire']) {
    it(`${clip}: the tube within ${TUBE_GAP_MAX_M * 1000} mm of the gunner at every key`, () => {
      let worst = 0, at = 0;
      for (const t of M.keys(clip)) {
        const tube = M.skinned(clip, t, (n) => n === 'mtr_crew0_tube');
        const body = M.skinned(clip, t, (n) => /^mtr_crew0_(head|neck|spine|upperarm_[LR])$/.test(n));
        let gap = Infinity;
        for (let i = 0; i < tube.length; i += 3) for (let j = 0; j < body.length; j += 2) gap = Math.min(gap, len(sub(tube[i], body[j])));
        if (gap > worst) { worst = gap; at = t; }
      }
      expect(worst * 1000, `the nearest gap, mm, at worst (${at.toFixed(3)} s)`).toBeLessThanOrEqual(TUBE_GAP_MAX_M * 1000);
    }, 120_000);
  }
});
