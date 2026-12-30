/**
 * The rain maps' trees as shipped (GH-3059): the approved sheet's numbers, read from the GLB's own triangles.
 *
 * Every number below is a literal from the sheet (PR 880, section 2), never an import from the fitting tool. Each check is
 * also run on a spoiled copy of the same tree and must refuse it.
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
interface Sheet {
  height: number;
  width: number;
  bole: number;
  tris: number;
  /** The sheet leans this one 5 to 8 degrees. */
  lean?: true;
}

const SHEET: Record<string, Sheet> = {
  oak_0: { height: 5.0, width: 4.5, bole: 2.2, tris: 2500 },
  oak_1: { height: 4.2, width: 3.9, bole: 1.4, tris: 2500 },
  oak_2: { height: 3.4, width: 3.3, bole: 1.6, tris: 2500 },
  willow_0: { height: 4.6, width: 2.4, bole: 1.2, tris: 2500 },
  willow_1: { height: 3.8, width: 2.0, bole: 1.2, tris: 2500, lean: true },
  willow_2: { height: 3.0, width: 1.7, bole: 1.2, tris: 2500, lean: true },
  shrub_0: { height: 1.0, width: 1.6, bole: 0, tris: 600 },
  shrub_1: { height: 0.9, width: 1.4, bole: 0, tris: 600 },
  shrub_2: { height: 0.8, width: 1.2, bole: 0, tris: 600 },
};

interface Gltf {
  nodes: { mesh?: number; extras?: { rl_role?: string } }[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number; material?: number }[] }[];
  accessors: { count: number; componentType: number; bufferView: number; byteOffset?: number }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
  materials?: unknown[];
  images?: unknown[];
}

function readTree(name: string): Tree {
  const b = readFileSync(join(__dirname, `../../art/meshes/decor/${name}.glb`));
  const len = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + len).toString('utf8')) as Gltf;
  const bin = b.subarray(20 + len + 8);
  const tree: Tree = { trunk: [], foliage: [], extras: [] };
  if (j.materials?.length) tree.extras.push('materials');
  if (j.images?.length) tree.extras.push('images');
  for (const n of j.nodes) {
    if (n.mesh === undefined) continue;
    const role = n.extras?.rl_role;
    if (role !== 'trunk' && role !== 'foliage') throw new Error(`${name}: a mesh with role ${String(role)}`);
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

const axis = (tris: Tri[], k: 0 | 1 | 2): number[] => tris.flatMap((t) => t.map((v) => v[k])).sort((a, b) => a - b);
const span = (s: number[]): number => s[s.length - 1] - s[0];
const p1p99 = (s: number[]): number => s[Math.round(0.99 * (s.length - 1))] - s[Math.round(0.01 * (s.length - 1))];

/** Everything the sheet asks of one tree's shape; empty when it holds. */
function faults(tree: Tree, want: Sheet, family: string): string[] {
  const out = [...tree.extras];
  const all = [...tree.trunk, ...tree.foliage];
  const [x, y, z] = [axis(tree.foliage, 0), axis(tree.foliage, 1), axis(tree.foliage, 2)];
  if (tree.trunk.length === 0 || tree.foliage.length === 0) out.push('a role is missing');
  if (all.length > want.tris) out.push(`${all.length} triangles`);
  if (Math.abs(y[y.length - 1] - want.height) > 0.02) out.push(`height ${y[y.length - 1].toFixed(2)}`);
  if (Math.abs(axis(all, 1)[0]) > 0.02) out.push(`foot at ${axis(all, 1)[0].toFixed(2)}`);
  const wide = Math.max(span(x), span(z));
  if (Math.abs(wide - want.width) > 0.02) out.push(`width ${wide.toFixed(2)}`);
  if (y[0] < want.bole - 0.02) out.push(`leaves from ${y[0].toFixed(2)}`);
  const round = p1p99(x) / p1p99(z);
  if (round > 1.25 || round < 0.8) out.push(`plan ${round.toFixed(2)}`);
  if (family === 'oak' && Math.min(span(x), span(z)) / y[y.length - 1] < 0.85) out.push('not broad');
  if (family === 'willow' && wide / y[y.length - 1] > 0.65) out.push('not narrow');
  const foot = tree.trunk.flat().filter((v) => v[1] < 0.3);
  const mid = [0, 2].map((k) => foot.reduce((s, v) => s + v[k], 0) / Math.max(1, foot.length));
  if (Math.hypot(...mid) > 0.12) out.push('off its foot');
  if (want.lean) {
    const mean = (k: 0 | 1 | 2): number => tree.foliage.flat().reduce((s, v) => s + v[k], 0) / (3 * tree.foliage.length);
    const lean = (Math.atan2(Math.hypot(mean(0) - mid[0], mean(2) - mid[1]), mean(1)) * 180) / Math.PI;
    if (lean < 5 || lean > 8) out.push(`leans ${lean.toFixed(1)}`);
  }
  return out;
}

const scaled = (t: Tree, k: Vec, only?: 'foliage'): Tree => {
  const f = (a: Tri[]): Tri[] => a.map((q) => q.map((v) => [v[0] * k[0], v[1] * k[1], v[2] * k[2]] as Vec) as Tri);
  return { ...t, trunk: only ? t.trunk : f(t.trunk), foliage: f(t.foliage) };
};
const lowered = (t: Tree, by: number): Tree => ({
  ...t,
  foliage: t.foliage.map((q) => q.map((v) => [v[0], v[1] - by, v[2]] as Vec) as Tri),
});

/**
 * How much of a standing man (0.45 m by 1.8 m) a tree leaves in sight, 0 to 1: one ray a pixel at zoom 1 (15.1 px/m), from the
 * game's camera, 30 degrees up. He stands 0.6 m to the side of the bole. The lowest of eight ways round.
 */
function manInSight(tree: Tree, scale: number): number {
  const tris = [...tree.trunk, ...tree.foliage].map((q) => q.map((v) => v.map((c) => c * scale) as Vec) as Tri);
  let worst = 1;
  for (let turn = 0; turn < 8; turn++) {
    const a = (turn * Math.PI) / 4;
    const right: Vec = [-Math.sin(a), 0, Math.cos(a)];
    const toCam: Vec = [Math.cos(a) * Math.cos(Math.PI / 6), 0.5, Math.sin(a) * Math.cos(Math.PI / 6)];
    let seen = 0;
    let n = 0;
    for (let s = -0.2; s <= 0.2; s += 1 / 15.1) {
      for (let h = 0.03; h < 1.8; h += 1 / 13.1) {
        const o: Vec = [right[0] * (0.6 + s), h, right[2] * (0.6 + s)];
        n++;
        if (!tris.some((t) => hits(o, toCam, t))) seen++;
      }
    }
    worst = Math.min(worst, seen / n);
  }
  return worst;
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

describe('the rain maps’ trees keep the approved sheet (GH-3059)', () => {
  it.each(Object.keys(SHEET))('%s: size, bare bole, round plan, triangle cap, two roles and nothing else', (name) => {
    expect(faults(readTree(name), SHEET[name], name.split('_')[0])).toEqual([]);
  });

  it('refuses a flattened, a stretched, a low-hanging, a heavy, a floating, a shifted and a painted tree', () => {
    const oak = readTree('oak_0');
    const f = (t: Tree, w = SHEET.oak_0): string => faults(t, w, 'oak').join();
    expect(f(scaled(oak, [1, 1, 0.5]))).toMatch(/plan/);
    expect(f(scaled(oak, [1, 1.1, 1]))).toMatch(/height 5\.50/);
    expect(f(scaled(oak, [0.9, 1, 0.9], 'foliage'))).toMatch(/width/);
    expect(f(scaled(oak, [0.6, 1, 0.6]), { ...SHEET.oak_0, width: 2.7 })).toBe('not broad');
    expect(f(lowered(oak, 1.2))).toMatch(/leaves from 1\.00/);
    expect(f({ ...oak, foliage: [...oak.foliage, ...oak.foliage.slice(0, 5)] })).toBe('2501 triangles');
    expect(f({ ...oak, trunk: oak.trunk.map((q) => q.map((v) => [v[0] + 0.5, v[1] + 0.1, v[2]] as Vec) as Tri) })).toMatch(/foot at 0\.10.*off its foot/);
    expect(f({ ...oak, trunk: [] })).toMatch(/a role is missing/);
    expect(f({ ...oak, extras: ['materials'] })).toBe('materials');
  });

  it('refuses a willow as broad as an oak, and one that stands upright where the sheet leans it', () => {
    const oak = readTree('oak_0');
    expect(faults(scaled(oak, [0.6, 0.92, 0.6]), { ...SHEET.willow_0, width: 2.7 }, 'willow')).toEqual([]);
    expect(faults(oak, SHEET.oak_0, 'willow')).toEqual(['not narrow']);
    expect(faults(readTree('willow_0'), { ...SHEET.willow_0, lean: true }, 'willow').join()).toMatch(/^leans [0-4]\.\d$/);
  });

  it('leaves at least half of a standing man in sight under the lone oak at its largest', () => {
    const oak = readTree('oak_0');
    const seen = manInSight(oak, 1.15);
    console.info(`oak_0 at 1.15: ${(seen * 100).toFixed(0)}% of a standing man in sight at worst`);
    expect(seen).toBeGreaterThanOrEqual(0.5);
    // The sheet's own failing input: the bole cut to 1.0 m.
    expect(manInSight(lowered(oak, 1.2), 1.15)).toBeLessThan(0.5);
  });
});
