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
// `holdMeshTemplateOnGpu` lets them go at the first upload (`array-release.ts`), after settling the seven things that read
// them later, each of which has a home that needs no array:
//   * culling and bounds: every skinned body's bounding sphere and box (three computes them lazily from the position array,
//     at the first cull, and at a `setFromObject` or a raycast), and the geometry's own sphere and box (`releaseAfterUpload`);
//   * a clone's silhouette: the shells built and cached now (`prepareMeshSilhouettes`), and the skinned silhouette's sphere
//     taken from its bodies', so a spawn after the upload reads nothing;
//   * a ragdoll's capsules: the joint boxes (`units/joint-shapes.ts`);
//   * the infantry kit: merged into the template's geometry before this runs (`units/infantry-kit.ts`);
//   * a medic's boots, kept off the ground between two poses: their outermost points (`units/squad-rig.ts`);
//   * a casualty's own shape as he lies, and the medics' hands that go to it (`units/own-casualty.ts`, `units/own-hands.ts`);
//   * a clone: shares the geometry object, so it shares the release.
//
// Called by `ThreeRenderer.loadMeshUnit` only. `garage-view` builds the same templates for a pose fit that reads the arrays
// and does not call it, which is why this is a separate step and not part of `buildMeshUnitTemplate`.
import * as THREE from 'three';
import { attributeBytes, backingsOfGeometry, releaseAfterUpload, type Backing } from '../array-release';
import { recordJointShapes } from './joint-shapes';
import { GUN_OUT_MESH_NAME } from './gun-out';
import type { BuildingMeshTemplate } from './mesh-building';
import type { MeshUnitTemplate } from './mesh-unit';
import { VEHICLE_DEATH_ROOT_NAME, type VehicleMeshTemplate } from './mesh-vehicle';
import { recordHands } from './own-hands';
import { ownFigureOf, ownShapeOf } from './own-casualty';
import { RESCUE_CLIPS } from './rescue-pose';
import { prepareMeshSilhouettes } from './silhouette';
import { recordUndersides } from './squad-rig';

/** Every geometry `holdMeshTemplateOnGpu` armed: what `rebuildHeldOnContextRestore` takes out of the draw. */
const held = new WeakSet<THREE.BufferGeometry>();

/** Arms the release for every geometry `template` draws and every silhouette shell its clones will; returns them. */
export function holdMeshTemplateOnGpu(template: MeshUnitTemplate): readonly THREE.BufferGeometry[] {
  const root = template.root;
  // The skeleton's bone matrices must be the bind pose's before a skinned sphere is read off them.
  root.updateMatrixWorld(true);
  ownShapeOf(template, ownFigureOf(template.file ?? ''));
  const geometries = new Set<THREE.BufferGeometry>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    geometries.add(mesh.geometry);
    const skinned = mesh as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) {
      recordJointShapes(skinned);
      if (template.clips.has(RESCUE_CLIPS.medicTreat)) {
        recordUndersides(skinned);
        recordHands(skinned);
      }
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

/**
 * GH-2177 part 2: the same hold for a RIGID vehicle template. It arms every geometry the template owns and every silhouette
 * shell its clones will draw, and keeps the one thing that reads vertices late: a turret's `turret_metal` geometry, which
 * `gun-out.ts` clones and bends at the first knock-out (a few KiB a hull, 0.64 MiB on the technical). Its sibling turret
 * meshes are released, because `mantletXOf` reads the box this call computed. A rigid hull has no skin, so no bind-pose
 * sphere; the kit graft, the muzzle tip and the shroud bounds ran at build, and an instanced draw shares the template's
 * geometry, so it shares the release. A swarm type is not held: its batch merges new geometry out of the template and the
 * template's own are never drawn. Returns the geometries armed; call it after everything that reads the template at load.
 */
export function holdVehicleTemplateOnGpu(template: VehicleMeshTemplate): readonly THREE.BufferGeometry[] {
  const root = template.root;
  // No `updateMatrixWorld`: a rigid hull has no skin to pose, and the world matrices a later `vehicleShroudBounds` reads are
  // the ones the template had (`ThreeRenderer.blast.test.ts` compares a load's measure with a later one to the bit).
  // The barrels' source geometry, on a live mesh: the gun-out variant is cut from it at the first knock-out.
  const kept = new Set<THREE.BufferGeometry>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.name === GUN_OUT_MESH_NAME && (mesh.userData as { rl_wreck?: unknown }).rl_wreck !== true) kept.add(mesh.geometry);
  });
  const geometries = new Set<THREE.BufferGeometry>(template.geometries);
  // The shells a clone will attach, built on a throwaway copy of the tree: `silhouetteGeometryFor` re-composes each body's local
  // matrix (`mesh.updateMatrix()`), which would move the template's own by a rounding, and `ThreeRenderer.blast.test.ts`
  // compares a load's measure with a later one to the bit. The shells are cached on the geometry objects the copy shares with
  // every clone. The renderer lifts the death root OUT for `attachMeshSilhouette` (a wreck is not outlined, and its group shares
  // its first geometry with the live hull's, which would evict the live shell from `mergedGeometryCache` on every spawn), so the
  // copy does too.
  const probe = root.clone(true);
  const deathRoot = probe.getObjectByName(VEHICLE_DEATH_ROOT_NAME);
  deathRoot?.parent?.remove(deathRoot);
  for (const shell of prepareMeshSilhouettes(probe)) geometries.add(shell);
  // An interleaved file may put the barrel's attributes in a buffer a neighbour shares: that buffer is spared.
  const spare = new Set<Backing>();
  for (const g of kept) for (const b of backingsOfGeometry(g)) spare.add(b);
  const armed: THREE.BufferGeometry[] = [];
  for (const g of geometries) {
    if (kept.has(g)) {
      // Never released, but its box is taken now like the rest: a sibling's `mantletXOf` and a cull read it.
      if (g.boundingSphere === null) g.computeBoundingSphere();
      if (g.boundingBox === null) g.computeBoundingBox();
      continue;
    }
    held.add(g);
    releaseAfterUpload(g, spare);
    armed.push(g);
  }
  return armed;
}

/**
 * GH-2181: a BUILDING template's geometry, held once on the GPU. A building is not like a figure: its standing clone is read for
 * triangles after its first draw, by two readers that need the vertex POSITIONS and the index and nothing else, which is the
 * CPU proxy this keeps (`units/building-geometry-read.ts` names both):
 *   * `surfaceAlong` raycasts the clone for the surface a hole is cut on (GH-1197 P4, `holeRoot` / `promoteToClone`);
 *   * `worldGeometryOf` reads every world position and index for the rim and the garrison roof cut (`keptWallOf`, `topFloorOf`).
 * `role` 'standing' is the type's idle template, whose clone is what those readers walk: its position and index backings are spared and
 * every other attribute (the normals, the UVs, a second UV set) is released at the first upload. Any other role (a LOD1 twin, a wreck, a
 * construction site) is never read for triangles, because a reader skips what is not alive and stands a clone from the standing
 * template, so all of it goes. Both go at the first upload, which for a wreck is the first collapse of its type.
 *
 * What a hold leaves readable, each settled here or already in the file: the bounding box and sphere (`GLTFLoader` sets both from the
 * accessors' min and max; only a missing one is computed, as `releaseAfterUpload` does) and the instanced rows, which share the
 * template's geometry objects. A lost context re-uploads from `attribute.array`: `rebuildHeldOnContextRestore` takes these meshes out of
 * the draw, and `patchBuildingGeometry` puts the released arrays back from a fresh parse of the same file, IN PLACE, so a holed or cut
 * clone, and every instance row, comes back as it stood.
 *
 * Called by `ThreeRenderer.loadBuildingMesh` and its wreck and construction loaders only, after everything that reads the template at load
 * (the banner spot, the bounds, the instanced sets). Returns the geometries armed; the caller records them for the restore.
 */
export function holdBuildingTemplateOnGpu(template: BuildingMeshTemplate, role: 'standing' | 'other'): readonly THREE.BufferGeometry[] {
  const geometries = new Set<THREE.BufferGeometry>(template.geometries);
  template.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) geometries.add(mesh.geometry);
  });
  // An interleaved file may put a position and a normal in one buffer: it is spared whole, which is only a smaller saving.
  const spare = new Set<Backing>();
  if (role === 'standing') {
    for (const g of geometries) {
      const pos = g.getAttribute('position');
      if (pos !== undefined) {
        spare.add((pos as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (pos as THREE.InterleavedBufferAttribute).data : (pos as THREE.BufferAttribute));
      }
      if (g.index !== null) spare.add(g.index);
    }
  }
  for (const g of geometries) {
    held.add(g);
    restorable.add(g);
    releaseAfterUpload(g, spare);
  }
  return [...geometries];
}

/** The geometries `holdBuildingTemplateOnGpu` armed: the ones a restore puts back in place instead of dropping with their type. */
const restorable = new WeakSet<THREE.BufferGeometry>();

/**
 * GH-2181: after a lost context, put the released arrays back into `held` (a type's geometries, in the order `holdBuildingTemplateOnGpu`
 * returned them) from `fresh`, a parse of the same file by the same loader. In place: the objects the clones, the instanced rows and the
 * silhouettes already reference stay, so a hole or a cut on a standing clone is untouched. Checks the shape before it writes anything and
 * returns what is wrong ('' when it patched): a file that changed under a running session must not be half-applied.
 */
export function patchBuildingGeometry(held: readonly THREE.BufferGeometry[], fresh: readonly THREE.BufferGeometry[]): string {
  if (held.length !== fresh.length) return `${held.length} geometries held, ${fresh.length} parsed`;
  const backingOf = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Backing =>
    (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (a as THREE.InterleavedBufferAttribute).data : (a as THREE.BufferAttribute);
  const plan: [Backing, Backing][] = [];
  for (let i = 0; i < held.length; i++) {
    const names = Object.keys(held[i].attributes);
    if (names.length !== Object.keys(fresh[i].attributes).length) return `geometry ${i}: ${names.length} attributes held, ${Object.keys(fresh[i].attributes).length} parsed`;
    const pairs: [Backing, Backing][] = [];
    for (const name of names) {
      const f = fresh[i].attributes[name];
      if (f === undefined) return `geometry ${i}: no "${name}" in the parse`;
      pairs.push([backingOf(held[i].attributes[name]), backingOf(f)]);
    }
    if ((held[i].index === null) !== (fresh[i].index === null)) return `geometry ${i}: index held and parsed differ`;
    if (held[i].index !== null && fresh[i].index !== null) pairs.push([held[i].index as THREE.BufferAttribute, fresh[i].index as THREE.BufferAttribute]);
    for (const [h, f] of pairs) {
      if (f.array === null) return `geometry ${i}: the parse has no array`;
      if (h.array === null && attributeBytes(h) !== f.array.byteLength) return `geometry ${i}: ${attributeBytes(h)} bytes held, ${f.array.byteLength} parsed`;
      plan.push([h, f]);
    }
  }
  for (const [h, f] of plan) {
    if (h.array === null) (h as unknown as { array: unknown }).array = f.array;
  }
  return '';
}

/**
 * A geometry whose arrays could not be put back (a lost context, then a file that would not parse again) is given up on IN PLACE: every
 * attribute, the index and the groups go, so whoever still holds the object (a clone's mesh, an instanced set's part, a set that grows
 * later, a LOD set) draws nothing, as three draws nothing for a geometry with no position. Its bounds stay. Swapping the geometry out of
 * the meshes that hold it today would miss the holders that are built later.
 */
export function neutraliseGeometry(g: THREE.BufferGeometry): void {
  for (const name of Object.keys(g.attributes)) g.deleteAttribute(name);
  g.setIndex(null);
  g.clearGroups();
  g.setDrawRange(0, Infinity);
}

/** Whether `holdMeshTemplateOnGpu` armed `g` (read by tests). */
export function isHeldGeometry(g: THREE.BufferGeometry): boolean {
  return held.has(g);
}

/** A mesh that `dropHeldGeometryFromDraw` took out of the draw, and the geometry it drew (a building's, which comes back). */
export interface DroppedMesh {
  readonly mesh: THREE.Mesh;
  readonly geometry: THREE.BufferGeometry;
}

/**
 * Takes every mesh under `roots` that draws a held geometry out of the draw, by giving it an empty geometry (three skips a
 * mesh with no position attribute). A clone's silhouette shell, a ragdoll figure and a template's own meshes are all found
 * by the walk, and the terrain, which is never held, is not touched. Returns how many meshes it changed. `dropped`, when given,
 * collects the meshes whose geometry is a building's (GH-2181), which the owner puts back once the arrays do.
 */
export function dropHeldGeometryFromDraw(roots: readonly THREE.Object3D[], dropped?: DroppedMesh[]): number {
  const empty = new THREE.BufferGeometry();
  let count = 0;
  for (const root of roots) {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !held.has(mesh.geometry)) return;
      if (dropped !== undefined && restorable.has(mesh.geometry)) dropped.push({ mesh, geometry: mesh.geometry });
      mesh.geometry = empty;
      count++;
    });
  }
  return count;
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
  reload: (dropped: readonly DroppedMesh[]) => void
): () => void {
  const target = canvas as { addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void };
  if (typeof target.addEventListener !== 'function') return () => {};
  const onRestored = (): void => {
    const back: DroppedMesh[] = [];
    const dropped = dropHeldGeometryFromDraw(roots(), back);
    if (dropped > 0) console.warn(`[lions] the graphics context came back: ${dropped} meshes (figures, vehicle hulls and buildings) were taken out of the draw while their types load again`);
    reload(back);
  };
  target.addEventListener('webglcontextrestored', onRestored);
  return () => target.removeEventListener?.('webglcontextrestored', onRestored);
}
