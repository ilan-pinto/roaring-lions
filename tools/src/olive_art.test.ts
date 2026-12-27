/**
 * The Tel Marum olive as shipped (GH-3187): the approved numbers and the two complaints about today's olive, read from
 * the GLB's own triangles.
 *
 * Every number below is a literal from the lead's ruling on GH-3187 (5 m tall; a wide, airy crown about 5 m
 * across; a trunk that splits low, 1 to 1.3 m up; at most 1,523 triangles; no texture), never an import from the
 * building tool. Each check is also run on a spoiled copy of the same tree and must refuse it.
 *
 * Today's olive is torn up close: holes in the crown, pieces missing from the trunk. So three checks are about that:
 *  - WHOLE: every piece, leaf or wood, is a closed surface (each edge is shared by exactly two triangles);
 *  - ROOTED: every piece of wood but the bole starts inside another piece of wood, and the bole stands on the ground;
 *  - HELD: every leaf lump has wood ending inside it, or grows into a lump that has.
 * "Inside" is a ray count against the closed piece, so a piece that only passes near another does not count.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

type Vec = [number, number, number];
type Tri = [Vec, Vec, Vec];
interface Tree {
  trunk: Tri[];
  foliage: Tri[];
  /** What the file carries that a decor file must not. */
  extras: string[];
}

const HEIGHT = 5.0;
const WIDTH = 5.0;
const TRIANGLES = 1523;
/** The trunk parts into limbs between these heights. */
const SPLIT: [number, number] = [1.0, 1.3];
/**
 * Round four (the manager, 27 Dec): round two's wide low crown on its short massive trunk, opened: four or five leaf masses
 * with their tops near level, sky and limbs showing between them from the play camera too, and outlines stepped by leaf
 * sprays. (Round three's three separate clusters read as balls on sticks; its bounds are gone.)
 */
/** Wider than deep: the crown is this many times as wide as it is deep. Below the range is a ball. */
const WIDE: [number, number] = [1.6, 2.0];
/** The leaves start this high: low, as round two's did, and a 1.8 m man still shows under them. */
const LEAVES_FROM: [number, number] = [1.9, 2.4];
/** This many big leaf masses (a lump of 80 triangles), and their tops within this many metres of each other. */
const BIG_MASSES: [number, number] = [4, 5];
const TOPS_WITHIN = 0.7;
/**
 * Opened: from the play camera, at every one of eight turns, at least this share of the crown's own outline (its convex
 * hull) is sky or limb, not leaf. Round two's closed dome had 0.07 at its tightest turn.
 */
const OPEN_FROM_CAMERA = 0.1;
/** Stepped outlines: at least this many leaf sprays, each a small closed solid (8 triangles) sunk into a mass. */
const SPRAYS = 24;
/** A massive trunk: this far across at its widest at the foot (the lowest 0.15 m), and this far below the fork (0.8 to 1.0 m up). */
const FOOT_ACROSS: [number, number] = [1.0, 1.3];
const BOLE_ACROSS: [number, number] = [0.7, 0.9];
/** Rounded masses, not discs: every big lump (80 triangles) is this many times as high as it is wide. */
const ROUND: [number, number] = [0.6, 0.8];
/** A standing man a metre from the trunk shows at least this much from the play camera, at the worst of eight turns (round two: 0.61). */
const MAN_SEEN = 0.7;

interface Gltf {
  nodes: { mesh?: number; extras?: { rl_role?: string } }[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number; material?: number }[] }[];
  accessors: { count: number; componentType: number; bufferView: number; byteOffset?: number }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
  materials?: unknown[];
  images?: unknown[];
  textures?: unknown[];
}

function readTree(): Tree {
  const b = readFileSync(join(__dirname, '../../art/meshes/decor/olive_0.glb'));
  const len = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + len).toString('utf8')) as Gltf;
  const bin = b.subarray(20 + len + 8);
  const tree: Tree = { trunk: [], foliage: [], extras: [] };
  if (j.materials?.length) tree.extras.push('materials');
  if (j.images?.length) tree.extras.push('images');
  if (j.textures?.length) tree.extras.push('textures');
  for (const n of j.nodes) {
    if (n.mesh === undefined) continue;
    const role = n.extras?.rl_role;
    if (role !== 'trunk' && role !== 'foliage') throw new Error(`a mesh with role ${String(role)}`);
    for (const p of j.meshes[n.mesh].primitives) {
      if (p.attributes.TEXCOORD_0 !== undefined) tree.extras.push('uvs');
      const pos = j.accessors[p.attributes.POSITION];
      const pv = j.bufferViews[pos.bufferView];
      const at = (i: number): Vec => {
        const o = (pv.byteOffset ?? 0) + (pos.byteOffset ?? 0) + i * (pv.byteStride ?? 12);
        return [bin.readFloatLE(o), bin.readFloatLE(o + 4), bin.readFloatLE(o + 8)];
      };
      const ix = j.accessors[p.indices];
      const io = (j.bufferViews[ix.bufferView].byteOffset ?? 0) + (ix.byteOffset ?? 0);
      const idx = (i: number): number => (ix.componentType === 5125 ? bin.readUInt32LE(io + i * 4) : bin.readUInt16LE(io + i * 2));
      for (let i = 0; i < ix.count; i += 3) tree[role].push([at(idx(i)), at(idx(i + 1)), at(idx(i + 2))]);
    }
  }
  return tree;
}

const key = (v: Vec): string => v.map((c) => Math.round(c * 1e4)).join(',');
const axis = (tris: Tri[], k: 0 | 1 | 2): number[] => tris.flatMap((t) => t.map((v) => v[k])).sort((a, b) => a - b);
const span = (s: number[]): number => s[s.length - 1] - s[0];

/** The pieces of a mesh: triangles joined through shared corners. */
function pieces(tris: Tri[]): Tri[][] {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r) as string;
    parent.set(k, r);
    return r;
  };
  for (const t of tris) {
    const ks = t.map(key);
    for (const k of ks) if (!parent.has(k)) parent.set(k, k);
    parent.set(find(ks[1]), find(ks[0]));
    parent.set(find(ks[2]), find(ks[0]));
  }
  const out = new Map<string, Tri[]>();
  for (const t of tris) {
    const r = find(key(t[0]));
    out.set(r, [...(out.get(r) ?? []), t]);
  }
  return [...out.values()];
}

/** How many of a piece's edges are not shared by exactly two triangles: 0 for a closed surface. */
function openEdges(piece: Tri[]): number {
  const n = new Map<string, number>();
  for (const t of piece) {
    for (let i = 0; i < 3; i++) {
      const [a, b] = [key(t[i]), key(t[(i + 1) % 3])].sort();
      n.set(`${a}|${b}`, (n.get(`${a}|${b}`) ?? 0) + 1);
    }
  }
  return [...n.values()].filter((c) => c !== 2).length;
}

function hits(o: Vec, d: Vec, [a, b, c]: Tri): boolean {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
  const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
  if (Math.abs(det) < 1e-12) return false;
  const t = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
  const u = (t[0] * p[0] + t[1] * p[1] + t[2] * p[2]) / det;
  if (u < 0 || u > 1) return false;
  const q = [t[1] * e1[2] - t[2] * e1[1], t[2] * e1[0] - t[0] * e1[2], t[0] * e1[1] - t[1] * e1[0]];
  const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
  return v >= 0 && u + v <= 1 && (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det > 0;
}

/** Whether a point is inside a closed piece: a ray from it crosses the surface an odd number of times. */
const inside = (p: Vec, piece: Tri[]): boolean => piece.filter((t) => hits(p, [0.5377, 0.6719, 0.5093], t)).length % 2 === 1;
const corners = (piece: Tri[]): Vec[] => [...new Map(piece.flat().map((v) => [key(v), v])).values()];
const reaches = (a: Tri[], b: Tri[]): boolean => corners(a).some((v) => inside(v, b));

/** The cells of a grid that flat triangles cover, as "x,y" numbers packed into one. */
function fill(flat: number[][][], cell: number): Set<number> {
  const filled = new Set<number>();
  for (const [p, q, r] of flat) {
    const d = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    if (Math.abs(d) < 1e-12) continue;
    for (let x = Math.floor(Math.min(p[0], q[0], r[0]) / cell); x <= Math.ceil(Math.max(p[0], q[0], r[0]) / cell); x++) {
      for (let y = Math.floor(Math.min(p[1], q[1], r[1]) / cell); y <= Math.ceil(Math.max(p[1], q[1], r[1]) / cell); y++) {
        const [gx, gy] = [(x + 0.5) * cell, (y + 0.5) * cell];
        const s = ((gx - p[0]) * (r[1] - p[1]) - (gy - p[1]) * (r[0] - p[0])) / d;
        const u = ((q[0] - p[0]) * (gy - p[1]) - (q[1] - p[1]) * (gx - p[0])) / d;
        if (s >= 0 && u >= 0 && s + u <= 1) filled.add((x + 4096) * 8192 + (y + 4096));
      }
    }
  }
  return filled;
}

/** The share of the leaves' own box they fill, seen level from the side, at the fullest and emptiest of eight turns. */
function sideFill(t: Tree, cell = 0.05): [number, number] {
  const out: number[] = [];
  for (let turn = 0; turn < 8; turn++) {
    const a = (turn * Math.PI) / 8;
    const flat = t.foliage.map((q) => q.map((v) => [v[0] * Math.cos(a) + v[2] * Math.sin(a), v[1]]));
    const xs = flat.flat().map((p) => p[0]);
    const ys = flat.flat().map((p) => p[1]);
    out.push((fill(flat, cell).size * cell * cell) / ((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))));
  }
  return [Math.min(...out), Math.max(...out)];
}

/** The area of the convex hull of flat points (monotone chain, then the shoelace sum). */
function hullArea(pts: number[][]): number {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: number[][]): number[][] => {
    const h: number[][] = [];
    for (const q of list) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    return h.slice(0, -1);
  };
  const hull = [...half(p), ...half([...p].reverse())];
  let twice = 0;
  for (let i = 0; i < hull.length; i++) twice += hull[i][0] * hull[(i + 1) % hull.length][1] - hull[(i + 1) % hull.length][0] * hull[i][1];
  return Math.abs(twice) / 2;
}

/**
 * How open the crown is from the play camera (30 degrees up): the share of the leaves' convex outline that is not leaf, at
 * the tightest of eight turns. A closed dome is near 0; gaps between masses and a stepped edge raise it.
 */
function openFromCamera(leaves: Tri[], cell = 0.05): number {
  let tightest = 1;
  for (let turn = 0; turn < 8; turn++) {
    const a = (turn * Math.PI) / 4;
    const right: Vec = [-Math.sin(a), 0, Math.cos(a)];
    const up: Vec = [-Math.cos(a) * 0.5, Math.cos(Math.PI / 6), -Math.sin(a) * 0.5];
    const flat = leaves.map((q) => q.map((v) => [v[0] * right[0] + v[2] * right[2], v[0] * up[0] + v[1] * up[1] + v[2] * up[2]]));
    tightest = Math.min(tightest, 1 - (fill(flat, cell).size * cell * cell) / hullArea(flat.flat()));
  }
  return tightest;
}

/** The game's sun, pointing at it (`SUN_DIRECTION`, a literal here on purpose). */
const SUN: Vec = [-0.406, 0.819, 0.406];

/**
 * The leaves thrown onto the ground along `toLight`, each patch grown by `grow` metres, counted as separate patches of
 * 1 m2 or more. Straight up with a growth, that is the clusters with twice that much ground between them; along the sun with no
 * growth, the patches of the shadow.
 */
function patches(leaves: Tri[], toLight: Vec, grow: number, cell = 0.1): number {
  const on = fill(leaves.map((q) => q.map((v) => [v[0] - (v[1] * toLight[0]) / toLight[1], v[2] - (v[1] * toLight[2]) / toLight[1]])), cell);
  const reach = Math.round(grow / cell);
  let grown = on;
  if (reach > 0) {
    grown = new Set<number>();
    for (const c of on) for (let dx = -reach; dx <= reach; dx++) for (let dy = -reach; dy <= reach; dy++) if (dx * dx + dy * dy <= reach * reach) grown.add(c + dx * 8192 + dy);
  }
  const seen = new Set<number>();
  let n = 0;
  for (const start of grown) {
    if (seen.has(start)) continue;
    const stack = [start];
    seen.add(start);
    let size = 0;
    while (stack.length) {
      const c = stack.pop() as number;
      size++;
      for (const next of [c + 1, c - 1, c + 8192, c - 8192]) {
        if (grown.has(next) && !seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    if (size * cell * cell >= 1) n++;
  }
  return n;
}

/**
 * How much of a standing man (0.45 m by 1.8 m) the tree leaves in sight, 0 to 1: one ray a pixel at zoom 1 (15.1 px/m),
 * from the game's camera, 30 degrees up. He stands 1 m to the side of the trunk. The lowest of eight ways round.
 */
function manInSight(tree: Tree): number {
  const tris = [...tree.trunk, ...tree.foliage];
  let worst = 1;
  for (let turn = 0; turn < 8; turn++) {
    const a = (turn * Math.PI) / 4;
    const right: Vec = [-Math.sin(a), 0, Math.cos(a)];
    const toCam: Vec = [Math.cos(a) * Math.cos(Math.PI / 6), 0.5, Math.sin(a) * Math.cos(Math.PI / 6)];
    let seen = 0;
    let n = 0;
    for (let s = -0.2; s <= 0.2; s += 1 / 15.1) {
      for (let h = 0.03; h < 1.8; h += 1 / 13.1) {
        const o: Vec = [right[0] * (1 + s), h, right[2] * (1 + s)];
        n++;
        if (!tris.some((t) => hits(o, toCam, t))) seen++;
      }
    }
    worst = Math.min(worst, seen / n);
  }
  return worst;
}

/** How far across the bole is at its widest: at the foot, and below the fork. */
function girth(bole: Tri[]): [number, number] {
  const across = (from: number, to: number): number => {
    const c = corners(bole).filter((v) => v[1] >= from && v[1] <= to);
    let far = 0;
    for (const a of c) for (const b of c) far = Math.max(far, Math.hypot(a[0] - b[0], a[2] - b[2]));
    return far;
  };
  return [across(-0.05, 0.15), across(0.8, 1.0)];
}

/** A lump's height over its width. */
const roundness = (l: Tri[]): number => span(axis(l, 1)) / Math.max(span(axis(l, 0)), span(axis(l, 2)));

/** Everything the ruling asks of the tree; empty when it holds. */
function faults(tree: Tree): string[] {
  const out = [...tree.extras];
  const every = [...tree.trunk, ...tree.foliage];
  if (tree.trunk.length === 0 || tree.foliage.length === 0) return [...out, 'a role is missing'];
  if (every.length > TRIANGLES) out.push(`${every.length} triangles`);
  const y = axis(every, 1);
  if (Math.abs(y[y.length - 1] - HEIGHT) > 0.02) out.push(`height ${y[y.length - 1].toFixed(2)}`);
  if (Math.abs(y[0]) > 0.02) out.push(`foot at ${y[0].toFixed(2)}`);
  const [wide, deep] = [span(axis(tree.foliage, 0)), span(axis(tree.foliage, 2))];
  if (Math.abs(Math.max(wide, deep) - WIDTH) > 0.05 || Math.min(wide, deep) < 0.85 * WIDTH) out.push(`crown ${wide.toFixed(2)} x ${deep.toFixed(2)}`);
  const leafY = axis(tree.foliage, 1);
  const ratio = Math.max(wide, deep) / span(leafY);
  if (ratio < WIDE[0] || ratio > WIDE[1]) out.push(`crown ${span(leafY).toFixed(2)} deep`);
  if (leafY[0] < LEAVES_FROM[0] || leafY[0] > LEAVES_FROM[1]) out.push(`leaves from ${leafY[0].toFixed(2)}`);

  const wood = pieces(tree.trunk);
  const lumps = pieces(tree.foliage);
  const big = lumps.filter((l) => l.length >= 80);
  const tops = big.map((l) => axis(l, 1).pop() as number);
  if (big.length < BIG_MASSES[0] || big.length > BIG_MASSES[1]) out.push(`${big.length} big mass(es)`);
  if (Math.max(...tops) - Math.min(...tops) > TOPS_WITHIN) out.push(`tops ${(Math.max(...tops) - Math.min(...tops)).toFixed(2)} apart`);
  const open = openFromCamera(tree.foliage);
  if (open < OPEN_FROM_CAMERA) out.push(`${open.toFixed(2)} open from the camera`);
  const sprays = lumps.filter((l) => l.length === 8).length;
  if (sprays < SPRAYS) out.push(`${sprays} spray(s)`);
  const torn = [...wood, ...lumps].filter((p) => openEdges(p) > 0).length;
  if (torn) out.push(`${torn} torn piece(s)`);
  const bole = wood.reduce((a, b) => (axis(a, 1)[0] < axis(b, 1)[0] ? a : b));
  const top = axis(bole, 1).pop() as number;
  if (top < SPLIT[0] || top > SPLIT[1]) out.push(`splits at ${top.toFixed(2)}`);
  const [footAcross, boleAcross] = girth(bole);
  if (footAcross < FOOT_ACROSS[0] || footAcross > FOOT_ACROSS[1]) out.push(`foot ${footAcross.toFixed(2)} across`);
  if (boleAcross < BOLE_ACROSS[0] || boleAcross > BOLE_ACROSS[1]) out.push(`trunk ${boleAcross.toFixed(2)} across`);
  const flat = lumps.filter((l) => l.length >= 80).map(roundness).filter((r) => r < ROUND[0] || r > ROUND[1]);
  if (flat.length) out.push(`${flat.length} mass(es) not rounded (${flat.map((r) => r.toFixed(2)).join(' ')})`);
  const foot = corners(bole).filter((v) => v[1] < 0.3);
  if (Math.hypot(foot.reduce((s, v) => s + v[0], 0) / foot.length, foot.reduce((s, v) => s + v[2], 0) / foot.length) > 0.12) out.push('off its foot');
  const loose = wood.filter((p) => p !== bole && !wood.some((q) => q !== p && reaches(p, q))).length;
  if (loose) out.push(`${loose} loose branch(es)`);
  // HELD: a lump with wood inside it, or one that grows into such a lump (one step, as the builder makes them).
  const held = lumps.map((l) => wood.some((w) => reaches(w, l)));
  const floating = lumps.filter((l, i) => !held[i] && !lumps.some((m, j) => held[j] && (reaches(l, m) || reaches(m, l)))).length;
  if (floating) out.push(`${floating} floating leaf lump(s)`);
  const seen = manInSight(tree);
  if (seen < MAN_SEEN) out.push(`man ${seen.toFixed(2)} in sight`);
  return out;
}

const moved = (tris: Tri[], f: (v: Vec) => Vec): Tri[] => tris.map((q) => q.map(f) as Tri);

describe('the Tel Marum olive keeps the approved numbers, and is whole (GH-3187)', () => {
  const tree = readTree();
  const wood = pieces(tree.trunk);
  const lumps = pieces(tree.foliage);

  it('size, a wide low crown of four or five masses with level tops, open from the play camera and stepped by sprays, a massive trunk and a low split, the cap, two roles and nothing else; nothing torn, loose or floating', () => {
    const [emptiest, fullest] = sideFill(tree);
    const leafY = axis(tree.foliage, 1);
    const big = lumps.filter((l) => l.length >= 80);
    const tops = big.map((l) => axis(l, 1).pop() as number);
    console.info(
      `olive_0: ${tree.trunk.length + tree.foliage.length} triangles (${tree.trunk.length} wood in ${wood.length} pieces, ${tree.foliage.length} leaf: ${big.length} big masses, ${lumps.filter((l) => l.length === 8).length} sprays, ${lumps.length} lumps in all); crown ${span(axis(tree.foliage, 0)).toFixed(2)} x ${span(axis(tree.foliage, 2)).toFixed(2)}, ${span(leafY).toFixed(2)} deep, leaves from ${leafY[0].toFixed(2)}; tops ${tops.map((t) => t.toFixed(2)).join(' ')}; foot ${girth(wood[0]).map((g) => g.toFixed(2)).join(' and trunk ')} across; big lumps ${big.map((l) => roundness(l).toFixed(2)).join(' ')} high for wide; open from the camera ${openFromCamera(tree.foliage).toFixed(2)}; ${patches(tree.foliage, [0, 1, 0], 0)} patch(es) from above, ${patches(tree.foliage, SUN, 0)} shadow patch(es) (reported, not checked); side fill ${emptiest.toFixed(2)} to ${fullest.toFixed(2)} (reported); man in sight ${manInSight(tree).toFixed(2)}`
    );
    expect(faults(tree)).toEqual([]);
  });

  it('refuses a stretched, a narrow, a heavy, a lifted, a one-role and a painted tree', () => {
    const f = (t: Tree): string => faults(t).join();
    expect(f({ ...tree, trunk: moved(tree.trunk, (v) => [v[0], v[1] * 1.1, v[2]]), foliage: moved(tree.foliage, (v) => [v[0], v[1] * 1.1, v[2]]) })).toMatch(/height 5\.50/);
    expect(f({ ...tree, foliage: moved(tree.foliage, (v) => [v[0] * 0.8, v[1], v[2] * 0.8]) })).toMatch(/crown 4\.00 x/);
    expect(f({ ...tree, foliage: [...tree.foliage, ...Array.from({ length: 8 }, () => lumps[0]).flat()] })).toMatch(/^\d{4} triangles/);
    expect(f({ ...tree, trunk: moved(tree.trunk, (v) => [v[0], v[1] + 0.2, v[2]]) })).toMatch(/foot at 0\.19/);
    expect(f({ ...tree, trunk: [] })).toBe('a role is missing');
    expect(f({ ...tree, extras: ['materials'] })).toMatch(/^materials/);
  });

  it('refuses a hole in a leaf lump, a piece missing from the trunk, a branch in the air and a leaf lump in the air', () => {
    const f = (t: Tree): string => faults(t).join();
    // Today's olive, both ways: one triangle gone from a lump, and one from the bole.
    expect(f({ ...tree, foliage: tree.foliage.slice(1) })).toMatch(/1 torn piece/);
    expect(f({ ...tree, trunk: tree.trunk.slice(1) })).toMatch(/1 torn piece/);
    // The last piece of wood is a branch: slid 3 m sideways it starts in the air.
    const branch = wood[wood.length - 1];
    const off = { ...tree, trunk: [...wood.slice(0, -1).flat(), ...moved(branch, (v) => [v[0] + 3, v[1], v[2]])] };
    expect(f(off)).toMatch(/1 loose branch/);
    // A lump slid 6 m sideways: closed, and held by nothing (the lumps grown into it may float with it).
    const far = { ...tree, foliage: [...lumps.slice(1).flat(), ...moved(lumps[0], (v) => [v[0] + 6, v[1], v[2]])] };
    expect(f(far)).toMatch(/\d floating leaf lump/);
  });

  it('refuses one ball of leaves, a high split, and a crown that hides the man beside the trunk', () => {
    const f = (t: Tree): string => faults(t).join();
    // The terebinth's fault: every lump, at its own size, drawn in to the middle makes one round mass.
    const drawnIn = lumps.flatMap((l) => {
      const c = corners(l);
      const [cx, cz] = [c.reduce((a, v) => a + v[0], 0) / c.length, c.reduce((a, v) => a + v[2], 0) / c.length];
      return moved(l, (v) => [v[0] - 0.7 * cx, v[1], v[2] - 0.7 * cz]);
    });
    expect(f({ ...tree, foliage: drawnIn })).toMatch(/crown [0-3]\.\d\d x/);
    const solid = { ...tree, foliage: [...tree.foliage, ...moved(lumps[0], (v) => [v[0] * 2.4, 3.9 + (v[1] - 3.2) * 2.6, v[2] * 2.4])] };
    expect(f(solid)).toMatch(/open from the camera/);
    expect(f({ ...tree, trunk: moved(tree.trunk, (v) => [v[0], v[1] * 1.3, v[2]]) })).toMatch(/splits at 1\.[4-9]/);
    // Round two's fault, one closed dome: a wide lid of leaves laid across the masses.
    const mid = corners(lumps[0]).reduce((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]).map((c) => c / corners(lumps[0]).length);
    const roof = moved(lumps[0], (v) => [(v[0] - mid[0]) * 3.2, 4.4 + (v[1] - mid[1]) * 0.2, (v[2] - mid[2]) * 3.2]);
    expect(f({ ...tree, foliage: [...tree.foliage, ...roof] })).toMatch(/open from the camera/);
    // Round one's fault, a flat disc of thin pads: the leaves squashed to half their depth.
    expect(f({ ...tree, foliage: moved(tree.foliage, (v) => [v[0], 3.5 + (v[1] - 3.5) * 0.5, v[2]]) })).toMatch(/crown 1\.\d\d deep.*4 mass\(es\) not rounded/);
    // A thin pole of a trunk, and leaves that start too high to read as a low olive.
    expect(f({ ...tree, trunk: moved(tree.trunk, (v) => [v[0] * 0.6, v[1], v[2] * 0.6]) })).toMatch(/foot 0\.7\d across,trunk 0\.[45]\d across/);
    expect(f({ ...tree, foliage: moved(tree.foliage, (v) => [v[0], v[1] + 0.8, v[2]]) })).toMatch(/leaves from [23]\.\d\d/);
    // Smooth clay again: the sprays taken off. And one mass standing a metre above the rest.
    expect(f({ ...tree, foliage: lumps.filter((l) => l.length !== 8).flat() })).toMatch(/0 spray\(s\)/);
    expect(f({ ...tree, foliage: [...lumps.slice(1).flat(), ...moved(lumps[0], (v) => [v[0], v[1] + 1.0, v[2]])] })).toMatch(/tops \d\.\d\d apart/);
    const low = { ...tree, foliage: moved(tree.foliage, (v) => [v[0], v[1] - 1.9, v[2]]) };
    expect(f(low)).toMatch(/man 0\.\d\d in sight/);
  });
});
