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
import { recordGroundSupport, type GroundSupport } from './ground-support';
import { MESH_UNITS_PER_TILE } from './mesh-anim';
import { isSilhouette } from './silhouette';

export const ARM = /arm_|hand_|finger/;
const UP = new THREE.Vector3(0, 1, 0);

/** How a slack man lies, metres and radians: his hips over the ground, and each limb's way out from his length. */
const HIPS_UP = 0.125;
const HIPS_UP_ON_SIDE = 0.18;
const LEG_OUT = [0.1, 0.32] as const;
const ARM_UP_OUT = 0.55;
const ARM_DOWN_OUT = 0.45;
/** On his face, his head turns aside; on his side, the leg on top falls forward to the ground. Radians. */
const FACE_ASIDE = 0.9;
const TOP_LEG_DOWN = 0.45;
/** What he was holding lies this far outside his hand, metres. */
const DROPPED_BESIDE = 0.12;
/** Anything of a forearm this far out from it is a thing he holds, metres. */
const HELD_OUT_M = 0.2;
export const HELD = /_(weapon|shield|tube|plate|bag|sling|round|binos)$/;
/** The middle of a limb's end lies this far over the ground, metres, and the middle of his head or his hips this much further. */
const JOINT_UP = 0.05;
const TRUNK_UP = 0.06;
/** And no more of his head and neck than this is under it: a sniper's hood reaches far below the middle of his head. */
const HOOD_UNDER = 0.1;

/** When a man who straightens starts to, as shares of the time he takes to tip: the first that does not lift him (`beginMeshDeath`). */
const SLACK_FROM = [0.2, 0.3, 0.45] as const;
/** And when he has turned to come down on his face or his back. */
const TURN_TO = 0.75;

interface Limb {
  readonly bone: THREE.Bone;
  readonly from: THREE.Quaternion;
  readonly to: THREE.Quaternion;
  readonly arm: boolean;
  /** Where the limb is joined on, in its bone's space, and its bone's place, for a man whose bones are not in his joints. */
  readonly joint: THREE.Vector3 | null;
  readonly place: THREE.Vector3;
}

export interface Fold {
  /** When he starts to straighten, as a share of his tip. */
  readonly from: number;
  /** His head, and the middle of it in its bone's space. */
  readonly head: { readonly bone: THREE.Bone; readonly at: readonly THREE.Vector3[] } | null;
  readonly hips: THREE.Bone;
  /** Takes a turn of the hips in the world, before the tip, to one in the root's space. */
  readonly toRoot: THREE.Quaternion;
  readonly hipsFrom: THREE.Quaternion;
  /** The way to how he will lie: first a turn about his own length, radians, then the rest. */
  readonly turn: number;
  readonly bend: THREE.Quaternion;
  readonly limbs: readonly Limb[];
  /** What of him can reach the ground first, in its bone's space: both ends of each limb, the middle of his head and of his hips, and his
   *  headgear. */
  readonly ends: readonly { readonly bone: THREE.Bone; readonly at: readonly THREE.Vector3[]; readonly up: number }[];
  /** What he was holding, and where in its parent's space it goes (`letGo`). */
  readonly held: readonly { readonly bone: THREE.Bone; readonly q: readonly [THREE.Quaternion, THREE.Quaternion]; readonly p: readonly [THREE.Vector3, THREE.Vector3] }[];
  /** How far over the ground the lowest of them was at the kill, world units, and no more than it is held at. */
  readonly low: number;
  /** How much higher he must land than a quarter turn puts him, world units: by his hips at first, and by all of him once a way is chosen. */
  readonly rise: number;
}

/** What `foldsOf` is told of the tip: the way he falls and the ground, both in the world. */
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
const _e = new THREE.Vector3();

/** Poses everything but the root, which the tip itself writes. */
export function writeFold(fold: Fold, share: number): void {
  const w = folded(fold, share);
  const arms = ease((share - SLACK_FROM[0]) / (1 - SLACK_FROM[0]));
  const { hips, limbs } = fold;
  hips.quaternion.copy(fold.toRoot).multiply(_q.slerpQuaternions(_still, fold.bend, w));
  hips.quaternion.multiply(_q.setFromAxisAngle(UP, fold.turn * ease(share / TURN_TO))).multiply(fold.hipsFrom);
  for (const l of limbs) {
    l.bone.quaternion.slerpQuaternions(l.from, l.to, l.arm ? arms : w);
    // Turned about the joint: what the joint would move by is taken off the bone's place.
    if (l.joint) l.bone.position.copy(l.place).add(_e.copy(l.joint).applyQuaternion(l.from)).sub(_e.copy(l.joint).applyQuaternion(l.bone.quaternion));
  }
  for (const h of fold.held) {
    h.bone.quaternion.slerpQuaternions(h.q[0], h.q[1], arms);
    h.bone.position.lerpVectors(h.p[0], h.p[1], arms);
  }
}

/** The lowest end of any part of him over the ground, world units, as he is posed now. */
export function lowestEnd(ends: Fold['ends'], groundY: number): number {
  let low = Infinity;
  for (const { bone, at, up } of ends) for (const p of at) low = Math.min(low, _e.copy(p).applyMatrix4(bone.matrixWorld).y - groundY - up);
  return low;
}

/** How far to lift him, `share` of the way through his tip, so that no part of him is under the ground; 0 or less where none is. */
export function liftOut(fold: Fold, share: number, groundY: number): number {
  const at = JOINT_UP / MESH_UNITS_PER_TILE;
  return fold.low + (at - fold.low) * folded(fold, share) - lowestEnd(fold.ends, groundY);
}

/** One bone's flesh, in the bone's own space: some of its outermost vertices, the middle one
 *  along each axis (a radio's mast does not move it), and the middles of its two ends along the bone. */
interface Flesh {
  readonly points: readonly THREE.Vector3[];
  readonly middle: THREE.Vector3;
  readonly ends: readonly [THREE.Vector3, THREE.Vector3];
}

const middleOf = (points: readonly THREE.Vector3[]): THREE.Vector3 => points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(points.length);

/** By a file's kept vertices, which every unit of it shares: read once. */
const fleshes = new WeakMap<GroundSupport, ReadonlyMap<string, Flesh>>();

/** Every bone's flesh, by the bone's name. The bones do not say it: the Charge Squad's men are built leaning on upright bones. */
function fleshOf(unit: THREE.Object3D): ReadonlyMap<string, Flesh> {
  const points = new Map<string, THREE.Vector3[]>();
  let key: GroundSupport | null = null;
  let known: ReadonlyMap<string, Flesh> | undefined;
  unit.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (known || !mesh.isSkinnedMesh || isSilhouette(mesh)) return;
    const support = recordGroundSupport(mesh);
    if (!support) return;
    known = fleshes.get((key ??= support));
    if (known) return;
    for (let k = 0; k < support.count; k++) {
      const b = support.heaviest[k];
      const name = mesh.skeleton.bones[b].name;
      let of = points.get(name);
      if (!of) points.set(name, (of = []));
      of.push(new THREE.Vector3().fromArray(support.position, k * 3).applyMatrix4(mesh.skeleton.boneInverses[b]));
    }
  });
  if (known) return known;
  const out = new Map<string, Flesh>();
  for (const [name, of] of points) {
    of.sort((a, b) => a.y - b.y);
    const some = Math.max(1, Math.floor(of.length / 4));
    const median = (axis: 'x' | 'y' | 'z'): number => of.map((p) => p[axis]).sort((a, b) => a - b)[of.length >> 1];
    out.set(name, { points: of, middle: new THREE.Vector3(median('x'), median('y'), median('z')), ends: [middleOf(of.slice(0, some)), middleOf(of.slice(-some))] });
  }
  if (key) fleshes.set(key, out);
  return out;
}

const LIMB = /_(thigh|shin|foot|forearm|hand)_[LRfr]$/;
const TRUNK = /_(pelvis|head)$/;

function endsOf(root: THREE.Bone, flesh: ReadonlyMap<string, Flesh>): Fold['ends'] {
  const out: { bone: THREE.Bone; at: readonly THREE.Vector3[]; up: number }[] = [];
  root.traverse((o) => {
    const of = flesh.get(o.name);
    if (of && LIMB.test(o.name)) out.push({ bone: o as THREE.Bone, at: of.ends, up: 0 });
    if (of && TRUNK.test(o.name)) out.push({ bone: o as THREE.Bone, at: [of.middle], up: TRUNK_UP / MESH_UNITS_PER_TILE });
    if (of && /_(head|neck)$/.test(o.name)) out.push({ bone: o as THREE.Bone, at: of.points, up: -(HOOD_UNDER + JOINT_UP) / MESH_UNITS_PER_TILE });
  });
  return out;
}

/**
 * GH-3170: what a man was holding falls beside his nearer hand and lies flat, along him. It hangs from his spine, not from his hands: left
 * alone it stayed where he had aimed it, up in the air over a man on his back and in the ground under one on his face. Asked for with the
 * man posed as he will lie.
 */
export function letGo(unit: THREE.Object3D, root: THREE.Bone, tip: Tip): Fold['held'] {
  const flesh = fleshOf(unit);
  const hands: THREE.Vector3[] = [];
  const things: THREE.Bone[] = [];
  let spine: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (/_spine$/.test(o.name)) spine = o;
    if (/_forearm_[LR]$/.test(o.name)) {
      const hand = o.children.find((c) => /_hand_[LR]$/.test(c.name)) ?? o;
      const of = flesh.get(hand.name) ?? flesh.get(o.name);
      if (of) hands.push(of.ends[1].clone().applyMatrix4(hand.matrixWorld));
    }
    if (HELD.test(o.name) && flesh.has(o.name) && !isLost(o as THREE.Bone)) things.push(o as THREE.Bone);
  });
  if (spine === null || hands.length === 0) return [];
  const chest = (spine as THREE.Object3D).getWorldPosition(new THREE.Vector3());
  const across = UP.clone().cross(tip.direction).normalize();
  return things.map((bone) => {
    const points = (flesh.get(bone.name) as Flesh).points.map((p) => p.clone().applyMatrix4(bone.matrixWorld));
    const middle = middleOf(points);
    const furthest = (from: (p: THREE.Vector3) => number): THREE.Vector3 => points.reduce((a, b) => (from(b) > from(a) ? b : a));
    // Its length, and its width: whichever way it is thickest across that.
    const end = furthest((p) => p.distanceToSquared(middle));
    const long = end.clone().sub(furthest((p) => p.distanceToSquared(end))).normalize();
    const off = (p: THREE.Vector3): THREE.Vector3 => p.clone().sub(middle).addScaledVector(long, -p.clone().sub(middle).dot(long));
    const wide = off(furthest((p) => off(p).lengthSq())).normalize();
    const flatLong = tip.direction.clone().multiplyScalar(long.dot(tip.direction) >= 0 ? 1 : -1);
    const flatWide = across.clone().multiplyScalar(wide.dot(across) >= 0 ? 1 : -1);
    const frame = (a: THREE.Vector3, b: THREE.Vector3): THREE.Matrix4 => new THREE.Matrix4().makeBasis(a, b, a.clone().cross(b));
    const turn = new THREE.Quaternion().setFromRotationMatrix(frame(flatLong, flatWide).multiply(frame(long, wide).transpose())).normalize();
    const flat = points.map((p) => p.clone().sub(middle).applyQuaternion(turn));
    // The nearer hand, once: a man with a shield and a rifle lets one go from each.
    hands.sort((a, b) => a.distanceToSquared(middle) - b.distanceToSquared(middle));
    const hand = hands.length > 1 ? (hands.shift() as THREE.Vector3) : hands[0];
    const outward = hand.clone().sub(chest).dot(across) >= 0 ? 1 : -1;
    // Its near edge that far out from the hand.
    const near = Math.min(...flat.map((p) => outward * p.dot(across)));
    const to = hand.clone().addScaledVector(across, outward * (DROPPED_BESIDE / MESH_UNITS_PER_TILE - near));
    to.y = tip.groundY - Math.min(...flat.map((p) => p.y));
    const parent = bone.parent as THREE.Object3D;
    const place = bone.getWorldPosition(new THREE.Vector3()).sub(middle).applyQuaternion(turn).add(to);
    const lies = parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(turn).multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
    return { bone, q: [bone.quaternion.clone(), lies], p: [bone.position.clone(), parent.worldToLocal(place)] };
  });
}

function foldOf(root: THREE.Bone, hips: THREE.Bone, tip: Tip, hipsLanded: THREE.Quaternion, up: number, limbs: Fold['limbs'], from: number, flesh: ReadonlyMap<string, Flesh>): Fold {
  // Before the tip: the landed turn, a quarter turn back.
  const axis = UP.clone().cross(tip.direction).normalize();
  const upright = new THREE.Quaternion().setFromAxisAngle(axis, -Math.PI / 2).multiply(hipsLanded);
  const hipsFrom = hips.getWorldQuaternion(new THREE.Quaternion());
  const way = upright.multiply(hipsFrom.clone().invert());
  const turn = 2 * Math.atan2(way.y, way.w);
  const about = Math.atan2(Math.sin(turn), Math.cos(turn));
  const at = hips.getWorldPosition(new THREE.Vector3()).sub(root.getWorldPosition(new THREE.Vector3()));
  const ends = endsOf(root, flesh);
  // `up` is for the middle of his hips and not for the joint in them: led by the joint, a Charge Squad man lay 0.14 m in the air.
  const middle = flesh.get(hips.name)?.middle.clone().multiplyScalar(hips.getWorldScale(new THREE.Vector3()).x).applyQuaternion(hipsLanded).y ?? 0;
  return {
    from,
    head: ends.find((e) => /_head$/.test(e.bone.name)) ?? null,
    hips,
    ends,
    low: Math.min(JOINT_UP / MESH_UNITS_PER_TILE, lowestEnd(ends, tip.groundY)),
    toRoot: root.getWorldQuaternion(new THREE.Quaternion()).invert(),
    hipsFrom,
    turn: about,
    bend: way.multiply(_q.setFromAxisAngle(UP, about).invert()).normalize(),
    limbs,
    held: [],
    rise: up - middle + at.x * tip.direction.x + at.z * tip.direction.z,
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

/** How far forward a man is built leaning on bones that stand upright, radians: 20 degrees in the Charge Squad (`REST_LEAN_RAD`, rig.py). */
function leanOf(unit: THREE.Object3D, head: THREE.Bone | undefined, flesh: ReadonlyMap<string, Flesh>): number {
  const of = head && flesh.get(head.name);
  let lean = 0;
  unit.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    const i = lean === 0 && of && mesh.isSkinnedMesh ? mesh.skeleton.bones.indexOf(head) : -1;
    if (i < 0) return;
    const rest = mesh.skeleton.boneInverses[i].clone().invert();
    const at = (of as Flesh).middle.clone().applyMatrix4(rest);
    lean = Math.atan2(at.x - rest.elements[12], at.y);
  });
  // A face is a hand's breadth in front of its bone.
  return lean > 0.2 ? lean : 0;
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
  const flesh = fleshOf(unit);
  const size = MESH_UNITS_PER_TILE * hips.getWorldScale(new THREE.Vector3()).x;
  const lean = leanOf(unit, parts.get('head'), flesh);
  const unlean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), lean);
  const builtHips = built.get(hips);
  if (!builtHips) return [];
  // The way he faces now, from how his hips have turned since he was built.
  const faces = new THREE.Vector3(1, 0, 0).applyQuaternion(hips.getWorldQuaternion(new THREE.Quaternion()).multiply(builtHips.clone().invert()));
  const front = tip.direction.clone().multiplyScalar(faces.dot(tip.direction) >= 0 ? 1 : -1);
  const facing = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(-front.z, front.x));
  const side = new THREE.Vector3(0, 0, 1).applyQuaternion(facing);
  // His world turn for each bone, before the tip: along his length, or the way a limb goes.
  const turns = new Map<THREE.Object3D, THREE.Quaternion>();
  const limbs: Limb[] = [];
  const limb = (bone: THREE.Bone, to: THREE.Quaternion, arm: boolean): Limb => ({
    bone,
    from: bone.quaternion.clone(),
    to,
    arm,
    joint: (lean !== 0 && flesh.get(bone.name)?.ends[0].clone().multiply(bone.scale)) || null,
    place: bone.position.clone(),
  });
  // What he holds may be part of his forearm (an officer's radio): the arm rolled, about `way`, until that lies flat.
  const level = (bone: THREE.Bone, q: THREE.Quaternion, way: THREE.Vector3): THREE.Quaternion => {
    let out: THREE.Vector3 | null = null;
    for (const p of /_forearm_/.test(bone.name) ? (flesh.get(bone.name)?.points ?? []) : []) {
      const off = p.clone().applyQuaternion(q);
      off.addScaledVector(way, -off.dot(way));
      if (off.length() > Math.max(HELD_OUT_M / size, out?.length() ?? 0)) out = off;
    }
    const flat = way.clone().cross(tip.direction);
    if (!out || flat.lengthSq() < 1e-4) return q;
    flat.normalize().multiplyScalar(flat.dot(out) >= 0 ? 1 : -1);
    const roll = Math.atan2(way.dot(out.clone().cross(flat)), out.dot(flat));
    return new THREE.Quaternion().setFromAxisAngle(way, roll).multiply(q);
  };
  // A bone turned the least it takes to point along `way`, for a man who faces `frame`.
  const pointed = (b: THREE.Quaternion, frame: THREE.Quaternion, way: THREE.Vector3): THREE.Quaternion => {
    const limb = new THREE.Vector3(0, 1, 0).applyQuaternion(b).applyQuaternion(frame);
    return new THREE.Quaternion().setFromUnitVectors(limb, way).multiply(frame).multiply(unlean).multiply(b);
  };
  const set = (name: string, way: THREE.Vector3): void => {
    const bone = parts.get(name);
    const b = bone && built.get(bone);
    const up = bone && turns.get(bone.parent as THREE.Object3D);
    if (!bone || !b || (bone !== hips && !up)) return;
    const q = level(bone, pointed(b, facing, way), way);
    turns.set(bone, q);
    if (up) limbs.push(limb(bone, up.clone().invert().multiply(q), ARM.test(name)));
  };
  for (const name of ['pelvis', 'spine', 'neck', 'head']) set(name, UP);
  const last = limbs[limbs.length - 1];
  if (faces.dot(tip.direction) >= 0 && last?.bone === parts.get('head')) {
    const neck = turns.get(last.bone.parent as THREE.Object3D) as THREE.Quaternion;
    const aside = new THREE.Quaternion().setFromAxisAngle(UP, slack % 2 ? FACE_ASIDE : -FACE_ASIDE);
    last.to.copy(neck.clone().invert().multiply(aside).multiply(turns.get(last.bone) as THREE.Quaternion));
  }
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
  const arms: Limb[] = [];
  const down = tip.direction;
  // Where each bone is turned to, on his side and before the tip; and the way from one joint to another.
  const now = new Map<THREE.Object3D, THREE.Quaternion>();
  const turnTo = (bone: THREE.Bone, q: THREE.Quaternion): void => {
    now.set(bone, q);
    const up = now.get(bone.parent as THREE.Object3D) ?? about.clone().multiply((bone.parent as THREE.Object3D).getWorldQuaternion(new THREE.Quaternion()));
    arms.push(limb(bone, up.clone().invert().multiply(q), true));
  };
  const turned = (bone: THREE.Bone): THREE.Quaternion => about.clone().multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
  const wayOf = (from: THREE.Object3D, to: THREE.Object3D): THREE.Vector3 =>
    to.getWorldPosition(new THREE.Vector3()).sub(from.getWorldPosition(new THREE.Vector3())).applyQuaternion(about).normalize();
  // The turn that takes `way` to `by` radians below level.
  const lay = (way: THREE.Vector3, by: number): THREE.Quaternion => {
    const axis = way.clone().cross(down);
    return axis.lengthSq() < 1e-4 ? new THREE.Quaternion() : new THREE.Quaternion().setFromAxisAngle(axis.normalize(), by - Math.asin(Math.min(1, Math.max(-1, way.dot(down)))));
  };
  // His trunk lies along the ground, from his hips to his neck...
  const top = parts.get('neck') ?? parts.get('head');
  turnTo(spine, (top ? lay(wayOf(spine, top), 0) : new THREE.Quaternion()).multiply(turned(spine)));
  // ...and his head with it, on a slack neck...
  const head = parts.get('head');
  const face = head && flesh.get(head.name)?.middle.clone().applyMatrix4(head.matrixWorld);
  if (top && face) turnTo(top, lay(face.sub(top.getWorldPosition(new THREE.Vector3())).applyQuaternion(about).normalize(), 0).multiply(turned(top)));
  // ...his arms dropped in front of him: the one on top hangs down to the ground, the one under him lies along it...
  const onSide = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(-across.z, across.x));
  const left = new THREE.Vector3(0, 0, 1).applyQuaternion(onSide);
  const isUnder = (bone: THREE.Bone): boolean => sideOf(unit, bone) * left.dot(down) > 0;
  for (const s of ['L', 'R']) {
    const upper = parts.get(`upperarm_${s}`);
    if (!upper) continue;
    for (const name of [`upperarm_${s}`, `forearm_${s}`]) {
      const bone = parts.get(name);
      const b = bone && built.get(bone);
      if (!bone || !b) break;
      const way = across.clone().addScaledVector(UP, name.startsWith('upper') ? -0.4 : 0.2).addScaledVector(down, isUnder(upper) ? 0 : 0.6).normalize();
      turnTo(bone, level(bone, pointed(b, onSide, way), way));
    }
  }
  // ...and his legs bent as they were, the one under him flat on the ground and the one on top fallen forward to it.
  for (const s of ['L', 'R', 'f', 'r']) {
    const thigh = parts.get(`thigh_${s}`);
    const shin = parts.get(`shin_${s}`);
    if (!thigh || !shin) continue;
    // By the flesh of his thigh, not from joint to joint.
    const [hip, knee] = flesh.get(thigh.name)?.ends ?? [new THREE.Vector3(), new THREE.Vector3(0, 1, 0)];
    const long = knee.clone().sub(hip).applyQuaternion(turned(thigh)).normalize();
    const turn = lay(long, isUnder(thigh) ? 0 : TOP_LEG_DOWN);
    const foot = flesh.get(shin.name)?.ends[1].clone().sub(flesh.get(shin.name)?.ends[0] ?? _e.set(0, 0, 0)).applyQuaternion(shin.getWorldQuaternion(new THREE.Quaternion())).applyQuaternion(about).applyQuaternion(turn);
    if (foot && isUnder(thigh)) {
      // His hip turns to lay the shin flat too.
      const along = long.clone().applyQuaternion(turn);
      const off = foot.addScaledVector(along, -foot.dot(along));
      const flat = along.clone().cross(down);
      if (off.lengthSq() > 1e-8 && flat.lengthSq() > 1e-4) {
        if (flat.dot(off) < 0) flat.negate();
        turn.premultiply(new THREE.Quaternion().setFromUnitVectors(off.normalize(), flat.normalize()));
      }
    }
    turnTo(thigh, turn.multiply(turned(thigh)));
  }
  const slackHips = quarter.clone().multiply(upright);
  return [
    ...SLACK_FROM.map((from) => foldOf(root, hips, tip, slackHips, HIPS_UP / MESH_UNITS_PER_TILE, limbs, from, flesh)),
    foldOf(root, hips, tip, quarter.multiply(round), HIPS_UP_ON_SIDE / MESH_UNITS_PER_TILE, arms, SLACK_FROM[0], flesh),
  ];
}
