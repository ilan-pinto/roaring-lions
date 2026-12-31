/**
 * A dead man's legs and head lie on the ground (GH-2961). The fall is solved for the whole man, so he ends touching with his
 * back and his seat while his boots hang 50 to 114 mm up and his head 48: held out by nothing. Each limb is turned at the joint
 * it hangs from, straight down, until the first of it touches (`limbDrop`), and no more; the joints beyond keep the bend they
 * had. The turn comes in along an even curve while he comes down (`easeIn`), as wide as fits with nothing of the limb ever under
 * the ground.
 */
import type { Node } from '@gltf-transform/core';
import { cross, norm, qaxis, qconj, qmul, qrot, qslerp, sub, type Q, type V3 } from './math';
import type { PosedMesh } from './posed-mesh';
import type { Pose, Rig } from './rig';

interface LimbBones {
  /** The bone that is turned, and those whose vertices come down with it (a loose headcloth finds its own way). */
  readonly turns: string;
  readonly carries: readonly string[];
  /** The limb hangs from its joint to this one (none: to the middle of what it carries), and comes down in that plane. */
  readonly end?: string;
  /** More than this is another pose, not the last of a fall (degrees). */
  readonly mostDeg: number;
}
const LIMBS = {
  leg_L: { turns: 'thigh_L', carries: ['thigh_L', 'shin_L', 'foot_L'], end: 'foot_L', mostDeg: 12 },
  leg_R: { turns: 'thigh_R', carries: ['thigh_R', 'shin_R', 'foot_R'], end: 'foot_R', mostDeg: 12 },
  head: { turns: 'neck', carries: ['neck', 'head'], mostDeg: 25 },
} as const satisfies Record<string, LimbBones>;
export type Limb = keyof typeof LIMBS;

/** The bone a limb is turned at. */
export const limbBone = (prefix: string, limb: Limb): string => `${prefix}_${LIMBS[limb].turns}`;

/** The vertices one limb carries, whatever of his kit rides it included. */
export function limbVerts(mesh: PosedMesh, prefix: string, limb: Limb): Uint32Array {
  const mine = new Set<string>(LIMBS[limb].carries.map((b) => `${prefix}_${b}`));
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

/** The turn, in the frame its bone hangs in, that brings a limb down to `touch` in the resting pose. */
export function limbDrop(rig: Rig, mesh: PosedMesh, prefix: string, limb: Limb, rest: Pose, touch: number): { readonly turn: Q; readonly deg: number } {
  const bone = rig.node(limbBone(prefix, limb));
  const verts = limbVerts(mesh, prefix, limb);
  const joint = rig.worldOf(bone, rest).t;
  const pos = mesh.positions(rest);
  const { end, mostDeg: most }: LimbBones = LIMBS[limb];
  const tip = end ? rig.worldOf(rig.node(`${prefix}_${end}`), rest).t : ([0, 1, 2].map((k) => verts.reduce((a, v) => a + pos[v * 3 + k], 0) / verts.length) as V3);
  const out = sub(tip, joint);
  // Turning about this axis takes the limb straight down.
  const axis = norm(cross([out[0], 0, out[2]], [0, -1, 0]));
  const local = qrot(qconj(rig.worldOf(rig.parent.get(bone)!, rest).r), axis);
  const low = (deg: number): number => lowestOf(mesh, withTurn(rest, bone, qaxis(local, (deg * Math.PI) / 180)), verts);
  if (low(0) < touch) throw new Error(`dead limbs: ${prefix}'s ${limb} is ${((touch - low(0)) * 1000).toFixed(1)} mm in the ground as he lies`);
  if (low(most) > touch) throw new Error(`dead limbs: ${prefix}'s ${limb} does not reach the ground in ${most} degrees`);
  let [a, b] = [0, most];
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    if (low(m) >= touch) a = m;
    else b = m;
  }
  return { turn: qaxis(local, (a * Math.PI) / 180), deg: a };
}

/** Of its turn, what a limb may be ahead of the ground's room when nothing else fits: a man at rest still settles by a tenth of a
 *  millimetre, and he is held 0.4 mm over the ground (`TOUCH_M`). */
const OVER = 0.008;
/** Even curves from 0 to 1, the one that starts and stops most gently first; the second is slower to finish, for a limb that is
 *  still settling at the end. */
const EASES: readonly ((x: number) => number)[] = [(x) => x * x * x * (x * (6 * x - 15) + 10), (x) => x * x * (3 - 2 * x)];

/**
 * The widest even curve from 0 to 1 over the instants `from`.. that stays at or under `room` at each (what share of the turn
 * the ground leaves there). `null` when not even the shortest fits.
 */
export function easeIn(room: readonly number[], from: number, shortest = 12): number[] | null {
  const n = room.length;
  for (const [ease, over] of [0, OVER].flatMap((o) => EASES.map((e) => [e, o] as const))) {
    let best: number[] | null = null;
    let wide = shortest - 1;
    for (let a = from; a < n - shortest; a++) {
      for (let b = n - 1; b - a > wide; b--) {
        const s = room.map((_, i) => ease(Math.max(0, Math.min(1, (i - a) / (b - a)))));
        if (s.every((x, i) => x <= room[i] + over + 1e-9)) {
          best = s;
          wide = b - a;
        }
      }
    }
    if (best) return best;
  }
  return null;
}

/** What share of `turn` leaves the limb at or over `touch` at one instant. */
export function roomFor(rig: Rig, mesh: PosedMesh, prefix: string, limb: Limb, pose: Pose, turn: Q, touch: number): number {
  const bone = rig.node(limbBone(prefix, limb));
  const verts = limbVerts(mesh, prefix, limb);
  const ok = (s: number): boolean => lowestOf(mesh, withTurn(pose, bone, qslerp([0, 0, 0, 1], turn, s)), verts) >= touch - 1e-5;
  if (ok(1)) return 1;
  let [a, b] = [0, 1];
  for (let i = 0; i < 12; i++) {
    const m = (a + b) / 2;
    if (ok(m)) a = m;
    else b = m;
  }
  return a;
}
