// What the ground hold needs of a skinned figure's vertices, as a few hundred of them (GH-3140).
//
// `mesh-death.ts` keeps a killed civilian on the ground as she tips: on every frame of the fall it finds her lowest skinned
// point. Skinning all 4,000 of her vertices is a millisecond or two a frame, so it reads a few hundred: for each bone, the
// outermost vertex of its share of the skin along 26 directions, found in the bone's own space. For a rigid share the lowest
// point is always one of them, up to the gap between two of the 26; these files are smooth-skinned, so it is a measurement and
// not a bound: within 8.5 mm of the full read on the four civilians (`civilian-lies.test.ts` holds 15 mm).
//
// A held template gives its `position`, `skinIndex` and `skinWeight` arrays up after their first upload
// (`units/mesh-geometry-hold.ts`), long before anyone is killed, so the kept vertices are COPIED out of them once, at template
// hold, as a ragdoll's joint boxes are (`units/joint-shapes.ts`): the bind-space position, the four bones and the four
// weights of each. `lowestOf` then skins them by hand, with the arithmetic of three's `SkinnedMesh.applyBoneTransform`, and
// reads no array. The first build of this read the arrays at the kill, and in the game every civilian's death threw; no test
// saw it, because no test held its template. `mesh-geometry-hold.test.ts` now uploads her first.
//
// Nothing here reads a clone's geometry: a clone shares its template's geometry object, which keys the record, and carries
// its `bindMatrix` and its skeleton's `boneInverses`.
import * as THREE from 'three';

/** The 26 directions of a cube's faces, edges and corners. */
const OUTWARD: readonly THREE.Vector3[] = (() => {
  const out: THREE.Vector3[] = [];
  for (const x of [-1, 0, 1])
    for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) out.push(new THREE.Vector3(x, y, z).normalize());
  return out;
})();

/** The kept vertices of one skinned geometry. Shared by every clone. */
export interface GroundSupport {
  /** How many vertices are kept. */
  readonly count: number;
  /** Three numbers a vertex: its position with the mesh's `bindMatrix` applied. */
  readonly position: Float64Array;
  /** Four a vertex: the bones that move it, as indices into the skeleton. */
  readonly bones: Uint16Array;
  /** Four a vertex: their weights. */
  readonly weights: Float64Array;
  /** One a vertex: its heaviest bone, which says whose it is. */
  readonly heaviest: Uint16Array;
}

const supports = new WeakMap<THREE.BufferGeometry, GroundSupport>();
const _p = new THREE.Vector3();
const _local = new THREE.Vector3();

/**
 * Reads `mesh`'s arrays into its ground support and files it on its geometry; a no-op when it is already there. `null`, with
 * an error, when the arrays went before anyone recorded it: the ground hold then leaves that mesh out, and the body tips as
 * every other does.
 */
export function recordGroundSupport(mesh: THREE.SkinnedMesh): GroundSupport | null {
  const hit = supports.get(mesh.geometry);
  if (hit) return hit;
  const position = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.getAttribute('skinIndex');
  const weight = mesh.geometry.getAttribute('skinWeight');
  if (!position || !index || !weight) return null;
  if ([position, index, weight].some((a) => ((a as THREE.InterleavedBufferAttribute).data ?? a).array === null)) {
    console.error(`ground-support: "${mesh.name}" gave up its vertex arrays before its ground support was recorded`);
    return null;
  }
  const boneCount = mesh.skeleton.bones.length;
  // Per bone and direction: how far out its outermost vertex is, and which one.
  const reach = new Float64Array(boneCount * OUTWARD.length).fill(-Infinity);
  const outermost = new Int32Array(boneCount * OUTWARD.length).fill(-1);
  const heaviestOf = (i: number): number => {
    let c = 0;
    for (let k = 1; k < 4; k++) if (weight.getComponent(i, k) > weight.getComponent(i, c)) c = k;
    return index.getComponent(i, c);
  };
  for (let i = 0; i < position.count; i++) {
    const bone = heaviestOf(i);
    _local.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix).applyMatrix4(mesh.skeleton.boneInverses[bone]);
    for (let d = 0; d < OUTWARD.length; d++) {
      const out = _local.dot(OUTWARD[d]);
      if (out > reach[bone * OUTWARD.length + d]) {
        reach[bone * OUTWARD.length + d] = out;
        outermost[bone * OUTWARD.length + d] = i;
      }
    }
  }
  const kept = [...new Set(outermost.filter((i) => i >= 0))];
  const support: GroundSupport = {
    count: kept.length,
    position: new Float64Array(kept.length * 3),
    bones: new Uint16Array(kept.length * 4),
    weights: new Float64Array(kept.length * 4),
    heaviest: new Uint16Array(kept.length),
  };
  kept.forEach((i, k) => {
    _p.fromBufferAttribute(position, i)
      .applyMatrix4(mesh.bindMatrix)
      .toArray(support.position, k * 3);
    for (let c = 0; c < 4; c++) {
      support.bones[k * 4 + c] = index.getComponent(i, c);
      support.weights[k * 4 + c] = weight.getComponent(i, c);
    }
    support.heaviest[k] = heaviestOf(i);
  });
  supports.set(mesh.geometry, support);
  return support;
}

const _bone = new THREE.Matrix4();
const _sum = new THREE.Vector3();
const _one = new THREE.Vector3();

/**
 * The world height of kept vertex `k` of `support` as `mesh` is posed now: three's own skinning (`applyBoneTransform`), then
 * the mesh's world matrix. The caller has updated the world matrices, the mesh's own included (`Object3D.updateMatrixWorld`:
 * a skinned mesh refreshes the inverse of its world matrix there and nowhere else).
 */
export function supportHeight(mesh: THREE.SkinnedMesh, support: GroundSupport, k: number): number {
  const skeleton = mesh.skeleton;
  _sum.set(0, 0, 0);
  for (let c = 0; c < 4; c++) {
    const w = support.weights[k * 4 + c];
    if (w === 0) continue;
    const b = support.bones[k * 4 + c];
    _bone.multiplyMatrices(skeleton.bones[b].matrixWorld, skeleton.boneInverses[b]);
    _sum.addScaledVector(_one.fromArray(support.position, k * 3).applyMatrix4(_bone), w);
  }
  _sum.applyMatrix4(mesh.bindMatrixInverse);
  const world = mesh.matrixWorld.elements;
  return world[1] * _sum.x + world[5] * _sum.y + world[9] * _sum.z + world[13];
}

/** GH-3147: the whole world position of kept vertex `k`, by the same arithmetic as `supportHeight`; written to `out`. */
export function supportPoint(mesh: THREE.SkinnedMesh, support: GroundSupport, k: number, out: THREE.Vector3): THREE.Vector3 {
  const skeleton = mesh.skeleton;
  out.set(0, 0, 0);
  for (let c = 0; c < 4; c++) {
    const w = support.weights[k * 4 + c];
    if (w === 0) continue;
    const b = support.bones[k * 4 + c];
    _bone.multiplyMatrices(skeleton.bones[b].matrixWorld, skeleton.boneInverses[b]);
    out.addScaledVector(_one.fromArray(support.position, k * 3).applyMatrix4(_bone), w);
  }
  return out.applyMatrix4(mesh.bindMatrixInverse).applyMatrix4(mesh.matrixWorld);
}
