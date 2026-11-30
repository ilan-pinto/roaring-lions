// GH-1820: the muzzle point. Two kinds of pin:
//  - every vehicle GLB in `art/meshes/vehicles/` that carries a `turret_pivot` has its barrel tip pinned below as LITERALS, measured
//    once off the source geometry (the turret meshes' vertices within 6 cm of their front-most point, in the pivot's frame, metres,
//    +X forward) by a script that shares no code with `measureMuzzleTip`. The table is the oracle; nothing in it is computed here;
//  - the carrying maths (`muzzleWorld`, `headingOf`) is checked on constructed scenes with answers worked out by hand.
// A new vehicle with a turret fails the directory check until its tip is pinned, so no type silently falls back to the pivot.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { parseGlbHeadless } from './headless-gltf';
import { buildVehicleMeshTemplate } from './mesh-vehicle';
import { headingOf, measureMuzzleTip, muzzleHeights, muzzleWorld } from './muzzle-point';
import { TEXTURED_VEHICLE_TYPES } from './textured-vehicle';

const VEHICLES = fileURLToPath(new URL('../../../../../art/meshes/vehicles/', import.meta.url));

/** Barrel tip in the turret pivot's frame (metres: ahead, up, lateral), by vehicle type. Measured, then written down. */
const TIP: Record<string, readonly [number, number, number]> = {
  aa_remetz: [0.934, 0.575, 0.0],
  apc_eitan: [1.16, 0.516, -0.009],
  apc_kipod: [1.16, 0.516, -0.009],
  demo_tzav: [1.4, 0.279, 0.0],
  gun_truck: [0.662, 1.479, 0.112],
  ifv_namer: [1.742, 0.613, -0.014],
  mbt_lavi: [3.848, 0.106, -0.004],
  mbt_lavi_camo: [3.848, 0.106, -0.004],
  officer_armour: [3.848, 0.106, -0.004],
  scout_shachaf: [0.807, 0.365, -0.008],
  spg_cluster: [4.234, 4.152, -0.018],
  spg_long_range: [4.63, 3.133, -0.033],
  technical: [1.134, 1.051, -0.638],
};

/** Vehicle GLB ids whose scene declares a `turret_pivot` node, read off the raw glTF JSON chunk. */
function turretVehicles(): string[] {
  return readdirSync(VEHICLES)
    .filter((f) => f.endsWith('.glb'))
    .filter((f) => {
      const b = readFileSync(`${VEHICLES}${f}`);
      const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')) as { nodes?: { name?: string }[] };
      return (json.nodes ?? []).some((n) => n.name === 'turret_pivot');
    })
    .map((f) => f.replace(/\.glb$/, ''))
    .sort();
}

describe('every turret vehicle has its barrel tip pinned', () => {
  it('the table names exactly the vehicles whose GLB carries a turret_pivot', () => {
    expect(Object.keys(TIP).sort()).toEqual(turretVehicles());
  });

  for (const [id, tip] of Object.entries(TIP)) {
    it(`${id}: the measured tip matches the pinned one, ahead of the pivot and at or above it`, async () => {
      const gltf = await parseGlbHeadless(readFileSync(`${VEHICLES}${id}.glb`));
      const template = buildVehicleMeshTemplate(gltf, id, TEXTURED_VEHICLE_TYPES.has(id));
      const measured = template.muzzleTip;
      expect(measured, `${id}: no muzzle tip measured`).toBeTruthy();
      expect(measured?.x).toBeCloseTo(tip[0], 2);
      expect(measured?.y).toBeCloseTo(tip[1], 2);
      expect(measured?.z).toBeCloseTo(tip[2], 2);
      // Structural, so the pin cannot be satisfied by the pivot itself (an origin at the turret ring or the entity centre).
      expect(measured?.x ?? 0).toBeGreaterThan(0.5);
      expect(measured?.y ?? -1).toBeGreaterThanOrEqual(0);
    });
  }
});

describe('measureMuzzleTip on a constructed turret', () => {
  function turretScene(): { pivot: THREE.Object3D; root: THREE.Group } {
    const root = new THREE.Group();
    root.scale.setScalar(1 / 3); // the template's own scale: it must cancel out of the pivot-local answer
    const pivot = new THREE.Object3D();
    pivot.name = 'turret_pivot';
    pivot.position.set(2, 3, 0);
    root.add(pivot);
    // A 'barrel': a box from x 0 to 4 (pivot frame), 0.2 m square, centre line at y 0.5, z 0.25.
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 0.2));
    barrel.name = 'turret_metal';
    barrel.position.set(2, 0.5, 0.25);
    pivot.add(barrel);
    // A kit part and a wreck twin that stick out much further must be ignored.
    for (const name of ['kit_firepower_3_turret_metal', 'WRECK_turret_metal']) {
      const far = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
      far.name = name;
      far.position.set(9, 0, 0);
      pivot.add(far);
    }
    return { pivot, root };
  }

  it('returns the centre of the front-most vertices, in the pivot frame, ignoring kit and wreck parts and the root scale', () => {
    const { pivot } = turretScene();
    const tip = measureMuzzleTip(pivot);
    expect(tip?.x).toBeCloseTo(4, 6); // the barrel's far face
    expect(tip?.y).toBeCloseTo(0.5, 6);
    expect(tip?.z).toBeCloseTo(0.25, 6);
  });

  it('is null for a pivot with nothing to measure', () => {
    const pivot = new THREE.Object3D();
    expect(measureMuzzleTip(pivot)).toBeNull();
  });
});

describe('muzzleWorld carries the tip and the heading through the pivot', () => {
  const tip = new THREE.Vector3(4, 0.5, 0.25);
  function placed(yaw: number, hullPitch = 0): THREE.Object3D {
    const root = new THREE.Group();
    root.position.set(10, 0, 20);
    root.scale.setScalar(1 / 3);
    root.rotation.set(0, 0, hullPitch);
    const pivot = new THREE.Object3D();
    pivot.position.set(1.5, 3, 0);
    pivot.rotation.y = yaw;
    root.add(pivot);
    return pivot;
  }

  it('with the turret straight ahead: the tip sits at the pivot plus the tip, in tiles, and the heading is +X', () => {
    const pos = new THREE.Vector3();
    const dir = new THREE.Vector3();
    muzzleWorld(placed(0), tip, pos, dir);
    expect(pos.x).toBeCloseTo(10 + (1.5 + 4) / 3, 6);
    expect(pos.y).toBeCloseTo((3 + 0.5) / 3, 6);
    expect(pos.z).toBeCloseTo(20 + 0.25 / 3, 6);
    expect(headingOf(dir)).toBeCloseTo(0, 6);
  });

  it('with the turret turned a quarter turn: the tip swings round the pivot and the heading follows it', () => {
    const pos = new THREE.Vector3();
    const dir = new THREE.Vector3();
    muzzleWorld(placed(-Math.PI / 2), tip, pos, dir); // three.js yaw about +Y: -90 degrees turns +X onto +Z
    expect(headingOf(dir)).toBeCloseTo(Math.PI / 2, 6);
    expect(pos.x).toBeCloseTo(10 + (1.5 - 0.25) / 3, 6);
    expect(pos.z).toBeCloseTo(20 + 4 / 3, 6);
  });

  it('with the hull pitched, the tip rises with it: height is not the pivot height', () => {
    const level = new THREE.Vector3();
    const pitched = new THREE.Vector3();
    const dir = new THREE.Vector3();
    muzzleWorld(placed(0), tip, level, dir);
    muzzleWorld(placed(0, 0.3), tip, pitched, dir);
    expect(pitched.y).toBeGreaterThan(level.y + 0.1);
  });
});

describe('muzzleHeights: the heights every layer of one shot reads off the muzzle (GH-1820, lead 29 Nov)', () => {
  // Literal oracles: a muzzle 0.9 world units up over ground at 0.25.
  it('a measured barrel tip raises the particles to the tip, and the light stays low over the ground under it', () => {
    const h = muzzleHeights(1.15, 0.25, true);
    expect(h.aboveGroundWu).toBeCloseTo(0.9, 9);
    expect(h.particleLiftWu).toBeCloseTo(0.9, 9);
    // The lead's "keep it" (29 Nov): FlashLightManager.spawn adds FLASH_HEIGHT to the GROUND, 0.25 + 0.6, not to the tip.
    expect(h.lightBaseY).toBeCloseTo(0.25, 9);
  });

  it('any other origin keeps today: particles on the ground, the light FLASH_HEIGHT above it', () => {
    const h = muzzleHeights(0.65, 0.25, false);
    expect(h.aboveGroundWu).toBeCloseTo(0.4, 9);
    expect(h.particleLiftWu).toBe(0);
    expect(h.lightBaseY).toBeCloseTo(0.25, 9);
  });

  it('a muzzle below its own ground sample never sinks a particle', () => {
    expect(muzzleHeights(0.2, 0.25, true).particleLiftWu).toBe(0);
  });
});
