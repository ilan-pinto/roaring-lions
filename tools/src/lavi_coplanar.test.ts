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
 * The exporter now keeps one cap at a static seam; at the turret ring (the one seam that turns) it lifts and insets the
 * turret's floor and lifts the corners of the turret's skin slivers that lie wholly on the ring, and the hull's lid stays
 * put; and it drops every triangle its own plane-mates wholly cover. What is left is PARTIAL overlap between Meshy source faces
 * (mostly the deck under the engine plate at 0.52 m, hidden from the 30 degree camera), PINNED EXACTLY below: a change
 * that moves a count changes its pin in the same commit, and says why. `mbt_lavi_camo` and `officer_armour` carry the
 * same hull because both are cut from the shipped `mbt_lavi.glb`.
 *
 * Three more checks. The turret turns, so the hull/turret pins hold at three more yaws about `turret_pivot`, not only at
 * the export's rest pose. The seam work moves only the turret ring: each live mesh keeps its connected-component count
 * from before GH-2281 (a lid moved on the wrong loop once lifted a rear-roof flap into `turret_metal`). And the Ambush
 * Tank's camouflage net, which `export_lavi_camo.py` ray-casts onto the Lavi's hull and turret, keeps dev's partition and
 * height: sinking the hull's ring lid once lowered it along the gun line by up to 11 cm, under the barrel's top.
 *
 * EXPECTED FIRST FAILURE on a future re-export: the net vertex at the turret's rear rim, (x -2.443, z -0.401) in the
 * vehicle frame, lies on a cell whose turret-over-hull margin is 0.26 mm from `export_lavi_camo.py`'s 5 cm turret-label
 * test (0.26 mm is the smallest |margin| within 3 cm of it, on dev). Any rise of the turret's top there of that order (a
 * 1 mm lift of the whole ring did it) moves that one vertex from `hull_hull` to `turret_hull`: the net count goes red by
 * one (4740 / 1806). That is the guard working, a face that changed mesh, NOT float noise: do not loosen `NET_MATCH` or
 * `NET_SUM_TOL` to clear it. Keep the turret's rim where it is, or re-pin with the reason.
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
 * hull_hull x turret_metal 14, turret_hull x turret_metal 17. These are what is left (see the header), pinned exactly.
 * The hull/turret seam, the one that turns, reads 0 and must stay 0.
 */
const PINNED: Record<string, number> = {
  hull_hull: 31,
  'hull_hull x hull_rubber': 0,
  'hull_hull x turret_hull': 0,
  'hull_hull x turret_metal': 0,
  hull_rubber: 3,
  'hull_rubber x turret_hull': 0,
  'hull_rubber x turret_metal': 0,
  turret_hull: 0,
  'turret_hull x turret_metal': 2,
  turret_metal: 0,
};
/**
 * Per vehicle, where it differs from `PINNED`: `officer_armour`'s own command parts (`export_officer_armour.py`'s cupola,
 * mast and whips, merged into `turret_metal`) overlap in 34 pairs, 0.0115 m^2. Not the Lavi's hull, and the same before
 * and after GH-2281; pinned so they cannot grow.
 */
const PINNED_BY_ID: Partial<Record<(typeof IDS)[number], Record<string, number>>> = { officer_armour: { turret_metal: 34 } };
/**
 * Turret yaws, degrees about `turret_pivot`'s up axis, at which the turret must still tie with no hull face. This guards
 * the FIX at every traverse; it would not have caught dev's own defect, which is a tie at the rest pose (0 degrees) that
 * the exact pins above catch instead (`hull_hull x turret_hull` read 40 on dev).
 */
const TURRET_YAWS = [37, 90, 180] as const;
/** Vertices this close (metres, per axis) are one vertex when counting connected components. */
const WELD = 1e-5;
/**
 * Connected components per live mesh, as dev read them before GH-2281 (`origin/dev` at ab0fb0bfb), with vertices welded
 * at `WELD`. The seam work must not split, merge or move a piece between meshes.
 */
const COMPONENTS: Record<(typeof IDS)[number], Record<string, number>> = {
  mbt_lavi: { hull_hull: 16, hull_rubber: 15, turret_hull: 1, turret_metal: 5 },
  mbt_lavi_camo: { hull_hull: 270, hull_rubber: 15, turret_hull: 113, turret_metal: 5 },
  officer_armour: { hull_hull: 16, hull_rubber: 15, turret_hull: 3, turret_metal: 14 },
};
/**
 * The Ambush Tank's camouflage net: per mesh, the vertices `mbt_lavi_camo` adds over the shipped `mbt_lavi` (net, scrim
 * and tufts; welded at `WELD`, matched at `NET_MATCH`), their count, and the sum of their coordinates in metres in the
 * vehicle frame. A count moving is a face changing mesh (it stops or starts turning with the turret); a sum moving by
 * `NET_SUM_TOL` is the net changing shape (one vertex 1.5 cm lower moves sum y by 0.015).
 *
 * Counts and the x and z sums are dev's (`origin/dev` at ab0fb0bfb) exactly. The y sums are this commit's: against dev,
 * 362 vertices stand higher at all, 347 by over 0.01 mm, 266 by over 0.1 mm and 18 by over 1 mm (at most 2.6 mm); none
 * is lower by over 0.01 mm (6 by float rounding). They sit near the turret's rim, where the lifted turret
 * floor and sliver corners show through the Meshy shell from above and the net's cone dilation spreads them (dev's y sums:
 * hull_hull 8243.88287, turret_hull 4707.67470). The first cut of GH-2281, which sank the hull's lid, read 4710 / 1820
 * vertices and hull_hull y 8166.576, 77 m lower.
 */
const NET: Record<'hull_hull' | 'turret_hull', { count: number; sum: V3 }> = {
  hull_hull: { count: 4741, sum: [-2849.31582, 8244.01543, -137.48723] },
  turret_hull: { count: 1805, sum: [-1595.30835, 4707.70401, -11.35651] },
};
/**
 * The net under the gun: every net vertex inside the plan footprint of the gun (the `turret_metal` triangles wholly
 * forward of `turret_hull`'s front), as dev built it, count and sum of heights. The net drapes over the glacis below the
 * barrel there, and the first cut of GH-2281 dropped it by 1.15 m in sum, one vertex to 2.055 m inside the barrel.
 */
const NET_UNDER_GUN = { count: 64, sumY: 128.76836 };
/** Metres, per axis: a camo vertex this close to a host vertex of the same mesh is the host's, not the net's. */
const NET_MATCH = 2e-4;
/** Metres: the tolerance on each coordinate sum (float32 rounding over a few thousand vertices). */
const NET_SUM_TOL = 1e-3;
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

/** A rotation of `deg` degrees about +Y (glTF's up), as a column-major matrix. */
function yaw(deg: number): M4 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
}

/**
 * Each live mesh's triangles, in the vehicle's frame (its node chain applied; nodes named WRECK_* are skipped). With
 * `turretYaw`, the node `turret_pivot` is turned by that many degrees about its own up axis, as the game turns it.
 */
function readTriangles(file: string, turretYaw = 0): Map<string, Tri[]> {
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
  const pivot = json.nodes.findIndex((n) => n.name === 'turret_pivot');
  if (turretYaw !== 0 && pivot < 0) throw new Error(`${file}: no turret_pivot node to turn`);
  const local = (i: number): M4 => (i === pivot && turretYaw !== 0 ? mul(nodeMatrix(json.nodes[i]), yaw(turretYaw)) : nodeMatrix(json.nodes[i]));
  const world = (i: number): M4 => {
    const p = parent.get(i);
    return p === undefined ? local(i) : mul(world(p), local(i));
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

/** Each distinct vertex of a mesh (welded at `WELD`). */
function vertices(tris: readonly Tri[]): V3[] {
  const seen = new Map<string, V3>();
  for (const t of tris) for (const p of t.p) seen.set(p.map((c) => Math.round(c / WELD)).join(','), p);
  return [...seen.values()];
}

/** The vertices of `camo` that no vertex of `host` sits on, within `NET_MATCH` per axis. */
function addedVertices(camo: readonly Tri[], host: readonly Tri[]): V3[] {
  const cell = (c: number) => Math.floor(c / 1e-3);
  const grid = new Map<string, V3[]>();
  for (const p of vertices(host)) {
    const k = p.map(cell).join(',');
    const list = grid.get(k) ?? [];
    list.push(p);
    grid.set(k, list);
  }
  const onHost = (p: V3): boolean => {
    const [cx, cy, cz] = p.map(cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const q of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? [])
            if (Math.abs(p[0] - q[0]) <= NET_MATCH && Math.abs(p[1] - q[1]) <= NET_MATCH && Math.abs(p[2] - q[2]) <= NET_MATCH)
              return true;
    return false;
  };
  return vertices(camo).filter((p) => !onHost(p));
}

/** The highest point of `tris` straight above or below (x, z) (glTF is Y-up), or -Infinity where none lies. */
function topAt(tris: readonly Tri[], x: number, z: number): number {
  let best = -Infinity;
  for (const { p: [a, b, c] } of tris) {
    const d = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    if (Math.abs(d) < 1e-14) continue;
    const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / d;
    const v = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / d;
    if (u < 0 || v < 0 || u + v > 1) continue;
    best = Math.max(best, a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]));
  }
  return best;
}

/** Connected components of a triangle set, its vertices welded at `WELD`. */
function components(tris: readonly Tri[]): number {
  const id = new Map<string, number>();
  const up: number[] = [];
  const find = (x: number): number => {
    while (up[x] !== x) {
      up[x] = up[up[x]];
      x = up[x];
    }
    return x;
  };
  const vid = (p: V3): number => {
    const k = p.map((c) => Math.round(c / WELD)).join(',');
    let v = id.get(k);
    if (v === undefined) {
      v = up.length;
      up.push(v);
      id.set(k, v);
    }
    return v;
  };
  for (const t of tris) {
    const [a, b, c] = t.p.map(vid);
    up[find(b)] = find(a);
    up[find(c)] = find(a);
  }
  return new Set(up.map((_, i) => find(i))).size;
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

describe('GH-2281: the Lavi line draws no surface twice beyond its pins', () => {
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
    it(`${id}: the doubled surface matches its pins exactly, inside each part and between parts`, () => {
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
      expect(found).toEqual({ ...PINNED, ...PINNED_BY_ID[id] });
    });

    it(`${id}: the turret ties with no hull face at any of ${TURRET_YAWS.join(', ')} degrees of traverse`, () => {
      for (const deg of TURRET_YAWS) {
        const meshes = readTriangles(`${REPO}art/meshes/vehicles/${id}.glb`, deg);
        const get = (name: string): Tri[] => meshes.get(name) ?? [];
        const found: Record<string, number> = {};
        for (const hull of ['hull_hull', 'hull_rubber']) {
          for (const turret of ['turret_hull', 'turret_metal']) found[`${hull} x ${turret}`] = coplanarOverlaps(get(hull), get(turret)).length;
        }
        expect(found, `${id} at ${deg} degrees`).toEqual({
          'hull_hull x turret_hull': 0,
          'hull_hull x turret_metal': 0,
          'hull_rubber x turret_hull': 0,
          'hull_rubber x turret_metal': 0,
        });
      }
    });

    it(`${id}: the seam work moved no piece between meshes (connected components per mesh as dev read them)`, () => {
      const meshes = readTriangles(`${REPO}art/meshes/vehicles/${id}.glb`);
      const found = Object.fromEntries(MESHES.map((name) => [name, components(meshes.get(name) ?? [])]));
      expect(found).toEqual(COMPONENTS[id]);
    });
  }

  it("mbt_lavi_camo: the camouflage net keeps dev's partition and its height, and dev's height exactly under the gun", () => {
    const camo = readTriangles(`${REPO}art/meshes/vehicles/mbt_lavi_camo.glb`);
    const host = readTriangles(`${REPO}art/meshes/vehicles/mbt_lavi.glb`);
    const added = new Map<string, V3[]>();
    for (const name of ['hull_hull', 'turret_hull'] as const) {
      const net = addedVertices(camo.get(name) ?? [], host.get(name) ?? []);
      added.set(name, net);
      const sum = [0, 1, 2].map((i) => net.reduce((s, p) => s + p[i], 0));
      expect(net.length, `${name}: net vertices`).toBe(NET[name].count);
      for (let i = 0; i < 3; i++) expect(Math.abs(sum[i] - NET[name].sum[i]), `${name}: sum of axis ${i}`).toBeLessThan(NET_SUM_TOL);
    }
    const front = Math.max(...vertices(host.get('turret_hull') ?? []).map((p) => p[0]));
    const gun = (camo.get('turret_metal') ?? []).filter((t) => t.p.every((p) => p[0] > front));
    expect(gun.length).toBeGreaterThan(50);
    const under = [...added.values()].flat().filter((p) => Number.isFinite(topAt(gun, p[0], p[2])));
    expect(under.length, 'net vertices under the gun').toBe(NET_UNDER_GUN.count);
    expect(Math.abs(under.reduce((s, p) => s + p[1], 0) - NET_UNDER_GUN.sumY), 'their heights').toBeLessThan(NET_SUM_TOL);
  });
});
