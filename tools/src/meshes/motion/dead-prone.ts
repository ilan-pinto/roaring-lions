/**
 * A man who falls on his face lies on it (GH-2961). In the bought fall his left arm ends folded under him, below the floor, and
 * the lift that keeps an arm out of the ground held the whole man 14 to 20 cm over it: a push-up on one hand. Seen from above the
 * pose is right -- head to one side, both arms bent up beside it, one knee out -- so only the height of each part is changed.
 * His trunk is turned onto the face its weight settles it on (`settle`), and then, from the trunk outwards, each part is turned
 * straight up or down at its own joint until the first of it touches the ground the trunk lies on. Slack ankles let the boots lie.
 */
import type { Node } from '@gltf-transform/core';
import { add, cross, norm, qaxis, qconj, qfromTo, qmul, scale, sub, type Q, type V3 } from './math';
import type { PosedMesh } from './posed-mesh';
import type { Pose, Rig } from './rig';
import { withTurn } from './dead-limbs';
import { settle } from './settle';

/** The ankle of a man face down gives this much (degrees): square to the shin, the boot would stand on its toe with the heel up. */
const ANKLE_DEG = 55;
interface Part {
  readonly turns: string;
  /** What is laid down: the vertices of these bones. */
  readonly carries: readonly string[];
  /** The joint its far end is at (none: the middle of what it carries). */
  readonly end?: string;
  /** No more than this, touching or not (degrees). His right elbow stays off the ground: on this short an upper arm it would only
   *  reach with the arm twisted in under his shoulder. */
  readonly mostDeg: number;
  readonly mayFloat?: boolean;
}
const PARTS: readonly Part[] = [
  { turns: 'neck', carries: ['head'], mostDeg: 40 },
  ...(['L', 'R'] as const).flatMap((x): Part[] => [
    { turns: `thigh_${x}`, carries: [`thigh_${x}`], end: `shin_${x}`, mostDeg: 35 },
    { turns: `shin_${x}`, carries: [`shin_${x}`, `foot_${x}`], end: `foot_${x}`, mostDeg: 50 },
    { turns: `foot_${x}`, carries: [`foot_${x}`], mostDeg: 25 },
    { turns: `upperarm_${x}`, carries: [`upperarm_${x}`], end: `forearm_${x}`, ...(x === 'R' ? { mostDeg: 25, mayFloat: true } : { mostDeg: 45 }) },
    { turns: `forearm_${x}`, carries: [`forearm_${x}`], mostDeg: 40 },
  ]),
];

/** The bones `layFlat` turns, as they are called after the man's own prefix. */
export const PRONE_BONES: readonly string[] = ['pelvis', ...PARTS.map((p) => p.turns)];

/** The turns, each in the frame its bone hangs in, that lay a man down whole from the pose he ends in. */
export function layFlat(rig: Rig, mesh: PosedMesh, prefix: string, rest: Pose): { readonly turns: ReadonlyMap<Node, Q>; readonly said: string } {
  let pose = rest;
  const turns = new Map<Node, Q>();
  const degs: string[] = [];
  const vertsOf = (bones: readonly string[]): number[] => {
    const mine = new Set(bones.map((b) => `${prefix}_${b}`));
    return mesh.pieces.filter((p) => p.man === prefix && !p.weapon).flatMap((p) => Array.from(p.verts).filter((v) => mine.has(mesh.dominant[v].getName())));
  };
  const points = (p: Pose, verts: readonly number[]): V3[] => {
    const pos = mesh.positions(p);
    return verts.map((v): V3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
  };
  const mean = (ps: readonly V3[]): V3 => scale(ps.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / ps.length);
  const low = (p: Pose, verts: readonly number[]): number => Math.min(...points(p, verts).map((x) => x[1]));
  /** `turn` is in the world; the bone wants it in its parent's frame. */
  const local = (bone: Node, turn: Q): Q => {
    const over = rig.worldOf(rig.parent.get(bone)!, pose).r;
    return qmul(qconj(over), qmul(turn, over));
  };
  const turnBy = (name: string, turn: Q): void => {
    const bone = rig.node(`${prefix}_${name}`);
    const q = local(bone, turn);
    pose = withTurn(pose, bone, q);
    turns.set(bone, qmul(q, turns.get(bone) ?? [0, 0, 0, 1]));
  };
  /** The level axis about which a part hanging from `joint` towards `tip` goes straight down. */
  const down = (joint: V3, tip: V3): V3 => {
    const out = sub(tip, joint);
    return norm(cross([out[0], 0, out[2]], [0, -1, 0]));
  };
  const at = (name: string): V3 => rig.worldOf(rig.node(`${prefix}_${name}`), pose).t;

  const trunk = vertsOf(['spine', 'pelvis']);
  const body = points(pose, trunk);
  const { up, tiltDeg } = settle(body, mean(body), [0, -1, 0]);
  turnBy('pelvis', qfromTo(up, [0, 1, 0]));
  degs.push(`trunk ${tiltDeg.toFixed(0)}`);
  const ground = low(pose, trunk);
  for (const x of ['L', 'R']) turnBy(`foot_${x}`, qaxis(down(at(`shin_${x}`), at(`foot_${x}`)), (-ANKLE_DEG * Math.PI) / 180));
  for (const part of PARTS) {
    const bone = rig.node(`${prefix}_${part.turns}`);
    const verts = vertsOf(part.carries);
    const axis = down(at(part.turns), part.end ? at(part.end) : mean(points(pose, verts)));
    const over = (deg: number): number => low(withTurn(pose, bone, local(bone, qaxis(axis, (deg * Math.PI) / 180))), verts) - ground;
    // Down onto the ground, or up out of it. `a` is always clear of it, `b` never.
    const sign = over(0) >= 0 ? 1 : -1;
    let deg = sign * part.mostDeg;
    if (sign > 0 ? over(deg) < 0 : over(deg) >= 0) {
      let [a, b] = sign > 0 ? [0, deg] : [deg, 0];
      for (let i = 0; i < 40; i++) {
        const m = (a + b) / 2;
        if (over(m) >= 0) a = m;
        else b = m;
      }
      deg = a;
    } else if (!part.mayFloat || sign < 0) throw new Error(`dead prone: ${prefix}'s ${part.turns} does not come to the ground in ${part.mostDeg} degrees`);
    turnBy(part.turns, qaxis(axis, (deg * Math.PI) / 180));
    degs.push(`${part.turns} ${deg.toFixed(0)}`);
  }
  return { turns, said: degs.join(', ') };
}

/** This arm falls last, after the trunk has landed, and takes this long (s): flung out as he lands, laid down at once it swept
 *  through the rifle beside him. */
const LAST = ['upperarm_R', 'forearm_R'];
const LAST_S = 0.35;

/** How much of a bone's turn is in at each instant: it comes in while his head comes down the last of its way, and is all there
 *  when he lands. */
export function flatShare(times: readonly number[], headY: readonly number[], bone: string): number[] {
  const end = headY[headY.length - 1];
  const top = headY[0];
  const over = (share: number): number => {
    for (let i = headY.length - 1; i >= 0; i--) if (headY[i] - end > share * (top - end)) return i;
    return 0;
  };
  const lands = times[over(0.05)];
  const last = LAST.some((x) => bone.endsWith(x));
  const [a, b] = last ? [lands, Math.min(lands + LAST_S, times[times.length - 1] - 0.05)] : [times[over(0.75)], lands];
  return times.map((t) => {
    const x = Math.max(0, Math.min(1, (t - a) / (b - a)));
    return x * x * (3 - 2 * x);
  });
}
