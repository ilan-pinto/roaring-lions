/**
 * GH-3031: the breach's heaps of stones, drawn. One instanced mesh per debris shape for every heap on the map: three
 * draws while any heap lies, none before the first breach. The pieces are the debris pool's own shapes
 * (`debrisGeometry`) at its roughness, so a stone at the foot of a breach and a stone knocked out of a wall are the same
 * stone; what differs is that these have no flight, no clock and no fade. They are part of the building's hole record:
 * the renderer lays a heap when it cuts a breach's opening and drops it with the building's holes.
 *
 * Presentation only. Nothing here is read by the sim.
 */
import * as THREE from 'three';
import { DEBRIS_REST_HEIGHT_FRACTION } from './debris-flight';
import { DEBRIS_ROUGHNESS, DEBRIS_SHAPES, debrisGeometry } from './debris-pool';
import { BREACH_STONE_COUNT, type BreachStone } from './breach-stones';
import { WORLD_RENDER_ORDER } from './render-order';

/** Heaps the batch holds at once. A breach past this lays no heap (its opening is still cut): never a live one stolen. */
export const BREACH_STONE_HEAPS = 32;

/** A planned piece with the ground height under it and its colour (linear). */
export interface PlacedBreachStone extends BreachStone {
  readonly groundY: number;
  readonly color: THREE.Color;
}

export class BreachStoneBatch {
  readonly group = new THREE.Group();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly meshes: THREE.InstancedMesh[] = [];
  /** Building -> its heaps, in the order they were laid. */
  private readonly heaps = new Map<number, PlacedBreachStone[][]>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly lean = new THREE.Quaternion();
  private readonly level = new THREE.Vector3(1, 0, 0);
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly pos = new THREE.Vector3();
  private readonly scl = new THREE.Vector3();

  constructor(shadows: boolean) {
    this.group.name = 'breach-stones';
    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: DEBRIS_ROUGHNESS, metalness: 0 });
    this.material.name = 'rl-breach-stones';
    const cap = BREACH_STONE_HEAPS * BREACH_STONE_COUNT;
    for (const shape of DEBRIS_SHAPES) {
      const mesh = new THREE.InstancedMesh(debrisGeometry(shape), this.material, cap);
      mesh.name = `breach-stones-${shape}`;
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = WORLD_RENDER_ORDER;
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      mesh.userData.rlAoExempt = true;
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      this.group.add(mesh);
      this.meshes.push(mesh);
    }
  }

  /** Heaps lying now, over every building. */
  get heapCount(): number {
    let n = 0;
    for (const list of this.heaps.values()) n += list.length;
    return n;
  }

  /** Pieces drawn now, over the three meshes. */
  get pieceCount(): number {
    return this.meshes.reduce((n, mesh) => n + mesh.count, 0);
  }

  /** The heaps of building `s` (none: an empty list). */
  heapsOf(s: number): readonly (readonly PlacedBreachStone[])[] {
    return this.heaps.get(s) ?? [];
  }

  /** Lay one heap at building `s`. False, and nothing laid, when the batch is full. */
  add(s: number, stones: readonly PlacedBreachStone[]): boolean {
    if (stones.length === 0 || this.heapCount >= BREACH_STONE_HEAPS) return false;
    const list = this.heaps.get(s);
    if (list === undefined) this.heaps.set(s, [stones.slice()]);
    else list.push(stones.slice());
    this.rebuild();
    return true;
  }

  /** Building `s` lost its holes (it fell, or the mission ended): its heaps go with them. */
  drop(s: number): void {
    if (this.heaps.delete(s)) this.rebuild();
  }

  /** Every instance written again from the record: a dropped building leaves no gap and no stale piece. */
  private rebuild(): void {
    const used = this.meshes.map(() => 0);
    for (const list of this.heaps.values()) {
      for (const heap of list) {
        for (const p of heap) {
          const mesh = this.meshes[p.shape];
          const i = used[p.shape]++;
          // Turned about the vertical, then leaned about its own level axis (a piece on top; 0 on the ground).
          this.q.setFromAxisAngle(this.up, p.yaw).multiply(this.lean.setFromAxisAngle(this.level, p.tilt));
          // The shape rests on its thin axis: its centre is half its height above what it lies on.
          this.m.compose(this.pos.set(p.x, p.groundY + p.lift + (p.size * DEBRIS_REST_HEIGHT_FRACTION) / 2, p.z), this.q, this.scl.setScalar(p.size));
          mesh.setMatrixAt(i, this.m);
          mesh.setColorAt(i, p.color);
        }
      }
    }
    for (const [k, mesh] of this.meshes.entries()) {
      mesh.count = used[k];
      mesh.visible = used[k] > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    this.heaps.clear();
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.material.dispose();
  }
}
