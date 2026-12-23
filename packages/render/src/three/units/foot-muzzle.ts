/**
 * GH-3083: where a foot soldier's rifle ends.
 *
 * Every shot of a Rifle Squad or a Sarim Rifles team used to start at the squad's CENTRE, 0.4 tile along its bearing, on the ground
 * (the last `else` of `onFire`'s muzzle branch): a point where no man stands, so at zoom 2.5 the tracer left empty ground between
 * the men and the flash a body lower still (`docs/agent-notes/gh3083-muzzle-look/`). `onFire` already picks the man who recoils
 * for each shot (`pool[(shot + hash) % pool.length]`), so his own muzzle is the origin and the men take turns for nothing.
 *
 * The tip is a fact of the GLB's geometry, kept as a table per team and per figure, in the figure's WEAPON BONE's local frame
 * (metres; the GLB's frame, where the root's 1 / `MESH_UNITS_PER_TILE` scale is already in `bone.matrixWorld`): the rest-pose
 * vertex furthest forward of the vertices skinned to that bone, taken through the bone's inverse bind matrix. Same stance as
 * GH-1820's `measureMuzzleTip`: measured, the mesh pipeline untouched, no re-export. `tools/src/foot_muzzle.test.ts` re-measures
 * the table from `art/meshes/<id>.glb` and fails when the art moves (the `rl_gait` pattern), so a stale table is a red test and
 * not a flash in the wrong place.
 *
 * At fire time one matrix product carries the tip through the bone's world matrix as it stands from the last render (at most one
 * frame stale: the pose the man is really in, kneeling, standing or leaning to his aim). Nothing here is read by the sim.
 */
import * as THREE from 'three';

export type FootMuzzleTips = Readonly<Record<string, readonly [number, number, number]>>;

/** Figure prefix -> the rifle's tip in its weapon bone's local frame, by team id. Re-measured by `foot_muzzle.test.ts`. */
export const FOOT_MUZZLE_TIPS: Readonly<Record<string, FootMuzzleTips>> = {
  inf_squad: {
    f0: [0.1974, -0.5774, -0.5115],
    f1: [0.2021, -0.5604, -0.5237],
    f2: [0.2155, -0.5346, -0.5582],
  },
  sarim_rifles: {
    sar0: [0.8563, 0.0678, 0.2187],
    sar1: [0.8563, 0.0678, 0.2187],
    sar2: [0.8563, 0.0678, 0.2187],
  },
};

/**
 * How far from the unit's drawn centre a measured tip may stand and still be believed, in tiles. A man is within about half a
 * tile of the centre (slots are under a metre, a kneeling spread a little more); a bone matrix that was never refreshed (a unit
 * not yet rendered, or culled) reads the world origin or last frame's elsewhere. Past this the shot falls back to today's origin.
 */
export const FOOT_MUZZLE_MAX_FROM_CENTRE_TILES = 1.5;

const scratch = new THREE.Vector3();

/**
 * The tip's world position (tile units in x/z, world height in y) written into `out`, or `null` when it is not believable
 * (not finite, or further than `FOOT_MUZZLE_MAX_FROM_CENTRE_TILES` from `(centreX, centreY)`).
 */
export function footMuzzleWorld(
  bone: THREE.Object3D,
  tip: readonly [number, number, number],
  centreX: number,
  centreY: number,
  out: THREE.Vector3
): THREE.Vector3 | null {
  scratch.set(tip[0], tip[1], tip[2]).applyMatrix4(bone.matrixWorld);
  if (!Number.isFinite(scratch.x + scratch.y + scratch.z)) return null;
  if (Math.hypot(scratch.x - centreX, scratch.z - centreY) > FOOT_MUZZLE_MAX_FROM_CENTRE_TILES) return null;
  return out.copy(scratch);
}
