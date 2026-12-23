/**
 * GH-3100: compile a vehicle type's running-gear programs before its first hull moves.
 *
 * A parked hull draws its gear parts through the plain instanced sets. The frame it first moves, `syncVehicleParts` sends them to
 * GEAR sets instead (`VehicleInstances.pushGear`): a set per (geometry, material) on its own clone of the material, whose
 * shader reads the wheels and the tread from the state table. Neither the set nor its program existed until then, so three
 * compiled them inside that frame: 62 to 75 ms on ANGLE/Metal for the first vehicle to move in a fight on Long Crest (RL Old
 * Mac, 23 Dec 2026), five programs, most of it waiting on the link.
 *
 * `warmVehicleGear` makes those sets when a hull is cloned, empty and hidden (`VehicleInstances.gearSetMesh`), and for the
 * type's first hull compiles each one's colour and shadow-depth programs through the same `ProgramWarmer` the death programs use. The sets
 * are the ones the moving hull will draw through, so nothing is compiled twice and nothing has to be kept alive on the side.
 * An empty set is not drawn: a parked vehicle's frame is the frame it was, with the same draw calls.
 *
 * Presentation only: nothing here reads or writes the sim.
 */
import type * as THREE from 'three';
import type { VehicleMeshEntity } from './mesh-vehicle';
import type { ProgramWarmer } from './program-warm';
import type { RunningGearSpec } from './running-gear';
import { gearPartsOf, type VehicleInstances } from './vehicle-instances';

/**
 * Makes the gear sets `entity`'s gear parts will draw through, and compiles their programs once per `key` (the template's).
 * Called for every hull at its clone: a hull on a material no set has yet (another side's variant) gets its set made here too,
 * and compiles nothing, because a variant shares the type's program. Returns how many programs this call compiled.
 *
 * Call it once the hull's materials are final (the team variant applied, the silhouette stencil stamp written): a gear set's
 * material is a CLONE of the part's, and a clone keeps what the material was when it was cut.
 *
 * Nothing to do, and 0, while the instanced draw is switched off: a hull then draws its gear on its own clone, which is another
 * program and is not warmed here.
 */
export function warmVehicleGear(
  warmer: ProgramWarmer,
  key: string,
  entity: VehicleMeshEntity,
  instances: VehicleInstances,
  spec: RunningGearSpec,
  camera: THREE.Camera,
  scene: THREE.Scene
): number {
  if (!instances.isEnabled) return 0;
  let compiled = 0;
  const parts = gearPartsOf(entity);
  for (let n = 0; n < parts.length; n++) compiled += warmer.warm(`gear:${key}:${n}`, instances.gearSetMesh(parts[n], spec), camera, scene);
  return compiled;
}
