/**
 * A dead man's legs lie on the ground (GH-2961). The fall is solved for the whole man, so he ends touching with his back and
 * his seat while his boots hang 50 to 77 mm up: a leg held out by nothing. Each leg is turned at the hip, straight down, until
 * the first of it touches (`legDrop`), and no more; the knee and the ankle keep the bend they had. The turn comes in along an
 * even curve while he comes down (`easeIn`), as wide as fits with nothing of the leg ever under the ground.
 */
import type { Node } from '@gltf-transform/core';
import { compose, cross, invert, norm, qaxis, qmul, qslerp, sub, type Q, type V3 } from './math';
import type { PosedMesh } from './posed-mesh';
import type { Pose, Rig } from './rig';

export const SIDES = ['L', 'R'] as const;
export type Side = (typeof SIDES)[number];
/** More than this is another pose, not the last of a fall (degrees). */
const DROP_MAX_DEG = 12;

/** The vertices one leg carries: his trousers, boot and whatever of his kit rides it. */
export function legVerts(mesh: PosedMesh, prefix: string, side: Side): Uint32Array {
  const mine = new Set(['thigh', 'shin', 'foot'].map((b) => `${prefix}_${b}_${side}`));
  return Uint32Array.from(mesh.pieces.filter((p) => p.man === prefix && !p.weapon).flatMap((p) => Array.from(p.verts).filter((v) => mine.has(mesh.dominant[v].getName()))));
}

const lowestOf = (mesh: PosedMesh, pose: Pose, verts: Uint32Array): number => {
  const pos = mesh.positions(pose);
  let y = Infinity;
  for (const v of verts) y = Math.min(y, pos[v * 3 + 1]);
  return y;
};

/** `pose` with `bone` turned by `turn` in its parent's frame. */
export function withTurn(pose: Pose, bone: Node, turn: Q): Pose {
  const x = pose.get(bone)!;
  return new Map(pose).set(bone, { ...x, r: qmul(turn, x.r) });
}

/** The turn of the thigh, in the pelvis's frame, that brings the leg down to `touch` in the resting pose. */
export function legDrop(rig: Rig, mesh: PosedMesh, prefix: string, side: Side, rest: Pose, touch: number): { readonly turn: Q; readonly deg: number } {
  const thigh = rig.node(`${prefix}_thigh_${side}`);
  const verts = legVerts(mesh, prefix, side);
  const hip = rig.worldOf(thigh, rest).t;
  const ankle = rig.worldOf(rig.node(`${prefix}_foot_${side}`), rest).t;
  const out = sub(ankle, hip);
  // Turning about this axis takes the boot straight down.
  const axis = norm(cross([out[0], 0, out[2]], [0, -1, 0]));
  const parent = rig.worldOf(rig.parent.get(thigh)!, rest);
  const local: V3 = compose(invert({ ...parent, t: [0, 0, 0], s: 1 }), { t: axis, r: [0, 0, 0, 1], s: 1 }).t;
  const low = (deg: number): number => lowestOf(mesh, withTurn(rest, thigh, qaxis(local, (deg * Math.PI) / 180)), verts);
  if (low(0) < touch) throw new Error(`dead legs: ${prefix}'s ${side} leg is ${((touch - low(0)) * 1000).toFixed(1)} mm in the ground as he lies`);
  if (low(DROP_MAX_DEG) > touch) throw new Error(`dead legs: ${prefix}'s ${side} leg does not reach the ground in ${DROP_MAX_DEG} degrees`);
  let [a, b] = [0, DROP_MAX_DEG];
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    if (low(m) >= touch) a = m;
    else b = m;
  }
  return { turn: qaxis(local, (a * Math.PI) / 180), deg: a };
}

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (6 * x - 15) + 10));

/**
 * The widest even curve from 0 to 1 over the instants `from`.. that stays at or under `room` at each (what share of the turn
 * the ground leaves there). `null` when even the shortest does not fit.
 */
export function easeIn(room: readonly number[], from: number, shortest = 12): number[] | null {
  const n = room.length;
  let best: number[] | null = null;
  let wide = shortest - 1;
  for (let a = from; a < n - shortest; a++) {
    for (let b = n - 1; b - a > wide; b--) {
      const s = room.map((_, i) => smooth((i - a) / (b - a)));
      if (s.every((x, i) => x <= room[i] + 1e-9)) {
        best = s;
        wide = b - a;
      }
    }
  }
  return best;
}

/** What share of `turn` leaves the leg at or over `touch` at one instant. */
export function roomFor(rig: Rig, mesh: PosedMesh, prefix: string, side: Side, pose: Pose, turn: Q, touch: number): number {
  const thigh = rig.node(`${prefix}_thigh_${side}`);
  const verts = legVerts(mesh, prefix, side);
  const ok = (s: number): boolean => lowestOf(mesh, withTurn(pose, thigh, qslerp([0, 0, 0, 1], turn, s)), verts) >= touch - 1e-5;
  if (ok(1)) return 1;
  let [a, b] = [0, 1];
  for (let i = 0; i < 12; i++) {
    const m = (a + b) / 2;
    if (ok(m)) a = m;
    else b = m;
  }
  return a;
}
