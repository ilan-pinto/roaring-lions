/**
 * The bone-facing half of squad cohesion, recoil and the kneel
 * (`squad-motion.ts` is the arithmetic).
 *
 * A team GLB moves all its figures with one set of clips, so out of the box
 * three riflemen run in lockstep on rails, turn as one block and recoil on
 * the same frame. Here, for a team the motion pass marked as a squad
 * (`extras.rl_figures[].squad`):
 *
 *   * each figure gets its OWN clip player -- the team's clips split by the
 *     figure's bone prefix -- so it has its own phase, cadence and stance;
 *   * each figure's root bones are re-parented under a `Group` that the
 *     renderer moves and turns, so the man walks his own path to his slot
 *     (start/stop lag, drift, a wider spread when kneeling) and his legs
 *     face where he is going while his upper body turns to the aim;
 *
 * and for every figure that fires (squad or not), a recoil kick on its spine,
 * one figure per shot.
 *
 * The sim's position of the unit is never changed (invariant 4): every
 * figure is drawn relative to the renderer's own interpolated unit.
 */
import * as THREE from 'three';
import { liftHands, type HandRest } from './own-hands';
import type { ClipName } from '../../sheet';
import { clipScaleSignatures, type ClipPlayer } from './mesh-clip';
import type { Follower, KneelHeading, Lean, RecoilKind } from './squad-motion';
import type { SetOut } from './tend';

export interface FigureSpec {
  readonly prefix: string;
  readonly recoil: RecoilKind | null;
  readonly squad: boolean;
}

/** `extras.rl_figures`, validated. Anything malformed is dropped with a warning. */
export function parseFigureExtras(raw: unknown, label: string): FigureSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: FigureSpec[] = [];
  for (const f of raw) {
    const prefix = (f as { prefix?: unknown }).prefix;
    const recoil = (f as { recoil?: unknown }).recoil ?? null;
    if (typeof prefix !== 'string' || (recoil !== null && recoil !== 'rifle' && recoil !== 'mg' && recoil !== 'launcher')) {
      console.warn(`mesh-unit: ${label} has a malformed rl_figures entry -- dropped`);
      continue;
    }
    out.push({ prefix, recoil: recoil as RecoilKind | null, squad: (f as { squad?: unknown }).squad === true });
  }
  return out;
}

/** True when a track's node belongs to figure `prefix` (its body, its kneeler
 *  or walker variants, its weapon and its corpse). */
export function ownsTrack(prefix: string, trackName: string): boolean {
  const node = trackName.slice(0, trackName.lastIndexOf('.'));
  return node.startsWith(`${prefix}_`) || node.startsWith(`${prefix}k_`) || node.startsWith(`${prefix}w_`);
}

/**
 * The team's clips split per figure. `null` when any track belongs to no
 * figure -- a shared prop -- since a figure-split player would leave it
 * frozen; such a team keeps the one team player.
 */
export function splitClips(
  clips: ReadonlyMap<ClipName, THREE.AnimationClip>,
  prefixes: readonly string[]
): Map<string, Map<ClipName, THREE.AnimationClip>> | null {
  const out = new Map<string, Map<ClipName, THREE.AnimationClip>>(prefixes.map((p) => [p, new Map()]));
  for (const [name, clip] of clips) {
    const byFigure = new Map<string, THREE.KeyframeTrack[]>(prefixes.map((p) => [p, []]));
    for (const track of clip.tracks) {
      const owner = prefixes.find((p) => ownsTrack(p, track.name));
      if (!owner) return null;
      byFigure.get(owner)!.push(track);
    }
    for (const p of prefixes) {
      out.get(p)!.set(name, new THREE.AnimationClip(`${name}#${p}`, clip.duration, byFigure.get(p)!));
    }
  }
  return out;
}

export interface Kick {
  readonly at: number;
  readonly kind: RecoilKind;
  readonly rounds: number;
}

export interface FigureRig {
  readonly index: number;
  readonly prefix: string;
  readonly recoil: RecoilKind | null;
  readonly spine: THREE.Bone | null;
  /** His root bone, and his boots and shins. */
  readonly legs: { readonly root: THREE.Bone; readonly low: readonly THREE.Bone[] } | null;
  /** The suppression lean's other two joints (pass C2/C4). */
  readonly neck: THREE.Bone | null;
  readonly head: THREE.Bone | null;
  /** The lean this figure is drawn with now (`stepLean`). */
  lean: Lean;
  /** Spine, neck and head as the mixer left them, before this frame's kick, lean and aim went on top
   *  (`keepClean`, `putBackClean`). */
  readonly clean: { readonly bone: THREE.Bone; readonly q: THREE.Quaternion }[];
  /** GH-3184: his arms, once his hands have been put on a casualty (`own-hands.ts`). */
  hands: HandRest[] | null;
  /** True while the bones carry a turn that `clean` does not. */
  turned: boolean;
  /** Squad mode only from here down. */
  readonly group: THREE.Group | null;
  /** The figure's rest slot in the team's frame, metres (x forward, z right). */
  readonly slot: THREE.Vector3;
  readonly player: ClipPlayer | null;
  readonly follower: Follower;
  yaw: number;
  depth: number;
  lastDepth: number;
  /** Which way this man is going between standing and kneeling. */
  heading: KneelHeading;
  started: boolean;
  /** GH-3158: how far he has stepped from his marching place towards the man he treats, metres in the world, and the yaw
   *  that faces that man (null: he treats nobody). `tend.ts`. */
  tendX: number;
  tendZ: number;
  tendYaw: number | null;
  /** ... and the point on the ground he is bound for, metres in the world, while there is a man he goes to. */
  onGround: boolean;
  goX: number;
  goZ: number;
  /** GH-3158: from where he knelt to his place in the pull (`take-hold.ts`), while he rises. */
  rise: { readonly x: number; readonly z: number; readonly yaw: number } | null;
  /** ... and where he stands, in the world, when the man is put down: his first frame back on his own feet starts there. */
  start: { readonly x: number; readonly z: number; readonly yaw: number } | null;
  /** ... and how he stood there, bone by bone: he goes down to the man from that pose (`easeFrom`), not through the
   *  walk, which has his rifle in his hands. */
  ease: PoseEase | null;
  /** The height his clip gives his root, while he is drawn higher (`keepOffGround`). */
  rootY: number | null;
  kicks: Kick[];
  /** GH-3158: a tree this figure's clips drive that does not move with him: the casualty a medic team drags. */
  readonly apart: readonly THREE.Object3D[];
  /** What collapses this figure when a lost man is hidden (GH-707 P2): the squad
   *  group, or in a team drawn as one every bone tree the figure owns. */
  readonly hideNodes: readonly THREE.Object3D[];
  /** Each hide node's scale as built, restored when the figure rejoins. */
  readonly restScales: readonly THREE.Vector3[];
  /** False while the figure is hidden (`concealFigures`). */
  shown: boolean;
}

/** A figure on his way from one pose to the clip that plays now. */
export interface PoseEase {
  t: number;
  /** How long it takes, seconds. */
  readonly s: number;
  readonly bones: { readonly bone: THREE.Object3D; readonly fromQ: THREE.Quaternion; readonly fromP: THREE.Vector3; readonly q: THREE.Quaternion; readonly p: THREE.Vector3; put: boolean; /** Last frame, as drawn. */ drawn: { readonly q: THREE.Quaternion; readonly p: THREE.Vector3 } | null }[];
}
/** From his knee into the drag, and from the drag to his knee beside the man, seconds, unless the caller says. */
export const EASE_S = 0.35;

export interface SquadRig {
  readonly squad: boolean;
  readonly figures: FigureRig[];
  formationYaw: number;
  /** GH-3152: a medic team on its way to a man it will pull. */
  setOut: SetOut | null;
  shots: number;
  started: boolean;
  /** The unit's stance depth, and which way it was going, over the last few
   *  frames, for the stagger. */
  readonly depthHistory: { t: number; d: number; h: KneelHeading }[];
  /** True while a squad-mode team is drawn as ONE rig (a two-man team carrying a casualty). */
  asOne: boolean;
  /** GH-3152: the casualty in its hands, on his way from how he lay to the pull. */
  casualtyEase: PoseEase | null;
}

/** The bone that carries the casualty in a medic team's own GLB: the prefix of the figure whose clips drive it, then this. */
export const CASUALTY_BONE_SUFFIX = '_casualty';

function findBone(root: THREE.Object3D, name: string): THREE.Bone | null {
  let hit: THREE.Bone | null = null;
  root.traverse((o) => {
    if (!hit && (o as THREE.Bone).isBone && o.name === name) hit = o as THREE.Bone;
  });
  return hit;
}

/**
 * Build the rig for one instantiated entity. `figureClips` is the template's
 * per-figure split (null: no squad). Mutates the clone: in squad mode each
 * figure's root bones move under a fresh Group.
 */
export function buildSquadRig(
  root: THREE.Object3D,
  mixer: THREE.AnimationMixer,
  specs: readonly FigureSpec[],
  figureClips: ReadonlyMap<string, ReadonlyMap<ClipName, THREE.AnimationClip>> | null
): SquadRig | null {
  if (specs.length === 0) return null;
  const squad = figureClips !== null && specs.every((s) => s.squad);
  const figures: FigureRig[] = specs.map((s, index) => {
    const spine = findBone(root, `${s.prefix}_spine`);
    const neck = findBone(root, `${s.prefix}_neck`);
    const head = findBone(root, `${s.prefix}_head`);
    const rootBone = findBone(root, `${s.prefix}_root`);
    let group: THREE.Group | null = null;
    const slot = new THREE.Vector3();
    let player: ClipPlayer | null = null;
    let hideNodes: THREE.Object3D[] = [];
    const apart: THREE.Object3D[] = [];
    if (!squad && rootBone && rootBone.parent) {
      hideNodes = [...rootBone.parent.children].filter(
        (c) =>
          (c as THREE.Bone).isBone &&
          (c.name.startsWith(`${s.prefix}_`) || c.name.startsWith(`${s.prefix}k_`) || c.name.startsWith(`${s.prefix}w_`))
      );
    }
    if (squad && rootBone && rootBone.parent) {
      slot.set(rootBone.position.x, 0, rootBone.position.z);
      const parent = rootBone.parent;
      group = new THREE.Group();
      group.name = `${s.prefix}_figure`;
      parent.add(group);
      hideNodes = [group];
      const movers: THREE.Object3D[] = [];
      for (const c of [...parent.children]) {
        if (c === group || !(c as THREE.Bone).isBone) continue;
        if (c.name === `${s.prefix}${CASUALTY_BONE_SUFFIX}`) {
          apart.push(c);
          continue;
        }
        if (c.name.startsWith(`${s.prefix}_`) || c.name.startsWith(`${s.prefix}k_`) || c.name.startsWith(`${s.prefix}w_`)) movers.push(c);
      }
      for (const m of movers) group.add(m);
      const clips = figureClips!.get(s.prefix)!;
      const actions = new Map<ClipName, THREE.AnimationAction>();
      for (const [name, clip] of clips) actions.set(name, mixer.clipAction(clip));
      player = { actions, currentClip: null, clipScale: clipScaleSignatures(clips), fades: new Map() };
    }
    return {
      index,
      prefix: s.prefix,
      recoil: s.recoil,
      spine,
      legs: rootBone ? { root: rootBone, low: ['foot_L', 'foot_R', 'shin_L', 'shin_R'].map((n) => findBone(root, `${s.prefix}_${n}`)).filter((b) => b !== null) } : null,
      neck,
      head,
      lean: { spine: 0, neck: 0, head: 0 },
      clean: [spine, neck, head].filter((b) => b !== null).map((bone) => ({ bone, q: bone.quaternion.clone() })),
      hands: null,
      turned: false,
      group,
      slot,
      player,
      follower: { x: 0, z: 0, vx: 0, vz: 0 },
      yaw: 0,
      depth: 0,
      lastDepth: 0,
      heading: 'down',
      started: false,
      tendX: 0,
      tendZ: 0,
      tendYaw: null,
      onGround: false,
      goX: 0,
      goZ: 0,
      rise: null,
      start: null,
      ease: null,
      rootY: null,
      kicks: [],
      apart,
      hideNodes,
      restScales: hideNodes.map((n) => n.scale.clone()),
      shown: true,
    };
  });
  return { squad, figures, formationYaw: 0, setOut: null, shots: 0, started: false, depthHistory: [], asOne: false, casualtyEase: null };
}

const _q = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _axis = new THREE.Vector3();

/** Rotate `bone` in WORLD space by `angle` about the world-space `axis`,
 *  about its own origin. Its parent's world matrix must be current. */
export function rotateBoneWorld(bone: THREE.Bone, axis: THREE.Vector3, angle: number): void {
  if (angle === 0 || !bone.parent) return;
  bone.parent.getWorldQuaternion(_pq);
  _axis.copy(axis).applyQuaternion(_pq.clone().invert()).normalize();
  _q.setFromAxisAngle(_axis, angle);
  bone.quaternion.premultiply(_q);
}

/** Before a figure's upper body is turned: keep the pose the clip gave it. */
export function keepClean(f: FigureRig): void {
  for (const c of f.clean) c.q.copy(c.bone.quaternion);
  f.turned = true;
}

/**
 * Take last frame's turns off again. Call BEFORE anything plays or updates a clip.
 *
 * The mixer cannot be relied on for it: `PropertyMixer.apply` writes a bone only when its clip's
 * value changed, so on a frozen frame (the pause menu) the turned bone stayed, and the next turn
 * went on top of it, sixty times a second. Where the value did change the mixer overwrites this.
 */
export function putBackClean(rig: SquadRig): void {
  takePoseEaseOff(rig.casualtyEase);
  for (const f of rig.figures) {
    if (f.rootY !== null && f.legs) f.legs.root.position.y = f.rootY;
    f.rootY = null;
    if (f.hands) liftHands(f.hands);
    takePoseEaseOff(f.ease);
    if (!f.turned) continue;
    for (const c of f.clean) c.bone.quaternion.copy(c.q);
    f.turned = false;
  }
}

/** Keep the pose this figure stands in. The clip he is in has him at `at` and the next one at `to`, metres in the team's
 *  frame: his group makes up the difference, so the pose is kept as if he were at `to` already. */
export function easeFrom(f: FigureRig, at: { readonly x: number; readonly z: number }, to: { readonly x: number; readonly z: number }, s = EASE_S): PoseEase | null {
  if (!f.group) return null;
  const bones: PoseEase['bones'] = [];
  // Still on his way from another pose: what was drawn is between the two, and is no longer on his bones (`putBackClean`).
  const drawn = new Map((f.ease?.bones ?? []).map((b) => [b.bone, b.drawn]));
  f.group.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    const was = drawn.get(o) ?? null;
    const fromP = (was?.p ?? o.position).clone();
    if (o.parent === f.group) fromP.add(new THREE.Vector3(to.x - at.x, 0, to.z - at.z));
    bones.push(easeBone(o, (was?.q ?? o.quaternion).clone(), fromP));
  });
  return { t: 0, s, bones };
}

/** He is in the pose he was on his way to, but for his last few centimetres. */
export const easeDone = (f: FigureRig): boolean => f.ease === null || f.ease.t >= 0.85 * f.ease.s;

/** `bone`, on its way from (`fromQ`, `fromP`), in its parent's frame. */
export function easeBone(bone: THREE.Object3D, fromQ: THREE.Quaternion, fromP: THREE.Vector3): PoseEase['bones'][number] {
  return { bone, fromQ, fromP, q: new THREE.Quaternion(), p: new THREE.Vector3(), put: false, drawn: null };
}

/** Last frame's share of the old pose off again, before the mixer runs. */
export function takePoseEaseOff(e: PoseEase | null): void {
  for (const b of e?.bones ?? []) {
    if (!b.put) continue;
    b.drawn ??= { q: new THREE.Quaternion(), p: new THREE.Vector3() };
    b.drawn.q.copy(b.bone.quaternion);
    b.drawn.p.copy(b.bone.position);
    b.bone.quaternion.copy(b.q);
    b.bone.position.copy(b.p);
    b.put = false;
  }
}

/** After the mixer, before his upper body is turned: the clip's pose, less what is left of the one he came from. */
export function stepEase(f: FigureRig, dt: number): void {
  f.ease = stepPoseEase(f.ease, dt);
}

/** ... for any bones; null once nothing is left of the old pose. */
export function stepPoseEase(e: PoseEase | null, dt: number): PoseEase | null {
  if (!e) return null;
  const u = Math.min(1, e.t / e.s);
  e.t += dt;
  if (u >= 1) return null;
  const w = u * u * (3 - 2 * u);
  for (const b of e.bones) {
    b.q.copy(b.bone.quaternion);
    b.p.copy(b.bone.position);
    b.bone.quaternion.slerpQuaternions(b.fromQ, b.q, w);
    b.bone.position.lerpVectors(b.fromP, b.p, w);
    b.put = true;
  }
  return e;
}

const LOW_BONE = /_(foot|shin)_[LR]$/;
const undersides = new WeakMap<THREE.BufferGeometry, Map<string, THREE.Vector3[]>>();

/** The outermost points of each boot and shin of `sk`, in its bone's own frame. Taken at load (`holdMeshTemplateOnGpu`): once
 *  the figures are on the graphics card their vertices are let go. */
export function recordUndersides(sk: THREE.SkinnedMesh): void {
  const skin = sk.geometry.getAttribute('skinIndex');
  const at = sk.geometry.getAttribute('position');
  const byBone = new Map<string, THREE.Vector3[]>();
  sk.skeleton.bones.forEach((b, index) => {
    if (!LOW_BONE.test(b.name)) return;
    const all: THREE.Vector3[] = [];
    for (let k = 0; k < skin.count; k++) if (skin.getX(k) === index)
      all.push(new THREE.Vector3().fromBufferAttribute(at, k).applyMatrix4(sk.bindMatrix).applyMatrix4(sk.skeleton.boneInverses[index]));
    if (all.length === 0) return;
    const out = new Set<THREE.Vector3>();
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++)
      if (x !== 0 || y !== 0 || z !== 0) out.add(all.reduce((far, p) => ((p.x - far.x) * x + (p.y - far.y) * y + (p.z - far.z) * z > 0 ? p : far)));
    byBone.set(b.name, [...out]);
  });
  undersides.set(sk.geometry, byBone);
}

const _low = new THREE.Vector3();

/** Between two poses the joints turn, and nothing holds the boots up: they went 17 cm into the ground. He is drawn as much
 *  higher as his lowest boot or shin would sink. After the mixer and `stepEase`; `putBackClean` takes it off. */
export function keepOffGround(root: THREE.Object3D, f: FigureRig): void {
  if (!f.legs) return;
  root.updateMatrixWorld(true);
  let low = 0;
  root.traverse((o) => {
    const points = undersides.get((o as THREE.Mesh).geometry);
    if (points && f.legs) for (const b of f.legs.low) for (const p of points.get(b.name) ?? []) low = Math.min(low, root.worldToLocal(_low.copy(p).applyMatrix4(b.matrixWorld)).y);
  });
  if (low >= 0) return;
  f.rootY = f.legs.root.position.y;
  f.legs.root.position.y -= low;
}

/** The players a dying entity must stop, so the team's death clip owns every bone. */
export function stopSquadPlayers(rig: SquadRig): void {
  for (const f of rig.figures) {
    if (!f.player) continue;
    for (const a of f.player.actions.values()) a.stop();
    f.player.fades.clear();
    f.player.currentClip = null;
    f.kicks = [];
    f.ease = null;
  }
}

/**
 * The death handoff's stop (GH-2960): `stopSquadPlayers`, keeping which of each figure's bone trees is drawn. A stopped player
 * puts every bone it drove back to REST, where a figure's living tree and its lying twin (`{prefix}_death_root`), and a medic's
 * litter, are all at scale 1. A death clip rewrites those scales on its first frame; a topple plays no clip and a ragdoll waits
 * 200 ms, so the dying man was drawn twice until then. The TREES' scales the living clip left are put back, so one man is
 * drawn. A part hidden inside a tree still returns to rest, as it always did (an `at_team` spotter's strap).
 */
export function stopSquadPlayersForDeath(rig: SquadRig): void {
  const drawn: [THREE.Object3D, THREE.Vector3][] = [];
  for (const f of rig.figures) for (const tree of [...(f.group?.children ?? []), ...f.apart]) drawn.push([tree, tree.scale.clone()]);
  stopSquadPlayers(rig);
  for (const [tree, scale] of drawn) tree.scale.copy(scale);
}

/** Hold a once-clip at `fraction` of its length: the drop and the rise are
 *  driven by the sim's ticks left, not by the mixer's clock. */
export function scrubAction(action: THREE.AnimationAction | undefined, fraction: number): void {
  if (!action) return;
  action.timeScale = 0;
  action.time = Math.min(1, Math.max(0, fraction)) * action.getClip().duration;
}

/**
 * Rejoin (GH-707 P2): figures below `count` that were hidden get their REST scale back. Call
 * BEFORE the mixer update, so a node a clip keys is then rewritten by the mixer as usual.
 */
export function revealFigures(rig: SquadRig, count: number): void {
  const keep = Math.max(1, count);
  for (const f of rig.figures) {
    if (f.index >= keep || f.shown) continue;
    f.hideNodes.forEach((n, k) => n.scale.copy(f.restScales[k]));
    f.shown = true;
  }
}

/**
 * Hide the figures from `count` up (GH-707 P2: a squad that has shed men draws fewer; the
 * TOPMOST index goes first, and one figure always stays). Call AFTER the mixer update: the bone
 * trees collapse to scale 0 so the skinned vertices vanish, and are re-asserted every call.
 */
export function concealFigures(rig: SquadRig, count: number): void {
  const keep = Math.max(1, count);
  for (const f of rig.figures) {
    if (f.index < keep) continue;
    f.shown = false;
    for (const n of f.hideNodes) n.scale.setScalar(0);
  }
}

/** Re-assert scale 0 on every hidden figure. A death clip keys `{prefix}_death_root` scale
 *  0 -> 1, so `stepMeshDeath` calls this after each of its mixer updates. */
export function reassertHiddenFigures(rig: SquadRig | null | undefined): void {
  if (!rig) return;
  for (const f of rig.figures) {
    if (!f.shown) for (const n of f.hideNodes) n.scale.setScalar(0);
  }
}

/**
 * Draw a squad-mode team as ONE rig, or hand it back to its figures (a two-man team carrying a
 * casualty plays one `carry` clip rather than sending bearers to slots). Idempotent. Going
 * one-rig stops every figure player and puts each figure group at its rest slot; coming back
 * stops the team-level actions so only the figure players move the bones.
 */
export function setDrawnAsOne(
  entity: ClipPlayer,
  rig: SquadRig,
  one: boolean
): void {
  if (rig.asOne === one) return;
  rig.asOne = one;
  rig.casualtyEase = null;
  if (one) {
    stopSquadPlayers(rig);
    for (const f of rig.figures) {
      f.group?.position.set(0, 0, 0);
      f.group?.rotation.set(0, 0, 0);
      f.started = false;
      f.tendYaw = null; // the drag and the stretcher turn nobody's upper body to him
    }
    rig.started = false;
  } else {
    for (const a of entity.actions.values()) a.stop();
    entity.fades.clear();
    entity.currentClip = null;
  }
}
