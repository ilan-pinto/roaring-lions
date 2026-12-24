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
 *   child: forearm, shin) is a HINGE, a knee about the figure's lateral axis, an elbow about its own (`elbowAxis`), with the limb's own stops (`foldRoom`);
 *   every other is a ball.
 *
 * The starting pose is DATA, not the screen (design section 2, rule 3): the clips he was drawn in at the kill (`heldClips`) sampled
 * on a reset skeleton at the sim's own position and facing. One exception (`startPose`), a man the screen did not have in his clip:
 * lower (leaning under fire, firing, half up from the huddle) or far higher (on his way into it). He starts as he was drawn, or he
 * would stand up to fall, or be pulled down. He starts with the push, tipping over (`tipOver`) and with his knees giving
 * (`kneesGive`, GH-3132). The screen crossfades into it over `BLEND_MS` (display only; physics never reads it).
 */
import * as THREE from 'three';
import { SIM_HZ } from '../../anim';
import type { ClipName } from '../../sheet';
import { jointShapesOf, type JointMoments } from '../units/joint-shapes';
import { liveFigureRoots } from '../units/mesh-death';
import { reassertHiddenFigures } from '../units/squad-rig';
import { isLocomotionClip } from '../units/mesh-anim';
import { instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from '../units/mesh-unit';
import { METRES_PER_TILE } from '../units/squad-motion';
import { tileHash } from '../../tile-hash';
import { POSE_STRIDE, type BallJoint, type RagdollBodySpec, type RagdollCapsule, type RagdollFigureSpec, type V3 } from './ragdoll-world';

/** GH-3132: how long after the death the physics takes over: at once. At 200 ms a man was drawn standing until then, and stood up
 *  again to be handed over. */
export const HANDOFF_MS = 0;
/** The screen blends from what it showed into the ragdoll over this long, on the sim clock. */
export const BLEND_MS = 100;
/** The push away from the killer: horizontal and upward m/s, and the hashed spread about them. A bullet lifts nobody: 0.4 m/s up
 *  held a man where he stood for gravity's first 0.1 s (GH-3132). */
export const PUSH_M_S = 0.5;
export const PUSH_UP_M_S = 0;
export const PUSH_JITTER = 0.3;
/**
 * GH-3132: his knees give. The start spin of a thigh about the hip, its knee going forward, and of the shin back under it, rad/s
 * (the knee itself bends at twice this). It is what a leg of two halves of length L folds at when it stops carrying him, falling
 * free: sqrt(g / 2L), 3.9 for a 0.33 m thigh. A straight leg is a post: the braced one held him 1 cm down after 0.1 s.
 */
export const KNEE_GIVE_RAD_S = 4;
/** A knee bent less than the first (radians) gives in full, one bent more than the second not at all: it holds nobody up, and a
 *  kneeling man's foot was thrown off the ground by it. Between them, in proportion. */
const KNEE_STRAIGHT_RAD = (20 * Math.PI) / 180;
const KNEE_FOLDED_RAD = (45 * Math.PI) / 180;
/**
 * GH-3132: and he tips over, away from the killer, at the rate a man falling freely from his feet has 0.2 s into the drawn topple,
 * 0.73 rad/s. Dropped with no turn at all he sat down on his folded legs and stayed propped there (an officer's men above all: their
 * legs have no knees), 25 men of 1,584 with the trunk over 45 degrees; so turned, 9 (GH-3150). About the point under his neck, so his head
 * starts neither up nor down.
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
/**
 * A pelvis that starts this far inside the man's own ground is raised onto it, or the solver throws him out: the rebuilt
 * Anti-Tank Team's kneeling gunner sits on a capsule 3.4 cm under, and his head rose 4 cm as he was killed. Only the pelvis: it
 * stands over the man's own spot, where `at.y` is the ground, and on a slope a foot is not. Read on 24 Dec over every team
 * standing, walking, kneeling and pinned: no other capsule starts more than 2 cm under, so every other fall is as it was.
 */
const PELVIS_UNDER_M = 0.02;

/** How far the lowest point of any of `body`'s capsules is, metres. */
const lowestOfBody = (body: Pick<RagdollBodySpec, 'capsule' | 'extra'>): number =>
  Math.min(...[body.capsule, ...(body.extra ?? [])].map((c) => {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(...c.rot)).y;
    return c.centre[1] - Math.abs(up) * c.halfHeight - c.radius;
  }));

/** `body` with its capsules raised onto `groundM`, if any starts more than `allowM` inside it. */
function ontoGround<B extends Pick<RagdollBodySpec, 'capsule' | 'extra'>>(body: B, groundM: number, allowM = PELVIS_UNDER_M): B {
  const under = groundM - lowestOfBody(body);
  if (!(under > allowM)) return body;
  const up = (c: RagdollBodySpec['capsule']): RagdollBodySpec['capsule'] => ({ ...c, centre: [c.centre[0], c.centre[1] + under, c.centre[2]] });
  return { ...body, capsule: up(body.capsule), ...(body.extra && { extra: body.extra.map(up) }) };
}

/** A knee: straight, and as far as it folds (a real one, 138 degrees; GH-3154). */
const KNEE_FOLDS_RAD = (138 * Math.PI) / 180;
/** An elbow: straight, and as far as it folds (a real one, about 145 degrees; GH-3171). */
const ELBOW_FOLDS_RAD = (145 * Math.PI) / 180;
/**
 * A hip: 9.5 degrees back from a leg hanging straight down, and 120 forward. The means of 105 men of 30 to 40 (Roaas and Andersson 1982; GH-3169).
 * Out, in and about itself it keeps every ball joint's 57 degrees, which is too much: the real 38, 30 and 33 cross far fewer legs, but left more men shaking and more legs
 * propped up (`docs/agent-notes/renderer.md`).
 */
const HIP_BACK_RAD = (9.5 * Math.PI) / 180;
const HIP_FORWARD_RAD = (120 * Math.PI) / 180;
/** An arm bent less than this shows no plane it bends in. */
const ELBOW_STRAIGHT_RAD = (15 * Math.PI) / 180;
/** How far each way (tiles) the ground and the walls under an incident reach: the farthest slide measured is 15.5 m, down a 25% slope. A body past the edge falls for ever. */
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

/**
 * A thing a man carries that has bones of its own, so the rule below would read it as one of his limbs: the Anti-Tank gunner's
 * Spike launcher and its three legs. Jointed to his spine with a limb's stops, and standing on those legs, it held him up as he
 * was killed. It falls as a rifle does, on a rope.
 */
const CARRIED_WITH_BONES = /_spike$/;

/**
 * The scraps of cloth on a Mortar Team man's carbine (GH-1572): their own bone, so not the carbine's body. His `fall` clip hides
 * them from its first frame; a death starts in the pose he was drawn in (GH-3132), so they are hidden here, or they stay at his
 * chest while the carbine lies on the ground. Every clip keys their size, so the next one played shows them again.
 */
const GONE_AT_DEATH = /_shreds$/;

/**
 * A carried thing with legs that start within this of the ground is standing on them, metres: a kneeling or firing gunner's Spike is
 * on its tripod (1 mm up) and stays there as he falls (GH-2955, the manager's ruling (c): the drawn death does the same). Carried or
 * pinned it starts 0.36 m up or more. A blast, whose push goes upward, still throws it.
 */
const STANDS_WITHIN_M = 0.05;

/** The bodies of the figure under `figureRoot`, parents before children (`traverse` order). */
export function figureLinks(figureRoot: THREE.Bone): RagdollLink[] {
  const links: THREE.Bone[] = [];
  figureRoot.traverse((o) => {
    const b = o as THREE.Bone;
    if (b === figureRoot || !b.isBone) return;
    if (boneChildren(b).length > 0 && !CARRIED_WITH_BONES.test(b.name)) links.push(b);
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

/**
 * `links` without the bones that draw nothing, on them or below them, each parent's index moved up with them (GH-3150). The Digger Crew's
 * arms, the Sniper Team's, Sagi's and the left arm of both Breach men are part of the chest's mesh, and their arm bones carry none: each was a ball at
 * a shoulder that no one sees, which rocked between the ground and his trunk until the limit. Without a body it rides his chest.
 */
function drawnLinks(links: readonly RagdollLink[], sources: Map<THREE.Bone, BoneShapeSource[]>): RagdollLink[] {
  const shaped = (b: THREE.Bone): boolean => (sources.get(b) ?? []).some((s) => s.own !== null) || boneChildren(b).some(shaped);
  const kept = links.filter((l) => shaped(l.bone));
  return kept.map((l) => ({ ...l, parent: l.parent < 0 ? -1 : kept.indexOf(links[l.parent]) }));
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
    if ((boneChildren(bone).length > 0 && !CARRIED_WITH_BONES.test(bone.name)) || !drawn(bone)) continue;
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

/** A thing no man is on (a childless bone at the unit's root) hangs in the air when all of it is this far over the ground, metres. */
const AIRBORNE_M = 0.3;

/**
 * What the team holds up between them: the medics' litter, which hangs from the unit's root and from no man's (GH-3132). A mortar's
 * tube and a spoil heap are the same kind of bone, and stand on the ground: they stay.
 */
function heldBetween(sources: Map<THREE.Bone, BoneShapeSource[]>, floor: number): { bone: THREE.Bone; capsule: LocalCapsule }[] {
  const out: { bone: THREE.Bone; capsule: LocalCapsule }[] = [];
  for (const [bone, shapes] of sources) {
    if ((bone.parent as THREE.Bone | null)?.isBone || boneChildren(bone).length > 0 || !drawn(bone)) continue;
    const box = new THREE.Box3();
    for (const s of shapes) if (s.own) box.union(s.own);
    if (box.isEmpty() || (box.applyMatrix4(bone.matrixWorld).min.y - floor) * METRES_PER_TILE < AIRBORNE_M) continue;
    const capsule = rodCapsule(bone, sources, 0);
    if (capsule) out.push({ bone, capsule });
  }
  return out;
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
const lowestOf = new WeakMap<THREE.AnimationClip, ReadonlyMap<string, number>>();
const probes = new WeakMap<MeshUnitTemplate, MeshUnitEntity>();

/**
 * The moment of a loop each man it moves is lowest in, ms by his root's name (the bottom of HIS breath: a crew plays one clip, and
 * its men do not breathe together): from there he starts no higher than he was drawn, wherever in the loop he was. Read once a
 * clip, on a whole team of its own and never on the men who are dying: with some of them gone the answer would be another, and
 * every later death would start by which squad died first.
 */
function lowestMs(template: MeshUnitTemplate, typeId: string, clip: THREE.AnimationClip): ReadonlyMap<string, number> {
  const known = lowestOf.get(clip);
  if (known) return known;
  let team = probes.get(template);
  if (!team) probes.set(template, (team = instantiateMeshUnit(template, typeId)));
  const players = [team, ...(team.squad?.figures ?? []).map((f) => f.player)];
  const action = players.flatMap((p) => (p ? [...p.actions.values()] : [])).find((a) => a.getClip() === clip);
  const best = new Map<string, number>();
  if (action) {
    // The rest pose, then the one clip run through it: nothing is read but the heads (a whole pose a sample was 10 ms and more).
    sampleClipPose(team, template, [], 0, { x: 0, y: 0, z: 0, yaw: 0 });
    const men = drawnFigureRoots(team.root).flatMap((root) => {
      const neck = figureLinks(root)[necks(template).get(root.name) ?? 0]?.bone;
      return neck ? [{ name: root.name, neck, low: Infinity, high: -Infinity, ms: 0 }] : [];
    });
    action.reset().setEffectiveWeight(1).setEffectiveTimeScale(1).play();
    for (let k = 0; k < LOOP_SAMPLES; k++) {
      action.time = (clip.duration * k) / LOOP_SAMPLES;
      team.mixer.update(0);
      for (const man of men) {
        man.neck.updateWorldMatrix(true, true);
        const stands = top(man.neck);
        man.high = Math.max(man.high, stands);
        if (stands < man.low - 1e-9) {
          man.low = stands;
          man.ms = action.time * 1000;
        }
      }
    }
    team.mixer.stopAllAction();
    for (const man of men) if (man.high > man.low + 1e-9) best.set(man.name, man.ms);
  }
  lowestOf.set(clip, best);
  return best;
}

const necksOf = new WeakMap<MeshUnitTemplate, ReadonlyMap<string, number>>();
/**
 * Which of `figureLinks` is each figure's neck, by its root's name: of the bodies his chest carries, the one on his midline (the
 * arms hang to the sides, and some rigs' shoulders are the higher joints). Read on the man at rest.
 */
function necks(template: MeshUnitTemplate): ReadonlyMap<string, number> {
  let out = necksOf.get(template);
  if (!out) {
    template.root.updateMatrixWorld(true);
    out = new Map(liveFigureRoots(template.root).map((root) => {
      const links = figureLinks(root);
      const off = links.map((l) => {
        const chest = links[l.parent];
        if (l.hinge || chest === undefined || chest.parent !== 0) return Infinity;
        const [a, b] = [l.bone.matrixWorld.elements, chest.bone.matrixWorld.elements];
        return Math.hypot(a[12] - b[12], a[14] - b[14]);
      });
      return [root.name, Math.max(0, off.indexOf(Math.min(...off)))];
    }));
    necksOf.set(template, out);
  }
  return out;
}

/** The highest of `bone` and what rides it, world units. */
function top(bone: THREE.Object3D): number {
  let high = -Infinity;
  bone.traverse((o) => (high = Math.max(high, o.matrixWorld.elements[13])));
  return high;
}

/** A start pose this much higher than the drawn one (world units, 2 mm) is a man standing up. */
const HIGHER = 0.002 / METRES_PER_TILE;
/** And this much lower (10 cm) one pulled down: he was drawn on his way into a clip (a huddle, a knee) he had not reached. More
 *  than any man's head moves in an idle or a huddle (56 mm, the missile team's), so a man at ease never comes under it. */
const LOWER = 0.1 / METRES_PER_TILE;

/**
 * Poses `entity` as its men start to fall: `held.clips`, and as drawn (`held.screen`) each man his clip alone would raise, or pull
 * down. The suppression's lean, a shot's recoil and a fade between two clips are the frames', added after the clip (up to 40
 * degrees of lean).
 */
function startPose(entity: MeshUnitEntity, template: MeshUnitTemplate, held: HeldPose, at: { x: number; y: number; z: number; yaw: number }): void {
  const { screen } = held;
  screen.bones.forEach((b, i) => putBone(b, screen, i));
  entity.root.position.set(at.x, at.y, at.z);
  entity.root.rotation.y = at.yaw;
  // How high a figure holds his head: his neck, and what rides it.
  const head = (r: THREE.Bone): number => {
    const neck = figureLinks(r)[necks(template).get(r.name) ?? 0];
    return neck ? top(neck.bone) : -Infinity;
  };
  const drawn = drawnFigureRoots(entity.root).map((root) => ({ root, high: head(root) }));
  const lows = held.clips.map(({ action, atMs }) => (atMs === null ? lowestMs(template, entity.typeId, action.getClip()) : null));
  const momentsOf = (man: string): number[] => held.clips.map(({ atMs }, c) => atMs ?? lows[c]?.get(man) ?? [...(lows[c]?.values() ?? [])][0] ?? 0);
  const index = new Map(screen.bones.map((b, i) => [b, i]));
  const putMan = (root: THREE.Bone, pose: ScreenPose): void => root.traverse((o) => {
    const i = index.get(o as THREE.Bone);
    if (i !== undefined) putBone(o as THREE.Bone, pose, i);
  });
  // Each man at his own moment: one pass a set of moments, and the men of it kept while the next is sampled.
  const kept: { root: THREE.Bone; pose: ScreenPose }[] = [];
  let last = '';
  for (const { root } of drawn) {
    const moments = momentsOf(root.name);
    if (moments.join() !== last || kept.length === 0) {
      last = moments.join();
      sampleClipPose(entity, template, held.clips.map(({ action }, c) => ({ action, atMs: moments[c] })), 0, at);
      kept.push({ root, pose: captureScreenPose(entity.root) });
    } else {
      kept.push({ root, pose: kept[kept.length - 1].pose });
    }
  }
  for (const { root, pose } of kept) putMan(root, pose);
  entity.root.updateMatrixWorld(true);
  for (const { root, high } of drawn) {
    const now = head(root);
    if (now > high + HIGHER || now < high - LOWER) putMan(root, screen);
  }
  entity.root.updateMatrixWorld(true);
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
  /** How he was moving over the ground, m/s along world x and z (`walkAtDeath`); absent: he stood. */
  readonly walk?: readonly [number, number];
}

/** Slower than this is not walking, m/s, but a pinned man's creep (a 64th of his speed: 0.09 for the Charge Squad). The slowest team walks at 1.35, the Sniper Team. */
const WALKING_M_S = 0.25;
/** The most a man carries into his fall, m/s (the factory manager's ruling, 24 Dec). A falling runner catches the ground with his legs,
 *  which a ragdoll cannot: at the Charge Squad's 5.7, the one team over this, 45 men in 100 went heels over head; at 4.0, 4 do. */
export const CARRIED_MAX_M_S = 4;
/**
 * GH-3153: the ground speed a man takes into his fall, m/s, from the step he took on his last living tick (tiles) and the longest his
 * unit takes, `CARRIED_MAX_M_S` at most. A step over twice that was not walked: he was set down (out of a carrier or a house), and starts from rest.
 * The caller gives a rider no step of his own.
 */
export function walkAtDeath(stepX: number, stepY: number, longest: number): readonly [number, number] | undefined {
  const step = Math.hypot(stepX, stepY);
  const mS = METRES_PER_TILE * SIM_HZ;
  if (step * mS < WALKING_M_S || step > 2 * longest) return undefined;
  const k = Math.min(mS, (longest / step) * mS, CARRIED_MAX_M_S / step);
  return [stepX * k, stepY * k];
}

function worldOf(b: THREE.Object3D): { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 } {
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  b.matrixWorld.decompose(p, q, s);
  return { p, q, s };
}

const v3 = (v: THREE.Vector3, k = 1): V3 => [v.x * k, v.y * k, v.z * k];

/** A body's centre of mass, metres: its capsules' (Rapier weighs each by its volume), whose speed a body's `linvel` is. */
function massCentre(b: RagdollBodySpec): THREE.Vector3 {
  const c = new THREE.Vector3();
  let all = 0;
  for (const k of [b.capsule, ...(b.extra ?? [])]) {
    const volume = Math.PI * k.radius ** 2 * (2 * k.halfHeight + (4 / 3) * k.radius);
    c.addScaledVector(new THREE.Vector3(...k.centre), volume);
    all += volume;
  }
  return c.divideScalar(all);
}

/** A hinge two bodies from the pelvis: an arm's is three (or more) from it, by the chest. */
const isKnee = (links: readonly RagdollLink[], link: RagdollLink): boolean => link.hinge && links[link.parent].parent === 0;

/** Where a thigh ends, its knee or the foot of a leg drawn as one body; undefined for any other body. */
const thighEnd = (links: readonly RagdollLink[], link: RagdollLink): THREE.Bone | undefined =>
  link.hinge || link.parent !== 0 ? undefined : (links.find((l) => l.hinge && links[l.parent] === link)?.bone ?? (link.endsChain ? link.shapeBones[1] : undefined));

/**
 * GH-3169: a hip bends forward and back about the man's right hand, `right`, and far more forward. It is measured from a leg hanging straight down, for every
 * pose a man dies in holds his pelvis upright. 57 degrees either way about the world's axes let a thigh lie 100 behind him.
 */
export function hipJoint(thigh: THREE.Bone, end: THREE.Bone, right: THREE.Vector3): BallJoint {
  const up = new THREE.Vector3(0, 1, 0).projectOnPlane(right).normalize();
  const back = right.clone().cross(up);
  const axes = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, back));
  const leg = worldOf(end).p.sub(worldOf(thigh).p);
  const middle = (HIP_FORWARD_RAD - HIP_BACK_RAD) / 2;
  const turned = Math.atan2(-leg.dot(back), -leg.dot(up)) - middle;
  // Whatever he was drawn at he may keep.
  return {
    axes: [axes.x, axes.y, axes.z, axes.w],
    turned,
    bend: [Math.min(turned, -HIP_BACK_RAD - middle), Math.max(turned, HIP_FORWARD_RAD - middle)],
  };
}

/** Shoulder to elbow and elbow to hand, or hip to knee and knee to foot. */
function limbParts(upper: THREE.Bone, lower: Pick<RagdollLink, 'bone' | 'shapeBones'>): [THREE.Vector3, THREE.Vector3] {
  const [root, joint, end] = [upper, lower.bone, lower.shapeBones[1]].map((b) => worldOf(b).p);
  return [joint.clone().sub(root), end.sub(joint)];
}

/**
 * GH-3154, GH-3171: how far a knee or an elbow may turn about `axis` from the pose he died in, radians: from straight to `most`, measured
 * from the limb itself. It folds about `folds`, which lies along `axis` one way or the other. The same either way from that pose let a straight leg
 * bend 80 degrees forwards.
 */
export function foldRoom(upper: THREE.Bone, lower: Pick<RagdollLink, 'bone' | 'shapeBones'>, axis: THREE.Vector3, folds: THREE.Vector3, most: number): readonly [number, number] {
  const [a, b] = limbParts(upper, lower).map((v) => v.projectOnPlane(axis));
  // From the upper part's line to the lower's, about the axis.
  const now = Math.atan2(a.clone().cross(b).dot(axis), a.dot(b));
  const [least, greatest] = axis.dot(folds) > 0 ? [-now, most - now] : [-most - now, -now];
  // Whatever he was drawn at he may keep.
  return [Math.min(0, least), Math.max(0, greatest)];
}

/**
 * GH-3171: the axis an elbow folds about: square to the plane his arm is bent in, for a man is drawn with it bent the right way (but one: a mortarman's, for half
 * a second of `fire`).
 * Across the MAN it was up to 76 degrees off, his arms being held in to his weapon. A straight arm shows no plane: his right hand's side, square
 * to the upper arm; null if that is where the arm points.
 */
export function elbowAxis(upper: THREE.Bone, fore: Pick<RagdollLink, 'bone' | 'shapeBones'>, right: THREE.Vector3): THREE.Vector3 | null {
  const [a, b] = limbParts(upper, fore).map((v) => v.normalize());
  const n = a.clone().cross(b);
  if (n.length() < Math.sin(ELBOW_STRAIGHT_RAD)) n.copy(right).projectOnPlane(a);
  return n.lengthSq() > 1e-6 ? n.normalize() : null;
}

/**
 * Starts each straight leg folding (`KNEE_GIVE_RAD_S`) about `right`, his right-hand side: the hip keeps the speed it had, and so
 * nearly does the foot. A leg drawn as one body has no knee to give (the officers').
 */
function kneesGive(links: readonly RagdollLink[], bodies: RagdollBodySpec[], right: THREE.Vector3): void {
  links.forEach((link, s) => {
    const t = link.parent;
    if (!isKnee(links, link)) return;
    const [thigh, shin] = [bodies[t], bodies[s]];
    const hip = new THREE.Vector3(...thigh.at);
    const knee = new THREE.Vector3(...shin.at);
    const [mid, low] = [massCentre(thigh), massCentre(shin)];
    const bend = knee.clone().sub(hip).angleTo(low.clone().sub(knee));
    const rate = KNEE_GIVE_RAD_S * Math.min(1, Math.max(0, (KNEE_FOLDED_RAD - bend) / (KNEE_FOLDED_RAD - KNEE_STRAIGHT_RAD)));
    if (rate === 0) return;
    const spin = right.clone().multiplyScalar(rate);
    const back = spin.clone().negate();
    const base = new THREE.Vector3(...thigh.linvel);
    // The knee has what the thigh's turn gives it, and the shin hangs from it.
    const kneeSpeed = spin.clone().cross(knee.clone().sub(hip)).add(base);
    bodies[t] = { ...thigh, angvel: v3(spin), linvel: v3(spin.clone().cross(mid.sub(hip)).add(base)) };
    bodies[s] = { ...shin, angvel: v3(back), linvel: v3(back.clone().cross(low.sub(knee)).add(kneeSpeed)) };
  });
}

/**
 * A walking man's start, m/s: his `walk` and the `push` together, but over the ground no faster than the greater of the two. The pushes
 * are already several times a real one, and on top of a run they threw a man at 10.7 m/s: into a house, or off the ground patch.
 */
function carriedOn(push: THREE.Vector3, walk: readonly [number, number]): THREE.Vector3 {
  const over = new THREE.Vector2(push.x + walk[0], push.z + walk[1]);
  over.clampLength(0, Math.max(Math.hypot(push.x, push.z), Math.hypot(walk[0], walk[1])));
  return new THREE.Vector3(over.x, push.y, over.y);
}

/** The whole man turning the way `going` points (`TIP_RAD_S`) about the point of the ground, `floor` metres, under his `neck`. */
function tipOver(bodies: RagdollBodySpec[], neck: RagdollBodySpec, going: THREE.Vector3, floor: number): void {
  const under = new THREE.Vector3(neck.at[0], floor, neck.at[2]);
  const spin = new THREE.Vector3(going.z, 0, -going.x).normalize().multiplyScalar(TIP_RAD_S);
  bodies.forEach((b, i) => {
    const turn = spin.clone().cross(massCentre(b).sub(under));
    bodies[i] = { ...b, angvel: v3(spin.clone().add(new THREE.Vector3(...b.angvel))), linvel: v3(turn.add(new THREE.Vector3(...b.linvel))) };
  });
}

/**
 * The figures of a dying `entity` as ragdoll specs: in the pose they were drawn in (`held`), pushed
 * and tipping away from the killer, with the speed they walked at, the push hashed per figure. Leaves the entity in that pose. Returns the
 * specs and the driver that writes poses back.
 */
export function buildFigures(
  entity: MeshUnitEntity, template: MeshUnitTemplate,
  at: { x: number; y: number; z: number; yaw: number }, seed: RagdollSeed, held: HeldPose = holdPose(entity)
): { figures: RagdollFigureSpec[]; driver: RagdollDriver } {
  const sources = shapeSources(entity.root);
  startPose(entity, template, held, at);
  entity.root.traverse((o) => {
    if (GONE_AT_DEATH.test(o.name)) o.scale.setScalar(0);
  });
  entity.root.updateMatrixWorld(true);
  const M = METRES_PER_TILE;
  const roots = drawnFigureRoots(entity.root);
  // Each thing held up between them falls beside the man it is nearest to.
  const between = heldBetween(sources, at.y).map((thing) => {
    const from = worldOf(thing.bone).p;
    const away = roots.map((r) => (figureLinks(r)[0] ? worldOf(figureLinks(r)[0].bone).p.distanceTo(from) : Infinity));
    return { ...thing, man: away.indexOf(Math.min(...away)) };
  });
  const figures: RagdollFigureSpec[] = [];
  const bones: THREE.Bone[] = [];
  const rot0: THREE.Quaternion[] = [];
  const scale0: THREE.Vector3[] = [];
  roots.forEach((froot, f) => {
    const all = figureLinks(froot);
    const links = drawnLinks(all, sources);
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
    // The push, and below it the knees and the tipping over: the whole of how he starts (GH-3132).
    // A walking man keeps his speed too, every part of him the same (GH-3153), and tips the way he is then going: running at his killer,
    // on his face, for a bullet does not turn him round.
    const going = seed.walk ? carriedOn(push, seed.walk) : push;
    const start = { linvel: v3(going), angvel: v3(new THREE.Vector3()) };
    // The way his right hand is: a rig's root bone may face either way, a squad's man is turned in the group above it, and a knee
    // bends one way only.
    const right = new THREE.Vector3(0, 0, 1).applyQuaternion((froot.parent ?? entity.root).getWorldQuaternion(new THREE.Quaternion()));
    const carried: { bone: THREE.Bone; capsule: LocalCapsule; parent: number; limbs?: ReturnType<typeof limbLeaves> }[] = [];
    const bodies: RagdollBodySpec[] = links.map((link, index) => {
      const w1 = worldOf(link.bone);
      const leaves = limbLeaves(link, sources);
      const limbs = link.endsChain ? leaves : [];
      // A carried thing with bones of its own (the Spike's legs) takes their shapes with it.
      if (!link.endsChain) for (const l of leaves) carried.push({ ...l, parent: index, limbs: limbLeaves({ ...link, bone: l.bone }, sources) });
      const cap = localCapsule(link, sources, limbs.map((l) => l.bone));
      const atM = w1.p.clone().multiplyScalar(M);
      const rot = w1.q.clone().multiply(cap.rot);
      let hinge: V3 | null = null;
      let bend: readonly [number, number] | null = null;
      if (link.hinge && !isKnee(links, link)) {
        const upper = links[link.parent].bone;
        const axis = elbowAxis(upper, link, right);
        if (axis !== null) [hinge, bend] = [v3(axis), foldRoom(upper, link, axis, axis, ELBOW_FOLDS_RAD)];
      } else if (link.hinge) {
        const axisDir = new THREE.Vector3(0, 1, 0).applyQuaternion(rot);
        const lat = lateral.clone().sub(axisDir.clone().multiplyScalar(lateral.dot(axisDir)));
        if (lat.lengthSq() > 1e-6) {
          hinge = v3(lat.normalize());
          // A knee folds by turning the shin back, which is against his right hand.
          bend = foldRoom(links[link.parent].bone, link, lat, right.clone().negate(), KNEE_FOLDS_RAD);
        }
      }
      const foot = thighEnd(links, link);
      bones.push(link.bone);
      rot0.push(w1.q.clone());
      scale0.push(w1.s.clone());
      return {
        parent: link.parent,
        at: v3(atM),
        capsule: inWorld(cap, link.bone, w1),
        ...(limbs.length > 0 && { extra: limbs.map((l) => inWorld(l.capsule, l.bone, worldOf(l.bone))) }),
        hinge,
        ...(bend !== null && { bend }),
        ...(foot !== undefined && { ball: hipJoint(link.bone, foot, right) }),
        ...start,
      };
    });
    for (const l of [...looseLeaves(froot, sources), ...between.filter((b) => b.man === f)]) carried.push({ bone: l.bone, capsule: l.capsule, parent: 0 });
    // After the links, so a link's index is its body's and a carried thing's parent is written before it (`writePose`).
    for (const c of carried) {
      const w1 = worldOf(c.bone);
      const atM = w1.p.clone().multiplyScalar(M);
      bones.push(c.bone);
      rot0.push(w1.q.clone());
      scale0.push(w1.s.clone());
      // Its legs' capsules end in a round cap below the drawn foot: each starts on the ground, not in it, or the solver flings the
      // launcher up and the rope takes the man with it (his head rose 10 cm, killed firing).
      const legs = (c.limbs ?? []).map((l) => inWorld(l.capsule, l.bone, worldOf(l.bone)));
      const stands = legs.length > 0 && push.y <= 0 && lowestOfBody({ capsule: legs[0], extra: legs }) < at.y * M + STANDS_WITHIN_M;
      const extra = stands ? legs : legs.map((capsule) => ontoGround({ capsule }, at.y * M, 0).capsule);
      const thing = { parent: c.parent, at: v3(atM), capsule: inWorld(c.capsule, c.bone, w1), ...(extra.length > 0 && { extra }), hinge: null, slung: true };
      bodies.push({ ...thing, ...(stands && { stands: true }), ...start });
    }
    // Body 0 is the pelvis: the root link, which every other hangs from.
    bodies[0] = ontoGround(bodies[0], at.y * M);
    // A man a blast lifts has no weight on his legs, and nothing to fold them.
    if (push.y <= 0) kneesGive(links, bodies, lateral.dot(right) < 0 ? lateral.negate() : lateral);
    const neck = all[necks(template).get(froot.name) ?? 0];
    tipOver(bodies, bodies[Math.max(0, links.findIndex((l) => l.bone === neck.bone))], going, at.y * M);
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

/** How a man was drawn when he died: the clips, which the body starts in, and the bones, which the screen blends from (and the body
 *  starts in, where they had him out of them: `startPose`). */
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

function putBone(b: THREE.Bone, screen: ScreenPose, i: number): void {
  b.position.copy(screen.p[i]);
  b.quaternion.copy(screen.q[i]);
  b.scale.copy(screen.s[i]);
}

/** GH-3108: puts every bone, and the root, back as `captureScreenPose` found them. */
export function restoreScreenPose(screen: ScreenPose, root: THREE.Object3D): void {
  screen.bones.forEach((b, i) => putBone(b, screen, i));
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
