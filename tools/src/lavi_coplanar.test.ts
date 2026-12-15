/**
 * GH-2281: the Lavi line must not draw one surface twice.
 *
 * Two faces in one plane that overlap draw at one depth, and float rounding picks the face per pixel. The instanced hull
 * (matrix applied on the GPU) and its clone (matrix composed on the CPU) round differently, so they picked differently: a
 * dark spot on the vehicle scenario (PR 2142's Metal reading). The shipped Lavi drew about 7.6 m^2 twice:
 *   - between its parts, because `tools/vehicles/export_meshy_tank.py` cut one welded Meshy mesh and `_fill_holes` capped
 *     BOTH sides of every cut with the same triangles (hull/rubber 209 pairs, hull/turret 40, hull/barrel 14,
 *     turret/barrel 17);
 *   - inside `hull_hull` (107 pairs) and `hull_rubber` (21): caps laid over folds of the skirt and deck, and Meshy's own
 *     stacked layers.
 * The exporter now keeps one cap at a static seam, sinks and insets both lids at the turret ring (the one seam that turns),
 * and drops every triangle its own plane-mates wholly cover. What is left is PARTIAL overlap between Meshy source faces
 * (mostly the deck under the engine plate at 0.52 m, hidden from the 30 degree camera), pinned below as a RATCHET: the
 * counts may only fall, and a change that lowers one lowers its ceiling in the same commit. `mbt_lavi_camo` and
 * `officer_armour` carry the same hull because both are cut from the shipped `mbt_lavi.glb`.
 *
 * The oracle is independent of the exporter: its own reader, its own polygon clip, and literal thresholds (it imports
 * nothing from the code under test). It reads the GLBs under `art/meshes/vehicles/`, in the shipped 1.18x frame, and puts
 * each live mesh in the vehicle's frame through its node chain (the WRECK_ twin is not read).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

/** The three vehicles that carry the Lavi's hull. */
const IDS = ['mbt_lavi', 'mbt_lavi_camo', 'officer_armour'] as const;
/** The four live meshes the Lavi line draws. */
const MESHES = ['hull_hull', 'hull_rubber', 'turret_hull', 'turret_metal'] as const;
/**
 * Overlapping coplanar pairs per live mesh and per pair of meshes, the same for all three vehicles. The shipped Lavi
 * before GH-2281 read hull_hull 107, hull_rubber 21, hull_hull x hull_rubber 209, hull_hull x turret_hull 40,
 * hull_hull x turret_metal 14, turret_hull x turret_metal 17. These are what is left (see the header); none may rise.
 * The hull/turret seam, the one that turns, reads 0 and must stay 0.
 */
const RATCHET: Record<string, number> = {
  hull_hull: 32,
  'hull_hull x hull_rubber': 2,
  'hull_hull x turret_hull': 0,
  'hull_hull x turret_metal': 4,
  hull_rubber: 7,
  'hull_rubber x turret_hull': 0,
  'hull_rubber x turret_metal': 0,
  turret_hull: 0,
  'turret_hull x turret_metal': 2,
  turret_metal: 0,
};
/**
 * Per vehicle, where it differs from `RATCHET`: `officer_armour`'s own command parts (`export_officer_armour.py`'s cupola,
 * mast and whips, merged into `turret_metal`) overlap in 34 pairs, 0.0115 m^2. Not the Lavi's hull, and the same before
 * and after GH-2281; pinned so they cannot grow.
 */
const RATCHET_BY_ID: Partial<Record<(typeof IDS)[number], Record<string, number>>> = { officer_armour: { turret_metal: 34 } };
/** |cos| between two face normals above which they are one plane's. */
const PARALLEL_COS = 0.9999;
/** Off-plane distance, metres, that still counts as one plane (0.1 mm). */
const PLANE_DIST = 1e-4;
/** Overlap, m^2, above which two faces draw the same surface twice (1 mm^2; below is float32 rounding of a cut). */
const MIN_OVERLAP = 1e-6;

type V3 = [number, number, number];
type M4 = number[]; // column-major, as glTF writes it
type V2 = [number, number];
interface Tri { p: [V3, V3, V3]; n: V3; lo: V3; hi: V3 }

interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
  translation?: V3;
  rotation?: [number, number, number, number];
  scale?: V3;
  matrix?: M4;
}

interface Gltf {
  nodes: GltfNode[];
  meshes: { name: string; primitives: { attributes: Record<string, number>; indices: number }[] }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
}

function nodeMatrix(n: GltfNode): M4 {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

const mul = (a: M4, b: M4): M4 =>
  Array.from({ length: 16 }, (_, i) => {
    const c = Math.floor(i / 4);
    const r = i % 4;
    return a[r] * b[4 * c] + a[4 + r] * b[4 * c + 1] + a[8 + r] * b[4 * c + 2] + a[12 + r] * b[4 * c + 3];
  });

const apply = (m: M4, p: V3): V3 => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];

/** Each live mesh's triangles, in the vehicle's frame (its node chain applied; nodes named WRECK_* are skipped). */
function readTriangles(file: string): Map<string, Tri[]> {
  const b = readFileSync(file);
  const jsonLength = b.readUInt32LE(12);
  const json = JSON.parse(b.subarray(20, 20 + jsonLength).toString('utf8')) as Gltf;
  const bin = 20 + jsonLength + 8;
  const read = (index: number): number[] => {
    const a = json.accessors[index];
    const view = json.bufferViews[a.bufferView];
    const n = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 } as Record<string, number>)[a.type];
    const size = a.componentType === 5123 ? 2 : a.componentType === 5121 ? 1 : 4;
    const stride = view.byteStride ?? n * size;
    const start = bin + (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out: number[] = [];
    for (let e = 0; e < a.count; e++) {
      for (let c = 0; c < n; c++) {
        const o = start + e * stride + c * size;
        if (a.componentType === 5126) out.push(b.readFloatLE(o));
        else if (a.componentType === 5125) out.push(b.readUInt32LE(o));
        else if (a.componentType === 5123) out.push(b.readUInt16LE(o));
        else if (a.componentType === 5121) out.push(b.readUInt8(o));
        else throw new Error(`${file}: component type ${a.componentType} (a quantised or compressed GLB is not this oracle's input)`);
      }
    }
    return out;
  };
  const parent = new Map<number, number>();
  json.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => parent.set(c, i)));
  const world = (i: number): M4 => {
    const p = parent.get(i);
    return p === undefined ? nodeMatrix(json.nodes[i]) : mul(world(p), nodeMatrix(json.nodes[i]));
  };
  const out = new Map<string, Tri[]>();
  for (const [mi, mesh] of json.meshes.entries()) {
    const owners = json.nodes.flatMap((n, i) => (n.mesh === mi && !(n.name ?? '').startsWith('WRECK') ? [i] : []));
    if (owners.length !== 1) continue; // a wreck-only mesh, or one drawn twice: not a live part
    const m = world(owners[0]);
    const tris: Tri[] = [];
    for (const prim of mesh.primitives) {
      const pos = read(prim.attributes.POSITION);
      const idx = read(prim.indices);
      for (let k = 0; k < idx.length; k += 3) {
        const p = [0, 1, 2].map((q) => {
          const v = idx[k + q];
          return apply(m, [pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]]);
        }) as [V3, V3, V3];
        const n = cross(sub(p[1], p[0]), sub(p[2], p[0]));
        const len = Math.hypot(...n);
        if (len === 0) continue;
        tris.push({
          p,
          n: [n[0] / len, n[1] / len, n[2] / len],
          lo: [0, 1, 2].map((a) => Math.min(p[0][a], p[1][a], p[2][a]) - PLANE_DIST) as V3,
          hi: [0, 1, 2].map((a) => Math.max(p[0][a], p[1][a], p[2][a]) + PLANE_DIST) as V3,
        });
      }
    }
    out.set(mesh.name, tris);
  }
  return out;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function area2(poly: V2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

const ccw = (poly: V2[]): V2[] => (area2(poly) >= 0 ? poly : [...poly].reverse());

/** Sutherland-Hodgman: convex `subject` inside convex counter-clockwise `clipper`. */
function clip(subject: V2[], clipper: V2[]): V2[] {
  let out = subject;
  for (let i = 0; i < clipper.length && out.length; i++) {
    const a = clipper[i];
    const b = clipper[(i + 1) % clipper.length];
    const input = out;
    out = [];
    const side = input.map((p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
    for (let k = 0; k < input.length; k++) {
      const p = input[k];
      const q = input[(k + 1) % input.length];
      const sp = side[k];
      const sq = side[(k + 1) % input.length];
      if (sp >= 0) out.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
    }
  }
  return out;
}

/** Every pair of faces in one plane that overlap by more than `MIN_OVERLAP`, with the overlap in m^2. With `others`,
 * the pairs between the two sets (a in `tris`, b in `others`); without it, the pairs inside `tris`. */
export function coplanarOverlaps(tris: readonly Tri[], others?: readonly Tri[]): { a: number; b: number; area: number }[] {
  const all = others ? [...tris, ...others] : tris;
  const split = others ? tris.length : -1;
  const order = all.map((_, i) => i).sort((i, j) => all[i].lo[0] - all[j].lo[0]);
  const hits: { a: number; b: number; area: number }[] = [];
  for (let s = 0; s < order.length; s++) {
    const A = all[order[s]];
    const ax = sub(A.p[1], A.p[0]);
    const al = Math.hypot(...ax);
    const X: V3 = [ax[0] / al, ax[1] / al, ax[2] / al];
    const Y = cross(A.n, X);
    const flat = (q: V3): V2 => {
      const d = sub(q, A.p[0]);
      return [dot(d, X), dot(d, Y)];
    };
    const fa = ccw(A.p.map(flat));
    for (let t = s + 1; t < order.length; t++) {
      const B = all[order[t]];
      if (B.lo[0] > A.hi[0]) break;
      if (split >= 0 && order[s] < split === order[t] < split) continue; // both from one set
      if (B.hi[0] < A.lo[0] || B.lo[1] > A.hi[1] || B.hi[1] < A.lo[1] || B.lo[2] > A.hi[2] || B.hi[2] < A.lo[2]) continue;
      if (Math.abs(dot(A.n, B.n)) < PARALLEL_COS) continue;
      if (B.p.some((q) => Math.abs(dot(sub(q, A.p[0]), A.n)) > PLANE_DIST)) continue;
      const area = Math.abs(area2(clip(fa, ccw(B.p.map(flat)))));
      if (area > MIN_OVERLAP) hits.push({ a: order[s], b: order[t], area });
    }
  }
  return hits;
}

describe('GH-2281: the Lavi line draws no surface twice beyond its ratchet', () => {
  it('the oracle sees an overlap: two triangles half on top of each other, back to back', () => {
    const tri = (p: [V3, V3, V3]): Tri => {
      const n = cross(sub(p[1], p[0]), sub(p[2], p[0]));
      const l = Math.hypot(...n);
      return { p, n: [n[0] / l, n[1] / l, n[2] / l], lo: [-1, -1, -1], hi: [2, 2, 2] };
    };
    const a = tri([[0, 0, 0], [1, 0, 0], [0, 1, 0]]);
    const b = tri([[0.5, 0, 0], [0.5, 1, 0], [1.5, 0, 0]]); // wound the other way: back to back
    const beside = tri([[1, 0, 0], [1, 1, 0], [0, 1, 0]]); // shares an edge with `a`, no overlap
    const lifted = tri([[0, 0, 0.01], [1, 0, 0.01], [0, 1, 0.01]]); // 1 cm above `a`: not one plane
    expect(coplanarOverlaps([a, b]).map((h) => +h.area.toFixed(4))).toEqual([0.125]);
    expect(coplanarOverlaps([a, beside])).toEqual([]);
    expect(coplanarOverlaps([a, lifted])).toEqual([]);
  });

  it('the oracle tells the two sets apart: a pair inside one set is not a pair between sets', () => {
    const tri = (p: [V3, V3, V3]): Tri => {
      const n = cross(sub(p[1], p[0]), sub(p[2], p[0]));
      const l = Math.hypot(...n);
      return { p, n: [n[0] / l, n[1] / l, n[2] / l], lo: [-1, -1, -1], hi: [2, 2, 2] };
    };
    const a = tri([[0, 0, 0], [1, 0, 0], [0, 1, 0]]);
    const b = tri([[0, 0, 0], [0, 1, 0], [1, 0, 0]]); // `a` reversed: one surface, drawn twice
    expect(coplanarOverlaps([a], [b])).toHaveLength(1);
    expect(coplanarOverlaps([a, b], [])).toEqual([]);
  });

  for (const id of IDS) {
    it(`${id}: the doubled surface stays at its ratchet, inside each part and between parts`, () => {
      const meshes = readTriangles(`${REPO}art/meshes/vehicles/${id}.glb`);
      const tris = (name: string): Tri[] => {
        const t = meshes.get(name);
        expect(t, `${id}: no live mesh ${name}`).toBeDefined();
        return t ?? [];
      };
      const found: Record<string, number> = {};
      for (const [i, name] of MESHES.entries()) {
        found[name] = coplanarOverlaps(tris(name)).length;
        for (const other of MESHES.slice(i + 1)) found[`${name} x ${other}`] = coplanarOverlaps(tris(name), tris(other)).length;
      }
      expect(found).toEqual({ ...RATCHET, ...RATCHET_BY_ID[id] });
    });
  }
});
