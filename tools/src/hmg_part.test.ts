// GH-2802 gate G14, the part's half: the Heavy MG Team's gun, tripod and box as `tools/units/hmg_part.py` writes them.
// Every size is a literal from the plan (docs/superpowers/plans/2026-12-23-hmg-team-plan.md sections 4 and 5), never
// read from the builder. Metres, +X the muzzle, +Y up, +Z the gun's right.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readAccessor, readGlb, type GlbFile } from './mesh_gait';

const at = (name: string): string => fileURLToPath(new URL(`../../art/parts/hmg_team/${name}`, import.meta.url));
type V3 = [number, number, number];

interface PartMesh { readonly points: V3[]; readonly uvs: [number, number][]; readonly tris: number }

/** Every mesh of a part file by node name. A part carries no node transform, so its bytes are its shape. */
function meshes(glb: GlbFile): Map<string, PartMesh> {
  const out = new Map<string, PartMesh>();
  for (const n of glb.json.nodes ?? []) {
    if (n.mesh === undefined) continue;
    expect([n.translation, n.rotation, n.scale, (n as { matrix?: unknown }).matrix], `${n.name} has a transform`).toEqual([undefined, undefined, undefined, undefined]);
    const prims = (glb.json.meshes ?? [])[n.mesh].primitives;
    expect(prims.length, `${n.name} primitives`).toBe(1);
    const pos = readAccessor(glb, prims[0].attributes.POSITION);
    const uv = readAccessor(glb, prims[0].attributes.TEXCOORD_0);
    out.set(n.name ?? '', {
      points: Array.from({ length: pos.count }, (_, i): V3 => [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]),
      uvs: Array.from({ length: uv.count }, (_, i): [number, number] => [uv.data[i * 2], uv.data[i * 2 + 1]]),
      tris: (glb.json.accessors ?? [])[prims[0].indices as number].count / 3,
    });
  }
  return out;
}

function extent(list: readonly PartMesh[]): { min: V3; max: V3; size: V3 } {
  const all = list.flatMap((m) => m.points);
  const min = [0, 1, 2].map((a) => Math.min(...all.map((p) => p[a]))) as V3;
  const max = [0, 1, 2].map((a) => Math.max(...all.map((p) => p[a]))) as V3;
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}
const tris = (list: readonly PartMesh[]): number => list.reduce((n, m) => n + m.tris, 0);
const near = (got: number, want: number, tol: number, what: string): void => {
  expect(Math.abs(got - want), `${what}: ${got.toFixed(4)} against ${want}`).toBeLessThanOrEqual(tol);
};

describe('the gun (art/parts/hmg_team/dshk.glb)', () => {
  const gun = (): Map<string, PartMesh> => meshes(readGlb(at('dshk.glb')));

  it('holds its pieces, each on its role', () => {
    expect([...gun().keys()].sort()).toEqual(['cradle__weapon', 'grip_l__wood', 'grip_r__wood', 'gun__weapon', 'ring__weapon']);
  });

  it('keeps inside the plan triangles, piece by piece', () => {
    const g = gun();
    const of = (...names: string[]): number => tris(names.map((n) => g.get(n) as PartMesh));
    for (const [what, n, budget] of [
      ['cradle', of('cradle__weapon'), 200],
      ['gun with grips', of('gun__weapon', 'grip_l__wood', 'grip_r__wood'), 1100],
      ['ring sight', of('ring__weapon'), 90],
    ] as const) {
      expect(n, what).toBeLessThanOrEqual(budget);
      expect(n, what).toBeGreaterThan(budget * 0.8);
    }
  });

  it('is 1,625 mm from the back of the grips to the muzzle, about the socket at the origin', () => {
    const g = gun();
    const body = extent(['gun__weapon', 'grip_l__wood', 'grip_r__wood'].map((n) => g.get(n) as PartMesh));
    near(body.size[0], 1.625, 0.01, 'length');
    near(body.max[0], 1.1, 0.005, 'muzzle');
    near(body.min[0], -0.525, 0.005, 'rear');
    const cradle = extent([g.get('cradle__weapon') as PartMesh]);
    near(cradle.min[1], 0, 0.001, 'the foot of the pin');
    near(cradle.size[2], 0.2, 0.005, 'yoke width');
  });

  it('has two 0.11 m grips, 0.20 m apart on the bore line', () => {
    const g = gun();
    for (const [name, z] of [['grip_l__wood', -0.1], ['grip_r__wood', 0.1]] as const) {
      const e = extent([g.get(name) as PartMesh]);
      near((e.min[0] + e.max[0]) / 2, -0.5, 0.005, `${name} x`);
      near((e.min[1] + e.max[1]) / 2, 0.195, 0.005, `${name} height`);
      near((e.min[2] + e.max[2]) / 2, z, 0.005, `${name} side`);
      near(e.size[1], 0.11, 0.005, `${name} length`);
      expect((g.get(name) as PartMesh).points.length, `${name} vertices`).toBeGreaterThan(20);
    }
  });
});

describe('the tripod and the spare box (art/parts/hmg_team/tripod.glb)', () => {
  const parts = (): Map<string, PartMesh> => meshes(readGlb(at('tripod.glb')));

  it('holds the tripod spread and folded, and the box', () => {
    expect([...parts().keys()].sort()).toEqual(['belt__weapon', 'box__charge', 'folded__charge', 'spread__charge']);
  });

  it('keeps inside the plan triangles', () => {
    const p = parts();
    for (const [name, budget] of [['spread__charge', 500], ['folded__charge', 500], ['box__charge', 60], ['belt__weapon', 150]] as const) {
      expect((p.get(name) as PartMesh).tris, name).toBeLessThanOrEqual(budget);
      expect((p.get(name) as PartMesh).tris, name).toBeGreaterThan(budget * 0.8);
    }
    expect((p.get('spread__charge') as PartMesh).tris, 'folding changes no triangle').toBe((p.get('folded__charge') as PartMesh).tris);
  });

  it('stands on three feet on the ground, 0.70 m out, with its socket 1.205 m up (bore 1.40 m)', () => {
    const spread = parts().get('spread__charge') as PartMesh;
    const e = extent([spread]);
    near(e.min[1], 0, 0.002, 'lowest point');
    expect(e.min[1], 'nothing under the ground').toBeGreaterThanOrEqual(-1e-6);
    near(e.max[1], 1.205, 0.005, 'the socket is the top of the tripod');
    const feet = spread.points.filter((p) => p[1] < 0.005);
    for (const bearing of [180, 60, -60]) {
      const r = (bearing * Math.PI) / 180;
      const foot = feet.filter((p) => Math.hypot(p[0] - 0.7 * Math.cos(r), p[2] - 0.7 * Math.sin(r)) < 0.09);
      expect(foot.length, `a foot at ${bearing} degrees`).toBeGreaterThan(0);
    }
  });

  // The manager's ruling of 23 Dec: no box under the receiver; one belt from the feed down into the box on the ground.
  // Literals: the feed is (-0.05, 0.215, -0.07) on the gun, the gun 1.205 up; the box 0.25 behind and 0.55 left.
  it('has a belt from the feed down into the spare box', () => {
    const belt = parts().get('belt__weapon') as PartMesh;
    const from = belt.points.filter((p) => Math.hypot(p[0] + 0.05, p[1] - 1.42, p[2] + 0.07) < 0.08);
    const into = belt.points.filter((p) => Math.abs(p[0] + 0.25) < 0.08 && Math.abs(p[1] - 0.24) < 0.03 && Math.abs(p[2] + 0.55) < 0.06);
    expect(from.length, 'corners at the feed').toBeGreaterThan(3);
    expect(into.length, 'corners in the box mouth').toBeGreaterThan(3);
    const e = extent([belt]);
    expect(e.max[1], 'nothing above the feed').toBeLessThan(1.46);
    expect(e.min[1], 'it stops in the box, not on the ground').toBeGreaterThan(0.2);
    expect(e.max[2], 'the whole belt is left of the bore').toBeLessThan(0);
  });

  // The manager, the same day, on the first belt: it read as cardboard stacked, wide and dead straight. It hangs
  // loose: bowed toward the muzzle of the straight line from the feed to the box, and a narrow strip.
  it('hangs the belt in a curve, a narrow strip', () => {
    const points = (parts().get('belt__weapon') as PartMesh).points;
    const chordX = (y: number): number => -0.25 + (0.2 * (y - 0.24)) / (1.42 - 0.24);
    const low = points.filter((p) => p[1] > 0.7 && p[1] < 1.0);
    expect(low.length, 'corners between 0.7 and 1.0 m').toBeGreaterThan(3);
    expect(low.reduce((sum, p) => sum + p[0] - chordX(p[1]), 0) / low.length, 'bow, m').toBeGreaterThanOrEqual(0.04);
    const feed = points.filter((p) => Math.hypot(p[0] + 0.05, p[1] - 1.42, p[2] + 0.07) < 0.08);
    // all of the strip's end: a belt wide enough puts its outer corners out of reach and would read as narrow
    // distinct places: the GLB repeats a corner for every face that uses it
    const corners = new Set(feed.map((p) => p.map((v) => v.toFixed(3)).join(' ')));
    expect(corners.size, 'corners at the feed').toBeGreaterThanOrEqual(6);
    const xs = feed.map((p) => p[0]);
    expect(Math.max(...xs) - Math.min(...xs), 'width at the feed, m').toBeLessThanOrEqual(0.09);
  });

  it('has a spare box 0.36 x 0.25 x 0.11 m standing on the ground', () => {
    const e = extent([parts().get('box__charge') as PartMesh]);
    near(e.size[0], 0.36, 0.005, 'long');
    near(e.size[1], 0.25, 0.04, 'high with its handle');
    near(e.size[2], 0.11, 0.015, 'wide with its latches');
    near(e.min[1], 0, 0.001, 'on the ground');
  });
});

describe('the parts share one tile, and points.json matches their bytes', () => {
  it('embeds art/parts/hmg_team/dshk.jpg in both files, byte for byte, with every UV inside it', () => {
    const tile = readFileSync(at('dshk.jpg'));
    for (const file of ['dshk.glb', 'tripod.glb']) {
      const glb = readGlb(at(file));
      const images = (glb.json as { images?: { bufferView: number }[] }).images ?? [];
      expect(images.length, `${file} images`).toBe(1);
      const view = (glb.json.bufferViews ?? [])[images[0].bufferView];
      const bytes = Buffer.from(glb.bin.buffer, glb.bin.byteOffset + (view.byteOffset ?? 0), view.byteLength);
      expect(bytes.equals(tile), `${file}: the embedded image is the tile`).toBe(true);
      for (const [name, m] of meshes(glb))
        for (const [u, v] of m.uvs) expect(u >= 0 && u <= 1 && v >= 0 && v <= 1, `${file} ${name} uv ${u},${v}`).toBe(true);
    }
  });

  it('records the plan points, each on the part', () => {
    const p = JSON.parse(readFileSync(at('points.json'), 'utf8')) as { gun: Record<string, V3>; tripod: { socket: V3 } };
    for (const [name, want] of Object.entries({
      socket: [0, 0, 0], trunnion: [0, 0.135, 0], muzzle: [1.1, 0.195, 0], rear: [-0.525, 0.195, 0],
      grip_l: [-0.5, 0.195, -0.1], grip_r: [-0.5, 0.195, 0.1], feed: [-0.05, 0.215, -0.07],
    })) want.forEach((v, i) => near(p.gun[name][i], v, 0.001, `gun ${name}[${i}]`));
    [0, 1.205, 0].forEach((v, i) => near(p.tripod.socket[i], v, 0.001, `tripod socket[${i}]`));
  });
});
