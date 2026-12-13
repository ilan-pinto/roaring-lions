/**
 * GH-2099: the rigid parts of living vehicles drawn instanced. Proved here without a GL context: which parts go through a set, that a
 * set is keyed by the part's CURRENT (geometry, material), that the clone stops drawing what a set draws (no double draw), that the
 * instance matrix is the part's WORLD matrix, and that a part the clone must draw (a bound running-gear hull) stays a clone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { VehicleMeshEntity } from './mesh-vehicle';
import { RG_TRACK_GEOMETRY_ATTR, RG_WHEEL_GEOMETRY_ATTR } from './running-gear-material';
import * as binding from './running-gear-binding';
import { collectVehicleParts, releaseVehicleParts, syncVehicleParts, VehicleInstances } from './vehicle-instances';

const hullGeometry = new THREE.BoxGeometry(2, 1, 1);
const turretGeometry = new THREE.BoxGeometry(1, 1, 1);
const gearGeometry = new THREE.BoxGeometry(3, 1, 1);
const gearVerts = gearGeometry.getAttribute('position').count;
gearGeometry.setAttribute(RG_WHEEL_GEOMETRY_ATTR, new THREE.BufferAttribute(new Float32Array(gearVerts), 1));
gearGeometry.setAttribute(RG_TRACK_GEOMETRY_ATTR, new THREE.BufferAttribute(new Float32Array(gearVerts), 1));
const hullMaterial = new THREE.MeshStandardMaterial({ color: 0x808080 });
const turretMaterial = new THREE.MeshStandardMaterial({ color: 0x606060 });

/** The shape a `VehicleMeshEntity` has for the instancer: a root, a turret pivot under it, and the live tops. */
function vehicle(at: [number, number, number], opts: { gear?: boolean; yaw?: number } = {}): VehicleMeshEntity {
  const root = new THREE.Group();
  root.position.set(...at);
  root.rotation.y = opts.yaw ?? 0;
  const hull = new THREE.Mesh(opts.gear === true ? gearGeometry : hullGeometry, hullMaterial);
  hull.name = 'hull';
  const pivot = new THREE.Group();
  pivot.position.set(0.2, 0.7, 0);
  const turret = new THREE.Mesh(turretGeometry, turretMaterial);
  turret.name = 'turret';
  pivot.add(turret);
  root.add(hull, pivot);
  return { root, liveTop: [hull, pivot] } as unknown as VehicleMeshEntity;
}

function meshesOf(e: VehicleMeshEntity): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  e.root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}

let scene: THREE.Group;
let instances: VehicleInstances;
beforeEach(() => {
  scene = new THREE.Group();
  instances = new VehicleInstances(scene);
});
afterEach(() => vi.restoreAllMocks());

function frame(entities: VehicleMeshEntity[]): void {
  instances.begin();
  for (const e of entities) syncVehicleParts(e, instances);
  instances.end();
}

describe('vehicle instances', () => {
  it('draws two vehicles of one type as one set a part, and hides the clones it replaces', () => {
    const a = vehicle([0, 0, 0]);
    const b = vehicle([10, 0, 5]);
    collectVehicleParts(a);
    collectVehicleParts(b);
    frame([a, b]);
    expect(instances.liveSets).toBe(2); // hull + turret
    expect(instances.drawnInstances).toBe(4);
    for (const m of [...meshesOf(a), ...meshesOf(b)]) expect(m.visible).toBe(false);
    const drawn = scene.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh && c.visible) as THREE.InstancedMesh[];
    expect(drawn.map((m) => m.count)).toEqual([2, 2]);
  });

  it("writes each part's WORLD matrix, the turret pivot's offset and the hull's yaw included", () => {
    const a = vehicle([3, 0, 4], { yaw: 0.5 });
    collectVehicleParts(a);
    frame([a]);
    const turretSet = scene.children.find((c) => (c as THREE.InstancedMesh).geometry === turretGeometry) as THREE.InstancedMesh;
    const got = new THREE.Matrix4();
    turretSet.getMatrixAt(0, got);
    a.root.updateMatrixWorld(true);
    const want = meshesOf(a).find((m) => m.name === 'turret')!.matrixWorld;
    got.elements.forEach((v, i) => expect(v).toBeCloseTo(want.elements[i], 5));
    // Not the local matrix: the pivot sits 0.7 up and the hull is yawed, so the two differ.
    expect(want.elements[13]).toBeCloseTo(0.7, 5);
  });

  it('keys a set by the CURRENT material: a part that swaps material moves to another set', () => {
    const a = vehicle([0, 0, 0]);
    const b = vehicle([4, 0, 0]);
    collectVehicleParts(a);
    collectVehicleParts(b);
    const scarred = new THREE.MeshStandardMaterial({ color: 0x404040 });
    meshesOf(b)[0].material = scarred; // the damage band's swap
    frame([a, b]);
    expect(instances.liveSets).toBe(3); // hull clean, hull scarred, turret
    expect(instances.drawnInstances).toBe(4);
  });

  it('leaves a bound running-gear hull to its clone, and instances it while parked', () => {
    const a = vehicle([0, 0, 0], { gear: true });
    collectVehicleParts(a);
    frame([a]);
    expect(meshesOf(a).find((m) => m.name === 'hull')!.visible).toBe(false);
    expect(instances.drawnInstances).toBe(2);
    vi.spyOn(binding, 'runningGearBinding').mockReturnValue({} as never);
    frame([a]);
    expect(meshesOf(a).find((m) => m.name === 'hull')!.visible).toBe(true); // drawn by its own per-entity material
    expect(meshesOf(a).find((m) => m.name === 'turret')!.visible).toBe(false); // still shared
    expect(instances.drawnInstances).toBe(1);
  });

  it('pushes nothing for a hull the fog or the units layer hides', () => {
    const a = vehicle([0, 0, 0]);
    collectVehicleParts(a);
    a.root.visible = false;
    frame([a]);
    expect(instances.drawnInstances).toBe(0);
    expect(scene.children.every((c) => !c.visible)).toBe(true);
  });

  it('hands the parts back to the clone on release, and when the switch is off', () => {
    const a = vehicle([0, 0, 0]);
    collectVehicleParts(a);
    frame([a]);
    expect(meshesOf(a).every((m) => !m.visible)).toBe(true);
    releaseVehicleParts(a);
    expect(meshesOf(a).every((m) => m.visible)).toBe(true);
    instances.setEnabled(false);
    frame([a]);
    expect(meshesOf(a).every((m) => m.visible)).toBe(true);
    expect(instances.drawnInstances).toBe(0);
  });

  it('a hull that dies with its running gear bound is handed back whole: every part visible on the clone, none left in a set', () => {
    const a = vehicle([0, 0, 0], { gear: true });
    collectVehicleParts(a);
    vi.spyOn(binding, 'runningGearBinding').mockReturnValue({} as never);
    frame([a]);
    // Bound: the gear hull on its own clone, the turret in a set.
    expect(meshesOf(a).find((m) => m.name === 'hull')!.visible).toBe(true);
    expect(meshesOf(a).find((m) => m.name === 'turret')!.visible).toBe(false);
    releaseVehicleParts(a);
    expect(meshesOf(a).every((m) => m.visible)).toBe(true);
    // The next frame it is no longer a living hull (the renderer stops syncing it): nothing of it is pushed.
    instances.begin();
    instances.end();
    expect(instances.drawnInstances).toBe(0);
  });

  it('grows past its first capacity without losing instances, and the units layer hides every set', () => {
    const fleet = Array.from({ length: 21 }, (_, i) => vehicle([i * 3, 0, 0]));
    for (const e of fleet) collectVehicleParts(e);
    frame(fleet);
    expect(instances.drawnInstances).toBe(42);
    const hull = scene.children.filter((c) => (c as THREE.InstancedMesh).geometry === hullGeometry && c.visible) as THREE.InstancedMesh[];
    expect(hull).toHaveLength(1);
    expect(hull[0].count).toBe(21);
    const last = new THREE.Matrix4();
    hull[0].getMatrixAt(20, last);
    expect(last.elements[12]).toBeCloseTo(60, 5);
    instances.setHidden(true);
    expect(scene.children.every((c) => !c.visible)).toBe(true);
    frame(fleet);
    expect(scene.children.every((c) => !c.visible)).toBe(true);
    instances.setHidden(false);
    frame(fleet);
    expect(scene.children.filter((c) => c.visible)).toHaveLength(2);
  });

  it('drops the sets over a reloaded template geometry', () => {
    const a = vehicle([0, 0, 0]);
    collectVehicleParts(a);
    frame([a]);
    expect(scene.children).toHaveLength(2);
    instances.dropGeometries([hullGeometry]);
    expect(scene.children).toHaveLength(1);
  });
});
