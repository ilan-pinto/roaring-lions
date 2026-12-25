// GH-2817: both halves of the NaN-normal gate, on inputs built here. The tree is `validate:meshes`'s.
import { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { posedFaults, storedFaults } from './mesh_normals';

/** One triangle, its corners on the named joints of `n`, with a clip scaling `scales[i]` on joint i at its last key. */
function triangle(joints: readonly number[], scales: readonly number[], normal: readonly number[] = [0, 0, 1]): Document {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const acc = (type: 'SCALAR' | 'VEC3' | 'VEC4', array: Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const bones = scales.map((_, i) => doc.createNode(`b${i}`));
  const skin = doc.createSkin();
  for (const b of bones) skin.addJoint(b);
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', acc('VEC3', new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array([0, 0, 1, 0, 0, 1, ...normal])))
    .setAttribute('JOINTS_0', acc('VEC4', new Uint8Array(joints.flatMap((j) => [j, 0, 0, 0]))))
    .setAttribute('WEIGHTS_0', acc('VEC4', new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])));
  doc.createNode('body').setMesh(doc.createMesh('body').addPrimitive(prim)).setSkin(skin);
  const anim = doc.createAnimation('surrender');
  for (const [i, s] of scales.entries()) {
    const sampler = doc
      .createAnimationSampler()
      .setInput(acc('SCALAR', new Float32Array([0, 1])))
      .setOutput(acc('VEC3', new Float32Array([1, 1, 1, s, s, s])))
      .setInterpolation('STEP');
    anim.addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(bones[i]!).setTargetPath('scale').setSampler(sampler));
  }
  return doc;
}

describe('the NaN-normal gate (GH-2817)', () => {
  it('reads the normals as stored', () => {
    expect(storedFaults(triangle([0, 0, 0], [1]))).toEqual([]);
    for (const bad of [[0, 0, 0], [Number.NaN, 0, 1], [Number.POSITIVE_INFINITY, 0, 0]]) {
      expect(storedFaults(triangle([0, 0, 0], [1], bad)), String(bad)).toEqual(['body NORMAL: 1 vertices not finite or of no length']);
    }
  });

  it('refuses a triangle half on a bone scaled to nothing', () => {
    expect(posedFaults(triangle([0, 0, 1], [1, 0]))).toEqual(['surrender body: 1 triangles (b1)']);
    expect(posedFaults(triangle([0, 0, 1], [1, 0.001]))).toEqual([]);
  });

  it('passes a triangle that has gone altogether and has no area, and only that', () => {
    expect(posedFaults(triangle([0, 0, 0], [0]))).toEqual([]);
    expect(posedFaults(triangle([0, 1, 1], [0, 0]))).toEqual([]);
    expect(posedFaults(triangle([0, 1, 2], [0, 0, 0]))).toEqual(['surrender body: 1 triangles (b0, b1, b2)']);
  });
});
