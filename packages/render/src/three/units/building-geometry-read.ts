// The two late readers of a building clone's triangles (GH-2181), kept as plain functions so a test can run the very code the
// renderer runs against a held template and against a fresh one, and compare what they return to the bit.
//
// A building's geometry is held once on the GPU (`holdBuildingTemplateOnGpu`, `units/mesh-geometry-hold.ts`): the arrays go at the
// first upload, but the vertex POSITIONS and the index stay, because these two read exactly those and nothing else:
//   * `surfaceAlong`: the first point of a clone's meshes along a ray (GH-1197 P4, the surface a hole is cut on), raycast through a
//     view that carries the positions and the index and nothing else, because three's raycast would also read a hit's uv and normal;
//   * `worldGeometryOf`: every mesh's world-space positions and a triangle list (the rim and the garrison roof cut's slab measures).
// A third thing that looks like a reader, `Box3.setFromObject`, reads the geometry's bounding box, which is set before the hold.
import * as THREE from 'three';

/**
 * What a raycast needs of a geometry, and nothing else: its positions and index (shared, not copied), its groups, its draw range and
 * its bounds. three's `Mesh.raycast` also interpolates the hit's `uv` and `normal` from the geometry's own attributes when it has
 * them (`Triangle.getInterpolatedAttribute`), and a held building has let those arrays go: the hit POINT, which is all a hole reads,
 * depends on neither. A raycast through this view runs three's own code, so the point is the same to the bit.
 */
const views = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
function viewForRaycast(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const known = views.get(g);
  if (known !== undefined) return known;
  const v = new THREE.BufferGeometry();
  v.setAttribute('position', g.getAttribute('position'));
  if (g.index !== null) v.setIndex(g.index);
  v.groups = g.groups.map((x) => ({ ...x }));
  v.drawRange = { ...g.drawRange };
  v.boundingBox = g.boundingBox === null ? null : g.boundingBox.clone();
  v.boundingSphere = g.boundingSphere === null ? null : g.boundingSphere.clone();
  views.set(g, v);
  return v;
}

/** The first point of `root`'s meshes along a ray, or null. Raycast against the frozen clone, so a hole sits on the
 *  surface the player sees, not on the footprint's edge. */
export function surfaceAlong(root: THREE.Object3D, origin: THREE.Vector3, dir: THREE.Vector3, far: number): THREE.Vector3 | null {
  // A frozen clone's world matrices are refreshed by the render pass; a hit between two frames must not read stale ones.
  root.updateWorldMatrix(true, true);
  const swapped: [THREE.Mesh, THREE.BufferGeometry][] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.geometry.getAttribute('position') === undefined) return;
    swapped.push([mesh, mesh.geometry]);
    mesh.geometry = viewForRaycast(mesh.geometry);
  });
  try {
    const ray = new THREE.Raycaster(origin, dir, 0, far);
    const hits = ray.intersectObject(root, true);
    return hits.length > 0 ? hits[0].point : null;
  } finally {
    for (const [mesh, geometry] of swapped) mesh.geometry = geometry;
  }
}

/** A clone's meshes as world-space positions and a triangle list (for the slab measures). */
export function worldGeometryOf(root: THREE.Object3D): { chunks: number[]; tri: number[] } {
  root.updateWorldMatrix(true, true);
  const chunks: number[] = [];
  const tri: number[] = [];
  const v = new THREE.Vector3();
  root.traverse((m) => {
    const mesh = m as THREE.Mesh;
    const pos = mesh.isMesh ? mesh.geometry.getAttribute('position') : undefined;
    if (pos === undefined) return;
    const idx = mesh.geometry.getIndex();
    const base = chunks.length / 3;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      chunks.push(v.x, v.y, v.z);
    }
    if (idx !== null) for (let i = 0; i < idx.count; i++) tri.push(base + idx.getX(i));
    else for (let i = 0; i < pos.count; i++) tri.push(base + i);
  });
  return { chunks, tri };
}
