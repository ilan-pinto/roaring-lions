/**
 * GH-3403: the decor of a large map, drawn by true instancing while the camera is far out.
 *
 * A `BatchedMesh` sends one multi-draw entry an instance, and ANGLE on Metal makes each one a draw of its own: 12,500 a frame on
 * `long_crest` zoomed right out, 16,000 on a 124 x 124 map, because at that zoom nearly every instance is in view. One
 * `InstancedMesh` a model sends the same objects in about 40 draws, for 3.6 to 4.0 ms a frame less and the same picture
 * (`docs/superpowers/specs/2026-12-30-far-zoom-decor.md`).
 *
 * An `InstancedMesh` is not culled per instance, so zoomed IN it draws the whole map's plants and loses to the batches (up to
 * 2.5 ms). Hence two sets over one list of objects, and exactly one of them visible (`FarDecor.set`). The batches stay the
 * source: this reads every object back out of them, so the two sets cannot disagree. The small objects of a map with a `land`
 * block are no part of it: they are instances at every zoom (`decor-mesh.ts` `addSmallInstances`).
 *
 * Only maps above 48 x 48 get one (`chunkGridFor`'s rule, applied by `ThreeRenderer.rebuildTerrain`), and only on the WebGL2
 * path: the node foliage twin (`decor-mesh.node.ts`) reads a plant's place from the batch's matrix texture alone.
 */
import * as THREE from 'three';
import { freezeStatic } from '../static-matrix';

/** At or below this zoom the far set draws. At 0.55 a 124 x 124 map only breaks even, and at 0.65 it loses. */
export const FAR_DECOR_ON_ZOOM = 0.5;
/** Above this zoom the batches draw again. The gap keeps a camera resting on the edge from switching every frame. */
export const FAR_DECOR_OFF_ZOOM = 0.55;

/** Whether the far set should draw at `zoom`, given whether it does now. */
export function farDecorWanted(on: boolean, zoom: number): boolean {
  return zoom <= (on ? FAR_DECOR_OFF_ZOOM : FAR_DECOR_ON_ZOOM);
}

export interface FarDecor {
  /** The instanced meshes, a child of the decor group (so the `decor` layer, the memory census and disposal all reach them). */
  readonly group: THREE.Group;
  /** Draws the far set (true) or the batches (false), never both. */
  set(on: boolean): void;
}

/**
 * Builds the far set of `decor` (a `buildDecorMesh` group) into it, switched off. Each mesh shares its batch's buffers, through a
 * draw range, and its material; only the matrices (and the tones of a tinted batch) are new. It carries its batch's name, since
 * the environment table reads the class from it, and its shadow and pre-pass flags.
 */
export function buildFarDecor(decor: THREE.Group): FarDecor {
  const batches = decor.children.filter((c): c is THREE.BatchedMesh => (c as THREE.BatchedMesh).isBatchedMesh === true);
  const group = new THREE.Group();
  group.name = 'decor-far';
  const m = new THREE.Matrix4();
  const tone = new THREE.Color();
  for (const batch of batches) {
    const byModel = new Map<number, number[]>();
    for (let i = 0; i < batch.instanceCount; i++) {
      const model = batch.getGeometryIdAt(i);
      const ids = byModel.get(model);
      if (ids === undefined) byModel.set(model, [i]);
      else ids.push(i);
    }
    const tinted = (batch as unknown as { _colorsTexture: THREE.DataTexture | null })._colorsTexture !== null;
    for (const [model, ids] of byModel) {
      const range = batch.getGeometryRangeAt(model);
      if (range === null) continue;
      const geometry = new THREE.BufferGeometry();
      for (const [name, attribute] of Object.entries(batch.geometry.attributes)) geometry.setAttribute(name, attribute);
      geometry.setIndex(batch.geometry.getIndex());
      geometry.setDrawRange(range.start, range.count);
      const mesh = new THREE.InstancedMesh(geometry, batch.material, ids.length);
      ids.forEach((id, k) => {
        batch.getMatrixAt(id, m);
        mesh.setMatrixAt(k, m);
        if (tinted) {
          batch.getColorAt(id, tone);
          mesh.setColorAt(k, tone);
        }
      });
      mesh.name = batch.name;
      mesh.castShadow = batch.castShadow;
      mesh.receiveShadow = batch.receiveShadow;
      if (batch.userData.rlAoExempt === true) mesh.userData.rlAoExempt = true;
      // A model stands all over the map: a sphere round all its copies is in every far view.
      mesh.frustumCulled = false;
      group.add(mesh);
    }
  }
  const set = (on: boolean): void => {
    group.visible = on;
    for (const batch of batches) batch.visible = !on;
  };
  set(false);
  decor.add(freezeStatic(group));
  return { group, set };
}
