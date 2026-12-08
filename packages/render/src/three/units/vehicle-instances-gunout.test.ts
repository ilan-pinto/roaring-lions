/**
 * GH-2099 review: a part with a CHILD. `applyGunOut` hangs the char shell on the barrel mesh as a child; three does not draw the
 * children of an invisible object, so a barrel hidden to draw it as an instance took its shell with it. Built from the same real
 * fixture and the real `applyGunOut` as `gun-out.test.ts`, then synced the way the renderer does.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GUN_OUT_MESH_NAME, GunOutVariants, applyGunOut } from './gun-out';
import { buildVehicleMeshTemplate, instantiateVehicleMesh } from './mesh-vehicle';
import { parseRigidFixture } from './rigid-mesh-fixture';
import { collectVehicleParts, syncVehicleParts, VehicleInstances } from './vehicle-instances';

async function turreted() {
  const gltf = await parseRigidFixture({
    parts: [
      { nodeName: 'hull_hull', extrasRole: 'hull' },
      { nodeName: 'turret_hull', extrasRole: 'hull' },
      { nodeName: GUN_OUT_MESH_NAME, extrasRole: 'metal' },
    ],
    pivot: { pivotName: 'turret_pivot', pivotChildren: [1, 2] },
    clipNames: ['idle', 'wreck'],
    deathRoot: { parts: ['hull_hull'] },
  });
  const template = buildVehicleMeshTemplate(gltf, 'mbt_lavi');
  const entity = instantiateVehicleMesh(template, 'mbt_lavi');
  // A real barrel: a long bar with vertices to bend, so the variant has a char shell (the fixture's unit box has none).
  const bar = new THREE.BoxGeometry(5, 0.2, 0.2, 24, 1, 1);
  bar.translate(1.5, 0, 0);
  find(entity.root, GUN_OUT_MESH_NAME).geometry = bar;
  return entity;
}

/** Whether three would draw `o`: it and every ancestor up to the scene are visible. */
function drawnByThree(o: THREE.Object3D): boolean {
  for (let n: THREE.Object3D | null = o; n !== null; n = n.parent) if (!n.visible) return false;
  return true;
}

function find(root: THREE.Object3D, name: string): THREE.Mesh {
  let found: THREE.Mesh | null = null;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o.name === name && o.userData.rl_wreck !== true) found = o as THREE.Mesh;
  });
  if (found === null) throw new Error(`no ${name}`);
  return found;
}

function frame(instances: VehicleInstances, entity: ReturnType<typeof instantiateVehicleMesh>): void {
  instances.begin();
  syncVehicleParts(entity, instances);
  instances.end();
}

describe('a part with a child stays on its clone (the gun-out scorch shell)', () => {
  it('with the gun out, the shell and every ancestor of it are drawn; the barrel is not also instanced', async () => {
    const entity = await turreted();
    collectVehicleParts(entity);
    const instances = new VehicleInstances(new THREE.Group());
    expect(applyGunOut(entity, true, new GunOutVariants())).toBe(true);
    const barrel = find(entity.root, GUN_OUT_MESH_NAME);
    const shell = barrel.children.find((c) => c.name === `${GUN_OUT_MESH_NAME}__scorch`);
    if (shell === undefined) throw new Error('spec: no scorch shell (the fixture barrel produced none)');
    frame(instances, entity);
    expect(drawnByThree(shell), 'the shell has an invisible ancestor').toBe(true);
    expect(barrel.visible).toBe(true);
    // The hull and the turret body are still instanced; the barrel is not (no double draw).
    expect(find(entity.root, 'hull_hull').visible).toBe(false);
    expect(instances.drawnInstances).toBe(2);
  });

  it('repaired, the shell is gone and the barrel is instanced again the same frame', async () => {
    const entity = await turreted();
    collectVehicleParts(entity);
    const instances = new VehicleInstances(new THREE.Group());
    const variants = new GunOutVariants();
    applyGunOut(entity, true, variants);
    frame(instances, entity);
    applyGunOut(entity, false, variants);
    frame(instances, entity);
    const barrel = find(entity.root, GUN_OUT_MESH_NAME);
    expect(barrel.children).toHaveLength(0);
    expect(barrel.visible).toBe(false);
    expect(instances.drawnInstances).toBe(3);
  });

  it('a hidden child does not hold its parent on the clone', async () => {
    const entity = await turreted();
    collectVehicleParts(entity);
    const instances = new VehicleInstances(new THREE.Group());
    applyGunOut(entity, true, new GunOutVariants());
    const barrel = find(entity.root, GUN_OUT_MESH_NAME);
    for (const c of barrel.children) c.visible = false;
    frame(instances, entity);
    expect(barrel.visible).toBe(false);
    expect(instances.drawnInstances).toBe(3);
  });
});
