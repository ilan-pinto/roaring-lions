/**
 * GH-2817: the surrender's own arms. A team that surrenders ships a skinned mesh node `surrender_arms` beside its role
 * meshes, on the same skin and material: the modelled arms its men show only with their hands up. Its bones are scaled to
 * nothing in every other clip, so merged into the body it would draw nothing, at the price of its vertices being skinned
 * in every pass of every frame. Kept apart instead, and simply not drawn while none of its bones has a size.
 *
 * The clip decides, through the bones it scales: that holds for a squad whose figures play their own clips, for the step
 * inside `surrenderIn` at which the arms appear, and for a cross-fade, with nothing to tell the renderer.
 *
 * Presentation only.
 */
import * as THREE from 'three';

/** The node's name in the GLB. */
export const SURRENDER_ARMS_NAME = 'surrender_arms';
/** `userData`: the bounds taken from the body, `[x, y, z, radius]` in the mesh's own frame. */
const BOUNDS_KEY = 'rlArmBounds';
/** `userData`: the joints its vertices ride. */
const JOINTS_KEY = 'rlArmJoints';
/** `userData`: this body mesh keeps an outline of its own, as its child, so it is hidden with it (`silhouette.ts`). */
export const OWN_OUTLINE_KEY = 'rlOwnOutline';

export class SurrenderArmsMesh extends THREE.SkinnedMesh {
  /** Not drawn whatever its joints say, while this is set (GH-3184: the medics have somebody else in their hands). */
  putAway = false;

  /**
   * The bounds are the ones `asSurrenderArms` took from the body, whoever asks again: `holdMeshTemplateOnGpu` recomputes
   * every skinned mesh's from the pose it finds, and at rest the arms have no size.
   */
  override computeBoundingSphere(): void {
    const b = this.userData[BOUNDS_KEY] as readonly number[] | undefined;
    if (!b) return super.computeBoundingSphere();
    (this.boundingSphere ??= new THREE.Sphere()).center.set(b[0], b[1], b[2]);
    this.boundingSphere.radius = b[3];
  }

  override computeBoundingBox(): void {
    if (!this.userData[BOUNDS_KEY]) return super.computeBoundingBox();
    this.computeBoundingSphere();
    this.boundingSphere!.getBoundingBox((this.boundingBox ??= new THREE.Box3()));
  }

  /** Called for every object before the renderer collects what to draw, in every pass, hidden or not. */
  override updateMatrixWorld(force?: boolean): void {
    const joints = this.userData[JOINTS_KEY] as readonly number[] | undefined;
    // `SkeletonUtils.clone` binds the clone's own bones after copying, so this reads the entity's own pose
    if (joints && this.skeleton) this.visible = !this.putAway && joints.some((j) => Math.abs(this.skeleton.bones[j]?.scale.x ?? 0) > 1e-6);
    super.updateMatrixWorld(force);
  }
}

/**
 * Put a `SurrenderArmsMesh` in `mesh`'s place. `body` is the team's role meshes: the arms take their joint bounds, which
 * hold the raised hands (the men kneel to surrender, under the height they stand at), because bounds cut from arms that
 * rest at no size would be a point. Call it while the geometries still have their arrays.
 *
 * `gate`: the joints whose size decides, when they are not the ones its vertices ride (a medic team's casualty hangs from his
 * hips alone, `light-casualty.ts`).
 */
export function asSurrenderArms(mesh: THREE.SkinnedMesh, body: readonly THREE.SkinnedMesh[], gate?: readonly number[]): SurrenderArmsMesh {
  const index = mesh.geometry.getAttribute('skinIndex');
  const weight = mesh.geometry.getAttribute('skinWeight');
  const joints = new Set<number>(gate);
  if (!gate) for (let v = 0; v < index.count; v++) for (let k = 0; k < 4; k++) if (weight.getComponent(v, k) > 0) joints.add(index.getComponent(v, k));
  const arms = new SurrenderArmsMesh(mesh.geometry, mesh.material);
  arms.name = mesh.name;
  arms.userData = { ...mesh.userData, [JOINTS_KEY]: [...joints].sort((a, b) => a - b), [OWN_OUTLINE_KEY]: true };
  arms.castShadow = mesh.castShadow;
  arms.receiveShadow = mesh.receiveShadow;
  arms.renderOrder = mesh.renderOrder;
  arms.bindMode = mesh.bindMode;
  arms.bind(mesh.skeleton, mesh.bindMatrix);
  const bounds = new THREE.Sphere().makeEmpty();
  for (const part of body) {
    part.computeBoundingSphere();
    if (part.boundingSphere) bounds.union(part.boundingSphere);
  }
  if (!bounds.isEmpty()) {
    arms.userData[BOUNDS_KEY] = [bounds.center.x, bounds.center.y, bounds.center.z, bounds.radius];
    arms.computeBoundingSphere();
  }
  const parent = mesh.parent;
  if (parent) {
    parent.add(arms);
    parent.remove(mesh);
  }
  return arms;
}
