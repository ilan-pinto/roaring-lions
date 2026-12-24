/**
 * GH-2067 (Performance C3): far figures leave the sun's shadow pass.
 *
 * The shadow pass draws every casting mesh of every foot figure again from the sun. When the camera is zoomed far out, a
 * foot figure's shadow is a small smear (about 0.42 tile long, a 0.6-tile figure under the 55 degree sun, so roughly 13 px
 * by 3 px at zoom 0.5, 32 px a tile), which reads as a texture on the ground rather than as a shadow. So below
 * `FAR_SHADOW_ZOOM` an infantry figure's casting meshes stop casting; at and above `FAR_SHADOW_ZOOM_NEAR` (the play zoom
 * the lead judges at) they cast exactly as before, to the bit. The main `perf:census` reading is at play zoom and does not
 * move; only its extra far reading, the same checkpoint at zoom 0.5 (`CENSUS_BUDGET.farShadowPerUnit`), sees the cut.
 *
 * A dead figure is still a foot figure: a dying body, a ragdoll and a corpse follow the same state (`followFarShadow`),
 * whatever the zoom was when it died, so a body killed while zoomed out casts again at play zoom and one killed at play
 * zoom leaves the pass when the camera zooms out.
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
/** `userData` key on the root: the state last applied (absent: never seen by `setFarShadow`, so not known as a foot figure). */
const STATE_KEY = 'rlFarShadow';

/**
 * Put the figure under `root` in or out of the shadow pass. Idempotent: a root already in `far` is one property read.
 * Only a mesh that is casting when it goes far is turned off (and remembered), so the silhouette and any other
 * non-casting mesh is never turned ON by coming back. Returns how many meshes changed.
 */
export function setFarShadow(root: THREE.Object3D, far: boolean): number {
  const ud = root.userData as Record<string, unknown>;
  const was = ud[STATE_KEY];
  // A root seen for the first time near is marked (so `followFarShadow` knows it for a foot figure) and needs no walk.
  if (was === undefined && !far) {
    ud[STATE_KEY] = false;
    return 0;
  }
  if (was !== undefined && (was === true) === far) return 0;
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

/**
 * GH-3140: take the figure under `root` out of the shadow pass for good: a body that is fading to nothing. A shadow map
 * has no half strength (a caster is drawn into it or it is not), so the shadow of a fading body goes at one frame, the
 * one `mesh-death.ts` picks. What the far state had turned off is forgotten too, so a camera that comes back in while
 * the body is still fading does not put its shadow back. Returns how many meshes stopped casting.
 */
export function endShadow(root: THREE.Object3D): number {
  let changed = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    (mesh.userData as Record<string, unknown>)[OFF_KEY] = false;
    if (!mesh.castShadow) return;
    mesh.castShadow = false;
    changed++;
  });
  return changed;
}

/**
 * `setFarShadow` for a root that has already been through it, and only such a root: a foot figure, alive or dead (every
 * living figure takes the state on its first drawn frame, and a body settled from a load takes it when it is built).
 * A vehicle's wreck, never put through `setFarShadow`, is left as it is: one property read. Returns how many meshes changed.
 */
export function followFarShadow(root: THREE.Object3D, far: boolean): number {
  if (!(STATE_KEY in root.userData)) return 0;
  return setFarShadow(root, far);
}
