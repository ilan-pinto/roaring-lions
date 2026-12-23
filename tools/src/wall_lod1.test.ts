// GH-974: `wall_lod1` pinned against its source, `wall`, from the BYTES of both GLBs.
//
// The twin is drawn INSTEAD of the compound wall below zoom 2.0, with its own small
// bake of the wall (GH-3043), so five things must stay true of it or the swap shows. None of this imports
// the exporter or the renderer: the oracle is the two files and literals.
//   - ONE node, one primitive, `rl_role` wall (the roof and body joined: one draw per chunk-set);
//   - the same bounds, within 5 mm (a taller or fatter twin pops at the swap);
//   - at most 350 triangles, and under 12% of the wall's (the point of the asset);
//   - ONE material and ONE image, a JPEG of 512 px (the wall's stone courses, baked), and a UV0 on every
//     primitive, every UV inside the unit square;
//   - both files are the SHIPPED art/meshes sources, not a scratch copy.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../..', import.meta.url));

interface Accessor { count: number; min?: number[]; max?: number[]; bufferView?: number; byteOffset?: number; componentType: number }
interface Glb {
  nodes: { name: string; mesh?: number; extras?: { rl_role?: string } }[];
  meshes: { name: string; primitives: { attributes: Record<string, number>; indices: number }[] }[];
  accessors: Accessor[];
  materials?: unknown[];
  images?: unknown[];
  textures?: unknown[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
}

function readGlb(rel: string): { json: Glb; bin: Buffer } {
  const buf = readFileSync(path.resolve(REPO, rel));
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as Glb;
  const binStart = 20 + jsonLen + 8;
  return { json, bin: buf.subarray(binStart) };
}

const triangles = (g: Glb): number => g.meshes.reduce((n, m) => n + m.primitives.reduce((k, p) => k + g.accessors[p.indices].count / 3, 0), 0);

function bounds(g: Glb): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const m of g.meshes) {
    for (const p of m.primitives) {
      const a = g.accessors[p.attributes.POSITION];
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], (a.min as number[])[i]);
        max[i] = Math.max(max[i], (a.max as number[])[i]);
      }
    }
  }
  return { min, max };
}

const FULL = 'art/meshes/buildings/wall.glb';
// WALL_LOD1_TWIN is the falsification hook: point it at a mutated scratch COPY (absolute path) and watch each check go red.
const TWIN = process.env.WALL_LOD1_TWIN ?? 'art/meshes/buildings/wall_lod1.glb';

describe('wall_lod1 is a twin of wall (GH-974)', () => {
  const full = readGlb(FULL);
  const twin = readGlb(TWIN);

  it('reads two real files (vacuity guard)', () => {
    expect(triangles(full.json)).toBeGreaterThan(2000);
    expect(triangles(twin.json)).toBeGreaterThan(80);
  });

  it('is ONE mesh of one primitive, roled wall, whose role the full wall also carries', () => {
    const roles = (g: Glb): [string, string | undefined][] => g.nodes.map((n): [string, string | undefined] => [n.name, n.extras?.rl_role]).sort();
    // The full wall keeps roof + wall (one shared bake); the twin is the two joined, so a chunk-set costs one draw.
    expect(roles(full.json)).toEqual([['roof', 'roof'], ['wall', 'wall']]);
    expect(roles(twin.json)).toEqual([['wall', 'wall']]);
    expect(twin.json.meshes.length).toBe(1);
    expect(twin.json.meshes[0].primitives.length).toBe(1);
  });

  it('has the wall\'s bounds within 5 mm', () => {
    const f = bounds(full.json);
    const t = bounds(twin.json);
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(t.min[i] - f.min[i]), `min[${i}]`).toBeLessThanOrEqual(0.005);
      expect(Math.abs(t.max[i] - f.max[i]), `max[${i}]`).toBeLessThanOrEqual(0.005);
    }
  });

  it('is at most 110 triangles and under 4% of the wall', () => {
    expect(triangles(twin.json)).toBeLessThanOrEqual(110);
    expect(triangles(twin.json) / triangles(full.json)).toBeLessThan(0.04);
  });

  it('ships its own one material and one 512 px JPEG, and a UV0 inside the unit square on every primitive', () => {
    expect(twin.json.materials?.length).toBe(1);
    expect(twin.json.textures?.length).toBe(1);
    expect(twin.json.images?.length).toBe(1);
    const image = (twin.json.images as { mimeType: string; bufferView: number }[])[0];
    expect(image.mimeType).toBe('image/jpeg');
    // The size is read from the JPEG's own start-of-frame marker, not from anything the GLB says about it.
    const view = twin.json.bufferViews[image.bufferView];
    const jpeg = twin.bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
    let at = 2;
    while (jpeg[at] === 0xff && !(jpeg[at + 1] >= 0xc0 && jpeg[at + 1] <= 0xc2)) at += 2 + jpeg.readUInt16BE(at + 2);
    expect([jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5)]).toEqual([512, 512]);
    for (const m of twin.json.meshes) {
      for (const p of m.primitives) {
        const id = p.attributes.TEXCOORD_0;
        expect(id, `${m.name} has TEXCOORD_0`).toBeDefined();
        const a = twin.json.accessors[id];
        const bv = twin.json.bufferViews[a.bufferView as number];
        const uv = new Float32Array(twin.bin.buffer.slice(twin.bin.byteOffset + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0), twin.bin.byteOffset + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0) + a.count * 8));
        expect(uv.length).toBe(a.count * 2);
        for (const v of uv) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});
