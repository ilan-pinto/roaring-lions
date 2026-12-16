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
