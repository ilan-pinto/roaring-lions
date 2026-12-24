/**
 * GH-3170: a man who is tipped over goes slack WHILE he goes down, and stays the body himself, as he does where a ragdoll took him.
 * Tipped as one frozen piece he landed in the pose he was killed in, and a hand or a foot jumped 0.5 to 1.2 m in the frame his wreck
 * took over.
 *
 * On the way down and not after it: rolled over on the ground, a man who came down on his face turns right over, and his head swings up
 * a metre or his legs go under the ground. Tipping, he turns about his own length while he is still upright, which lifts nothing. A man
 * on his feet straightens as he goes. A man on his knee or huddled is stood up by his own legs if they straighten, so he stays bent and
 * is turned to land on his side, where bent legs lie flat.
 *
 * Everything is worked out once, at the kill, in the frame of the man before he tips; `applyTopple` then tips the whole of it.
 */
import * as THREE from 'three';
import { MESH_UNITS_PER_TILE } from './mesh-anim';

export const ARM = /arm_|hand_|finger/;
const UP = new THREE.Vector3(0, 1, 0);

/** How a slack man lies, metres and radians: his hips over the ground, and each limb's way out from his length. */
const HIPS_UP = 0.125;
const HIPS_UP_ON_SIDE = 0.18;
const LEG_OUT = [0.1, 0.32] as const;
const ARM_UP_OUT = 0.55;
const ARM_DOWN_OUT = 0.45;
/** From a shin's or a forearm's joint to the end of the limb, metres, in every kit rig. */
const SHIN_M = 0.41;
const FOREARM_M = 0.25;
/** A joint this far over the ground has its flesh on it, metres. */
const JOINT_UP = 0.05;

/** When a man who straightens starts to, as shares of the time he takes to tip: the first that does not lift him (`beginMeshDeath`). */
const SLACK_FROM = [0.2, 0.3, 0.45] as const;
/** And when he has turned to come down on his face or his back. */
const TURN_TO = 0.75;

export interface Fold {
  /** When he starts to straighten, as a share of his tip. */
  readonly from: number;
  readonly head: THREE.Bone | null;
  readonly hips: THREE.Bone;
  /** Takes a turn of the hips in the world, before the tip, to one in the root's space. */
  readonly toRoot: THREE.Quaternion;
  readonly hipsFrom: THREE.Quaternion;
  /** The way to the corpse's pose: first a turn about his own length, radians, then the rest. */
  readonly turn: number;
  readonly bend: THREE.Quaternion;
  readonly limbs: readonly { readonly bone: THREE.Bone; readonly from: THREE.Quaternion; readonly to: THREE.Quaternion; readonly arm: boolean }[];
  /** The joints that can reach the ground first, each with the end of its limb in its own space. */
  readonly ends: readonly { readonly bone: THREE.Bone; readonly tip: THREE.Vector3 | null }[];
  /** How far over the ground the lowest of them was at the kill, world units, and no more than it is held at. */
  readonly low: number;
  /** How much higher his hips must land than a quarter turn puts them, world units. */
  readonly rise: number;
}

/** What `beginFold` is told of the tip: the way he falls, the ground, and the turn it ends in, all in the world. */
export interface Tip {
  readonly direction: THREE.Vector3;
  readonly groundY: number;
}

const ease = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** How far he has folded, 0 to 1, `share` of the way through his tip. */
export const folded = (fold: Fold, share: number): number => ease((share - fold.from) / (1 - fold.from));

const _q = new THREE.Quaternion();
const _still = new THREE.Quaternion();

/** Poses everything but the root, which the tip itself writes. */
export function writeFold(fold: Fold, share: number): void {
  const w = folded(fold, share);
  const arms = ease((share - SLACK_FROM[0]) / (1 - SLACK_FROM[0]));
  const { hips, limbs } = fold;
  hips.quaternion.copy(fold.toRoot).multiply(_q.slerpQuaternions(_still, fold.bend, w));
  hips.quaternion.multiply(_q.setFromAxisAngle(UP, fold.turn * ease(share / TURN_TO))).multiply(fold.hipsFrom);
  for (const l of limbs) l.bone.quaternion.slerpQuaternions(l.from, l.to, l.arm ? arms : w);
}

const _e = new THREE.Vector3();

/** The lowest of his joints and limb ends over the ground, world units, as he is posed now. */
export function lowestEnd(ends: Fold['ends'], groundY: number): number {
  let low = Infinity;
  for (const { bone, tip } of ends) {
    const m = bone.matrixWorld;
    low = Math.min(low, m.elements[13] - groundY);
    if (tip) low = Math.min(low, _e.copy(tip).applyMatrix4(m).y - groundY);
  }
  return low;
}

/** How far to lift him, `share` of the way through his tip, so that no joint is under the ground; 0 or less where none is. */
export function liftOut(fold: Fold, share: number, groundY: number): number {
  const at = JOINT_UP / MESH_UNITS_PER_TILE;
  return fold.low + (at - fold.low) * folded(fold, share) - lowestEnd(fold.ends, groundY);
}

function endsOf(root: THREE.Bone): Fold['ends'] {
  const out: { bone: THREE.Bone; tip: THREE.Vector3 | null }[] = [];
  root.traverse((o) => {
    const part = /_(pelvis|spine|head|thigh|shin|foot|forearm|hand)(_[LRfr])?$/.exec(o.name)?.[1];
    if (!part) return;
    const size = o.getWorldScale(new THREE.Vector3()).x * MESH_UNITS_PER_TILE;
    const long = o.children.some((c) => (c as THREE.Bone).isBone) || !(size > 0) ? 0 : part === 'shin' ? SHIN_M : part === 'forearm' ? FOREARM_M : 0;
    out.push({ bone: o as THREE.Bone, tip: long > 0 ? new THREE.Vector3(0, long / size, 0) : null });
  });
  return out;
}

function foldOf(root: THREE.Bone, hips: THREE.Bone, tip: Tip, hipsLanded: THREE.Quaternion, up: number, limbs: Fold['limbs'], from: number): Fold {
  // Before the tip: the landed turn, a quarter turn back.
  const axis = UP.clone().cross(tip.direction).normalize();
  const upright = new THREE.Quaternion().setFromAxisAngle(axis, -Math.PI / 2).multiply(hipsLanded);
  const hipsFrom = hips.getWorldQuaternion(new THREE.Quaternion());
  const way = upright.multiply(hipsFrom.clone().invert());
  const turn = 2 * Math.atan2(way.y, way.w);
  const about = Math.atan2(Math.sin(turn), Math.cos(turn));
  const at = hips.getWorldPosition(new THREE.Vector3()).sub(root.getWorldPosition(new THREE.Vector3()));
  const ends = endsOf(root);
  return {
    from,
    head: ends.find((e) => /_head$/.test(e.bone.name))?.bone ?? null,
    hips,
    ends,
    low: Math.min(JOINT_UP / MESH_UNITS_PER_TILE, lowestEnd(ends, tip.groundY)),
    toRoot: root.getWorldQuaternion(new THREE.Quaternion()).invert(),
    hipsFrom,
    turn: about,
    bend: way.multiply(_q.setFromAxisAngle(UP, about).invert()).normalize(),
    limbs,
    rise: up + at.x * tip.direction.x + at.z * tip.direction.z,
  };
}

interface Held {
  q?: THREE.Quaternion;
  p?: THREE.Vector3;
  s?: THREE.Vector3;
}

/** The pose a clip holds, by bone; read once a clip. */
const held = new WeakMap<THREE.AnimationClip, ReadonlyMap<string, Held>>();

function heldPose(clip: THREE.AnimationClip): ReadonlyMap<string, Held> {
  let pose = held.get(clip);
  if (pose) return pose;
  const out = new Map<string, Held>();
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.');
    const [bone, what] = [track.name.slice(0, dot), track.name.slice(dot + 1)];
    const at = out.get(bone) ?? {};
    out.set(bone, at);
    const last = track.values.length - track.getValueSize();
    if (what === 'quaternion') at.q = new THREE.Quaternion().fromArray(track.values, last);
    if (what === 'scale') at.s = new THREE.Vector3().fromArray(track.values, last);
    if (what === 'position') at.p = new THREE.Vector3().fromArray(track.values, last);
  }
  held.set(clip, (pose = out));
  return pose;
}

/** A matrix's turn, whatever size it has: a compressed file keeps its scale in these. */
function turnOf(m: THREE.Matrix4): THREE.Quaternion {
  const q = new THREE.Quaternion();
  m.decompose(new THREE.Vector3(), q, new THREE.Vector3());
  return q;
}

/**
 * What is no man's (a launcher on its stand, a heap of soil) goes where the wreck clip has it, or out of sight if the clip hides it,
 * when the men stay and the clip is not played. `men` are the roots that lived; the wreck's own bodies stay hidden.
 */
export function layRest(unit: THREE.Object3D, wreck: THREE.AnimationClip | undefined, men: ReadonlySet<THREE.Object3D>): void {
  if (!wreck) return;
  const pose = heldPose(wreck);
  unit.traverse((o) => {
    if (!(o as THREE.Bone).isBone || (o.parent as THREE.Bone | null)?.isBone || men.has(o) || /_root$/.test(o.name)) return;
    const at = pose.get(o.name);
    if (at?.q) o.quaternion.copy(at.q);
    if (at?.p) o.position.copy(at.p);
    if (at?.s) o.scale.copy(at.s);
  });
}

/** A man the squad had lost before: his whole figure is drawn at no size. Read off the matrix, for `getWorldScale` answers 1 for it. */
export const isLost = (root: THREE.Bone): boolean => new THREE.Vector3().setFromMatrixColumn(root.matrixWorld, 0).lengthSq() < 1e-12;

/** Which side of him a limb was built on: over 0 on his +z side. */
function sideOf(unit: THREE.Object3D, bone: THREE.Bone): number {
  let z = 0;
  unit.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (z !== 0 || !mesh.isSkinnedMesh) return;
    const place = (b: THREE.Object3D | null): THREE.Vector3 | null => {
      const i = mesh.skeleton.bones.indexOf(b as THREE.Bone);
      return i < 0 ? null : new THREE.Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[i].clone().invert());
    };
    let hips: THREE.Object3D | null = bone;
    while (hips && !/_pelvis$/.test(hips.name)) hips = hips.parent;
    const [a, b] = [place(bone), place(hips)];
    if (a && b) z = a.z - b.z;
  });
  return z;
}

/** Which way each bone points in the pose the file was built in, in the unit's own space: a kit man on his feet, facing +x. */
function builtTurns(unit: THREE.Object3D): Map<THREE.Bone, THREE.Quaternion> {
  const out = new Map<THREE.Bone, THREE.Quaternion>();
  const m = new THREE.Matrix4();
  unit.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    mesh.skeleton.bones.forEach((b, i) => {
      if (!out.has(b)) out.set(b, turnOf(m.copy(mesh.skeleton.boneInverses[i]).invert()));
    });
  });
  return out;
}

/**
 * The ways he can go down, the best first: straight, along the way he falls, on his face or on his back, whichever he is nearer; or bent
 * as he is, on his side. Straight, his legs are a little apart, one more than the other, and each arm is up past his head or down by his
 * side, whichever it is nearer, so that no hand crosses the whole of him in a third of a second. `slack` picks the leg. None for a body
 * that is no man (a dog, a bike).
 */
export function foldsOf(unit: THREE.Object3D, root: THREE.Bone, tip: Tip, slack: number): Fold[] {
  const parts = new Map<string, THREE.Bone>();
  root.traverse((o) => {
    const part = /_(pelvis|spine|neck|head|upperarm_[LR]|forearm_[LR]|thigh_[LRfr]|shin_[LRfr])$/.exec(o.name);
    if (part) parts.set(part[1], o as THREE.Bone);
  });
  const hips = parts.get('pelvis');
  const spine = parts.get('spine');
  if (!hips || !spine || hips.parent !== root || spine.parent !== hips || isLost(root)) return [];
  const built = builtTurns(unit);
  const builtHips = built.get(hips);
  if (!builtHips) return [];
  // The way he faces now, from how his hips have turned since he was built.
  const faces = new THREE.Vector3(1, 0, 0).applyQuaternion(hips.getWorldQuaternion(new THREE.Quaternion()).multiply(builtHips.clone().invert()));
  const front = tip.direction.clone().multiplyScalar(faces.dot(tip.direction) >= 0 ? 1 : -1);
  const facing = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(-front.z, front.x));
  const side = new THREE.Vector3(0, 0, 1).applyQuaternion(facing);
  // His world turn for each bone, before the tip: along his length, or the way a limb goes.
  const turns = new Map<THREE.Object3D, THREE.Quaternion>();
  const limbs: { bone: THREE.Bone; from: THREE.Quaternion; to: THREE.Quaternion; arm: boolean }[] = [];
  // A bone turned the least it takes to point along `way`, for a man who faces `frame`.
  const pointed = (b: THREE.Quaternion, frame: THREE.Quaternion, way: THREE.Vector3): THREE.Quaternion => {
    const q = frame.clone().multiply(b);
    return q.premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0).applyQuaternion(q), way));
  };
  const set = (name: string, way: THREE.Vector3): void => {
    const bone = parts.get(name);
    const b = bone && built.get(bone);
    const up = bone && turns.get(bone.parent as THREE.Object3D);
    if (!bone || !b || (bone !== hips && !up)) return;
    const q = pointed(b, facing, way);
    turns.set(bone, q);
    if (up) limbs.push({ bone, from: bone.quaternion.clone(), to: up.clone().invert().multiply(q), arm: ARM.test(name) });
  };
  for (const name of ['pelvis', 'spine', 'neck', 'head']) set(name, UP);
  // Out from his length by `angle`, on the side the limb is on.
  const out = (bone: THREE.Bone, angle: number, down: boolean): THREE.Vector3 => {
    const which = Math.sign(sideOf(unit, bone)) || 1;
    return UP.clone().multiplyScalar(down ? -Math.cos(angle) : Math.cos(angle)).addScaledVector(side, which * Math.sin(angle));
  };
  for (const s of ['L', 'R']) {
    const upper = parts.get(`upperarm_${s}`);
    const fore = parts.get(`forearm_${s}`);
    if (!upper || !fore) continue;
    const hand = new THREE.Vector3(0, 1, 0).applyQuaternion(fore.getWorldQuaternion(new THREE.Quaternion()));
    const down = hand.y + 0.5 * (fore.getWorldPosition(_e).y - upper.getWorldPosition(new THREE.Vector3()).y) * MESH_UNITS_PER_TILE < 0;
    set(`upperarm_${s}`, out(upper, down ? ARM_DOWN_OUT : 2 * ARM_UP_OUT, down));
    set(`forearm_${s}`, out(upper, down ? ARM_DOWN_OUT / 3 : ARM_UP_OUT / 3, down));
  }
  ['L', 'R', 'f', 'r'].forEach((s, i) => {
    const thigh = parts.get(`thigh_${s}`);
    if (!thigh) return;
    const way = out(thigh, LEG_OUT[(i + slack) % 2], true);
    set(`thigh_${s}`, way);
    set(`shin_${s}`, way);
  });
  const upright = turns.get(hips);
  if (!upright) return [];
  const quarter = new THREE.Quaternion().setFromAxisAngle(UP.clone().cross(tip.direction).normalize(), Math.PI / 2);
  // On his side: his own pose, turned so that he faces across the fall, the shorter way round.
  const across = side.clone().multiplyScalar(side.dot(faces) >= 0 ? 1 : -1);
  const about = new THREE.Quaternion().setFromUnitVectors(faces.setY(0).normalize(), across);
  const round = about.clone().multiply(hips.getWorldQuaternion(new THREE.Quaternion()));
  // ...and his arms dropped in front of him: the one on top hangs down to the ground, the one under him lies along it.
  const chest = about.multiply(spine.getWorldQuaternion(new THREE.Quaternion()));
  const onSide = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(-across.z, across.x));
  const left = new THREE.Vector3(0, 0, 1).applyQuaternion(onSide);
  const arms: { bone: THREE.Bone; from: THREE.Quaternion; to: THREE.Quaternion; arm: boolean }[] = [];
  for (const s of ['L', 'R']) {
    let up = chest;
    for (const name of [`upperarm_${s}`, `forearm_${s}`]) {
      const bone = parts.get(name);
      const b = bone && built.get(bone);
      if (!bone || !b) break;
      const under = sideOf(unit, parts.get(`upperarm_${s}`) as THREE.Bone) * left.dot(tip.direction) > 0;
      const way = across.clone().addScaledVector(UP, name.startsWith('upper') ? -0.4 : 0.2).addScaledVector(tip.direction, under ? 0 : 0.6);
      const q = pointed(b, onSide, way.normalize());
      arms.push({ bone, from: bone.quaternion.clone(), to: up.clone().invert().multiply(q), arm: true });
      up = q;
    }
  }
  const slackHips = quarter.clone().multiply(upright);
  return [
    ...SLACK_FROM.map((from) => foldOf(root, hips, tip, slackHips, HIPS_UP / MESH_UNITS_PER_TILE, limbs, from)),
    foldOf(root, hips, tip, quarter.multiply(round), HIPS_UP_ON_SIDE / MESH_UNITS_PER_TILE, arms, SLACK_FROM[0]),
  ];
}
