/**
 * The man a medic team handles (GH-3152): one body for the whole rescue. `tools/units/medic_casualty.py` builds him lying on
 * his back, which is his rest pose here; a pose is a turn of his trunk in the world and turns of his limbs in the trunk's own
 * frame. He is posed in his own frame (his origin at 0, head toward +x), which is the frame of the man the sim leaves on the ground.
 */
import type { Node } from '@gltf-transform/core';
import { lowestY } from './kneel';
import { deg, qaxis, qconj, qfromTo, qmul, qrot, qslerp, sub, type Q, type V3 } from './math';
import type { Pose, RestVertex, Rig } from './rig';

/** He is this far clear of the ground, metres. */
export const CASUALTY_GROUND_CLEAR = 0.003;
/** His hips along his own frame when he lies: where the full wounded man has them (`wounded_kdf`'s pelvis; pinned by test). */
export const CASUALTY_HIPS_X = -0.076;

/** The full wounded man's limbs as he lies on his front (`wounded_kdf`, `idleWounded` at 0 s; pinned by test): the way each
 *  points, x toward his head, y up, z to his right. The roll starts from them, so he does not jump when it does. */
export const ON_HIS_FRONT: { readonly [part: string]: V3 } = {
  arm_L: [-0.111, -0.103, 0.289],
  arm_R: [-0.206, -0.046, -0.25],
  fore_L: [0.27, 0.0, -0.022],
  fore_R: [0.27, -0.02, -0.022],
  leg_L: [-0.366, -0.033, 0.0],
  leg_R: [-0.365, -0.016, -0.036],
  calf_L: [-0.41, -0.03, 0.026],
  calf_R: [-0.41, -0.03, -0.02],
};
/** On his front his chest rig is this far in, metres, and out again by this share of the roll: he lies as low as the full man, whose
 *  rig is pressed flat for good. */
const RIG_IN = 0.08;
const RIG_OUT = 0.4;
/** The share of the roll after which his arms go over his belly: they are at his sides by then, and he is past his side. */
const FOLD_FROM = 0.55;
/** On his front: his cheek is on the ground (his head turned this far to his left), and his toes point back. */
const HEAD_ON_FRONT = 60;
const FOOT_ON_FRONT = 72;

const SIDES = ['L', 'R'] as const;
type Side = (typeof SIDES)[number];

export interface CasualtyRig {
  readonly hips: Node;
  readonly trunk: Node;
  readonly chest: Node;
  readonly nape: Node;
  readonly skull: Node;
  readonly limb: (part: 'arm' | 'fore' | 'leg' | 'calf' | 'boot', side: Side) => Node;
  readonly bones: readonly Node[];
  readonly points: ReadonlyMap<Node, readonly { joint: Node; p: V3 }[]>;
  readonly all: readonly { joint: Node; p: V3 }[];
}

export function casualtyRig(rig: Rig, verts: readonly RestVertex[], name: string): CasualtyRig {
  const at = (s: string): Node => rig.node(`${name}_${s}`);
  const hips = rig.node(name);
  const bones = [hips, at('trunk'), at('rig'), at('nape'), at('skull'), ...SIDES.flatMap((s) => ['arm', 'fore', 'leg', 'calf', 'boot'].map((p) => at(`${p}_${s}`)))];
  const points = new Map(bones.map((b) => [b, verts.filter((v) => v.joint === b).map((v) => ({ joint: v.joint, p: v.p }))] as const));
  return { hips, trunk: at('trunk'), chest: at('rig'), nape: at('nape'), skull: at('skull'), limb: (p, s) => at(`${p}_${s}`), bones, points, all: [...points.values()].flat() };
}

/** Set `node`'s world rotation to its rest one turned by `q`. */
export function setTurn(rig: Rig, pose: Pose, node: Node, q: Q): void {
  const at = rig.worldOf(node, pose);
  pose.set(node, { ...rig.localFor(node, { ...at, r: qmul(q, rig.restWorld.get(node)!.r) }, pose), s: pose.get(node)!.s });
}

/** Him at rest (on his back, limbs straight), shown, and nothing of the clip he was sampled from left. */
export function showCasualty(rig: Rig, p: Pose, c: CasualtyRig): void {
  for (const b of c.bones) p.set(b, { ...rig.rest.get(b)!, s: 1 });
}

/** His hips at (x, z), and the whole of him as low as he goes. */
export function seatCasualty(rig: Rig, p: Pose, c: CasualtyRig, x: number, z: number): void {
  const put = (y: number): void => void p.set(c.hips, { ...p.get(c.hips)!, t: [x, y, z] });
  put(1);
  put(1 + CASUALTY_GROUND_CLEAR - lowestY(rig, p, c.all));
}

/** The direction of a limb at rest, in the world. */
function restDir(rig: Rig, c: CasualtyRig, part: string, side: Side): V3 {
  const next = { arm: 'fore', leg: 'calf', calf: 'boot' }[part];
  if (next) return sub(rig.restWorld.get(c.limb(next as 'fore', side))!.t, rig.restWorld.get(c.limb(part as 'leg', side))!.t);
  // the fore has no bone below it: from the elbow to the middle of the hand's end
  const elbow = rig.restWorld.get(c.limb('fore', side))!.t;
  const own = c.points.get(c.limb('fore', side))!.map((v) => v.p).sort((a, b) => a[0] - b[0]).slice(0, 40);
  return sub([0, 1, 2].map((k) => own.reduce((s, v) => s + v[k], 0) / own.length) as V3, elbow);
}

const smooth = (u: number): number => {
  const x = Math.min(1, Math.max(0, u));
  return x * x * (3 - 2 * x);
};

/** His arms once he is on his back, in his trunk's own frame as he lies (x toward his head, y up, z out to that arm's side):
 *  laid on his belly, slantwise because a forearm and hand are longer than he is wide, the `_L` one over the other, clear of
 *  the men who kneel and walk beside him. One pose for the whole rescue, found by search over his own shape: his hands rest
 *  on him both when he lies flat and when the drag holds his back up, and no elbow stands over his chest. */
const FOLDED: { readonly [part: string]: V3 } = {
  arm_L: [-0.81, 0.57, 0.17],
  fore_L: [-0.31, 0.05, -0.95],
  arm_R: [-0.91, 0.38, 0.17],
  fore_R: [0.56, 0.01, -0.83],
};
/** ... and each forearm turned about its own length, degrees, so that the palm is down. */
const PALM_DOWN: { readonly [side in Side]: number } = { L: -37, R: 36 };

/** His arms folded over his belly (share `w` of the way from his sides), his trunk turned by `trunk`. */
export function foldArms(rig: Rig, p: Pose, c: CasualtyRig, trunk: Q, w = 1): void {
  for (const s of SIDES) {
    for (const part of ['arm', 'fore'] as const) {
      const own = FOLDED[`${part}_${s}`];
      const to: V3 = [own[0], own[1], (s === 'L' ? -1 : 1) * own[2]];
      const lay = qfromTo(restDir(rig, c, part, s), to);
      const q = part === 'arm' ? lay : qmul(qaxis(to, deg(PALM_DOWN[s])), lay);
      setTurn(rig, p, c.limb(part, s), qmul(trunk, qslerp([0, 0, 0, 1], q, w)));
    }
  }
}

/** How far round he is, degrees, `u` of the way through the roll. */
export const rollAngle = (u: number): number => 180 * smooth(u);

/**
 * `u` = 0: on his front as the full wounded man lies. `u` = 1: on his back. He goes over toward his own -z -> +z side, the man
 * who pulls (`tend.ts`' side 1), hips and shoulders together, his arms drawn in to his sides before he is up on one.
 */
export function rollCasualty(rig: Rig, p: Pose, c: CasualtyRig, u: number): void {
  showCasualty(rig, p, c);
  const about = (d: number): Q => qaxis([1, 0, 0], deg(d - 180));
  const front = about(0);
  // his shoulders lead: that is where the men's hands are
  const shoulders = about(rollAngle(u));
  const hips = about(rollAngle(Math.max(0, u - 0.05) / 0.95));
  setTurn(rig, p, c.hips, hips);
  setTurn(rig, p, c.trunk, shoulders);
  const open = (from: number, to: number): number => 1 - smooth((u - from) / (to - from));
  /** A limb between its place on his front (share `w`) and its place at rest, both in his trunk's frame. */
  const limb = (part: 'arm' | 'fore' | 'leg' | 'calf', side: Side, body: Q, w: number): Q => {
    const rest = restDir(rig, c, part, side);
    const was = qrot(qconj(front), ON_HIS_FRONT[`${part}_${side}`]);
    const still: Q = [0, 0, 0, 1];
    if (part !== 'fore') return qmul(body, qslerp(still, qfromTo(rest, was), w));
    // A forearm beside his head goes out to the side and in again, along the ground, never down through it.
    const out: V3 = [0, 0, side === 'R' ? 1 : -1];
    const half = qfromTo(rest, out);
    return qmul(body, w <= 0.5 ? qslerp(still, half, 2 * w) : qmul(qslerp(still, qfromTo(out, was), 2 * w - 1), half));
  };
  const chest = p.get(c.chest)!;
  const inward = qrot(qconj(rig.restWorld.get(c.trunk)!.r), [0, -RIG_IN * open(0, RIG_OUT), 0]);
  p.set(c.chest, { ...chest, t: [chest.t[0] + inward[0], chest.t[1] + inward[1], chest.t[2] + inward[2]] });
  const face = open(0.1, 0.8);
  setTurn(rig, p, c.nape, qmul(shoulders, qaxis([1, 0, 0], deg(-HEAD_ON_FRONT * 0.1 * face))));
  setTurn(rig, p, c.skull, qmul(shoulders, qaxis([1, 0, 0], deg(-HEAD_ON_FRONT * face))));
  const folded = 1 - open(FOLD_FROM, 0.95);
  if (folded > 0) foldArms(rig, p, c, shoulders, folded);
  for (const s of SIDES) {
    if (folded === 0) for (const part of ['arm', 'fore'] as const) setTurn(rig, p, c.limb(part, s), limb(part, s, shoulders, open(0, s === 'L' ? 0.2 : 0.34)));
    const legs = open(0.25, 1);
    for (const part of ['leg', 'calf'] as const) setTurn(rig, p, c.limb(part, s), limb(part, s, hips, legs));
    setTurn(rig, p, c.limb('boot', s), qmul(hips, qaxis([0, 0, 1], deg(FOOT_ON_FRONT * open(0.15, 0.85)))));
  }
}
