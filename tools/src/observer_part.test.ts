// GH-2803, the kit's own gate: the Observer Team's binoculars, neck strap, radio set and whip as
// `tools/units/observer_kit_part.py` writes them. Every size is a literal from the plan
// (docs/superpowers/plans/2026-12-23-observer-team-plan.md section 5.1), never read from the builder. Metres, +X
// forward, +Y up, +Z anatomical right. The binoculars are in their own frame (the origin between the eyepieces); the
// strap and everything on the radio man's back are in their man's frame (the origin on the ground under him).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readAccessor, readGlb, type GlbFile } from './mesh_gait';

const at = (name: string): string => fileURLToPath(new URL(`../../art/parts/observer_team/${name}`, import.meta.url));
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

const binos = (): Map<string, PartMesh> => meshes(readGlb(at('binoculars.glb')));
const radio = (): Map<string, PartMesh> => meshes(readGlb(at('radio.glb')));
const part = (from: Map<string, PartMesh>, name: string): PartMesh => {
  const m = from.get(name);
  expect(m, name).toBeDefined();
  return m as PartMesh;
};

function extent(m: PartMesh): { min: V3; max: V3; size: V3 } {
  const min = [0, 1, 2].map((a) => Math.min(...m.points.map((p) => p[a]))) as V3;
  const max = [0, 1, 2].map((a) => Math.max(...m.points.map((p) => p[a]))) as V3;
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}
const near = (got: number, want: number, tol: number, what: string): void => {
  expect(Math.abs(got - want), `${what}: ${got.toFixed(4)} against ${want}`).toBeLessThanOrEqual(tol);
};

describe('the kit holds its pieces inside the plan triangles', () => {
  it('each piece on its role', () => {
    expect([...binos().keys()].sort()).toEqual(['binos__charge', 'strap__charge']);
    expect([...radio().keys()].sort()).toEqual(['fittings__metal', 'handset__charge', 'harness__charge', 'set__charge', 'whip__charge']);
  });

  it('binoculars 48, strap 40, set 250, harness and handset 150, fittings 40, whip 80', () => {
    const tris = (from: Map<string, PartMesh>, ...names: string[]): number => names.reduce((n, name) => n + part(from, name).tris, 0);
    for (const [what, got, budget] of [
      ['binoculars', tris(binos(), 'binos__charge'), 48],
      ['neck strap', tris(binos(), 'strap__charge'), 40],
      ['set', tris(radio(), 'set__charge'), 250],
      ['harness and handset', tris(radio(), 'harness__charge', 'handset__charge'), 150],
      ['fittings', tris(radio(), 'fittings__metal'), 40],
      ['whip', tris(radio(), 'whip__charge'), 80],
    ] as const) {
      expect(got, what).toBeLessThanOrEqual(budget);
      expect(got, what).toBeGreaterThan(budget * 0.4);
    }
  });
});

describe('the binoculars', () => {
  it('are 0.18 long, 0.19 wide and 0.07 deep, from the eyepieces at the origin to the objectives', () => {
    const e = extent(part(binos(), 'binos__charge'));
    near(e.size[0], 0.18, 0.005, 'long');
    near(e.size[2], 0.19, 0.005, 'wide');
    near(e.size[1], 0.07, 0.005, 'deep');
    near(e.min[0], 0, 0.001, 'the eyepiece plane');
    near((e.min[2] + e.max[2]) / 2, 0, 0.001, 'symmetric');
  });

  it('have two barrels, each wider at the objective than at the eyepiece, with a gap the bridge spans', () => {
    const m = part(binos(), 'binos__charge');
    for (const side of [-1, 1]) {
      const barrel = m.points.filter((p) => p[2] * side > 0.02);
      const across = (x: number): number => {
        const ring = barrel.filter((p) => Math.abs(p[0] - x) < 0.002).map((p) => p[2]);
        return Math.max(...ring) - Math.min(...ring);
      };
      near(across(0.18), 0.062, 0.003, `objective ${side}`);
      expect(across(0), `eyepiece ${side}`).toBeGreaterThan(0.03);
      expect(across(0), `eyepiece ${side}`).toBeLessThan(0.05);
    }
  });
});

describe('the radio set on his back', () => {
  it('is 180 mm deep, 410 tall and 305 wide', () => {
    const e = extent(part(radio(), 'set__charge'));
    near(e.size[0], 0.18, 0.005, 'deep');
    near(e.size[1], 0.41, 0.005, 'tall');
    near(e.size[2], 0.305, 0.005, 'wide');
  });

  // his back's surface runs from x -0.15 to -0.197 between 1.0 and 1.43 up (measured on the B3 figure)
  it('rides high behind his back, clear of it, its top at the nape', () => {
    const e = extent(part(radio(), 'set__charge'));
    expect(e.max[0], 'behind the deepest point of his back').toBeLessThanOrEqual(-0.2);
    expect(e.max[0], 'and against it').toBeGreaterThan(-0.215);
    near(e.max[1], 1.47, 0.02, 'top');
  });

  it('has its straps over both shoulders, from the set to the chest', () => {
    const m = part(radio(), 'harness__charge');
    for (const side of [-1, 1]) {
      const strap = m.points.filter((p) => p[2] * side > 0.04);
      expect(Math.max(...strap.map((p) => p[0])), `chest ${side}`).toBeGreaterThan(0.11);
      expect(Math.min(...strap.map((p) => p[0])), `set ${side}`).toBeLessThan(-0.19);
      expect(Math.max(...strap.map((p) => p[1])), `shoulder ${side}`).toBeGreaterThan(1.42);
    }
  });
});

describe('the whip', () => {
  const rod = (): { pts: V3[]; socket: V3; along: (p: V3) => number; off: (p: V3) => number; dir: V3 } => {
    const pts = part(radio(), 'whip__charge').points;
    const lean = (8 * Math.PI) / 180;
    const dir: V3 = [-Math.sin(lean), Math.cos(lean), 0];
    const low = Math.min(...pts.map((p) => p[1]));
    const foot = pts.filter((p) => p[1] < low + 0.01);
    const socket = [0, 1, 2].map((a) => (Math.min(...foot.map((p) => p[a])) + Math.max(...foot.map((p) => p[a]))) / 2) as V3;
    const along = (p: V3): number => (p[0] - socket[0]) * dir[0] + (p[1] - socket[1]) * dir[1] + (p[2] - socket[2]) * dir[2];
    const off = (p: V3): number => {
      const t = along(p);
      return Math.hypot(p[0] - socket[0] - t * dir[0], p[1] - socket[1] - t * dir[1], p[2] - socket[2] - t * dir[2]);
    };
    return { pts, socket, along, off, dir };
  };

  it('is 1.20 m from its socket, leaning 8 degrees back', () => {
    const { pts, along, off } = rod();
    const tip = Math.max(...pts.map(along));
    near(tip, 1.2, 0.01, 'length');
    // every point of the top half lies close to the leaning axis: an upright or forward-leaning rod does not
    for (const p of pts.filter((q) => along(q) > 0.6)) expect(off(p), 'off the leaning axis').toBeLessThan(0.012);
  });

  it('is 16 mm thick above its 60 mm flexible base, and 8 mm at the tip', () => {
    const { pts, along, off } = rod();
    const ring = (t: number): number => Math.max(...pts.filter((p) => Math.abs(along(p) - t) < 0.004).map(off)) * 2;
    near(ring(0.06), 0.028, 0.002, 'the flexible base, seen at its top');
    near(ring(1.2), 0.008, 0.001, 'tip');
    // the shaft's own foot ring sits inside the base's top ring
    const foot = pts.filter((p) => Math.abs(along(p) - 0.06) < 0.004 && off(p) < 0.011);
    near(Math.max(...foot.map(off)) * 2, 0.016, 0.001, 'shaft at its foot');
  });

  it('stands on the set at its top right corner', () => {
    const { socket } = rod();
    const set = extent(part(radio(), 'set__charge'));
    expect(socket[2], 'right of the middle').toBeGreaterThan(0.09);
    expect(socket[0], 'over the set, front to back').toBeGreaterThan(set.min[0]);
    expect(socket[0], 'over the set, front to back').toBeLessThan(set.max[0]);
    near(socket[1], set.max[1], 0.02, 'on top');
  });
});

describe('the kit shares one tile, and points.json matches its bytes', () => {
  it('embeds art/parts/observer_team/kit.jpg in both files, byte for byte, with every UV inside it', () => {
    const tile = readFileSync(at('kit.jpg'));
    for (const file of ['binoculars.glb', 'radio.glb']) {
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

  it('records the eyepieces, each barrel, the strap end, the set back plane, the socket and the tip', () => {
    const p = JSON.parse(readFileSync(at('points.json'), 'utf8')) as {
      binoculars: { eyepieces: V3[]; barrels: { from: V3; to: V3; points: V3[] }[] };
      strap: { collar: V3 };
      radio: { backPlaneX: number; socket: V3; tip: V3 };
    };
    expect(p.binoculars.barrels.length).toBe(2);
    const glass = part(binos(), 'binos__charge').points;
    for (const barrel of p.binoculars.barrels) {
      // the approved barrel has six sides: twelve corners (the plan's "over 20 vertices" counts them as exported, split by face: G8)
      expect(barrel.points.length, 'corners of a barrel').toBe(12);
      for (const q of barrel.points) expect(Math.min(...glass.map((g) => Math.hypot(g[0] - q[0], g[1] - q[1], g[2] - q[2]))), 'on the part').toBeLessThan(1e-4);
    }
    for (const e of p.binoculars.eyepieces) near(e[0], 0, 0.001, 'an eyepiece');
    near(p.radio.backPlaneX, extent(part(radio(), 'set__charge')).max[0], 0.001, 'the plane against his back');
    near(Math.hypot(p.radio.tip[0] - p.radio.socket[0], p.radio.tip[1] - p.radio.socket[1], p.radio.tip[2] - p.radio.socket[2]), 1.2, 0.01, 'whip');
    expect(p.strap.collar[1], 'at the collar').toBeGreaterThan(1.38);
  });
});
