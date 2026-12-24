/**
 * GH-1223 slice 1: a dying infantry entity's figures, as ragdoll bodies -- and the bodies' poses, written back.
 *
 * STRUCTURAL, never by bone name (mesh-unit contract: the runtime depends on no bone name beyond the `f<N>_` prefix):
 *
 * - **Figures** are `liveFigureRoots` (a parentless bone at scale 1 with a bone child), as the topple finds them, less the
 *   ones a depleted squad no longer draws (`drawnFigureRoots`).
 * - **Bodies** are the LINK bones under a figure root: a bone with at least one bone child (pelvis, spine, neck, the
 *   upper and fore arms, thighs and shins of a rig.py figure: 11). A LEAF bone (no bone child: head, hand, foot, hip)
 *   rides its parent body rigidly.
 * - **Shapes** come from the figure's own vertices (the rig is rigid, one part per bone, so each vertex has one
 *   dominant joint): a capsule along the longest axis of the bone-local box of the body's own vertices -- and of its
 *   leaves' too when the body ends a chain (no link children: the neck takes the head, a forearm the hand, a shin the
 *   foot; the design's "neck and head merged"). A leaf as long as a limb (`LIMB_LEAF_M`) on a body that ENDS a chain is the rest
 *   of that limb (a forearm with no hand bone, a shin with no foot): a capsule of its own on the body it rides, along its own
 *   axis, where the start pose holds it.
 * - **Carried things** are the limb leaves of a body that carries on (the trunk: a rifle, a launcher tube, a shield, a mortar's
 *   plate). Every rig binds them to the spine, so held stiff they stood in the air over a man lying on his back (the rifle's top
 *   over 0.5 m on 78 of 128 Rifle Squad deaths, 22 Dec). A dead man holds nothing: each is a body of its own, tied to the body
 *   that carried it by a rope as long as it was held from it (its sling), and falls (design L7: it stays with him, not in hand).
 * - **Joints** are at each body's bone origin. A body that ends a two-link chain (its parent body has no other link
 *   child: forearm, shin) is a HINGE about the figure's lateral axis; every other is a ball.
 *
 * The starting pose is DATA, not the screen (design section 2, rule 3): the clips he was drawn in at the kill (`heldClips`) sampled
 * on a reset skeleton at the sim's own position and facing. He starts with the push, tipping over (`tipOver`) and with his knees
 * giving (`kneesGive`, GH-3132). The screen crossfades into it over `BLEND_MS` (display only; physics never reads it).
 */
import * as THREE from 'three';
import type { ClipName } from '../../sheet';
import { jointShapesOf, type JointMoments } from '../units/joint-shapes';
import { liveFigureRoots } from '../units/mesh-death';
import { reassertHiddenFigures } from '../units/squad-rig';
import { isLocomotionClip } from '../units/mesh-anim';
import type { MeshUnitEntity, MeshUnitTemplate } from '../units/mesh-unit';
import { METRES_PER_TILE } from '../units/squad-motion';
import { tileHash } from '../../tile-hash';
import { POSE_STRIDE, type RagdollBodySpec, type RagdollCapsule, type RagdollFigureSpec, type V3 } from './ragdoll-world';

/** GH-3132: how long after the death the physics takes over: at once. At 200 ms a man was drawn standing until then, and stood up
 *  again to be handed over. */
export const HANDOFF_MS = 0;
/** The screen blends from what it showed into the ragdoll over this long, on the sim clock. */
export const BLEND_MS = 100;
/** The push away from the killer: horizontal and upward m/s, and the hashed spread about them. A bullet lifts nobody: 0.4 m/s up
 *  held a man where he stood for gravity's first 0.1 s (GH-3132). */
export const PUSH_M_S = 1.0;
export const PUSH_UP_M_S = 0;
export const PUSH_JITTER = 0.3;
/**
 * GH-3132: his knees give. The start spin of a thigh about the hip, its knee going forward, and of the shin back under it, rad/s
 * (230 degrees a second; a walking man's knee does about 260). Dropped straight on his feet a man is a post: the braced leg held him 1 cm down after 0.1 s.
 */
export const KNEE_GIVE_RAD_S = 4;
/**
 * GH-3132: and he tips over, away from the killer, at the rate a man falling freely from his feet has 0.2 s into the drawn topple,
 * 0.73 rad/s. Dropped with no turn at all he sat down on his folded legs and stayed propped there (an officer's men above all: their
 * legs have no knees), 1 death in 90; so turned, 1 in 420. About the point under his HEAD, so it starts neither up nor down.
 */
export const TIP_RAD_S = Math.sqrt(((3 * 9.81) / 1.75) * (1 - Math.cos((Math.PI / 2) * (0.2 / 0.5) ** 2)));
const CAPSULE_FILL = 0.85;
const MIN_RADIUS_M = 0.025;
const MAX_RADIUS_M = 0.15;
/**
 * A leaf at least this long (GLB metres) is a limb of its own: a forearm with no hand bone, a rifle, a launcher tube. It gets
 * its own capsule on the body it rides, where the START POSE holds it. The merged capsule below is fitted in the bind pose,
 * which a head, hand or foot barely leaves; a forearm bends up to 2.1 rad away from it, and a rifle had no shape at all.
 */
const LIMB_LEAF_M = 0.35;
/** A limb leaf's capsule is no fatter than this: a breach shield is a plate, and one as fat as it is wide outweighed half the man. */
const MAX_LIMB_RADIUS_M = 0.08;
/** How far each way (tiles) the ground and the walls under an incident reach: the farthest slide measured is 14.1 m, at 5 m/s. A body past the edge falls for ever. */
export const PATCH_HALF_TILES = 6;

interface BoneShapeSource {
  /** The box of the vertices this bone owns, in its own frame (`null`: none). */
  readonly own: THREE.Box3 | null;
  readonly moments: Readonly<JointMoments>;
  /** The box of each child bone's vertices, in THIS bone's frame. */
  readonly kids: ReadonlyMap<THREE.Bone, THREE.Box3>;
}

/**
 * Every bone of the entity mapped to its vertices' boxes (from every skinned mesh that binds it). The boxes are
 * `units/joint-shapes.ts`'s: taken from the geometry once, because a held template gives its arrays up after upload.
 */
function shapeSources(root: THREE.Object3D): Map<THREE.Bone, BoneShapeSource[]> {
  const out = new Map<THREE.Bone, BoneShapeSource[]>();
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.skeleton) return;
    for (const [j, shape] of jointShapesOf(mesh)) {
      const bone = mesh.skeleton.bones[j];
      if (!bone) continue;
      const kids = new Map<THREE.Bone, THREE.Box3>();
      for (const [c, box] of shape.kids) {
        const kid = mesh.skeleton.bones[c];
        if (kid) kids.set(kid, box);
      }
      let l = out.get(bone);
      if (!l) out.set(bone, (l = []));
      l.push({ own: shape.own, moments: shape.moments, kids });
    }
  });
  return out;
}

function boneChildren(b: THREE.Object3D): THREE.Bone[] {
  return b.children.filter((c): c is THREE.Bone => (c as THREE.Bone).isBone === true);
}

/** One body: its bone, the bones whose vertices shape it, its parent body. */
export interface RagdollLink {
  readonly bone: THREE.Bone;
  readonly parent: number;
  readonly shapeBones: readonly THREE.Bone[];
  readonly hinge: boolean;
  /** No link child: the last body of an arm, a leg or the neck. */
  readonly endsChain: boolean;
}

/** The bodies of the figure under `figureRoot`, parents before children (`traverse` order). */
export function figureLinks(figureRoot: THREE.Bone): RagdollLink[] {
  const links: THREE.Bone[] = [];
  figureRoot.traverse((o) => {
    const b = o as THREE.Bone;
    if (b === figureRoot || !b.isBone) return;
    if (boneChildren(b).length > 0) links.push(b);
  });
  const index = new Map(links.map((b, i) => [b, i]));
  const parentOf = (b: THREE.Bone): number => {
    for (let p = b.parent; p !== null && p !== figureRoot; p = p.parent) {
      const i = index.get(p as THREE.Bone);
      if (i !== undefined) return i;
    }
    return -1;
  };
  const isLink = (b: THREE.Bone): boolean => index.has(b);
  const linkKids = (b: THREE.Bone): number => boneChildren(b).filter(isLink).length;
  return links.map((bone) => {
    const parent = parentOf(bone);
    const endsChain = linkKids(bone) === 0;
    const shapeBones = endsChain ? [bone, ...boneChildren(bone)] : [bone];
    const hinge = parent >= 0 && endsChain && linkKids(links[parent]) === 1;
    return { bone, parent, shapeBones, hinge, endsChain };
  });
}

interface LocalCapsule {
  readonly centre: THREE.Vector3;
  readonly rot: THREE.Quaternion;
  readonly halfHeight: number;
  readonly radius: number;
}

/**
 * The capsule along the axis `bone`'s own vertices lie on, in its frame, read off their moments as if they were spread evenly
 * along a rod: its length is the spread along the axis times sqrt(12), its radius the mean spread across it times sqrt(3).
 * A part with its vertices at its ends (a shield, a satchel) reads too long by that, so the length is never more than its box
 * reaches along the axis. `null` when it is shorter than `least` (or has no vertices).
 */
function rodCapsule(bone: THREE.Bone, sources: Map<THREE.Bone, BoneShapeSource[]>, least = LIMB_LEAF_M): LocalCapsule | null {
  const m = new Array<number>(10).fill(0);
  const box = new THREE.Box3();
  for (const s of sources.get(bone) ?? []) {
    s.moments.forEach((v, i) => (m[i] += v));
    if (s.own) box.union(s.own);
  }
  const n = m[0];
  if (n === 0) return null;
  const c = new THREE.Vector3(m[1] / n, m[2] / n, m[3] / n);
  const xx = m[4] / n - c.x * c.x;
  const yy = m[5] / n - c.y * c.y;
  const zz = m[6] / n - c.z * c.z;
  const xy = m[7] / n - c.x * c.y;
  const xz = m[8] / n - c.x * c.z;
  const yz = m[9] / n - c.y * c.z;
  const cov = new THREE.Matrix3().set(xx, xy, xz, xy, yy, yz, xz, yz, zz);
  // Power iteration, from the box axis the spread is widest on: a rod's first axis dominates, so a few dozen rounds are exact.
  const axis = xx >= yy && xx >= zz ? new THREE.Vector3(1, 0, 0) : yy >= zz ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
  for (let k = 0; k < 40; k++) axis.applyMatrix3(cov).normalize();
  const along = axis.dot(axis.clone().applyMatrix3(cov));
  const across = Math.max(0, (xx + yy + zz - along) / 2);
  const size = box.getSize(new THREE.Vector3());
  const reach = Math.abs(axis.x) * size.x + Math.abs(axis.y) * size.y + Math.abs(axis.z) * size.z;
  const length = Math.min(Math.sqrt(12 * along), reach);
  if (!(length >= least)) return null;
  const radius = Math.min(MAX_LIMB_RADIUS_M, Math.max(MIN_RADIUS_M, Math.sqrt(3 * across) * CAPSULE_FILL));
  // Middled on the box along the axis: the mean sits towards whichever end has the more vertices.
  c.addScaledVector(axis, box.getCenter(new THREE.Vector3()).sub(c).dot(axis));
  return {
    centre: c, rot: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis),
    halfHeight: Math.max(0.005, (length / 2) * CAPSULE_FILL - radius), radius,
  };
}

/**
 * A bone the pose draws. A clip hides a part by scaling its bone to nothing (a mortar's tube once the mortar stands), and a hidden
 * part has no shape: its capsule was an unseen rod on the trunk, as long as the tube, that propped the man up. The determinant,
 * not the decomposed scale: three's `decompose` answers scale 1 for a collapsed matrix.
 */
const drawn = (bone: THREE.Bone): boolean => Math.abs(bone.matrixWorld.determinant()) > 1e-12;

/** The drawn leaves riding `link` that are limbs of their own (`LIMB_LEAF_M`), each with its capsule in its own frame. */
function limbLeaves(link: RagdollLink, sources: Map<THREE.Bone, BoneShapeSource[]>): { bone: THREE.Bone; capsule: LocalCapsule }[] {
  const out: { bone: THREE.Bone; capsule: LocalCapsule }[] = [];
  for (const bone of boneChildren(link.bone)) {
    if (boneChildren(bone).length > 0 || !drawn(bone)) continue;
    const capsule = rodCapsule(bone, sources);
    if (capsule !== null) out.push({ bone, capsule });
  }
  return out;
}

/**
 * What a man holds that hangs from his figure's own root and from no body (the Mortar Team's bombs, placed in the hands by the clip):
 * GH-3132, with nothing to move it the bomb stayed in the air where he had stood. Any length: it rides nothing it could be merged into.
 */
function looseLeaves(figureRoot: THREE.Bone, sources: Map<THREE.Bone, BoneShapeSource[]>): { bone: THREE.Bone; capsule: LocalCapsule }[] {
  return boneChildren(figureRoot).flatMap((bone) => {
    const capsule = boneChildren(bone).length === 0 && drawn(bone) ? rodCapsule(bone, sources, 0) : null;
    return capsule ? [{ bone, capsule }] : [];
  });
}

/** The capsule fitted to `link`'s shape vertices but `limbs`', in its bone's bind-local frame (GLB metres). */
function localCapsule(link: RagdollLink, sources: Map<THREE.Bone, BoneShapeSource[]>, limbs: readonly THREE.Bone[]): LocalCapsule {
  const mine = sources.get(link.bone) ?? [];
  // A bone with no vertices of its own has no shape, its children's or not (as the point lists it replaces).
  const own = mine.find((s) => s.own !== null);
  const box = new THREE.Box3();
  if (own) {
    for (const b of link.shapeBones) {
      if (limbs.includes(b)) continue;
      for (const s of mine) {
        const part = b === link.bone ? s.own : (s.kids.get(b) ?? null);
        if (part) box.union(part);
      }
    }
  }
  if (box.isEmpty()) return { centre: new THREE.Vector3(), rot: new THREE.Quaternion(), halfHeight: 0.005, radius: 0.04 };
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const ext = [size.x, size.y, size.z];
  const axis = ext.indexOf(Math.max(...ext));
  const others = ext.filter((_, i) => i !== axis);
  const radius = Math.min(MAX_RADIUS_M, Math.max(MIN_RADIUS_M, ((others[0] + others[1]) / 4) * CAPSULE_FILL));
  const halfHeight = Math.max(0.005, (ext[axis] / 2) * CAPSULE_FILL - radius);
  const rot = new THREE.Quaternion();
  if (axis === 0) rot.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
  else if (axis === 2) rot.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  return { centre, rot, halfHeight, radius };
}

/** Every bone of `root`, in traverse order (the same order in a template and every clone of it). */
function bonesOf(root: THREE.Object3D): THREE.Bone[] {
  const out: THREE.Bone[] = [];
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) out.push(o as THREE.Bone);
  });
  return out;
}

/**
 * Poses `entity` deterministically: every bone back to the template's rest, the root at the sim's own position and
 * yaw, then `clip` alone at `clipMs` (the mixer at time 0, weight 1). Stops every action: the mixer does not run again.
 *
 * GH-2960: `stopAllAction()` RESTORES every bone to what it held before the action played (here the rest pose), so the
 * sampled pose is read off the bones first and put back after the stop. Stopping and not merely leaving the action
 * running matters: a corpse's mixer is stopped again at teardown, and a still-active action would undo the pose then.
 *
 * A squad that has lost men draws fewer figures, the rest scaled to 0 (`concealFigures`). The rest pose and the clip give some
 * of them their scale back, so they are hidden again last, as `stepMeshDeath` does after each of its mixer updates.
 */
export function sampleClipPose(
  entity: MeshUnitEntity, template: MeshUnitTemplate, held: ClipName | readonly HeldClip[], clipMs: number,
  at: { x: number; y: number; z: number; yaw: number }
): void {
  const rest = bonesOf(template.root);
  const mine = bonesOf(entity.root);
  entity.mixer.stopAllAction();
  for (let i = 0; i < mine.length && i < rest.length; i++) {
    mine[i].position.copy(rest[i].position);
    mine[i].quaternion.copy(rest[i].quaternion);
    mine[i].scale.copy(rest[i].scale);
  }
  entity.root.position.set(at.x, at.y, at.z);
  entity.root.rotation.y = at.yaw;
  const whole = typeof held === 'string' ? entity.actions.get(held) : undefined;
  const clips = typeof held !== 'string' ? held : whole ? [{ action: whole, atMs: clipMs }] : [];
  if (clips.length > 0) {
    for (const { action, atMs } of clips) {
      action.reset();
      action.setEffectiveWeight(1);
      action.setEffectiveTimeScale(1);
      action.play();
      action.time = Math.min((atMs ?? 0) / 1000, action.getClip().duration);
    }
    entity.mixer.update(0);
    const sampled = mine.map((b) => ({ p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() }));
    entity.mixer.stopAllAction();
    mine.forEach((b, i) => {
      b.position.copy(sampled[i].p);
      b.quaternion.copy(sampled[i].q);
      b.scale.copy(sampled[i].s);
    });
  }
  reassertHiddenFigures(entity.squad);
  entity.root.updateMatrixWorld(true);
}

/** One clip a dying entity was playing, and the moment of it his body starts from; `null`: a loop on the spot, whose moment is `lowestMs`. */
export interface HeldClip {
  readonly action: THREE.AnimationAction;
  readonly atMs: number | null;
}

/**
 * GH-3132: the clips `entity` is drawn in, one a figure for a squad (each man has his own player) or the team's one. Read it while
 * he still plays them: the death stops every player. Nothing playing is `idle`.
 *
 * A clip played once is where the sim put it (`scrubAction`: how far down on his knee he is). Where a standing LOOP is (a breath)
 * is the frames' doing, and a start pose is data (rule 3): it is read at `lowestMs`. A STRIDE is taken as it was drawn: a stride
 * apart his legs would jump, and a walking man's place in his squad is on the frame clock already (`squad-motion.ts`).
 */
export function heldClips(entity: MeshUnitEntity): HeldClip[] {
  const own = entity.squad?.squad && !entity.squad.asOne ? entity.squad.figures.map((f) => f.player).filter((p) => p !== null) : [];
  const out: HeldClip[] = [];
  for (const p of own.length > 0 ? own : [entity]) {
    const clip = p.currentClip ?? 'idle';
    const action = p.actions.get(clip) ?? p.actions.get('idle');
    if (action) out.push({ action, atMs: action.loop === THREE.LoopOnce || isLocomotionClip(clip) ? action.time * 1000 : null });
  }
  return out;
}

const LOOP_SAMPLES = 32;
const lowestOf = new WeakMap<THREE.AnimationClip, number>();

/**
 * The moment of a loop its men are lowest in, ms (the bottom of a breath): from there nobody is ever put higher than he was drawn,
 * wherever in the loop he was. Read once a clip. Leaves the entity posed.
 */
function lowestMs(entity: MeshUnitEntity, template: MeshUnitTemplate, action: THREE.AnimationAction, at: { x: number; y: number; z: number; yaw: number }): number {
  const clip = action.getClip();
  let best = lowestOf.get(clip);
  if (best !== undefined) return best;
  let low = Infinity;
  best = 0;
  for (let k = 0; k < LOOP_SAMPLES; k++) {
    const atMs = (clip.duration * 1000 * k) / LOOP_SAMPLES;
    sampleClipPose(entity, template, [{ action, atMs }], 0, at);
    let stands = 0;
    for (const root of drawnFigureRoots(entity.root)) {
      let top = -Infinity;
      root.traverse((b) => (top = Math.max(top, b.matrixWorld.elements[13])));
      stands += top;
    }
    if (stands < low - 1e-9) {
      low = stands;
      best = atMs;
    }
  }
  lowestOf.set(clip, best);
  return best;
}

/**
 * The figures `root` draws now: `liveFigureRoots`, less those a hidden node above them collapses (a figure a squad has already
 * lost). Such a figure's own bones still say scale 1, and its world matrix is singular: a body read off it is garbage.
 */
export function drawnFigureRoots(root: THREE.Object3D): THREE.Bone[] {
  root.updateMatrixWorld(true);
  return liveFigureRoots(root).filter((b) => Math.abs(b.matrixWorld.determinant()) > 1e-12);
}

/** A bone is in metres when everything above it, and its own scale, come to 1, to within this. Every link bone of the 25 sound
 *  files reads 0.999988 to 1.000032 in every clip they ship (rotations through a float32); the civilians' read 0.01. */
const UNIT_SLACK = 1e-3;

/**
 * GH-3108: everything that stops the rig above from carrying the figures `root` draws WHOLE, a line a fault; empty when it can.
 * Three things every soldier's rig has, and the rig takes for granted:
 *
 * - **Bones in metres.** A capsule is fitted in its bone's own frame and its limits (`MIN_RADIUS_M`, `LIMB_LEAF_M`) are metres
 *   THERE. Under a node scaled 0.01 a civilian's bones are in centimetres: her 17 bodies were 1.5 mm thick and the physics threw
 *   them tens of metres (GH-3106). A scale on a bone itself, or on one above it, does the same.
 * - **A body.** A figure root with no link bone under it gives none: the incident holds nothing and the figure never falls.
 * - **One trunk.** The figure's root bone is never a body. When it IS the trunk (the bodies hang from it side by side), the
 *   limbs fall as unjoined pieces and whatever is bound to the root stays in the air.
 *
 * Read off the nodes as they stand: no clip is sampled and nothing is moved. The unit is a bone's world scale over `root`'s
 * own, the very number `inWorld` multiplies a capsule by, so the size the unit is drawn at does not enter it.
 */
export function rigFaults(root: THREE.Object3D): string[] {
  root.updateMatrixWorld(true);
  const mine = new THREE.Vector3();
  const above = new THREE.Vector3();
  root.matrixWorld.decompose(_p, _q, mine);
  const out: string[] = [];
  const unitOf = (o: THREE.Object3D): number => {
    o.matrixWorld.decompose(_p, _q, above);
    const unit = [above.x / mine.x, above.y / mine.y, above.z / mine.z];
    return unit.reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) || b !== b ? b : a));
  };
  const off = (unit: number): boolean => !(Math.abs(unit - 1) <= UNIT_SLACK);
  for (const froot of drawnFigureRoots(root)) {
    const links = figureLinks(froot);
    const over = unitOf(froot.parent ?? root);
    if (off(over)) {
      out.push(`${froot.name}: bones in units of ${Number(over.toPrecision(3))} m, not metres (a scaled node above them)`);
    } else {
      // The first bone that is off says it: every bone under it is off with it.
      const bad = links.find((l) => off(unitOf(l.bone)));
      if (bad) out.push(`${froot.name}: bone ${bad.bone.name} in units of ${Number(unitOf(bad.bone).toPrecision(3))} m, not metres (it, or a bone above it, is scaled)`);
    }
    const trunks = links.filter((l) => l.parent < 0).length;
    if (links.length === 0) out.push(`${froot.name}: no body (no bone under the figure's root has a bone of its own)`);
    else if (trunks !== 1) out.push(`${froot.name}: ${trunks} unjoined bodies (the figure's root bone is its trunk, and a root is never a body)`);
  }
  return out;
}

/** The first of `rigFaults`, or null: can the rig carry what `root` draws. */
export function rigFault(root: THREE.Object3D): string | null {
  return rigFaults(root)[0] ?? null;
}

/** What `writePose` needs to put a stepped incident back on the bones. */
export interface RagdollDriver {
  readonly bones: readonly THREE.Bone[];
  /** Each body bone's world rotation and scale at the handoff (bodies start at the identity rotation). */
  readonly rot0: readonly THREE.Quaternion[];
  readonly scale0: readonly THREE.Vector3[];
}

export interface RagdollSeed {
  readonly entityId: number;
  readonly deathTick: number;
  /** World unit direction (x, z) of the push: away from the killer. */
  readonly away: readonly [number, number];
  /** The push, m/s, from the killing weapon's class (`munitions.json`); absent = the default constants below. */
  readonly push?: { readonly horizontalMS: number; readonly upMS: number };
}

function worldOf(b: THREE.Object3D): { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 } {
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  b.matrixWorld.decompose(p, q, s);
  return { p, q, s };
}

const v3 = (v: THREE.Vector3, k = 1): V3 => [v.x * k, v.y * k, v.z * k];

/**
 * Starts each leg folding (`KNEE_GIVE_RAD_S`) about `right`, his right-hand side: the hip and the foot keep the speed they had,
 * so nothing starts down faster than gravity takes it. A leg drawn as one body has no knee to give (the officers').
 */
function kneesGive(links: readonly RagdollLink[], bodies: RagdollBodySpec[], right: THREE.Vector3): void {
  links.forEach((shin, s) => {
    const t = shin.parent;
    if (!shin.hinge || links[t].parent !== 0) return;
    const spin = right.clone().multiplyScalar(KNEE_GIVE_RAD_S);
    const back = spin.clone().negate();
    // A body's speed is its centre's. The hip keeps the push; the knee has what the thigh's turn gives it, the shin hangs from it.
    const about = (w: THREE.Vector3, from: V3, to: V3): THREE.Vector3 => w.clone().cross(new THREE.Vector3(...to).sub(new THREE.Vector3(...from)));
    const hip = new THREE.Vector3(...bodies[t].linvel);
    const knee = about(spin, bodies[t].at, bodies[s].at).add(hip);
    bodies[t] = { ...bodies[t], angvel: v3(spin), linvel: v3(about(spin, bodies[t].at, bodies[t].capsule.centre).add(hip)) };
    bodies[s] = { ...bodies[s], angvel: v3(back), linvel: v3(about(back, bodies[s].at, bodies[s].capsule.centre).add(knee)) };
  });
}

/** The whole man turning away from the killer (`TIP_RAD_S`) about the point of the ground, `floor` metres, under his neck. */
function tipOver(links: readonly RagdollLink[], bodies: RagdollBodySpec[], push: THREE.Vector3, floor: number): void {
  const neck = bodies[links.findIndex((l) => l.bone.name.endsWith('_neck'))] ?? bodies[0];
  const under = new THREE.Vector3(neck.at[0], floor, neck.at[2]);
  const spin = new THREE.Vector3(push.z, 0, -push.x).normalize().multiplyScalar(TIP_RAD_S);
  bodies.forEach((b, i) => {
    const turn = spin.clone().cross(new THREE.Vector3(...b.capsule.centre).sub(under));
    bodies[i] = { ...b, angvel: v3(spin.clone().add(new THREE.Vector3(...b.angvel))), linvel: v3(turn.add(new THREE.Vector3(...b.linvel))) };
  });
}

/**
 * The figures of a dying `entity` as ragdoll specs: in the pose they were drawn in (`held`), pushed
 * and tipping away from the killer, the push hashed per figure. Leaves the entity in that pose. Returns the
 * specs and the driver that writes poses back.
 */
export function buildFigures(
  entity: MeshUnitEntity, template: MeshUnitTemplate,
  at: { x: number; y: number; z: number; yaw: number }, seed: RagdollSeed, held: readonly HeldClip[] = heldClips(entity)
): { figures: RagdollFigureSpec[]; driver: RagdollDriver } {
  const sources = shapeSources(entity.root);
  sampleClipPose(entity, template, held.map((h) => ({ action: h.action, atMs: h.atMs ?? lowestMs(entity, template, h.action, at) })), 0, at);
  const M = METRES_PER_TILE;
  // The way his right hand is: a rig's root bone may face either way, and a knee bends one way only.
  const right = new THREE.Vector3(0, 0, 1).applyQuaternion(entity.root.getWorldQuaternion(new THREE.Quaternion()));
  const figures: RagdollFigureSpec[] = [];
  const bones: THREE.Bone[] = [];
  const rot0: THREE.Quaternion[] = [];
  const scale0: THREE.Vector3[] = [];
  drawnFigureRoots(entity.root).forEach((froot, f) => {
    const links = figureLinks(froot);
    if (links.length === 0) return;
    const fw = worldOf(froot);
    const lateral = new THREE.Vector3(0, 0, 1).applyQuaternion(fw.q).normalize();
    // The push: away from the killer, turned and scaled by a hash of (entity, tick, figure).
    const hs = (salt: number): number => tileHash(seed.entityId * 16 + f, seed.deathTick * 8 + salt);
    const turn = (hs(1) - 0.5) * 2 * PUSH_JITTER;
    const mag = (seed.push?.horizontalMS ?? PUSH_M_S) * (1 + (hs(2) - 0.5) * 2 * PUSH_JITTER);
    const ax = seed.away[0] * Math.cos(turn) - seed.away[1] * Math.sin(turn);
    const az = seed.away[0] * Math.sin(turn) + seed.away[1] * Math.cos(turn);
    const push = new THREE.Vector3(ax * mag, (seed.push?.upMS ?? PUSH_UP_M_S) * (1 + (hs(3) - 0.5) * PUSH_JITTER), az * mag);
    const inWorld = (c: LocalCapsule, bone: THREE.Bone, w: ReturnType<typeof worldOf>): RagdollCapsule => {
      const r = w.q.clone().multiply(c.rot);
      const scale = w.s.x * M;
      return {
        centre: v3(c.centre.clone().applyMatrix4(bone.matrixWorld).multiplyScalar(M)),
        rot: [r.x, r.y, r.z, r.w], halfHeight: c.halfHeight * scale, radius: c.radius * scale,
      };
    };
    // GH-3132: the whole of how he starts. No spin: he falls as fast as his own weight takes him, and no faster.
    const start = { linvel: v3(push), angvel: v3(new THREE.Vector3()) };
    const carried: { bone: THREE.Bone; capsule: LocalCapsule; parent: number }[] = [];
    const bodies: RagdollBodySpec[] = links.map((link, index) => {
      const w1 = worldOf(link.bone);
      const leaves = limbLeaves(link, sources);
      const limbs = link.endsChain ? leaves : [];
      if (!link.endsChain) for (const l of leaves) carried.push({ ...l, parent: index });
      const cap = localCapsule(link, sources, limbs.map((l) => l.bone));
      const atM = w1.p.clone().multiplyScalar(M);
      const rot = w1.q.clone().multiply(cap.rot);
      let hinge: V3 | null = null;
      if (link.hinge) {
        const axisDir = new THREE.Vector3(0, 1, 0).applyQuaternion(rot);
        const lat = lateral.clone().sub(axisDir.clone().multiplyScalar(lateral.dot(axisDir)));
        if (lat.lengthSq() > 1e-6) hinge = v3(lat.normalize());
      }
      bones.push(link.bone);
      rot0.push(w1.q.clone());
      scale0.push(w1.s.clone());
      return {
        parent: link.parent,
        at: v3(atM),
        capsule: inWorld(cap, link.bone, w1),
        ...(limbs.length > 0 && { extra: limbs.map((l) => inWorld(l.capsule, l.bone, worldOf(l.bone))) }),
        hinge,
        ...start,
      };
    });
    for (const l of looseLeaves(froot, sources)) carried.push({ ...l, parent: 0 });
    // After the links, so a link's index is its body's and a carried thing's parent is written before it (`writePose`).
    for (const c of carried) {
      const w1 = worldOf(c.bone);
      const atM = w1.p.clone().multiplyScalar(M);
      bones.push(c.bone);
      rot0.push(w1.q.clone());
      scale0.push(w1.s.clone());
      bodies.push({ parent: c.parent, at: v3(atM), capsule: inWorld(c.capsule, c.bone, w1), hinge: null, slung: true, ...start });
    }
    kneesGive(links, bodies, lateral.dot(right) < 0 ? lateral.negate() : lateral);
    tipOver(links, bodies, push, at.y * M);
    figures.push({ bodies });
  });
  return { figures, driver: { bones, rot0, scale0 } };
}

const _m = new THREE.Matrix4();
const _pinv = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qb = new THREE.Quaternion();

/** Puts a pose (`RagdollIncident.poseAt`, world metres) on the driver's bones, parents first. */
export function writePose(driver: RagdollDriver, pose: Float64Array): void {
  const M = METRES_PER_TILE;
  driver.bones.forEach((bone, k) => {
    const o = k * POSE_STRIDE;
    _p.set(pose[o] / M, pose[o + 1] / M, pose[o + 2] / M);
    _qb.set(pose[o + 3], pose[o + 4], pose[o + 5], pose[o + 6]);
    _q.copy(_qb).multiply(driver.rot0[k]);
    _m.compose(_p, _q, driver.scale0[k]);
    const parent = bone.parent;
    if (parent) {
      _pinv.copy(parent.matrixWorld).invert();
      _m.premultiply(_pinv);
    }
    _m.decompose(bone.position, bone.quaternion, bone.scale);
    bone.updateMatrix();
    if (parent) bone.matrixWorld.multiplyMatrices(parent.matrixWorld, bone.matrix);
    else bone.matrixWorld.copy(bone.matrix);
  });
}

/** Every bone's local transform: what the screen showed at the handoff, for the blend. */
export interface ScreenPose {
  readonly bones: readonly THREE.Bone[];
  readonly p: readonly THREE.Vector3[];
  readonly q: readonly THREE.Quaternion[];
  readonly s: readonly THREE.Vector3[];
  readonly rootP: THREE.Vector3;
  readonly rootYaw: number;
}

/** How a man was drawn when he died: the clips, which the body starts in, and the bones, which the screen blends from. */
export interface HeldPose {
  readonly clips: readonly HeldClip[];
  readonly screen: ScreenPose;
}

/** Read it BEFORE the death sequence has the entity: stopping a clip, or cutting to a fall, puts his bones back to rest. */
export function holdPose(entity: MeshUnitEntity): HeldPose {
  return { clips: heldClips(entity), screen: captureScreenPose(entity.root) };
}

export function captureScreenPose(root: THREE.Object3D): ScreenPose {
  const bones = bonesOf(root);
  return {
    bones,
    p: bones.map((b) => b.position.clone()),
    q: bones.map((b) => b.quaternion.clone()),
    s: bones.map((b) => b.scale.clone()),
    rootP: root.position.clone(),
    rootYaw: root.rotation.y,
  };
}

/** GH-3108: puts every bone, and the root, back as `captureScreenPose` found them. */
export function restoreScreenPose(screen: ScreenPose, root: THREE.Object3D): void {
  screen.bones.forEach((b, i) => {
    b.position.copy(screen.p[i]);
    b.quaternion.copy(screen.q[i]);
    b.scale.copy(screen.s[i]);
  });
  root.position.copy(screen.rootP);
  root.rotation.y = screen.rootYaw;
  root.updateMatrixWorld(true);
}

/** Blends every bone from the screen's pose (weight 0) to its current local transform (weight 1). Display only. */
export function blendFromScreen(screen: ScreenPose, root: THREE.Object3D, w: number): void {
  if (w >= 1) return;
  const t = Math.max(0, w);
  screen.bones.forEach((b, i) => {
    b.position.lerpVectors(screen.p[i], b.position, t);
    b.quaternion.slerpQuaternions(screen.q[i], b.quaternion.clone(), t);
    b.scale.lerpVectors(screen.s[i], b.scale, t);
  });
  root.position.lerpVectors(screen.rootP, root.position, t);
}

/** The drawn ground under (x, z) tiles, `half` tiles each way at `step`, as a triangle mesh in world metres. */
export function groundPatch(
  x: number, z: number, groundAt: (x: number, z: number) => number, half = PATCH_HALF_TILES, step = 0.5
): { vertices: Float32Array; indices: Uint32Array } {
  const n = Math.round((2 * half) / step);
  const M = METRES_PER_TILE;
  const vertices = new Float32Array((n + 1) * (n + 1) * 3);
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const px = x - half + i * step;
      const pz = z - half + j * step;
      const o = (j * (n + 1) + i) * 3;
      vertices[o] = px * M;
      vertices[o + 1] = groundAt(px, pz) * M;
      vertices[o + 2] = pz * M;
    }
  }
  const indices = new Uint32Array(n * n * 6);
  let k = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      const b = a + 1;
      const c = a + n + 1;
      const d = c + 1;
      // Counter-clockwise seen from above (+y up).
      indices.set([a, c, b, b, c, d], k);
      k += 6;
    }
  }
  return { vertices, indices };
}
