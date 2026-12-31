/** GH-3403: the far-zoom twin of the decor batches holds every instance once, and exactly one of the two sets ever draws. */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildDecorMesh, type DecorGeometrySet } from './decor-mesh';
import { buildFarDecor, farDecorWanted, FAR_DECOR_OFF_ZOOM, FAR_DECOR_ON_ZOOM } from './decor-far';
import type { DecorPlacement } from './decor-place';
import { disturbVertexChunk } from './disturb';
import { windVertexChunk } from './wind';

const tri = (k: number): THREE.BufferGeometry => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, k, 0, 0, 0, k, 0, 0, 0, k]), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(12).fill(0.5), 3));
  g.setIndex(k % 2 === 0 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3]);
  return g;
};

/** Three models of rock (one of two parts), one bush of foliage and trunk. */
const SET: DecorGeometrySet = {
  parts: new Map([
    ['rock_0', [{ role: 'rock' as const, geometry: tri(1) }]],
    ['rock_1', [{ role: 'rock' as const, geometry: tri(2) }, { role: 'rock' as const, geometry: tri(3) }]],
    ['bush_0', [{ role: 'foliage' as const, geometry: tri(4) }, { role: 'trunk' as const, geometry: tri(5) }]],
  ]),
};

const PLACED: DecorPlacement[] = Array.from({ length: 24 }, (_, i) => ({
  family: i % 3 === 0 ? 'bush' : 'rock',
  variant: i % 3 === 2 ? 1 : 0,
  x: i,
  y: 0.25 * (i % 4),
  z: 30 - i,
  yawTurns: i / 24,
  scale: 1 + i / 48,
  ...(i % 5 === 0 ? { small: true } : {}),
})) as DecorPlacement[];

/** One line for every object `mesh` draws: role, the triangles read from the index, the matrix and the tone. */
function objectsOf(mesh: THREE.Mesh): string[] {
  const out: string[] = [];
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  const index = mesh.geometry.getIndex() as THREE.BufferAttribute;
  const line = (start: number, count: number): string =>
    `${mesh.name} [${Array.from(index.array.slice(start, start + count)).join(',')}] ${m.elements.map((v) => Math.fround(v)).join(',')} ${c.getHexString()}`;
  const batch = mesh as THREE.BatchedMesh;
  const inst = mesh as THREE.InstancedMesh;
  if (batch.isBatchedMesh) {
    for (let i = 0; i < batch.instanceCount; i++) {
      const r = batch.getGeometryRangeAt(batch.getGeometryIdAt(i)) as { start: number; count: number };
      batch.getMatrixAt(i, m);
      batch.getColorAt(i, c);
      out.push(line(r.start, r.count));
    }
  } else {
    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, m);
      c.set(0xffffff);
      if (inst.instanceColor !== null) inst.getColorAt(i, c);
      out.push(line(inst.geometry.drawRange.start, inst.geometry.drawRange.count));
    }
  }
  return out;
}

const batchesOf = (g: THREE.Group): THREE.BatchedMesh[] => g.children.filter((c): c is THREE.BatchedMesh => (c as THREE.BatchedMesh).isBatchedMesh === true);
const drawn = (g: THREE.Group): string[] => {
  const out: string[] = [];
  g.traverseVisible((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(...objectsOf(o as THREE.Mesh));
  });
  return out.sort();
};

describe('farDecorWanted', () => {
  it('turns on at 0.50 and off above 0.55, and keeps what it was between them', () => {
    expect([FAR_DECOR_ON_ZOOM, FAR_DECOR_OFF_ZOOM]).toEqual([0.5, 0.55]);
    expect(farDecorWanted(false, 0.35)).toBe(true);
    expect(farDecorWanted(false, 0.5)).toBe(true);
    expect(farDecorWanted(false, 0.51)).toBe(false);
    expect(farDecorWanted(true, 0.55)).toBe(true);
    expect(farDecorWanted(true, 0.551)).toBe(false);
    expect(farDecorWanted(true, 1)).toBe(false);
  });
});

describe('buildFarDecor', () => {
  for (const [what, colors] of [
    ['untinted', undefined],
    ['tinted', { 'rock:rock': '#8E9491' }],
  ] as const) {
    it(`${what}: every object of the batches is in the twin once, with its model, matrix and tone, and one set draws at a time`, () => {
      const group = buildDecorMesh(PLACED, SET, undefined, colors);
      const near = drawn(group);
      // 24 placements: 8 bushes of two parts, 8 rocks of one, 8 of two.
      expect(near.length).toBe(40);
      const far = buildFarDecor(group);
      expect(drawn(group), 'built switched off').toEqual(near);
      far.set(true);
      for (const b of batchesOf(group)) expect(b.visible).toBe(false);
      expect(drawn(group)).toEqual(near);
      far.set(false);
      expect(far.group.visible).toBe(false);
      expect(drawn(group)).toEqual(near);
    });
  }

  it('is one mesh a model, sharing the buffers and the material, with the shadow and pre-pass rules of its batch', () => {
    const group = buildDecorMesh(PLACED, SET);
    const batches = batchesOf(group);
    const far = buildFarDecor(group);
    const twins = far.group.children as THREE.InstancedMesh[];
    expect(twins.length).toBe(batches.reduce((n, b) => n + new Set(Array.from({ length: b.instanceCount }, (_, i) => b.getGeometryIdAt(i))).size, 0));
    // GH-3187: the small objects are instances already and no batch, so the twin holds none and they draw at every zoom.
    const small = group.children.filter((c): c is THREE.InstancedMesh => (c as THREE.InstancedMesh).isInstancedMesh === true);
    expect(small.length, 'the fixture has small objects').toBeGreaterThan(0);
    expect(batches.every((b) => b.castShadow)).toBe(true);
    for (const on of [true, false]) {
      far.set(on);
      expect(small.every((s) => s.visible)).toBe(true);
    }
    for (const t of twins) {
      const b = batches.find((x) => x.name === t.name) as THREE.BatchedMesh;
      expect(t.material).toBe(b.material);
      expect(t.geometry.getAttribute('position')).toBe(b.geometry.getAttribute('position'));
      expect(t.geometry.getIndex()).toBe(b.geometry.getIndex());
      expect([t.castShadow, t.receiveShadow, t.userData.rlAoExempt]).toEqual([b.castShadow, b.receiveShadow, b.userData.rlAoExempt]);
      expect([t.matrixAutoUpdate, t.frustumCulled]).toEqual([false, false]);
    }
  });
});

describe('the wind and the disturbers on an instanced plant', () => {
  it('read the plant\'s own matrix, not the map origin', () => {
    for (const chunk of [windVertexChunk(), windVertexChunk(true, true), disturbVertexChunk()]) {
      expect(chunk).toMatch(/#elif defined\(USE_INSTANCING\)\n {2}mat4 \w+ = modelMatrix \* instanceMatrix;\n#else/);
    }
  });
});
