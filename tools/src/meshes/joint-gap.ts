// GH-2802 gate G3 (and GH-2803's): how much the rims of two rigid parts open at a joint, in every clip.
//
// A rigid figure is one part to one bone, so a pose the body has not held can open a gap where one part ends and the
// next begins. A RIM is a part's open edges. The rim points of a joint are those of the child and of its parent that
// lie within JOINT_M of the joint at the bind. In a pose, a rim point OPENS by how much farther it is from the other
// part's surface than it was at the bind, and by nothing if it is inside the other part (a part pushed into its
// neighbour is not a hole). The gap at a joint is the most any rim point opens. Read both ways, so a part that is only
// a joint ball, with no rim of its own, is still read through its neighbour's.
//
// A joint welded by triangles that bridge its two bones (the militia's ankle) reads 0 whatever the pose: the surface
// stretches there and does not open. How far it stretches is not this measure's business.
//
// Blind spots, stated: it reads rims, not the whole surface; a part bound to the wrong bone shows only if its rim is
// near the joint; it compares with the bind, so a hole the bind already had is not counted; and it reads only the
// living body, so a clip that draws only the death figures (`down`, `wreck`) is not in `byClip`.
import { computeSkinMats, nodeWorlds, readAccessor, readClip, skinPoint, type GlbFile } from '../mesh_gait';

/** The body's own role meshes. Weapons, slings and carried gear are other gates' business. */
export const BODY_MESHES = ['boot', 'face', 'keffiyeh', 'uniform'] as const;
/** A rim point this near the joint at the bind belongs to it. */
export const JOINT_M = 0.12;
/** A bone scaled to nothing (a death clip hides the living man) is not drawn, so it is not read. */
const HIDDEN_DET = 1e-9;

type V3 = readonly [number, number, number];

export interface JointReading {
  readonly man: string;
  /** The child bone, without the man's prefix: `head`, `upperarm_L`. */
  readonly joint: string;
  readonly parent: string;
  readonly rimPoints: number;
  /** Key times at which both parts were drawn, over all clips. */
  readonly keys: number;
  /** Worst gap, metres, per clip. */
  readonly byClip: Readonly<Record<string, number>>;
  readonly worst: number;
  readonly worstClip: string;
}

/** Squared distance from a point to a triangle (Ericson, Real-Time Collision Detection 5.1.5). */
export function distToTriSq(p: V3, a: V3, b: V3, c: V3): number {
  const sub = (u: V3, v: V3): V3 => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  const dot = (u: V3, v: V3): number => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const at = (u: V3, d: V3, s: number): V3 => [u[0] + d[0] * s, u[1] + d[1] * s, u[2] + d[2] * s];
  const far = (q: V3): number => dot(sub(p, q), sub(p, q));
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  // no area: the nearest of its three edges. The face formulas below would divide 0 by 0.
  const n: V3 = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
  if (dot(n, n) <= 1e-18) {
    const seg = (u: V3, v: V3): number => {
      const uv = sub(v, u);
      const len = dot(uv, uv);
      return far(len > 0 ? at(u, uv, Math.min(1, Math.max(0, dot(sub(p, u), uv) / len))) : u);
    };
    return Math.min(seg(a, b), seg(b, c), seg(c, a));
  }
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return far(a);
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return far(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return far(at(a, ab, d1 / (d1 - d3)));
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return far(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return far(at(a, ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return far(at(b, sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const sum = va + vb + vc;
  return far(at(at(a, ab, vb / sum), ac, vc / sum));
}

interface Part {
  /** Corner positions at the bind, welded to unique points. */
  readonly points: { readonly prim: number; readonly vertex: number; readonly at: V3 }[];
  readonly tris: [number, number, number][];
  readonly rim: number[];
}

/**
 * Millimetres: the most `militia_cell`'s own rims open at each joint, over its living clips and both men (measured
 * 23 Dec 2026, `measureJointGaps`, rounded UP to 0.1). Left and right are one joint: the militia holds a rifle on one
 * side, which says nothing about what the other arm can do. The plan asked for one file-wide number (the worst); one
 * number a joint is tighter everywhere else.
 *
 * What the gate does NOT catch, measured on the militia's own gunner-to-be in `fire`: at the shoulder (bound 109.9) a
 * 25 degree turn of the upper arm goes over in 3 of its 6 directions (115 to 127 mm; the others read 57, 90, 104), and
 * a 40 mm shift in 3 of 6 (113 to 138; the others 81, 88, 106). It catches a gross tear, not every one.
 *
 * `foot` is 0 because the boot is welded to the shin (see the bridge test). Any opening there is a red.
 */
export const JOINT_GAP_BOUND_MM: Readonly<Record<string, number>> = {
  head: 66.8,
  neck: 81.0,
  spine: 37.4,
  upperarm: 109.9,
  forearm: 44.3,
  hip: 8.3,
  thigh: 102.7,
  shin: 104.1,
  foot: 0,
};

/** The generalized winding number of an open or closed triangle soup about `p` (van Oosterom-Strackee): over 0.5 is inside. */
export function windingNumber(p: V3, at: readonly V3[], tris: readonly (readonly [number, number, number])[]): number {
  let omega = 0;
  for (const [i, j, k] of tris) {
    const ax = at[i][0] - p[0], ay = at[i][1] - p[1], az = at[i][2] - p[2];
    const bx = at[j][0] - p[0], by = at[j][1] - p[1], bz = at[j][2] - p[2];
    const cx = at[k][0] - p[0], cy = at[k][1] - p[1], cz = at[k][2] - p[2];
    const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz), lc = Math.hypot(cx, cy, cz);
    const num = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    const den = la * lb * lc + (ax * bx + ay * by + az * bz) * lc + (bx * cx + by * cy + bz * cz) * la + (cx * ax + cy * ay + cz * az) * lb;
    omega += 2 * Math.atan2(num, den);
  }
  return Math.abs(omega) / (4 * Math.PI);
}

function surfaceDist(p: V3, at: readonly V3[], tris: readonly (readonly [number, number, number])[]): number {
  let best = Infinity;
  for (const [i, j, k] of tris) best = Math.min(best, distToTriSq(p, at[i], at[j], at[k]));
  // a number that is not one compares false with everything, so a gap would quietly read 0
  if (!Number.isFinite(best)) throw new Error(`joint gap: no finite distance from [${p.join(', ')}] to a part of ${tris.length} triangles`);
  return Math.sqrt(best);
}

export function measureJointGaps(glb: GlbFile, clipNames?: readonly string[]): JointReading[] {
  const nodes = glb.json.nodes ?? [];
  const skin = glb.json.skins?.[0];
  if (!skin) throw new Error('no skin');
  const names = skin.joints.map((n) => nodes[n].name ?? '');
  const parentNode = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => { for (const c of n.children ?? []) parentNode[c] = i; });

  const prims = nodes
    .filter((n) => n.mesh !== undefined && (BODY_MESHES as readonly string[]).includes(n.name ?? ''))
    .map((n) => {
      const p = (glb.json.meshes ?? [])[n.mesh as number].primitives[0];
      return {
        pos: readAccessor(glb, p.attributes.POSITION),
        joints: readAccessor(glb, p.attributes.JOINTS_0),
        weights: readAccessor(glb, p.attributes.WEIGHTS_0),
        indices: readAccessor(glb, p.indices as number).data,
      };
    });

  // one part per bone, welded by bind position
  const parts = new Map<number, Part>();
  const welds = new Map<number, Map<string, number>>();
  prims.forEach((pr, prim) => {
    for (let t = 0; t < pr.indices.length; t += 3) {
      const slot = pr.joints.data[pr.indices[t] * 4];
      let part = parts.get(slot);
      if (!part) {
        part = { points: [], tris: [], rim: [] };
        parts.set(slot, part);
        welds.set(slot, new Map());
      }
      const weld = welds.get(slot) as Map<string, number>;
      const tri = [0, 1, 2].map((k) => {
        const v = pr.indices[t + k];
        const at: V3 = [pr.pos.data[v * 3], pr.pos.data[v * 3 + 1], pr.pos.data[v * 3 + 2]];
        const key = at.map((x) => Math.round(x * 1e5)).join(',');
        let id = weld.get(key);
        if (id === undefined) {
          id = part.points.length;
          weld.set(key, id);
          part.points.push({ prim, vertex: v, at });
        }
        return id;
      }) as [number, number, number];
      part.tris.push(tri);
    }
  });
  for (const part of parts.values()) {
    const uses = new Map<string, number>();
    for (const [a, b, c] of part.tris)
      for (const [x, y] of [[a, b], [b, c], [c, a]]) {
        const key = x < y ? `${x}:${y}` : `${y}:${x}`;
        uses.set(key, (uses.get(key) ?? 0) + 1);
      }
    const rim = new Set<number>();
    for (const [key, n] of uses) if (n === 1) for (const id of key.split(':')) rim.add(Number(id));
    part.rim.push(...rim);
  }

  // the man a joint belongs to is the `<man>_root` above it
  const manOf = (slot: number): string | null => {
    for (let n = skin.joints[slot]; n >= 0; n = parentNode[n]) {
      const name = nodes[n].name ?? '';
      if (name.endsWith('_death_root')) return null;
      if (name.endsWith('_root')) return name.slice(0, -'_root'.length);
    }
    return null;
  };

  const ibm = skin.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices);
  if (!ibm) throw new Error('no inverse bind matrices');
  /** The joint's own origin at the bind: the point its inverse bind matrix sends to zero. */
  const bindOrigin = (slot: number): V3 => {
    const m = ibm.data.subarray(slot * 16, slot * 16 + 16);
    const [tx, ty, tz] = [m[12], m[13], m[14]];
    // rigid bind (rotation and translation): origin = -R^T t
    return [-(m[0] * tx + m[1] * ty + m[2] * tz), -(m[4] * tx + m[5] * ty + m[6] * tz), -(m[8] * tx + m[9] * ty + m[10] * tz)];
  };

  interface RimPoint { readonly id: number; readonly bind: number }
  const seams: { man: string; child: number; parent: number; a: RimPoint[]; b: RimPoint[] }[] = [];
  for (const [slot, part] of parts) {
    const man = manOf(slot);
    if (man === null) continue;
    let up = parentNode[skin.joints[slot]];
    while (up >= 0 && !parts.has(skin.joints.indexOf(up))) up = parentNode[up];
    if (up < 0) continue;
    const parent = skin.joints.indexOf(up);
    const other = parts.get(parent) as Part;
    const joint = bindOrigin(slot);
    const near = (from: Part, to: Part): RimPoint[] => {
      const toAt = to.points.map((q) => q.at);
      return from.rim
        .filter((i) => Math.hypot(from.points[i].at[0] - joint[0], from.points[i].at[1] - joint[1], from.points[i].at[2] - joint[2]) <= JOINT_M)
        .map((id) => ({ id, bind: surfaceDist(from.points[id].at, toAt, to.tris) }));
    };
    seams.push({ man, child: slot, parent, a: near(part, other), b: near(other, part) });
  }

  const clips = clipNames ?? (glb.json.animations ?? []).map((a) => a.name ?? '');
  const out = seams.map((s) => ({ byClip: {} as Record<string, number>, keys: 0, seam: s }));
  for (const clip of clips) {
    const { tracks } = readClip(glb, clip);
    const times = [...new Set([...tracks.values()].flatMap((t) => [...t.times]))].sort((x, y) => x - y);
    for (const time of times) {
      const mats = computeSkinMats(skin, nodeWorlds(glb, tracks, time), ibm);
      const det = (m: Float64Array): number =>
        m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
      const posed = new Map<number, V3[]>();
      const pose = (slot: number): V3[] => {
        let at = posed.get(slot);
        if (!at) {
          at = (parts.get(slot) as Part).points.map((q) => {
            const pr = prims[q.prim];
            return skinPoint(pr.pos, pr.joints, pr.weights, q.vertex, mats);
          });
          posed.set(slot, at);
        }
        return at;
      };
      for (const row of out) {
        const { child, parent, a, b } = row.seam;
        if (Math.abs(det(mats[child])) < HIDDEN_DET || Math.abs(det(mats[parent])) < HIDDEN_DET) continue;
        const c = pose(child), p = pose(parent);
        let gap = 0;
        const opens = (from: V3[], points: RimPoint[], to: V3[], tris: Part['tris']): void => {
          for (const { id, bind } of points) {
            const open = surfaceDist(from[id], to, tris) - bind;
            // the winding number is read only for a point that would raise the gap
            if (open > gap && windingNumber(from[id], to, tris) <= 0.5) gap = open;
          }
        };
        opens(c, a, p, (parts.get(parent) as Part).tris);
        opens(p, b, c, (parts.get(child) as Part).tris);
        row.byClip[clip] = Math.max(row.byClip[clip] ?? 0, gap);
        row.keys++;
      }
    }
  }

  return out.map(({ byClip, keys, seam }) => {
    const [worstClip, worst] = Object.entries(byClip).sort((x, y) => y[1] - x[1])[0] ?? ['', 0];
    const bare = (slot: number): string => names[slot].slice(seam.man.length + 1);
    return { man: seam.man, joint: bare(seam.child), parent: bare(seam.parent), rimPoints: seam.a.length + seam.b.length, keys, byClip, worst, worstClip };
  });
}
