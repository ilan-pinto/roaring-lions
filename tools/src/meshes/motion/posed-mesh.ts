/**
 * The skinned triangles of a rigged GLB, posed: glTF's own blend (every influence, not the dominant joint alone), with
 * each triangle tagged by the man it belongs to and by whether it rides his weapon bone. Written for the death-rest pass
 * (GH-2961), which has to know where a man's surface is at every instant of his fall, and whether a dropped rifle crosses it.
 */
import type { Node } from '@gltf-transform/core';
import { toMat4, type V3 } from './math';
import type { Pose, Rig } from './rig';

export interface Piece {
  /** The figure's prefix, `f0`, `sar1`. */
  readonly man: string;
  /** On the man's own `<prefix>_weapon` bone (the rifle, its kit parts and its sling), or on the man. */
  readonly weapon: boolean;
  /** The mesh the triangles come from: `uniform`, `kit_weapon`, ... */
  readonly mesh: string;
  /** Vertex indices into the posed positions, three to a triangle. */
  readonly tris: Uint32Array;
  /** The distinct vertices of `tris`. */
  readonly verts: Uint32Array;
}

export class PosedMesh {
  readonly pieces: readonly Piece[];
  readonly count: number;
  /** The joint with the largest weight, by vertex. */
  readonly dominant: readonly Node[];
  private readonly rest: Float32Array;
  private readonly joints: Uint16Array;
  private readonly weights: Float32Array;
  private readonly skinJoints: readonly Node[];
  private readonly ibm: ArrayLike<number>;

  constructor(
    private readonly rig: Rig,
    men: readonly string[]
  ) {
    this.skinJoints = rig.skin.listJoints();
    this.ibm = rig.skin.getInverseBindMatrices()!.getArray()!;
    let count = 0;
    for (const node of rig.skinNode) for (const p of node.getMesh()?.listPrimitives() ?? []) count += p.getAttribute('POSITION')!.getCount();
    this.count = count;
    this.rest = new Float32Array(count * 3);
    this.joints = new Uint16Array(count * 4);
    this.weights = new Float32Array(count * 4);
    const dominant: Node[] = [];
    const pieces: Piece[] = [];
    let base = 0;
    for (const node of rig.skinNode) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION')!;
        const n = pos.getCount();
        const p = pos.getArray()!;
        const j = prim.getAttribute('JOINTS_0')!.getArray()!;
        const weight = prim.getAttribute('WEIGHTS_0')!;
        const w4 = [0, 0, 0, 0];
        for (let i = 0; i < n; i++) {
          weight.getElement(i, w4);
          let best = 0;
          for (let k = 0; k < 4; k++) {
            this.joints[(base + i) * 4 + k] = j[i * 4 + k];
            this.weights[(base + i) * 4 + k] = w4[k];
            if (w4[k] > w4[best]) best = k;
          }
          for (let k = 0; k < 3; k++) this.rest[(base + i) * 3 + k] = p[i * 3 + k];
          dominant.push(this.skinJoints[j[i * 4 + best]]);
        }
        const index = prim.getIndices()?.getArray() ?? Uint32Array.from({ length: n }, (_, i) => i);
        const split = new Map<string, number[]>();
        for (let t = 0; t + 2 < index.length; t += 3) {
          const joint = dominant[base + index[t]].getName();
          const man = men.find((m) => joint.startsWith(`${m}_`));
          if (man === undefined) continue;
          const key = `${man}\u0000${joint === `${man}_weapon` ? 1 : 0}`;
          let list = split.get(key);
          if (!list) split.set(key, (list = []));
          list.push(base + index[t], base + index[t + 1], base + index[t + 2]);
        }
        for (const [key, tris] of split) {
          const [man, weapon] = key.split('\u0000');
          pieces.push({ man, weapon: weapon === '1', mesh: node.getName(), tris: Uint32Array.from(tris), verts: Uint32Array.from(new Set(tris)) });
        }
        base += n;
      }
    }
    this.dominant = dominant;
    this.pieces = pieces;
    for (const man of men) {
      if (!pieces.some((p) => p.man === man && !p.weapon)) throw new Error(`posed mesh: no body triangles on ${man}`);
    }
  }

  /** Each skin joint's posed matrix times its inverse bind, three rows by four columns, column-major. */
  private matrices(pose: Pose): Float64Array {
    const world = this.rig.worlds(pose);
    const nj = this.skinJoints.length;
    const m = new Float64Array(nj * 12);
    for (let j = 0; j < nj; j++) {
      const a = toMat4(world(this.skinJoints[j]));
      for (let c = 0; c < 4; c++) {
        const b0 = this.ibm[j * 16 + c * 4];
        const b1 = this.ibm[j * 16 + c * 4 + 1];
        const b2 = this.ibm[j * 16 + c * 4 + 2];
        const b3 = this.ibm[j * 16 + c * 4 + 3];
        for (let r = 0; r < 3; r++) m[j * 12 + c * 3 + r] = a[r] * b0 + a[4 + r] * b1 + a[8 + r] * b2 + a[12 + r] * b3;
      }
    }
    return m;
  }

  /** For each of `verts`, how its posed height follows from where it was made: height = a*x + b*y + c*z + d, four numbers a vertex. The weights
   *  are the vertex's own; x, y, z are the caller's, so a corner can be moved and read again without a new mesh. */
  heightRows(pose: Pose, verts: ArrayLike<number>): Float64Array {
    const m = this.matrices(pose);
    const out = new Float64Array(verts.length * 4);
    for (let n = 0; n < verts.length; n++) {
      const i = verts[n];
      for (let k = 0; k < 4; k++) {
        const w = this.weights[i * 4 + k];
        if (w === 0) continue;
        const q = this.joints[i * 4 + k] * 12;
        out[n * 4] += w * m[q + 1];
        out[n * 4 + 1] += w * m[q + 4];
        out[n * 4 + 2] += w * m[q + 7];
        out[n * 4 + 3] += w * m[q + 10];
      }
    }
    return out;
  }

  /** Every vertex's world position under `pose`, xyz by vertex. */
  positions(pose: Pose): Float32Array {
    const m = this.matrices(pose);
    const out = new Float32Array(this.count * 3);
    for (let i = 0; i < this.count; i++) {
      const x = this.rest[i * 3];
      const y = this.rest[i * 3 + 1];
      const z = this.rest[i * 3 + 2];
      let ox = 0;
      let oy = 0;
      let oz = 0;
      for (let k = 0; k < 4; k++) {
        const w = this.weights[i * 4 + k];
        if (w === 0) continue;
        const q = this.joints[i * 4 + k] * 12;
        ox += w * (m[q] * x + m[q + 3] * y + m[q + 6] * z + m[q + 9]);
        oy += w * (m[q + 1] * x + m[q + 4] * y + m[q + 7] * z + m[q + 10]);
        oz += w * (m[q + 2] * x + m[q + 5] * y + m[q + 8] * z + m[q + 11]);
      }
      out[i * 3] = ox;
      out[i * 3 + 1] = oy;
      out[i * 3 + 2] = oz;
    }
    return out;
  }
}

/** The lowest y of `verts` in posed positions. */
export function lowest(pos: Float32Array, verts: Uint32Array): number {
  let y = Infinity;
  for (const v of verts) if (pos[v * 3 + 1] < y) y = pos[v * 3 + 1];
  return y;
}

/** Does the segment p-q cross the triangle a-b-c? (Moller-Trumbore, both faces.) */
export function segmentCrosses(p: V3, q: V3, a: V3, b: V3, c: V3): boolean {
  const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2];
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
  const det = e1x * hx + e1y * hy + e1z * hz;
  if (Math.abs(det) < 1e-15) return false;
  const f = 1 / det;
  const sx = p[0] - a[0], sy = p[1] - a[1], sz = p[2] - a[2];
  const u = f * (sx * hx + sy * hy + sz * hz);
  if (u < 0 || u > 1) return false;
  const kx = sy * e1z - sz * e1y, ky = sz * e1x - sx * e1z, kz = sx * e1y - sy * e1x;
  const v = f * (dx * kx + dy * ky + dz * kz);
  if (v < 0 || u + v > 1) return false;
  const t = f * (e2x * kx + e2y * ky + e2z * kz);
  return t >= 0 && t <= 1;
}

/** Two triangles cross when an edge of either passes through the other (coplanar contact is a touch, not a crossing). */
export function trianglesCross(A: readonly [V3, V3, V3], B: readonly [V3, V3, V3]): boolean {
  for (let i = 0; i < 3; i++) {
    if (segmentCrosses(A[i], A[(i + 1) % 3], B[0], B[1], B[2])) return true;
    if (segmentCrosses(B[i], B[(i + 1) % 3], A[0], A[1], A[2])) return true;
  }
  return false;
}

const CELL_M = 0.04;

/** How many triangles of `a` cross a triangle of `b`, both read from posed positions. */
export function crossings(posA: Float32Array, a: Uint32Array, posB: Float32Array, b: Uint32Array): number {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const v of a) {
    for (let k = 0; k < 3; k++) {
      const x = posA[v * 3 + k];
      if (x < lo[k]) lo[k] = x;
      if (x > hi[k]) hi[k] = x;
    }
  }
  const at = (pos: Float32Array, v: number): V3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const cells = new Map<number, number[]>();
  const box = (t: readonly V3[], k: number): [number, number] => [Math.min(t[0][k], t[1][k], t[2][k]), Math.max(t[0][k], t[1][k], t[2][k])];
  const each = (t: readonly V3[], f: (key: number) => void): void => {
    const r = [0, 1, 2].map((k) => box(t, k).map((x) => Math.floor((x - lo[k]) / CELL_M)));
    for (let x = r[0][0]; x <= r[0][1]; x++) for (let y = r[1][0]; y <= r[1][1]; y++) for (let z = r[2][0]; z <= r[2][1]; z++) f((x + 8) * 1048576 + (y + 8) * 1024 + (z + 8));
  };
  const near: (readonly [V3, V3, V3])[] = [];
  for (let i = 0; i < b.length; i += 3) {
    const t = [at(posB, b[i]), at(posB, b[i + 1]), at(posB, b[i + 2])] as const;
    let out = false;
    for (let k = 0; k < 3 && !out; k++) {
      const [x0, x1] = box(t, k);
      out = x1 < lo[k] || x0 > hi[k];
    }
    if (out) continue;
    const id = near.length;
    near.push(t);
    each(t, (key) => {
      const c = cells.get(key);
      if (c) c.push(id);
      else cells.set(key, [id]);
    });
  }
  if (near.length === 0) return 0;
  let n = 0;
  for (let i = 0; i < a.length; i += 3) {
    const t = [at(posA, a[i]), at(posA, a[i + 1]), at(posA, a[i + 2])] as const;
    const seen = new Set<number>();
    let hit = false;
    each(t, (key) => {
      if (hit) return;
      for (const id of cells.get(key) ?? []) {
        if (seen.has(id)) continue;
        seen.add(id);
        if (trianglesCross(t, near[id])) {
          hit = true;
          return;
        }
      }
    });
    if (hit) n++;
  }
  return n;
}
