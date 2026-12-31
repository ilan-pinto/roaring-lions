/** GH-3095: the outline a dropped launcher lies on (`joint-shapes.ts`, `recordJointOutlines`). */
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jointOutlineOf, jointsUnder, recordJointOutlines } from './joint-shapes';

const HALF = [0.1, 0.5, 0.05];
const CORNERS = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x * HALF[0], y * HALF[1], z * HALF[2]])));

/** A thing on a turned bone: a box's eight corners and forty points inside it. One point on a part of it, one on a man, each far off. */
function made(): THREE.SkinnedMesh {
  const thing = new THREE.Bone();
  thing.name = 'thing';
  thing.position.set(1, 2, 3);
  thing.rotation.set(0.3, 0.2, 0.1);
  const part = new THREE.Bone();
  part.name = 'part';
  part.position.set(0, 1, 0);
  thing.add(part);
  const man = new THREE.Bone();
  man.name = 'man';
  const root = new THREE.Group().add(thing, man);
  root.updateMatrixWorld(true);
  const at: number[] = [];
  const joint: number[] = [];
  const weight: number[] = [];
  const put = (p: number[], bone: THREE.Bone, j: number): void => {
    at.push(...new THREE.Vector3(...p).applyMatrix4(bone.matrixWorld).toArray());
    // Its heaviest bone is its second: the first is the man's, at a tenth.
    joint.push(2, j, 0, 0);
    weight.push(0.1, 0.9, 0, 0);
  };
  for (const c of CORNERS) put(c, thing, 0);
  for (let i = 0; i < 40; i++) put([0, 1, 2].map((a) => HALF[a] * 0.9 * Math.sin(i * (a + 1.3))), thing, 0);
  put([9, 9, 9], part, 1);
  put([-9, -9, -9], man, 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joint, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
  const mesh = new THREE.SkinnedMesh(g);
  mesh.name = 'made';
  root.add(mesh);
  mesh.bind(new THREE.Skeleton([thing, part, man]));
  return mesh;
}

const points = (a: Float32Array | null): string[] =>
  Array.from({ length: (a?.length ?? 0) / 3 }, (_v, i) => [0, 1, 2].map((k) => (a as Float32Array)[i * 3 + k].toFixed(4)).join(' ')).sort();

afterEach(() => void vi.restoreAllMocks());

describe('the outline of a joint', () => {
  it('is the corners of what its own vertices span, in its bone\'s frame, each once: nothing inside, nothing of another joint', () => {
    const mesh = made();
    expect(points(jointOutlineOf(mesh, 0))).toEqual(CORNERS.map((c) => c.map((v) => v.toFixed(4)).join(' ')).sort());
    expect(points(jointOutlineOf(mesh, 1))).toEqual(['9.0000 9.0000 9.0000']);
  });

  it('is filed once on the geometry, and is still there when the arrays have gone', () => {
    const mesh = made();
    recordJointOutlines(mesh, jointsUnder(mesh, new Set(['thing'])));
    const first = jointOutlineOf(mesh, 0);
    for (const name of ['position', 'skinIndex', 'skinWeight']) (mesh.geometry.getAttribute(name) as unknown as { array: null }).array = null;
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(jointOutlineOf(mesh, 0)).toBe(first);
    expect(points(jointOutlineOf(mesh, 1))).toEqual(['9.0000 9.0000 9.0000']);
    expect(error).not.toHaveBeenCalled();
    // The man's was never asked for in time: none, and the file is named.
    expect(jointOutlineOf(mesh, 2)).toBeNull();
    expect(String(error.mock.calls[0][0])).toContain('"made"');
  });

  it('is asked for by the bones a file names, and all that hangs from them', () => {
    const mesh = made();
    expect(jointsUnder(mesh, new Set(['thing']))).toEqual([0, 1]);
    expect(jointsUnder(mesh, new Set(['part']))).toEqual([1]);
    expect(jointsUnder(mesh, new Set(['nobody']))).toEqual([]);
  });
});
