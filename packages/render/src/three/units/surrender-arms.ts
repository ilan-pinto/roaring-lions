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
/** `userData`: the joints its vertices ride. */
const JOINTS_KEY = 'rlArmJoints';
/** `userData`: this body mesh keeps an outline of its own, as its child, so it is hidden with it (`silhouette.ts`). */
export const OWN_OUTLINE_KEY = 'rlOwnOutline';

export class SurrenderArmsMesh extends THREE.SkinnedMesh {
  /** Called for every object before the renderer collects what to draw, in every pass, hidden or not. */
  override updateMatrixWorld(force?: boolean): void {
    const joints = this.userData[JOINTS_KEY] as readonly number[] | undefined;
    // `SkeletonUtils.clone` binds the clone's own bones after copying, so this reads the entity's own pose
    if (joints && this.skeleton) this.visible = joints.some((j) => Math.abs(this.skeleton.bones[j]?.scale.x ?? 0) > 1e-6);
    super.updateMatrixWorld(force);
  }
}

/**
 * Put a `SurrenderArmsMesh` in `mesh`'s place. `body` is the team's role meshes: the arms take their joint bounds, widened
 * for hands raised over the heads, because bounds cut from arms that are scaled to nothing would cull them at the screen's
 * edge. Call it while the geometries still have their arrays.
 */
export function asSurrenderArms(mesh: THREE.SkinnedMesh, body: readonly THREE.SkinnedMesh[]): SurrenderArmsMesh {
  const index = mesh.geometry.getAttribute('skinIndex');
  const weight = mesh.geometry.getAttribute('skinWeight');
  const joints = new Set<number>();
  for (let v = 0; v < index.count; v++) for (let k = 0; k < 4; k++) if (weight.getComponent(v, k) > 0) joints.add(index.getComponent(v, k));
  const arms = new SurrenderArmsMesh(mesh.geometry, mesh.material);
  arms.name = mesh.name;
  arms.userData = { ...mesh.userData, [JOINTS_KEY]: [...joints].sort((a, b) => a - b), [OWN_OUTLINE_KEY]: true };
  arms.castShadow = mesh.castShadow;
  arms.receiveShadow = mesh.receiveShadow;
  arms.renderOrder = mesh.renderOrder;
  arms.bindMode = mesh.bindMode;
  arms.bind(mesh.skeleton, mesh.bindMatrix);
  const bounds = new THREE.Sphere().makeEmpty();
  body[0]?.updateWorldMatrix(true, true);
  for (const part of body) {
    part.computeBoundingSphere();
    if (part.boundingSphere) bounds.union(part.boundingSphere);
  }
  if (!bounds.isEmpty()) {
    bounds.radius *= 1.3;
    arms.boundingSphere = bounds;
  }
  const parent = mesh.parent;
  if (parent) {
    parent.add(arms);
    parent.remove(mesh);
  }
  return arms;
}
