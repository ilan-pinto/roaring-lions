import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BREACH_STONE_HEAPS, BreachStoneBatch, type PlacedBreachStone } from './breach-stone-batch';
import { planBreachStones } from './breach-stones';

const heap = (s: number, wx: number, groundY = 0): PlacedBreachStone[] =>
  planBreachStones(s, wx, 20.5, 1, 0, 0.167).map((p) => ({ ...p, groundY, color: new THREE.Color(0.5, 0.4, 0.3) }));

/** Every instance the batch draws, as [x, y, z, scale, how far its own up axis leans from the vertical (radians)]. */
function drawn(b: BreachStoneBatch): number[][] {
  const out: number[][] = [];
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  for (const mesh of b.group.children as THREE.InstancedMesh[]) {
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      m.decompose(pos, q, scl);
      out.push([pos.x, pos.y, pos.z, scl.x, new THREE.Vector3(0, 1, 0).applyQuaternion(q).angleTo(new THREE.Vector3(0, 1, 0))]);
    }
  }
  return out;
}

describe("the batch that draws the breach's stones (GH-3031)", () => {
  // Mutation: the meshes left visible at count 0 (three empty draws on every map).
  it('draws nothing until a heap is laid: three meshes, none visible', () => {
    const b = new BreachStoneBatch(true);
    expect(b.group.children).toHaveLength(3);
    expect(b.group.children.every((c) => !c.visible)).toBe(true);
    expect([b.heapCount, b.pieceCount]).toEqual([0, 0]);
    b.dispose();
  });

  // Mutations: the scale not the piece's size; the piece's centre on the ground (half of it buried) or a full height up;
  // the lift not applied (a piece on top drawn inside the one under it); the lean not applied, or applied about the vertical.
  it('a heap is twelve instances at their planned places, each at its own size, resting on the ground or on the row under it, and leaning as planned', () => {
    const b = new BreachStoneBatch(true);
    const stones = heap(3, 22, 1.5);
    expect(b.add(3, stones)).toBe(true);
    expect([b.heapCount, b.pieceCount]).toEqual([1, 12]);
    expect(stones.filter((p) => p.lift > 0 && p.tilt > 0)).toHaveLength(3);
    const got = drawn(b);
    for (const p of stones) {
      const hit = got.find((g) => Math.abs(g[0] - p.x) < 1e-5 && Math.abs(g[2] - p.z) < 1e-5);
      expect(hit, `a piece at (${p.x}, ${p.z})`).toBeDefined();
      expect(hit![3]).toBeCloseTo(p.size, 5);
      // The shape is 0.34 of its size tall and rests on its thin axis: its underside is on the ground, or `lift` above it.
      expect(hit![1] - (p.size * 0.34) / 2).toBeCloseTo(1.5 + p.lift, 5);
      expect(hit![4]).toBeCloseTo(p.tilt, 5);
    }
    b.dispose();
  });

  // The stones are part of the hole: when a building's holes go, its heaps go, and nobody else's.
  // Mutations: `drop` not rebuilding (the dropped pieces still drawn); `drop` clearing every building.
  it("a building's heaps leave with it, and the other building's stay where they were", () => {
    const b = new BreachStoneBatch(false);
    b.add(3, heap(3, 22));
    b.add(4, heap(4, 30));
    b.add(3, heap(3, 24));
    expect([b.heapCount, b.pieceCount, b.heapsOf(3).length]).toEqual([3, 36, 2]);
    b.drop(3);
    expect([b.heapCount, b.pieceCount, b.heapsOf(3).length, b.heapsOf(4).length]).toEqual([1, 12, 0, 1]);
    // What is left is building 4's heap, at x 30 to 30.25, and nothing of building 3's at 22 or 24.
    expect(drawn(b)).toHaveLength(12);
    for (const g of drawn(b)) expect(g[0]).toBeGreaterThanOrEqual(30);
    b.drop(4);
    expect(b.pieceCount).toBe(0);
    expect(b.group.children.every((c) => !c.visible)).toBe(true);
    b.dispose();
  });

  // Mutation: the cap not tested (the instance buffers overrun).
  it('past its cap it lays nothing and says so; a heap already lying is never taken', () => {
    const b = new BreachStoneBatch(false);
    for (let s = 0; s < BREACH_STONE_HEAPS; s++) expect(b.add(s, heap(s, 22))).toBe(true);
    expect(b.add(99, heap(99, 22))).toBe(false);
    expect([b.heapCount, b.pieceCount, b.heapsOf(0).length]).toEqual([BREACH_STONE_HEAPS, BREACH_STONE_HEAPS * 12, 1]);
    b.dispose();
  });

  // The pool's look: its roughness, no metal, shadows as the preset says, and out of the AO pre-pass as the pool's pieces are.
  // Mutation: the AO exemption dropped; `castShadow` fixed true.
  it("the meshes carry the debris pool's surface and its pass flags", () => {
    for (const shadows of [true, false]) {
      const b = new BreachStoneBatch(shadows);
      for (const mesh of b.group.children as THREE.InstancedMesh[]) {
        const mat = mesh.material as THREE.MeshStandardMaterial;
        expect([mat.roughness, mat.metalness]).toEqual([0.92, 0]);
        expect([mesh.castShadow, mesh.receiveShadow, mesh.userData.rlAoExempt]).toEqual([shadows, true, true]);
      }
      b.dispose();
    }
  });
});
