/**
 * Readers over a shipped .glb's JSON chunk, shared by decor-heights, props-contract and
 * wetland_p3_art. A plain module on purpose: it registers no tests, so importing it runs none
 * (GH-2411; `no-test-imports.test.ts` refuses an import of a test file).
 */
import { readFileSync } from 'node:fs';

export interface GlbAccessor {
  count: number;
  min?: number[];
  max?: number[];
  bufferView?: number;
  byteOffset?: number;
}
export interface GlbJson {
  meshes: { primitives: { attributes: Record<string, number>; indices?: number }[] }[];
  accessors: GlbAccessor[];
}
/** The JSON chunk of a .glb: 12-byte header, then chunk 0 is JSON. */
export function glbJson(path: string): GlbJson {
  const b = readFileSync(path);
  const len = b.readUInt32LE(12);
  return JSON.parse(b.subarray(20, 20 + len).toString('utf8')) as GlbJson;
}
export function glbHeight(j: GlbJson): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const m of j.meshes) for (const p of m.primitives) {
    const a = j.accessors[p.attributes.POSITION];
    if (!a.min || !a.max) throw new Error('POSITION accessor without min/max');
    lo = Math.min(lo, a.min[1]);
    hi = Math.max(hi, a.max[1]);
  }
  return hi - lo;
}
export function glbTris(j: GlbJson): number {
  let n = 0;
  for (const m of j.meshes) for (const p of m.primitives) {
    n += (p.indices !== undefined ? j.accessors[p.indices].count : j.accessors[p.attributes.POSITION].count) / 3;
  }
  return n;
}

/** The POSITION box over every primitive, from the accessors' own min and max (glTF requires them for POSITION). */
export function glbBounds(path: string): { min: number[]; max: number[] } {
  const j = glbJson(path);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const m of j.meshes) for (const p of m.primitives) {
    const a = j.accessors[p.attributes.POSITION];
    if (!a.min || !a.max) throw new Error('POSITION accessor without min/max');
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], a.min[k]);
      max[k] = Math.max(max[k], a.max[k]);
    }
  }
  return { min, max };
}
/** The TEXCOORD_0 box over every primitive, read from the binary chunk of an UNCOMPRESSED .glb with float UVs. */
export function glbUvBounds(path: string): { min: number[]; max: number[] } {
  const b = readFileSync(path);
  const j = glbJson(path) as GlbJson & { bufferViews: { byteOffset?: number; byteStride?: number }[] };
  const bin = b.subarray(20 + b.readUInt32LE(12) + 8);
  const min = [Infinity, Infinity];
  const max = [-Infinity, -Infinity];
  for (const m of j.meshes) for (const p of m.primitives) {
    const i = p.attributes.TEXCOORD_0;
    if (i === undefined) throw new Error(`${path}: a primitive has no TEXCOORD_0`);
    const a = j.accessors[i] as GlbAccessor & { componentType?: number };
    if (a.componentType !== 5126 || a.bufferView === undefined) throw new Error(`${path}: UVs are not plain floats`);
    const view = j.bufferViews[a.bufferView];
    const stride = view.byteStride ?? 8;
    const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    for (let v = 0; v < a.count; v++) {
      for (let k = 0; k < 2; k++) {
        const x = bin.readFloatLE(start + v * stride + k * 4);
        min[k] = Math.min(min[k], x);
        max[k] = Math.max(max[k], x);
      }
    }
  }
  return { min, max };
}
