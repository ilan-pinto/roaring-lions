/**
 * GH-1820: where a mesh vehicle's gun actually ends.
 *
 * A shot's flash, its flipbook, its round and its light all start at one point, and for a mesh vehicle with a `turret_pivot` that
 * point used to be the pivot's world position plus a flat 0.5 tile along the bearing, at the pivot's height: the turret ring,
 * the same for every type. A Lavi's gun runs 3.85 m ahead of its pivot and a technical's DShK stands a metre above its bed, so
 * the flash came out of the hull. No GLB tags a muzzle node and the mesh pipeline (an order that is load-bearing, and needs
 * Blender) is not touched for this; the barrel's end is a fact of the geometry, so it is MEASURED once per template here.
 *
 * The tip is the centroid of the turret's vertices within `MUZZLE_TIP_BAND_M` of its front-most point, in the pivot's own local
 * frame (+X forward, +Y up, metres: the GLB's frame, 1 tile = `MESH_UNITS_PER_TILE` = 3 m). A band, not the single front-most
 * vertex, so a barrel's end ring gives its centre and not one corner of it; a twin barrel gives the point between them. The
 * wreck twin (`WRECK_*`) and any `kit_*` part that survived the merge are never measured: the flash is for the gun that is
 * drawn, and `applyVehicleKit` has already merged a bought kit into its host before the template is measured.
 *
 * At fire time `muzzleWorld` carries the tip and the pivot's +X through the pivot's world matrix, so the point and the heading
 * come from one source and follow whatever the pivot is doing that frame: the turret's yaw, the hull's yaw, pitch and roll
 * from conform, the recoil kick. No node carries gun ELEVATION in any shipped mesh, so "the gun's pitch" is the hull's.
 *
 * Presentation only (invariant 4): nothing here is read by the sim.
 */
import * as THREE from 'three';

/** How far behind the front-most vertex a vertex still counts as the muzzle's end, in the pivot's frame (metres). */
export const MUZZLE_TIP_BAND_M = 0.06;

const SKIPPED_PREFIXES = ['WRECK_', 'kit_'] as const;

function skipped(name: string): boolean {
  return SKIPPED_PREFIXES.some((p) => name.startsWith(p));
}

const scratchInverse = new THREE.Matrix4();
const scratchToPivot = new THREE.Matrix4();
const scratchVertex = new THREE.Vector3();

/**
 * The barrel's end in `pivot`'s local frame, or `null` when the pivot carries no mesh vertices to measure. The template's
 * world matrices are refreshed here (`updateWorldMatrix(true, true)`), so the root's own scale cancels out of the pivot-local
 * answer and the caller need not have added the template to a scene.
 */
export function measureMuzzleTip(pivot: THREE.Object3D): THREE.Vector3 | null {
  pivot.updateWorldMatrix(true, true);
  scratchInverse.copy(pivot.matrixWorld).invert();
  const parts: { positions: THREE.BufferAttribute | THREE.InterleavedBufferAttribute; toPivot: THREE.Matrix4 }[] = [];
  pivot.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || skipped(mesh.name)) return;
    const positions = mesh.geometry.getAttribute('position');
    if (!positions) return;
    parts.push({ positions, toPivot: new THREE.Matrix4().multiplyMatrices(scratchInverse, mesh.matrixWorld) });
  });
  let xMax = -Infinity;
  for (const { positions, toPivot } of parts) {
    for (let i = 0; i < positions.count; i++) {
      const x = scratchVertex.fromBufferAttribute(positions, i).applyMatrix4(toPivot).x;
      if (x > xMax) xMax = x;
    }
  }
  if (xMax === -Infinity) return null;
  const sum = new THREE.Vector3();
  let n = 0;
  for (const { positions, toPivot } of parts) {
    scratchToPivot.copy(toPivot);
    for (let i = 0; i < positions.count; i++) {
      scratchVertex.fromBufferAttribute(positions, i).applyMatrix4(scratchToPivot);
      if (scratchVertex.x >= xMax - MUZZLE_TIP_BAND_M) {
        sum.add(scratchVertex);
        n++;
      }
    }
  }
  return n > 0 ? sum.divideScalar(n) : null;
}

/**
 * The muzzle in the world: `tip` (pivot-local) carried through `pivot`'s current world matrix into `position`, and the barrel's
 * heading (the pivot's +X, normalised) into `direction`. World axes are the renderer's: x and z are the map's tile axes, y is up.
 */
export function muzzleWorld(
  pivot: THREE.Object3D,
  tip: THREE.Vector3,
  position: THREE.Vector3,
  direction: THREE.Vector3
): void {
  pivot.updateWorldMatrix(true, false);
  position.copy(tip).applyMatrix4(pivot.matrixWorld);
  direction.set(1, 0, 0).transformDirection(pivot.matrixWorld);
}

/** The barrel's heading on the map, radians, from a world direction (`atan2(z, x)`: the convention `facingRad` already has). */
export function headingOf(direction: THREE.Vector3): number {
  return Math.atan2(direction.z, direction.x);
}

/**
 * GH-1820, the lead's verdicts of 29 Nov ("move the flash light and particles to the barrel tip", then "keep it" to the light
 * staying low over the ground so its glow stays): the heights every layer of one shot reads off the ONE muzzle origin, so the
 * round, the flipbook, the modelled flash, the light and the particles cannot disagree about where the gun ends. `worldY` is the
 * muzzle's world height and `groundY` the drawn ground under it.
 *
 * `raised` is true only when the origin is a MEASURED barrel tip (a mesh vehicle with a `turret_pivot`, `muzzleTip` found).
 * Every other origin (a crew-served weapon's fire point, the infantry fallback at ground height, an unmeasured turret) keeps
 * today's layers exactly: particles on the ground and the light `flashHeight` above it. A missile out of a measured tube is the one
 * exception (GH-3095): `onFire` puts its hot core at `aboveGroundWu` itself.
 *
 * - `aboveGroundWu`: how far the muzzle stands above the ground (never negative). The round's lift is derived from it.
 * - `particleLiftWu`: the height a muzzle particle is drawn above the ground for its whole life: the tip's, when raised.
 * - `lightBaseY`: the Y handed to `FlashLightManager.spawn`, which adds `FLASH_HEIGHT`. Always the ground under the muzzle: the
 *   light stands at the tip's x/y, `FLASH_HEIGHT` over the ground, for every origin. Lifted to the tip it lit far less of the
 *   ground around the vehicle (the gate's rubble and aftermath frames lost a whole orange wash, 189k px), and a point light is
 *   seen only by what it lights: the bright ball low on the hull was the particles, which do rise to the tip.
 */
export interface MuzzleHeights {
  aboveGroundWu: number;
  particleLiftWu: number;
  lightBaseY: number;
}

export function muzzleHeights(worldY: number, groundY: number, raised: boolean): MuzzleHeights {
  const aboveGroundWu = Math.max(0, worldY - groundY);
  return {
    aboveGroundWu,
    particleLiftWu: raised ? aboveGroundWu : 0,
    lightBaseY: groundY,
  };
}
