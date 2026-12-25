/**
 * GH-3152: the man a medic team turns over, treats, pulls and carries is one body, whoever holds him.
 *
 * It ships in the medics' own file as a light copy of the full wounded man (`tools/units/medic_casualty.py`), on bones of his
 * own, in the full man's uniform: his texture coordinates are that figure's, and the file carries no picture. So:
 *
 *   * `asCasualty` keeps his meshes out of the medics' merge and undrawn while his hips have no size, and makes his geometry as
 *     the full man's would be made. `dressCasualty` then gives him the full man's OWN material: the same picture on the graphics
 *     card once, the same surface, the same floor in shadow.
 *   * In the pull and on the stretcher the medics' clip moves him, in the medics' rig. On the ground he lies in his own place in
 *     the world, so there a `LightBody` draws him under his own unit's root (`layLightBody`): the medics may turn, walk off or
 *     die, and he does not move.
 *
 * Presentation only.
 */
import * as THREE from 'three';
import { rampMaterial, texturedMaterial } from '../world-materials';
import type { ClipName } from '../../sheet';
import { rampForRole, type MeshFaction } from './mesh-role';
import { mergeRefusal, mergeRoleMeshes, planRoleMerge, type RolePart } from './role-merge';
import { METRES_PER_TILE } from './squad-motion';
import { asSurrenderArms, type SurrenderArmsMesh } from './surrender-arms';
import { EASE_S, easeBone, stepPoseEase, takePoseEaseOff, type PoseEase } from './squad-rig';
import { figureRimFor, surfaceMaterialFor, type SurfaceTable } from './unit-surface';

/** On a mesh in the GLB, and on the mesh the renderer makes of it: the unit type whose material it wears. */
export const WEARS_KEY = 'rl_wears';
/** His hips, the parent of the rest of him; scale 0 hides him. */
export const CASUALTY_HIPS = 'med_a_casualty';
/** The clips keyed in his own frame, not the medics': they play on a `LightBody`, and in the medics' rig he is hidden. */
const ON_THE_GROUND: readonly ClipName[] = ['roll', 'treat'];

export interface CasualtyPart {
  /** The unit type whose man this is. */
  readonly wears: string;
  /** His meshes in the template's root. */
  readonly meshes: readonly THREE.SkinnedMesh[];
  /** `roll` (front to back, once) and `treat` (on his back, breathing), his bones only. */
  readonly clips: ReadonlyMap<ClipName, THREE.AnimationClip>;
}

export interface CasualtyBuild {
  readonly part: CasualtyPart;
  /** What the medics' template owns of him. */
  readonly materials: readonly THREE.Material[];
  readonly geometries: readonly THREE.BufferGeometry[];
}

const isHis = (track: THREE.KeyframeTrack): boolean => track.name.startsWith(CASUALTY_HIPS);

/** One texel of cloth: what he is drawn in until `dressCasualty`. */
function plainCloth(faction: MeshFaction): THREE.MeshStandardMaterial {
  const ramp = rampMaterial(rampForRole('uniform', faction));
  const c = (ramp as THREE.MeshStandardMaterial).color.clone().convertLinearToSRGB();
  ramp.dispose();
  const texel = new THREE.DataTexture(new Uint8Array([c.r * 255, c.g * 255, c.b * 255, 255]), 1, 1);
  texel.colorSpace = THREE.SRGBColorSpace;
  texel.needsUpdate = true;
  const cloth = texturedMaterial(new THREE.MeshStandardMaterial({ map: texel }));
  cloth.addEventListener('dispose', () => texel.dispose());
  return cloth;
}

/**
 * Take the casualty out of a medic team's meshes (`mesh` list as the GLB has them) and make him ready to be dressed.
 * `body` is what the team keeps: its bounds are his too. Call it while the geometries still have their arrays.
 */
export function asCasualty(
  meshes: readonly THREE.SkinnedMesh[],
  body: readonly THREE.SkinnedMesh[],
  clips: Map<ClipName, THREE.AnimationClip>,
  faction: MeshFaction,
  surfaces: SurfaceTable,
  mergeRoles: boolean
): CasualtyBuild {
  const wears = new Set(meshes.map((m) => String(m.userData[WEARS_KEY])));
  if (wears.size !== 1) throw new Error(`light-casualty: his meshes wear ${[...wears].join(', ')}, want one unit type`);
  const base = plainCloth(faction);
  const materials: THREE.Material[] = [base];
  const parts: RolePart[] = meshes.map((mesh) => {
    const material = surfaceMaterialFor(base, String(mesh.userData.rl_role), undefined, surfaces, figureRimFor(surfaces, faction)) as THREE.MeshStandardMaterial;
    mesh.material = material;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return { mesh, material };
  });
  let drawn: THREE.SkinnedMesh[] = [...meshes];
  if (mergeRoles && mergeRefusal(parts) === null) {
    drawn = planRoleMerge(parts).map((group) => {
      if (group.length < 2) return group[0].mesh;
      const roles = group.map((p) => String(p.mesh.userData.rl_role));
      const merged = mergeRoleMeshes(group, base);
      for (const p of group) p.mesh.geometry.dispose();
      merged.mesh.userData.rl_merged_parts = roles;
      return merged.mesh;
    });
  }
  const hips = drawn[0].skeleton.bones.findIndex((b) => b.name === CASUALTY_HIPS);
  if (hips < 0) throw new Error(`light-casualty: no ${CASUALTY_HIPS} in his skeleton`);
  const out = drawn.map((mesh) => {
    const his = asSurrenderArms(mesh, body, [hips]);
    his.name = 'casualty';
    his.userData[WEARS_KEY] = [...wears][0];
    return his;
  });
  for (const m of [...parts.map((p) => p.material), ...out.map((m) => m.material as THREE.Material)]) if (!materials.includes(m)) materials.push(m);

  const own = new Map<ClipName, THREE.AnimationClip>();
  for (const name of ON_THE_GROUND) {
    const clip = clips.get(name);
    if (!clip) continue;
    own.set(name, new THREE.AnimationClip(name, clip.duration, clip.tracks.filter(isHis).map((t) => t.clone())));
    // Every scale track stays, his hips' at 0: a switch between two clips blends only if both name the same scales (`mesh-clip.ts`).
    const hidden = clip.tracks.filter((t) => isHis(t) && t.name.endsWith('.scale')).map((t) => {
      const kept = t.clone();
      if (t.name === `${CASUALTY_HIPS}.scale`) kept.values.fill(0);
      return kept;
    });
    clips.set(name, new THREE.AnimationClip(clip.name, clip.duration, [...clip.tracks.filter((t) => !isHis(t)), ...hidden]));
  }
  return { part: { wears: [...wears][0], meshes: out, clips: own }, materials, geometries: out.map((m) => m.geometry) };
}

/** The roles a drawn mesh holds: one, or those of the parts it was merged from. */
function rolesOf(mesh: THREE.Mesh): readonly string[] {
  const merged = mesh.userData.rl_merged_parts as readonly string[] | undefined;
  return merged ?? [String(mesh.userData.rl_role ?? '')];
}

/** Every mesh of him under `root`, dressed or not, in a template, a team or a `LightBody`. */
export function casualtyMeshes(root: THREE.Object3D): THREE.SkinnedMesh[] {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((o) => { if (o.userData[WEARS_KEY] !== undefined && (o as THREE.SkinnedMesh).isSkinnedMesh) out.push(o as THREE.SkinnedMesh); });
  return out;
}

/** GH-3184: the medics under `root` have somebody else in their hands, and the man of their own file is not drawn; or he is again. */
export function putCasualtyAway(root: THREE.Object3D, away: boolean): void {
  for (const m of casualtyMeshes(root)) (m as SurrenderArmsMesh).putAway = away;
}

/** Give him the material each of his roles has on the full man `wearer` (a template's root). Returns what could not be matched. */
export function dressCasualty(root: THREE.Object3D, wearer: THREE.Object3D): string[] {
  const worn = new Map<string, THREE.Material>();
  wearer.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh && !Array.isArray(m.material)) for (const role of rolesOf(m)) worn.set(role, m.material);
  });
  const missing: string[] = [];
  for (const mesh of casualtyMeshes(root)) {
    const of = new Set(rolesOf(mesh).map((r) => worn.get(r)));
    const [material] = of;
    if (of.size === 1 && material) mesh.material = material;
    else missing.push(...rolesOf(mesh));
  }
  return missing;
}

/** Him on the ground, in his own unit's place. */
export interface LightBody {
  readonly root: THREE.Group;
  readonly hips: THREE.Bone;
  readonly bones: ReadonlyMap<string, THREE.Bone>;
  readonly mixer: THREE.AnimationMixer;
  readonly roll: THREE.AnimationAction | null;
  readonly lie: THREE.AnimationAction;
  playing: THREE.AnimationAction | null;
  /** Seconds until he is over, and how long that takes; `left` 0 once he is on his back. */
  left: number;
  span: number;
  /** From how the medics held him to how he lies. */
  ease: PoseEase | null;
  /** How long he has been crawling, seconds. */
  crawled: number;
}

/** He is over in this long when two men turn him where they treat him; and when they mean to pull him in this long, or what the sim
 *  leaves them of its halt once they have hold of him. One who is not down to him by `latest` seconds into it is not waited for. */
export const ROLL_S = 0.9;
export const ROLL_TO_PULL = { s: 0.28, latest: 0.18 } as const;
/** They bend down to him in this long, seconds: in a quarter of a second their heads drop too fast to follow. */
export const BEND_S = 0.3;
/** A man on his back who crawls this long has turned over again by himself. */
export const CRAWLED_S = 0.25;

/** A body for one man. `roll` 0 lays him on his back at once. */
export function layLightBody(part: CasualtyPart, rollS: number): LightBody {
  const root = new THREE.Group();
  root.name = 'light_casualty';
  const from = part.meshes[0].skeleton.bones.find((b) => b.name === CASUALTY_HIPS)!;
  const hips = from.clone(true);
  hips.scale.setScalar(1);
  root.add(hips);
  const bones = new Map<string, THREE.Bone>();
  hips.traverse((o) => { if ((o as THREE.Bone).isBone) bones.set(o.name, o as THREE.Bone); });
  const nobody = new THREE.Bone();
  const skeletons = new Map<THREE.Skeleton, THREE.Skeleton>();
  for (const mesh of part.meshes) {
    const his = mesh.clone(false);
    let skeleton = skeletons.get(mesh.skeleton);
    if (!skeleton) skeletons.set(mesh.skeleton, (skeleton = new THREE.Skeleton(mesh.skeleton.bones.map((b) => bones.get(b.name) ?? nobody), mesh.skeleton.boneInverses)));
    his.bind(skeleton, mesh.bindMatrix);
    root.add(his);
  }
  const mixer = new THREE.AnimationMixer(root);
  const roll = part.clips.get('roll');
  const lie = part.clips.get('treat');
  if (!lie) throw new Error('light-casualty: no treat clip to lie in');
  const body: LightBody = { root, hips, bones, mixer, roll: roll ? mixer.clipAction(roll) : null, lie: mixer.clipAction(lie), playing: null, left: roll ? rollS : 0, span: rollS, ease: null, crawled: 0 };
  poseLightBody(body, 0);
  return body;
}

/** How far through the roll he is, 0 to 1. */
export const rolled = (b: LightBody): number => (b.left <= 0 || b.span <= 0 ? 1 : 1 - b.left / b.span);

/** One frame. */
export function poseLightBody(b: LightBody, dt: number): void {
  takePoseEaseOff(b.ease);
  b.left = Math.max(0, b.left - dt);
  const now = b.left > 0 && b.roll ? b.roll : b.lie;
  if (b.playing !== now) {
    b.playing?.stop();
    b.playing = now.reset().play();
  }
  if (now === b.roll) {
    now.timeScale = 0;
    now.time = rolled(b) * now.getClip().duration;
  }
  b.mixer.update(dt);
  b.ease = stepPoseEase(b.ease, dt);
}

export function disposeLightBody(b: LightBody): void {
  b.mixer.stopAllAction();
  b.mixer.uncacheRoot(b.root);
  b.root.removeFromParent();
  for (const mesh of casualtyMeshes(b.root)) mesh.skeleton.dispose();
}

/** How he was drawn a frame ago, and where: his unit's root, tiles, and its yaw. */
export interface CasualtyPose {
  readonly bones: Map<string, { readonly q: THREE.Quaternion; readonly p: THREE.Vector3 }>;
  x: number;
  y: number;
  yaw: number;
}

/** Keep how `hips` and the bones under it stand now, in `into` when there is one. */
export function keepCasualtyPose(hips: THREE.Object3D, x: number, y: number, yaw: number, into?: CasualtyPose): CasualtyPose {
  const kept = into ?? { bones: new Map(), x, y, yaw };
  hips.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    let b = kept.bones.get(o.name);
    if (!b) kept.bones.set(o.name, (b = { q: new THREE.Quaternion(), p: new THREE.Vector3() }));
    b.q.copy(o.quaternion);
    b.p.copy(o.position);
  });
  kept.x = x;
  kept.y = y;
  kept.yaw = yaw;
  return kept;
}

/** `hips`, whose unit's root is at (x, y) tiles and `yaw`, comes to its new clip from `was`. */
export function easeCasualtyFrom(was: CasualtyPose, hips: THREE.Object3D, x: number, y: number, yaw: number): PoseEase {
  const up = new THREE.Vector3(0, 1, 0);
  const bones: PoseEase['bones'] = [];
  hips.traverse((o) => {
    const b = was.bones.get(o.name);
    if (!b) return;
    const q = b.q.clone();
    const p = b.p.clone();
    if (o === hips) {
      p.applyAxisAngle(up, was.yaw).add(new THREE.Vector3((was.x - x) * METRES_PER_TILE, 0, (was.y - y) * METRES_PER_TILE)).applyAxisAngle(up, -yaw);
      q.premultiply(new THREE.Quaternion().setFromAxisAngle(up, was.yaw - yaw));
    }
    bones.push(easeBone(o, q, p));
  });
  return { t: 0, s: EASE_S, bones };
}
