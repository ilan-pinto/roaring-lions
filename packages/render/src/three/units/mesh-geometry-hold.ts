// A rigged team's geometry, held once on the GPU (GH-2177).
//
// `GLTFLoader` hands a template its vertex data as JS typed arrays, and three keeps them after `gl.bufferData` in case it
// has to upload again. For a rigged figure nothing does while the context lives: the geometry is static, and each
// ThreeRenderer parses its own GLBs (three's file cache is off), so no second renderer shares these arrays. On the shipped
// roster a team is up to 6.8 MiB of them, the Rifle Squad on the menu among them, and every byte is also a GL buffer.
//
// A lost graphics context is the one thing that does upload again: three re-sends every attribute from `attribute.array`
// after `webglcontextrestored`, and a released one has none (a lost context is not terminal here, GH-1819: the terrain
// is re-cut on the same event). `rebuildHeldOnContextRestore` is the other half of the hold: on that event every mesh that
// draws a held geometry is taken out of the draw, and the owner reloads the held teams from their GLBs.
//
// `holdMeshTemplateOnGpu` lets them go at the first upload (`array-release.ts`), after settling the five things that read
// them later, each of which has a home that needs no array:
//   * culling and bounds: every skinned body's bounding sphere and box (three computes them lazily from the position array,
//     at the first cull, and at a `setFromObject` or a raycast), and the geometry's own sphere and box (`releaseAfterUpload`);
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

/** Every geometry `holdMeshTemplateOnGpu` armed: what `rebuildHeldOnContextRestore` takes out of the draw. */
const held = new WeakSet<THREE.BufferGeometry>();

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
      // `Box3.setFromObject` and `SkinnedMesh.raycast` read the skinned mesh's box, lazily, off the same arrays.
      skinned.computeBoundingBox();
    }
  });
  for (const shell of prepareMeshSilhouettes(root)) geometries.add(shell);
  for (const g of geometries) {
    held.add(g);
    releaseAfterUpload(g);
  }
  return [...geometries];
}

/** Whether `holdMeshTemplateOnGpu` armed `g` (read by tests). */
export function isHeldGeometry(g: THREE.BufferGeometry): boolean {
  return held.has(g);
}

/**
 * Takes every mesh under `roots` that draws a held geometry out of the draw, by giving it an empty geometry (three skips a
 * mesh with no position attribute). A clone's silhouette shell, a ragdoll figure and a template's own meshes are all found
 * by the walk, and the terrain, which is never held, is not touched. Returns how many meshes it changed.
 */
export function dropHeldGeometryFromDraw(roots: readonly THREE.Object3D[]): number {
  const empty = new THREE.BufferGeometry();
  let dropped = 0;
  for (const root of roots) {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !held.has(mesh.geometry)) return;
      mesh.geometry = empty;
      dropped++;
    });
  }
  return dropped;
}

/**
 * The restore half of the hold. three's own `webglcontextrestored` listener has already reset its state by the time this
 * one runs (the renderer is built first), and it will re-upload every geometry on the next frame from `attribute.array`,
 * which a held one no longer has. So this takes the held meshes out of the draw and then calls `reload`, which rebuilds the
 * held teams from their files. Returns the function that removes the listener. A canvas with no `addEventListener` (a test
 * double) is left alone.
 */
export function rebuildHeldOnContextRestore(
  canvas: { addEventListener?: unknown; removeEventListener?: unknown },
  roots: () => readonly THREE.Object3D[],
  reload: () => void
): () => void {
  const target = canvas as { addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void };
  if (typeof target.addEventListener !== 'function') return () => {};
  const onRestored = (): void => {
    const dropped = dropHeldGeometryFromDraw(roots());
    if (dropped > 0) console.warn(`[lions] the graphics context came back: ${dropped} figure meshes were taken out of the draw while their teams load again`);
    reload();
  };
  target.addEventListener('webglcontextrestored', onRestored);
  return () => target.removeEventListener?.('webglcontextrestored', onRestored);
}
