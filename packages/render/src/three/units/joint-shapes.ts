// What a ragdoll needs of a skinned figure's vertices, as a handful of boxes (GH-2177).
//
// `physics/ragdoll-rig.ts` fits a capsule to each body from the vertices that bone owns, read at a figure's first death off
// the geometry's `position`, `skinIndex` and `skinWeight` arrays. A held template gives those arrays up after upload
// (`units/mesh-geometry-hold.ts`), so what the fit needs is taken from them once, at template build: for every joint, the box
// of its own vertices in ITS bone's bind-local frame, and the box of each child joint's vertices in this joint's frame (a body
// that ends a chain takes its children's points: a forearm the hand, a shin the foot).
//
// A box, not the points: the capsule is a box of the points in a bone-local frame, a min and a max, and min and max are
// order-independent, so a box of boxes is the same box the points made, to the last bit. Each point is rounded to float32
// first, as the point list it replaces held them. Nothing here reads a clone: a clone's skeleton carries its template's
// `boneInverses` (`SkeletonUtils.clone` copies them), which is what keys the frame.
import * as THREE from 'three';

/**
 * How a joint's own vertices are spread, in its frame: their count, their sum, and the sums of xx, yy, zz, xy, xz, yz. GH-2960:
 * a rifle lies DIAGONALLY in its bone's frame, so its box says nothing of its axis; its moments do. Sums add across meshes.
 */
export type JointMoments = [n: number, x: number, y: number, z: number, xx: number, yy: number, zz: number, xy: number, xz: number, yz: number];

/** One joint's share of a geometry: `own` its vertices in its own frame, `kids` each child joint's vertices in this one. */
export interface JointShape {
  own: THREE.Box3 | null;
  readonly moments: JointMoments;
  readonly kids: Map<number, THREE.Box3>;
}

/** Per geometry: its joints (indices into the skeleton's `bones`) mapped to their shapes. Shared by every clone. */
const shapes = new WeakMap<THREE.BufferGeometry, Map<number, JointShape>>();

/** Reads `mesh`'s arrays into its joint shapes and files them on its geometry. A no-op when they are already there. */
export function recordJointShapes(mesh: THREE.SkinnedMesh): Map<number, JointShape> {
  const hit = shapes.get(mesh.geometry);
  if (hit) return hit;
  const position = mesh.geometry.getAttribute('position');
  if (position && position.array === null) {
    // Released before anyone recorded it: nothing to read, and nothing to cache (a later record cannot happen either).
    console.error(`joint-shapes: "${mesh.name}" gave up its vertex arrays before its joint shapes were recorded`);
    return new Map();
  }
  const out = new Map<number, JointShape>();
  const pos = mesh.geometry.getAttribute('position');
  const idx = mesh.geometry.getAttribute('skinIndex');
  const wt = mesh.geometry.getAttribute('skinWeight');
  const bones = mesh.skeleton.bones;
  const inverses = mesh.skeleton.boneInverses;
  // A joint's parent joint, as a skeleton index (-1: none, or not a bone of this skeleton).
  const parentOf = bones.map((b) => (b.parent && (b.parent as THREE.Bone).isBone ? bones.indexOf(b.parent as THREE.Bone) : -1));
  const shapeOf = (j: number): JointShape => {
    let s = out.get(j);
    if (!s) out.set(j, (s = { own: null, moments: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], kids: new Map() }));
    return s;
  };
  if (pos && idx && wt) {
    const v = new THREE.Vector3();
    const p = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      let best = 0;
      for (let k = 1; k < 4; k++) if (wt.getComponent(i, k) > wt.getComponent(i, best)) best = k;
      const j = idx.getComponent(i, best);
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.bindMatrix);
      // The bind-space point as the float32 it used to be stored as.
      v.set(Math.fround(v.x), Math.fround(v.y), Math.fround(v.z));
      if (inverses[j]) {
        const s = shapeOf(j);
        (s.own ??= new THREE.Box3()).expandByPoint(p.copy(v).applyMatrix4(inverses[j]));
        const m = s.moments;
        m[0] += 1;
        m[1] += p.x;
        m[2] += p.y;
        m[3] += p.z;
        m[4] += p.x * p.x;
        m[5] += p.y * p.y;
        m[6] += p.z * p.z;
        m[7] += p.x * p.y;
        m[8] += p.x * p.z;
        m[9] += p.y * p.z;
      }
      const parent = parentOf[j] ?? -1;
      if (parent >= 0 && inverses[parent]) {
        const kids = shapeOf(parent).kids;
        let box = kids.get(j);
        if (!box) kids.set(j, (box = new THREE.Box3()));
        box.expandByPoint(p.copy(v).applyMatrix4(inverses[parent]));
      }
    }
  }
  shapes.set(mesh.geometry, out);
  return out;
}

/** `mesh`'s joint shapes: those recorded at template build, else read from its arrays now (a geometry nobody held). */
export function jointShapesOf(mesh: THREE.SkinnedMesh): ReadonlyMap<number, JointShape> {
  return recordJointShapes(mesh);
}
