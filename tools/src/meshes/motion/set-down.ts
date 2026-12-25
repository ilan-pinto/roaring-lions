/**
 * What a man carries slung on his back comes off as he falls on it, and lies on the ground beside him (GH-1572). The Mortar
 * Team's third man falls backward onto his bag: stiff on his spine, it went 0.24 m into the ground under him.
 *
 * From the moment he goes down the bag swings out sideways and falls with him, lying down flat on the side it is thinnest
 * through. It never goes into the ground on the way. Its bone is a child of his spine that every clip keys already, so only
 * its keys in the two death clips change. The runtime still sees a thing on a strap: in the ragdoll it is a body of its own.
 */
import type { Node } from '@gltf-transform/core';
import { add, qconj, qfromTo, qmul, qaxis, qrot, qslerp, scale, sub, type V3, type Xf } from './math';
import type { PosedMesh } from './posed-mesh';
import type { Pose, Rig } from './rig';

export interface SetDown {
  readonly prefix: string;
  readonly bone: string;
  /** From where it would lie under him to where it lies (m, along the ground). */
  readonly by: readonly [dx: number, dz: number];
  /** Turned this far round from how he wore it (degrees). */
  readonly yawDeg: number;
  /** It leaves his back and comes to rest (s into the fall). */
  readonly fromS: number;
  readonly toS: number;
}

const smooth = (x: number): number => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };

/** Its place in the world at each instant of `fine`, its lowest point at `ground` or over it from the moment it leaves him. */
export function setDown(rig: Rig, mesh: PosedMesh, bone: Node, down: SetDown, fine: readonly number[], poses: readonly Pose[], ground: number): Xf[] {
  const rest = rig.restWorld.get(bone)!;
  const verts: V3[] = [];
  const at = mesh.positions(new Map(rig.rest));
  mesh.dominant.forEach((b, v) => { if (b === bone) verts.push(scale(qrot(qconj(rest.r), sub([at[v * 3], at[v * 3 + 1], at[v * 3 + 2]], rest.t)), 1 / rest.s)); });
  if (verts.length === 0) throw new Error(`set down: nothing hangs on ${bone.getName()}`);
  const worn = poses.map((p) => rig.worldOf(bone, p));
  const end = worn[worn.length - 1];
  // He wears it with its thin side to his back, and every man of the file faces along +x.
  const thin = qrot(qconj(rest.r), [1, 0, 0]);
  const flat = qmul(qaxis([0, 1, 0], (down.yawDeg * Math.PI) / 180), qmul(qfromTo(qrot(end.r, thin), [0, 1, 0]), end.r));
  const low = (r: Xf['r'], s: number): number => Math.min(...verts.map((v) => qrot(r, v)[1] * s));
  return worn.map((w, i) => {
    if (fine[i] <= down.fromS) return w;
    const u = smooth((fine[i] - down.fromS) / (down.toS - down.fromS));
    const r = qslerp(w.r, flat, u);
    const lies = ground - low(r, w.s);
    const t = add(w.t, [(end.t[0] + down.by[0] - w.t[0]) * u, 0, (end.t[2] + down.by[1] - w.t[2]) * u]);
    return { t: [t[0], Math.max(lies, u >= 1 ? lies : w.t[1] + (lies - w.t[1]) * u), t[2]], r, s: w.s };
  });
}
