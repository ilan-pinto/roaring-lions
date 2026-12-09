// A rigged team's geometry, held once on the GPU (GH-2177).
//
// `GLTFLoader` hands a template its vertex data as JS typed arrays, and three keeps them after `gl.bufferData` in case it
// has to upload again. For a rigged figure nothing does: the geometry is static, a lost context is terminal here, and each
// ThreeRenderer parses its own GLBs (three's file cache is off), so no second renderer shares these arrays. On the shipped
// roster a team is up to 6.8 MiB of them, the Rifle Squad on the menu among them, and every byte is also a GL buffer.
//
// `holdMeshTemplateOnGpu` lets them go at the first upload (`array-release.ts`), after settling the five things that read
// them later, each of which has a home that needs no array:
//   * culling: every skinned body's bounding sphere (three computes it lazily from the position array at the first cull),
//     and the geometry's own sphere and box (`releaseAfterUpload`);
//   * a clone's silhouette: the shells built and cached now (`prepareMeshSilhouettes`), and the skinned silhouette's sphere
//     taken from its bodies', so a spawn after the upload reads nothing;
//   * a ragdoll's capsules: the joint boxes (`units/joint-shapes.ts`);
//   * the infantry kit: merged into the template's geometry before this runs (`units/infantry-kit.ts`);
//   * a clone: shares the geometry object, so it shares the release.
//
// Called by `ThreeRenderer.loadMeshUnit` only. `garage-view` builds the same templates for a pose fit that reads the arrays
// and does not call it, which is why this is a separate step and not part of `buildMeshUnitTemplate`.
import * as THREE from 'three';
import { releaseAfterUpload } from '../array-release';
import { recordJointShapes } from './joint-shapes';
import type { MeshUnitTemplate } from './mesh-unit';
import { prepareMeshSilhouettes } from './silhouette';

/** Arms the release for every geometry `template` draws and every silhouette shell its clones will; returns them. */
export function holdMeshTemplateOnGpu(template: MeshUnitTemplate): readonly THREE.BufferGeometry[] {
  const root = template.root;
  // The skeleton's bone matrices must be the bind pose's before a skinned sphere is read off them.
  root.updateMatrixWorld(true);
  const geometries = new Set<THREE.BufferGeometry>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    geometries.add(mesh.geometry);
    const skinned = mesh as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) {
      recordJointShapes(skinned);
      skinned.computeBoundingSphere();
    }
  });
  for (const shell of prepareMeshSilhouettes(root)) geometries.add(shell);
  for (const g of geometries) releaseAfterUpload(g);
  return [...geometries];
}
