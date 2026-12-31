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

/** Figure prefix -> the rifle's barrel direction (unit vector, butt to tip) in its weapon bone's local frame, by team id. Re-measured by `foot_muzzle.test.ts`. */
export const FOOT_MUZZLE_AXES: Readonly<Record<string, FootMuzzleTips>> = {
  inf_squad: {
    f0: [0.3116, -0.7176, -0.6229],
    // f1 and f2 re-measured on GH-2961's file, which took these two men's sleeves off their weapon bones (a dropped rifle leaves the
    // sleeve behind): the vertex furthest back is the rifle's own butt, as f0's always was, and no longer a sleeve's 0.31 m off it.
    // The two lines before pointed about 24 degrees off the barrel; `foot_muzzle.test.ts` now holds the squad's rows together.
    f1: [0.3201, -0.6987, -0.6398],
    f2: [0.337, -0.658, -0.6734],
  },
  sarim_rifles: {
    sar0: [0.9634, 0.1409, 0.2282],
    sar1: [0.9634, 0.1409, 0.2282],
    sar2: [0.9634, 0.1409, 0.2282],
  },
};

/**
 * How far off the line to the target a rifle may point, horizontally, and still count as bearing on it (radians). Proposed from
 * the measured poses (`docs/agent-notes/gh3083-muzzle-look/`): see the plan note's "Bearing" section for the readings it rests on.
 */
export const FOOT_MUZZLE_BEARING_MAX_RAD = (35 * Math.PI) / 180;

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

const scratchAxis = new THREE.Vector3();
/** One slot per man of the squad, per shot, no allocation: a squad has a handful of men, a larger pool takes the old turn. */
const bearingErr = new Float64Array(16);

/** What `pickFootShooter` reads off a man. A structural subset of `FigureRig`. */
export interface FootShooterCandidate {
  readonly weapon: THREE.Object3D | null;
  readonly muzzleTip: readonly [number, number, number] | null;
  readonly muzzleAxis: readonly [number, number, number] | null;
}

/**
 * The angle (radians, 0 to PI) between where this man's rifle points and the line from his rifle's tip to the target, in the
 * ground plane (world x, z = tile x, y). A barrel pointing straight up or down has no bearing and reads PI. `null` when the bone
 * matrix is not believable (same test as `footMuzzleWorld`).
 */
export function footBarrelError(
  c: FootShooterCandidate,
  targetX: number,
  targetY: number,
  centreX: number,
  centreY: number
): number | null {
  if (!c.weapon || !c.muzzleTip || !c.muzzleAxis) return null;
  scratch.set(c.muzzleTip[0], c.muzzleTip[1], c.muzzleTip[2]).applyMatrix4(c.weapon.matrixWorld);
  if (!Number.isFinite(scratch.x + scratch.y + scratch.z)) return null;
  if (Math.hypot(scratch.x - centreX, scratch.z - centreY) > FOOT_MUZZLE_MAX_FROM_CENTRE_TILES) return null;
  scratchAxis.set(c.muzzleAxis[0], c.muzzleAxis[1], c.muzzleAxis[2]).transformDirection(c.weapon.matrixWorld);
  const bx = scratchAxis.x;
  const bz = scratchAxis.z;
  const dx = targetX - scratch.x;
  const dz = targetY - scratch.z;
  if (!Number.isFinite(bx + bz + dx + dz)) return null;
  if (Math.hypot(bx, bz) < 1e-3 || Math.hypot(dx, dz) < 1e-6) return Math.PI;
  return Math.abs(Math.atan2(bx * dz - bz * dx, bx * dx + bz * dz));
}

/**
 * GH-3083: which man of `pool` takes this shot. `turn` is what `onFire` always used (`shot + hash % n`, taken `% n`). When every
 * man's rifle is measured and believable, the turn goes round only the men whose barrel bears on the target (within
 * `FOOT_MUZZLE_BEARING_MAX_RAD`); when none does, the man whose barrel comes closest. When any man is not measured (a launcher
 * team, a team with no table row, an unbelievable bone matrix) or the pool is large, it is today's pick, untouched. Per shot, over
 * the squad's own few men, no allocation; the recoil and the muzzle read the same man because the caller uses the one returned.
 */
export function pickFootShooter<T extends FootShooterCandidate>(
  pool: readonly T[],
  turn: number,
  targetX: number,
  targetY: number,
  centreX: number,
  centreY: number
): T {
  const n = pool.length;
  const old = pool[turn % n];
  if (n < 2 || n > bearingErr.length) return old;
  let bearing = 0;
  let best = 0;
  for (let i = 0; i < n; i++) {
    const err = footBarrelError(pool[i], targetX, targetY, centreX, centreY);
    if (err === null) return old;
    bearingErr[i] = err;
    if (err <= FOOT_MUZZLE_BEARING_MAX_RAD) bearing++;
    if (err < bearingErr[best]) best = i;
  }
  if (bearing === 0) return pool[best];
  let k = turn % bearing;
  for (let i = 0; i < n; i++) {
    if (bearingErr[i] > FOOT_MUZZLE_BEARING_MAX_RAD) continue;
    if (k-- === 0) return pool[i];
  }
  return old;
}
