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
 *   A launcher with parts of its own is no leaf: its file NAMES it (`DeathByPosture.standing`), and it falls the same way.
 * - **Joints** are at each body's bone origin. A body that ends a two-link chain (its parent body has no other link
 *   child: forearm, shin) is a HINGE about the figure's lateral axis; every other is a ball.
 *
 * The starting pose is DATA, not the screen (design section 2, rule 3): the death clip (`fall`/`fallAlt`, else a
 * standing clip with the topple's start spin, `standingClip`) sampled at a fixed clip time on a reset skeleton, at the
 * sim's own position and facing. The screen crossfades into it over `BLEND_MS` (display only; physics never reads it).
 */
import * as THREE from 'three';
import type { ClipName } from '../../sheet';
import { droppedBonesOf, standingBonesOf } from '../units/death-posture';
import { jointOutlineOf, jointShapesOf, type JointMoments } from '../units/joint-shapes';
import { pickDeathClips, type DeathClipPick } from '../units/mesh-anim';
import { liveFigureRoots } from '../units/mesh-death';
import { reassertHiddenFigures } from '../units/squad-rig';
import type { MeshUnitEntity, MeshUnitTemplate } from '../units/mesh-unit';
import { METRES_PER_TILE } from '../units/squad-motion';
import { tileHash } from '../../tile-hash';
import { PHYSICS_STEP_MS, POSE_STRIDE, type RagdollBodySpec, type RagdollCapsule, type RagdollFigureSpec, type V3 } from './ragdoll-world';

/** The clip time the physics takes over at (design section 4: 0.20 s). Also the sim-time delay from the death. */
export const HANDOFF_MS = 200;
/** The screen blends from what it showed into the ragdoll over this long, on the sim clock. */
export const BLEND_MS = 100;
/** The push away from the killer: horizontal and upward m/s, and the hashed spread about them. */
export const PUSH_M_S = 1.0;
export const PUSH_UP_M_S = 0.4;
export const PUSH_JITTER = 0.3;
/** A rig with no fall clip starts toppling at the generic topple's speed at 0.2 s (90 deg x p^2 over 0.5 s). */
export const TOPPLE_START_RAD_S = ((Math.PI / 2) * 2 * (0.2 / 0.5)) / 0.5;
/** What a man of 1.75 m has at that lean (14.4 degrees) if he simply falls over, rad/s: 0.73. The start spin of one a munition
 *  throws: the drawn topple's rate is 2.4 m/s at the hips, which on top of the munition's own push slid him up to 15.7 m. */
export const FREE_TOPPLE_RAD_S = Math.sqrt(((3 * 9.81) / 1.75) * (1 - Math.cos((Math.PI / 2) * (0.2 / 0.5) ** 2)));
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

const NONE: ReadonlySet<string> = new Set();

/** The child bones that belong to the man: a bone set `apart` from him (one that stays standing, or is dropped) is left out, and all it carries. */
function boneChildren(b: THREE.Object3D, apart: ReadonlySet<string> = NONE): THREE.Bone[] {
  return b.children.filter((c): c is THREE.Bone => (c as THREE.Bone).isBone === true && !apart.has(c.name));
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
export function figureLinks(figureRoot: THREE.Bone, apart: ReadonlySet<string> = NONE): RagdollLink[] {
  const links: THREE.Bone[] = [];
  const visit = (o: THREE.Object3D): void => {
    const b = o as THREE.Bone;
    if (b.isBone && apart.has(b.name)) return;
    if (b !== figureRoot && b.isBone && boneChildren(b, apart).length > 0) links.push(b);
    o.children.forEach(visit);
  };
  visit(figureRoot);
  const index = new Map(links.map((b, i) => [b, i]));
  const parentOf = (b: THREE.Bone): number => {
    for (let p = b.parent; p !== null && p !== figureRoot; p = p.parent) {
      const i = index.get(p as THREE.Bone);
      if (i !== undefined) return i;
    }
    return -1;
  };
  const isLink = (b: THREE.Bone): boolean => index.has(b);
  const linkKids = (b: THREE.Bone): number => boneChildren(b, apart).filter(isLink).length;
  return links.map((bone) => {
    const parent = parentOf(bone);
    const endsChain = linkKids(bone) === 0;
    const shapeBones = endsChain ? [bone, ...boneChildren(bone, apart)] : [bone];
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
 * reaches along the axis. `null` when it is shorter than `LIMB_LEAF_M` (or has no vertices).
 */
function rodCapsule(bone: THREE.Bone, sources: Map<THREE.Bone, BoneShapeSource[]>): LocalCapsule | null {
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
  if (!(length >= LIMB_LEAF_M)) return null;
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

/**
 * The outline of all that is drawn on `thing` and on what it carries, as points in metres from `from`: all but a part that is
 * hidden, and a part its file names as a thing of its own. Each bone's is `units/joint-shapes.ts`'s, taken from the geometry once
 * (a held template gives its arrays up after upload); empty where nobody took it in time.
 */
function drawnPoints(root: THREE.Object3D, thing: THREE.Bone, named: ReadonlySet<string>, from: THREE.Vector3): number[] {
  const mine = (b: THREE.Object3D | null): boolean => b !== null && (b === thing || (!named.has(b.name) && mine(b.parent)));
  const out: number[] = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.skeleton) return;
    mesh.skeleton.bones.forEach((bone, j) => {
      if (!mine(bone) || !drawn(bone)) return;
      const outline = jointOutlineOf(mesh, j);
      for (let i = 0; outline !== null && i < outline.length; i += 3) {
        v.set(outline[i], outline[i + 1], outline[i + 2]).applyMatrix4(bone.matrixWorld).multiplyScalar(METRES_PER_TILE).sub(from);
        out.push(v.x, v.y, v.z);
      }
    });
  });
  return out;
}

/** The drawn leaves riding `link` that are limbs of their own (`LIMB_LEAF_M`), each with its capsule in its own frame. */
function limbLeaves(link: RagdollLink, sources: Map<THREE.Bone, BoneShapeSource[]>, apart: ReadonlySet<string>): { bone: THREE.Bone; capsule: LocalCapsule }[] {
  const out: { bone: THREE.Bone; capsule: LocalCapsule }[] = [];
  for (const bone of boneChildren(link.bone, apart)) {
    if (boneChildren(bone, apart).length > 0 || !drawn(bone)) continue;
    const capsule = rodCapsule(bone, sources);
    if (capsule !== null) out.push({ bone, capsule });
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
  entity: MeshUnitEntity, template: MeshUnitTemplate, clip: ClipName, clipMs: number,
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
  const action = entity.actions.get(clip);
  if (action) {
    action.reset();
    action.setEffectiveWeight(1);
    action.setEffectiveTimeScale(1);
    action.play();
    action.time = Math.min(clipMs / 1000, action.getClip().duration);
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

/**
 * The figures `root` draws now: `liveFigureRoots`, less those a hidden node above them collapses (a figure a squad has already
 * lost). Such a figure's own bones still say scale 1, and its world matrix is singular: a body read off it is garbage.
 */
export function drawnFigureRoots(root: THREE.Object3D): THREE.Bone[] {
  root.updateMatrixWorld(true);
  return liveFigureRoots(root).filter((b) => Math.abs(b.matrixWorld.determinant()) > 1e-12);
}

/** The names of the figures the entity draws now, as one string. */
const figuresDrawn = (entity: MeshUnitEntity): string => drawnFigureRoots(entity.root).map((b) => b.name).join(' ');

/**
 * The start clip of a rig with NO fall: `idle`, or `move` when that is the one drawing the figures the screen draws.
 * A crew-served team ships two sets of men, kneeling at the weapon and walking, and each clip hides the other set by
 * scale; a Sniper Team's `idle` hides both walking men (they lie prone, as one rigid part). The dying path freezes the
 * pose the man died in, so the figures on screen say which set he belongs to. Only WHICH clip is read off them: the pose is
 * the clip's. Leaves the entity posed by a sample.
 */
function standingClip(entity: MeshUnitEntity, template: MeshUnitTemplate, at: { x: number; y: number; z: number; yaw: number }): ClipName {
  const drawn = figuresDrawn(entity);
  for (const clip of ['idle', 'move'] as const) {
    if (!entity.actions.has(clip)) continue;
    sampleClipPose(entity, template, clip, HANDOFF_MS, at);
    if (figuresDrawn(entity) === drawn) return clip;
  }
  return 'idle';
}

/** What `writePose` needs to put a stepped incident back on the bones. */
export interface RagdollDriver {
  readonly bones: readonly THREE.Bone[];
  /** Each body bone's world rotation and scale at the handoff (bodies start at the identity rotation). */
  readonly rot0: readonly THREE.Quaternion[];
  readonly scale0: readonly THREE.Vector3[];
  /** The bones here whose parent is not (a launcher in a hand, which rides the forearm): its matrix is a pose behind. */
  readonly loose: ReadonlySet<THREE.Bone>;
  /** The bones that stay standing, in the entity root's frame: as drawn at the handoff, and in the sampled pose. */
  readonly held: readonly { readonly bone: THREE.Bone; readonly from: Placed; readonly to: Placed }[];
}

interface Placed {
  readonly p: THREE.Vector3;
  readonly q: THREE.Quaternion;
  readonly s: THREE.Vector3;
}

/** The drawn bones of `root` that stay standing, each placed in `root`'s frame as it would be turned to `yaw`: a ragdoll's root takes the
 *  sim's yaw at the handoff, whatever the screen drew. */
function standingBones(root: THREE.Object3D, standing: ReadonlySet<string>, yaw: number): { bone: THREE.Bone; to: Placed }[] {
  if (standing.size === 0) return [];
  root.updateMatrixWorld(true);
  const turned = new THREE.Quaternion().setFromEuler(new THREE.Euler(root.rotation.x, yaw, root.rotation.z, root.rotation.order));
  const inv = new THREE.Matrix4().compose(root.position, turned, root.scale);
  if (root.parent) inv.premultiply(root.parent.matrixWorld);
  inv.invert();
  return bonesOf(root)
    .filter((b) => standing.has(b.name) && drawn(b))
    .map((bone) => {
      const to = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() };
      inv.clone().multiply(bone.matrixWorld).decompose(to.p, to.q, to.s);
      return { bone, to };
    });
}

export interface RagdollSeed {
  readonly entityId: number;
  readonly deathTick: number;
  /** World unit direction (x, z) of the push: away from the killer. */
  readonly away: readonly [number, number];
  /** The push, m/s, from the killing weapon's class (`munitions.json`); absent = the default constants below. */
  readonly push?: { readonly horizontalMS: number; readonly upMS: number };
  /** The death picked at the kill; absent = the pick by entity id. */
  readonly pick?: DeathClipPick;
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
 * The figures of a dying `entity` as ragdoll specs, read off TWO deterministic samples of its death clip one physics
 * step apart (for the velocities), plus the push away from the killer, hashed per figure. Leaves the entity at the
 * first sample. Returns the specs and the driver that writes poses back.
 */
export function buildFigures(
  entity: MeshUnitEntity, template: MeshUnitTemplate,
  at: { x: number; y: number; z: number; yaw: number }, seed: RagdollSeed
): { figures: RagdollFigureSpec[]; driver: RagdollDriver } {
  const pick = seed.pick ?? pickDeathClips(seed.entityId, new Set(entity.actions.keys()));
  const standing = new Set(standingBonesOf(template.deathByPosture, pick));
  const from = standingBones(entity.root, standing, at.yaw);
  // GH-3095: a crew's weapon in the hands of a man killed carrying it. Its own bones made it a joint of his spine, and it came to
  // rest propped on him; it is a carried thing (above), and drops as his rifle does.
  const dropped = new Set(droppedBonesOf(template.deathByPosture, pick));
  const apart = new Set([...standing, ...dropped]);
  const falls = entity.actions.has(pick.fall);
  const clip: ClipName = falls ? pick.fall : standingClip(entity, template, at);
  const h = PHYSICS_STEP_MS;
  const sources = shapeSources(entity.root);
  // Sample 2 first (one step on) for the velocities, then sample 1, which the entity is left in.
  sampleClipPose(entity, template, clip, HANDOFF_MS + h, at);
  const later = new Map<THREE.Bone, ReturnType<typeof worldOf>>();
  entity.root.traverse((o) => {
    if ((o as THREE.Bone).isBone) later.set(o as THREE.Bone, worldOf(o));
  });
  sampleClipPose(entity, template, clip, HANDOFF_MS, at);
  const M = METRES_PER_TILE;
  const figures: RagdollFigureSpec[] = [];
  const bones: THREE.Bone[] = [];
  const rot0: THREE.Quaternion[] = [];
  const scale0: THREE.Vector3[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  drawnFigureRoots(entity.root).forEach((froot, f) => {
    const links = figureLinks(froot, apart);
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
    // A rig with no fall clip starts the topple's spin about its feet, away from the killer (`FREE_TOPPLE_RAD_S` if thrown).
    const spinAxis = up.clone().cross(new THREE.Vector3(ax, 0, az)).normalize();
    const pivot = fw.p.clone().multiplyScalar(M);
    const inWorld = (c: LocalCapsule, bone: THREE.Bone, w: ReturnType<typeof worldOf>): RagdollCapsule => {
      const r = w.q.clone().multiply(c.rot);
      const scale = w.s.x * M;
      return {
        centre: v3(c.centre.clone().applyMatrix4(bone.matrixWorld).multiplyScalar(M)),
        rot: [r.x, r.y, r.z, r.w], halfHeight: c.halfHeight * scale, radius: c.radius * scale,
      };
    };
    /** A bone's velocities at the handoff: off the two samples, or the topple's spin about the feet; then the push. */
    const motionOf = (w1: ReturnType<typeof worldOf>, w2: ReturnType<typeof worldOf>, atM: THREE.Vector3): { linvel: V3; angvel: V3 } => {
      let linvel = w2.p.clone().sub(w1.p).multiplyScalar(M / (h / 1000));
      const dq = w2.q.clone().multiply(w1.q.clone().invert());
      if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
      const angle = 2 * Math.acos(Math.min(1, dq.w));
      const sinHalf = Math.sqrt(Math.max(0, 1 - dq.w * dq.w));
      let angvel = sinHalf > 1e-9 ? new THREE.Vector3(dq.x, dq.y, dq.z).multiplyScalar(angle / sinHalf / (h / 1000)) : new THREE.Vector3();
      if (!falls) {
        angvel = spinAxis.clone().multiplyScalar(seed.push ? FREE_TOPPLE_RAD_S : TOPPLE_START_RAD_S);
        linvel = angvel.clone().cross(atM.clone().sub(pivot));
      }
      linvel.add(push);
      return { linvel: v3(linvel), angvel: v3(angvel) };
    };
    const carried: { bone: THREE.Bone; capsule: LocalCapsule; parent: number; limbs?: { bone: THREE.Bone; capsule: LocalCapsule }[]; thing?: true }[] = [];
    const bodies: RagdollBodySpec[] = links.map((link, index) => {
      const w1 = worldOf(link.bone);
      const w2 = later.get(link.bone) ?? w1;
      const leaves = limbLeaves(link, sources, apart);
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
        ...motionOf(w1, w2, atM),
      };
    });
    // A dropped weapon has parts of its own (a tripod's legs), so no leaf rule finds it: it is named. Each drawn part of it with
    // vertices, however deep, is a capsule on it, but for one named itself: that one is a body.
    froot.traverse((o) => {
      const bone = o as THREE.Bone;
      if (!bone.isBone || !dropped.has(bone.name) || !drawn(bone)) return;
      let parent = -1;
      for (let p = bone.parent; p !== null && parent < 0; p = p.parent) parent = links.findIndex((l) => l.bone === p);
      if (parent < 0) return;
      const shapeOf = (b: THREE.Bone): LocalCapsule =>
        rodCapsule(b, sources) ?? localCapsule({ bone: b, parent, shapeBones: [b], hinge: false, endsChain: true }, sources, []);
      const partsOf = (b: THREE.Bone): THREE.Bone[] =>
        boneChildren(b, dropped).filter(drawn).flatMap((c) => (sources.get(c)?.some((s) => s.own !== null) ? [c, ...partsOf(c)] : partsOf(c)));
      const limbs = partsOf(bone).map((b) => ({ bone: b, capsule: shapeOf(b) }));
      carried.push({ bone, capsule: shapeOf(bone), parent, limbs, thing: true });
    });
    // After the links, so a link's index is its body's and a carried thing's parent is written before it (`writePose`).
    for (const c of carried) {
      const w1 = worldOf(c.bone);
      const atM = w1.p.clone().multiplyScalar(M);
      bones.push(c.bone);
      rot0.push(w1.q.clone());
      scale0.push(w1.s.clone());
      // A dropped weapon lies on the ground on all it is drawn with: a capsule along its tube left its sight unit under the ground.
      const hull = c.thing ? drawnPoints(entity.root, c.bone, dropped, atM) : [];
      bodies.push({ parent: c.parent, at: v3(atM), capsule: inWorld(c.capsule, c.bone, w1), hinge: null, slung: true,
        ...(c.limbs?.length && { extra: c.limbs.map((l) => inWorld(l.capsule, l.bone, worldOf(l.bone))) }),
        ...(hull.length >= 12 && { hull }), ...motionOf(w1, later.get(c.bone) ?? w1, atM) });
    }
    figures.push({ bodies });
  });
  const to = standingBones(entity.root, standing, at.yaw);
  const held = to.map((t) => ({ ...t, from: from.find((f) => f.bone === t.bone)?.to ?? t.to }));
  const driven = new Set<THREE.Object3D>(bones);
  const loose = new Set(bones.filter((b) => b.parent !== null && !driven.has(b.parent)));
  return { figures, driver: { bones, rot0, scale0, loose, held } };
}

const _m = new THREE.Matrix4();
const _pinv = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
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
      if (driver.loose.has(bone)) parent.updateWorldMatrix(true, false);
      _pinv.copy(parent.matrixWorld).invert();
      _m.premultiply(_pinv);
    }
    _m.decompose(bone.position, bone.quaternion, bone.scale);
    bone.updateMatrix();
    if (parent) bone.matrixWorld.multiplyMatrices(parent.matrixWorld, bone.matrix);
    else bone.matrixWorld.copy(bone.matrix);
  });
}

/**
 * Puts the standing bones back where they stood, after the man they hang from has been posed: from where the screen drew them
 * (weight 0) to the sampled pose (weight 1), in the root's frame.
 */
export function holdStanding(driver: RagdollDriver, root: THREE.Object3D, w: number): void {
  if (driver.held.length === 0) return;
  const t = Math.min(1, Math.max(0, w));
  root.updateMatrixWorld(true);
  for (const { bone, from, to } of driver.held) {
    _m.compose(_p.lerpVectors(from.p, to.p, t), _q.slerpQuaternions(from.q, to.q, t), _s.lerpVectors(from.s, to.s, t));
    _m.premultiply(root.matrixWorld);
    if (bone.parent) _m.premultiply(_pinv.copy(bone.parent.matrixWorld).invert());
    _m.decompose(bone.position, bone.quaternion, bone.scale);
    bone.updateMatrixWorld(true);
  }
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
