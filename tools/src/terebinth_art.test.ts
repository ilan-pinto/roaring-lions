/**
 * The light terebinth as shipped (GH-3187): the approved numbers, read from the GLB's own triangles.
 *
 * Every number below is a literal from the lead's ruling on GH-3187 (27 Dec 2026: 6.0 m tall, crown 3.5 x 3.7 m, 1,523
 * triangles or fewer, no texture, two tones) or from December's tree, never an import from the fitting tool. Each check
 * is also run on a spoiled copy of the same tree and must refuse it.
 *
 * FULLNESS is the bar the lead set, so it is measured two ways:
 *  - `upperArea`: December's own number (19.4 m2 on `terebinth_r3`): the one-sided area of every triangle, bark and leaf,
 *    whose centre is above half the height. Stacked surfaces all count, so on a crown of overlapping clumps it flatters.
 *  - `upperCover`: the outline those same triangles fill, in m2, seen from the game's camera (30 degrees up) at eight turns;
 *    the least of the eight. A surface behind another counts once, so this cannot be raised by stacking. December's tree
 *    reads 3.59 by the same measure (`fit_light_terebinth.py` prints both trees).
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

const HEIGHT = 6.0;
const CROWN: [number, number] = [3.5, 3.7];
const TRIANGLES = 1523;
/** December's `terebinth_r3`, the tree the lead chose for its full crown. */
const DECEMBER_UPPER_AREA = 19.4;
/** Twice December's 3.59 m2, less a little: a crown this closed shows no sky through its upper half. */
const UPPER_COVER_FLOOR = 7.0;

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
  const b = readFileSync(join(__dirname, '../../art/meshes/decor/terebinth_0.glb'));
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

const all = (t: Tree): Tri[] => [...t.trunk, ...t.foliage];
const axis = (tris: Tri[], k: 0 | 1 | 2): number[] => tris.flatMap((t) => t.map((v) => v[k])).sort((a, b) => a - b);
const span = (s: number[]): number => s[s.length - 1] - s[0];
const upper = (t: Tree): Tri[] => all(t).filter((q) => (q[0][1] + q[1][1] + q[2][1]) / 3 > HEIGHT / 2);

/** December's number: the one-sided area of every triangle whose centre is above half the height (y is up in a GLB). */
function upperArea(t: Tree): number {
  let sum = 0;
  for (const [a, b, c] of upper(t)) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    sum += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return sum;
}

/** The outline the upper half fills, in m2, from the game's camera at eight turns: the least of the eight. */
function upperCover(t: Tree, cell = 0.05): number {
  const tris = upper(t);
  let least = Infinity;
  for (let turn = 0; turn < 8; turn++) {
    const a = (turn * Math.PI) / 4;
    const right: Vec = [-Math.sin(a), 0, Math.cos(a)];
    const up: Vec = [-Math.cos(a) * 0.5, Math.cos(Math.PI / 6), -Math.sin(a) * 0.5];
    const flat = tris.map((q) => q.map((v) => [v[0] * right[0] + v[2] * right[2], v[0] * up[0] + v[1] * up[1] + v[2] * up[2]]));
    const filled = new Set<number>();
    for (const [p, q, r] of flat) {
      const d = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      if (Math.abs(d) < 1e-12) continue;
      const x0 = Math.floor(Math.min(p[0], q[0], r[0]) / cell);
      const x1 = Math.ceil(Math.max(p[0], q[0], r[0]) / cell);
      const y0 = Math.floor(Math.min(p[1], q[1], r[1]) / cell);
      const y1 = Math.ceil(Math.max(p[1], q[1], r[1]) / cell);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const gx = (x + 0.5) * cell;
          const gy = (y + 0.5) * cell;
          const s = ((gx - p[0]) * (r[1] - p[1]) - (gy - p[1]) * (r[0] - p[0])) / d;
          const u = ((q[0] - p[0]) * (gy - p[1]) - (q[1] - p[1]) * (gx - p[0])) / d;
          if (s >= 0 && u >= 0 && s + u <= 1) filled.add((x + 4096) * 8192 + (y + 4096));
        }
      }
    }
    least = Math.min(least, filled.size * cell * cell);
  }
  return least;
}

/** Everything the ruling asks of the tree; empty when it holds. */
function faults(tree: Tree): string[] {
  const out = [...tree.extras];
  const every = all(tree);
  if (tree.trunk.length === 0 || tree.foliage.length === 0) out.push('a role is missing');
  if (every.length > TRIANGLES) out.push(`${every.length} triangles`);
  const y = axis(every, 1);
  if (Math.abs(y[y.length - 1] - HEIGHT) > 0.02) out.push(`height ${y[y.length - 1].toFixed(2)}`);
  if (Math.abs(y[0]) > 0.02) out.push(`foot at ${y[0].toFixed(2)}`);
  const [wide, deep] = [span(axis(tree.foliage, 0)), span(axis(tree.foliage, 2))];
  if (Math.abs(wide - CROWN[0]) > 0.05 || Math.abs(deep - CROWN[1]) > 0.05) out.push(`crown ${wide.toFixed(2)} x ${deep.toFixed(2)}`);
  const foot = tree.trunk.flat().filter((v) => v[1] < 0.3);
  const mid = [0, 2].map((k) => foot.reduce((s, v) => s + v[k], 0) / Math.max(1, foot.length));
  if (Math.hypot(...mid) > 0.12) out.push('off its foot');
  const area = upperArea(tree);
  if (area < DECEMBER_UPPER_AREA) out.push(`upper area ${area.toFixed(1)}`);
  const cover = upperCover(tree);
  if (cover < UPPER_COVER_FLOOR) out.push(`upper cover ${cover.toFixed(1)}`);
  return out;
}

const scaled = (t: Tree, k: Vec, only?: 'foliage'): Tree => {
  const f = (a: Tri[]): Tri[] => a.map((q) => q.map((v) => [v[0] * k[0], v[1] * k[1], v[2] * k[2]] as Vec) as Tri);
  return { ...t, trunk: only ? t.trunk : f(t.trunk), foliage: f(t.foliage) };
};

describe('the light terebinth keeps the approved numbers (GH-3187)', () => {
  const tree = readTree();

  it('size, crown, triangle cap, two roles and nothing else, and a crown at least as full as December’s', () => {
    console.info(
      `terebinth_0: ${all(tree).length} triangles (${tree.trunk.length} wood, ${tree.foliage.length} leaf); upper area ${upperArea(tree).toFixed(2)} m2 against December's 19.4; upper cover ${upperCover(tree).toFixed(2)} m2 against December's 3.59`
    );
    expect(faults(tree)).toEqual([]);
  });

  it('refuses a stretched, a narrow, a heavy, a floating, a shifted, a one-role and a painted tree', () => {
    const f = (t: Tree): string => faults(t).join();
    expect(f(scaled(tree, [1, 1.1, 1]))).toMatch(/height 6\.60/);
    expect(f(scaled(tree, [0.9, 1, 1], 'foliage'))).toMatch(/crown 3\.11 x 3\.72/);
    expect(f({ ...tree, foliage: [...tree.foliage, ...tree.foliage.slice(0, 5)] })).toMatch(/^152[4-9] triangles$/);
    const lifted = (by: Vec): Tri[] => tree.trunk.map((q) => q.map((v) => [v[0] + by[0], v[1] + by[1], v[2] + by[2]] as Vec) as Tri);
    expect(f({ ...tree, trunk: lifted([0, 0.1, 0]) })).toMatch(/foot at 0\.10/);
    expect(f({ ...tree, trunk: lifted([0.5, 0, 0]) })).toMatch(/off its foot/);
    expect(f({ ...tree, trunk: [] })).toMatch(/a role is missing/);
    expect(f({ ...tree, extras: ['materials'] })).toBe('materials');
  });

  it('refuses a thinned crown by both measures, and a hollow one by the cover alone', () => {
    // Thinned: five clump triangles in six gone, as a plain cut would leave it.
    const thin = { ...tree, foliage: tree.foliage.filter((_, i) => i % 6 === 0) };
    const said = faults(thin).join();
    expect(said).toMatch(/upper area 1\d\.\d/);
    expect(said).toMatch(/upper cover [0-6]\.\d/);
    // Stacked: the thinned crown drawn six times over itself has the full tree's area again, and still shows the sky.
    const stacked = { ...thin, foliage: Array.from({ length: 6 }, () => thin.foliage).flat() };
    expect(upperArea(stacked)).toBeGreaterThan(DECEMBER_UPPER_AREA);
    expect(upperCover(stacked)).toBeLessThan(UPPER_COVER_FLOOR);
  });
});
