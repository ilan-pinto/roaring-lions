/**
 * GH-2067 (Performance C3): far figures leave the sun's shadow pass.
 *
 * The shadow pass draws every casting mesh of every living figure again from the sun: 3.745 calls per living unit at the
 * 300 checkpoint (`CENSUS_BUDGET.shadowPerUnit`), and the census camera sits at zoom 0.5. At that zoom a foot figure's
 * shadow is a small smear (about 0.42 tile long, a 0.6-tile figure under the 55 degree sun, so roughly 13 px by 3 px at
 * 32 px a tile), which reads as a texture on the ground rather than as a shadow. So below `FAR_SHADOW_ZOOM`
 * an infantry figure's casting meshes stop casting; at and above `FAR_SHADOW_ZOOM_NEAR` (the play zoom the lead judges
 * at) they cast exactly as before, to the bit.
 *
 * Presentation only: nothing here reads or writes the sim. Vehicles, buildings and the swarm keep their shadows (they are
 * large at any zoom). The flip is a per-figure marker on the entity root, so a frame at a steady zoom costs one property
 * read a figure and no traversal; a figure spawned while far takes the state at its first frame.
 *
 * Judged by zoom alone, never by `pixelRatio`: the census counts the same calls at DPR 1 and 2 (CLAUDE.md, perf:census),
 * and a zoom-only switch keeps that true.
 */
import type * as THREE from 'three';

/** Below this `camera.zoom` the infantry's casting meshes leave the shadow pass. */
export const FAR_SHADOW_ZOOM = 0.6;

/** At and above this zoom they cast again. Above the switch-off so a zoom held near 0.6 cannot flip every frame. */
export const FAR_SHADOW_ZOOM_NEAR = 0.66;

/** The next far state from the last one and the zoom: hysteresis between `FAR_SHADOW_ZOOM` and `FAR_SHADOW_ZOOM_NEAR`. */
export function nextFarShadow(wasFar: boolean, zoom: number): boolean {
  if (wasFar) return zoom < FAR_SHADOW_ZOOM_NEAR;
  return zoom < FAR_SHADOW_ZOOM;
}

/** `userData` key: the meshes under this root that WE turned off, so turning back on restores only those. */
const OFF_KEY = 'rlFarShadowOff';
/** `userData` key on the root: the state last applied (absent: never applied, which is near). */
const STATE_KEY = 'rlFarShadow';

/**
 * Put the figure under `root` in or out of the shadow pass. Idempotent: a root already in `far` is one property read.
 * Only a mesh that is casting when it goes far is turned off (and remembered), so the silhouette and any other
 * non-casting mesh is never turned ON by coming back. Returns how many meshes changed.
 */
export function setFarShadow(root: THREE.Object3D, far: boolean): number {
  const ud = root.userData as Record<string, unknown>;
  if ((ud[STATE_KEY] === true) === far) return 0;
  ud[STATE_KEY] = far;
  let changed = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (far) {
      if (!mesh.castShadow) return;
      mesh.castShadow = false;
      (mesh.userData as Record<string, unknown>)[OFF_KEY] = true;
      changed++;
    } else if ((mesh.userData as Record<string, unknown>)[OFF_KEY] === true) {
      mesh.castShadow = true;
      (mesh.userData as Record<string, unknown>)[OFF_KEY] = false;
      changed++;
    }
  });
  return changed;
}
