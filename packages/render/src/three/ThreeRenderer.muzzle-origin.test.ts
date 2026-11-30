// GH-1820: the flash starts at the barrel's end. A real renderer, the real Lavi template (the source GLB, parsed headless), a
// fire event for its main gun, and the origin the muzzle recipe is handed. The expected point is worked out here from the
// entity's own pivot matrix and a LITERAL tip (3.848, 0.106, -0.004 metres ahead/up/lateral in the pivot's frame, measured off
// the GLB by a script that shares no code with `measureMuzzleTip`): never from the function under test.
// Red-first: the old origin (the pivot plus a flat half tile, at the pivot's height) fails every assertion on the point.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import type { FlipbookFx } from './units/flipbook-fx';
import type { EmitterSpec } from '../vfx/emitters';
import type { ParticleSystem } from '../vfx/particles';
import { groundWorldY } from './ground-height';
import { FLASH_HEIGHT } from './flash-light';
import { buildVehicleMeshTemplate, type VehicleMeshEntity, type VehicleMeshTemplate } from './units/mesh-vehicle';
import { parseGlbHeadless } from './units/headless-gltf';
import fireApfsds from '../../../../data/vfx/fire_apfsds.json';


vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {
      // Real `WebGLRenderer#setClearColor` reads `outputColorSpace`
      // synchronously; this stand-in only needs to accept the call.
    }
    // `ThreeRenderer.dispose` loses the context last (`context-release.ts`).
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    // `frame()` draws through the raw renderer when no composer was built.
    render(): void {}
    dispose(): void {
      // Nothing to release: this stand-in holds no GPU context.
    }
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});


const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone',
    groveFamily: 'desert_tree',
  haze: '#E0B87A',
};

function makeOpts(): RendererOptions {
  return {
    background: '#14150F',
    teamColors: ['#C8B494', '#6E7449', '#8E9491'],
    hullColors: ['#8F9464', '#6E7449', '#4E5433'],
    infantryColors: ['#8F9464', '#6E7449', '#4E5433'],
    groupColors: ['#C8B494', '#6E7449', '#8E9491', '#3A3C33', '#E6D8BE', '#4E5433', '#8E9491', '#F2E8D5', '#6E7449'],
    terrainTones: TONES,
    tracerColors: ['#F2E8D5', '#E6D8BE'],
    shellColors: ['#FFB43C', '#E8541E'],
    flashColor: '#F2E8D5',
    nearMissColor: '#6E7449',
    interceptColor: '#8E9491',
  };
}

const LAVI_GLB = fileURLToPath(new URL('../../../../art/meshes/vehicles/mbt_lavi.glb', import.meta.url));
/** The Lavi's barrel tip in its turret pivot's frame (metres: ahead, up, lateral), measured off the source GLB. */
const LAVI_TIP: readonly [number, number, number] = [3.848, 0.106, -0.004];

const LAVI: UnitTypeJson = {
  id: 'mbt_lavi',
  role: 'tank',
  hull: { hp: 3000, armor: { front: 700, side: 300, rear: 120 } },
  mobility: { speed_tiles_s: 6, wheeled: false },
  sensors: { optics: 3, sight_tiles: 14, signature: 1 },
  weapons: [
    {
      id: 'gun_120', type: 'apfsds', range_tiles: 12, effective_range_tiles: 9.6, accuracy: 0.85,
      penetration: 1300, damage: 520, suppression: 40, rof_per_min: 9, can_target: ['ground'],
    },
  ],
} as unknown as UnitTypeJson;

interface Privates {
  flipbook: FlipbookFx;
  flashLights: { active: { x: number; y: number; z: number }[] };
  particleSystem: ParticleSystem | null;
  vehicleMeshTemplates: Map<string, VehicleMeshTemplate>;
  vehicleMeshEntities: Map<number, VehicleMeshEntity>;
  bolts: { sx: number; sy: number; muzzleLiftPx?: number; kind: string }[];
}

function fireEvent(shooter: number, target: number, weaponId: string): SimEvent {
  return {
    kind: 'fire', tick: 0, shooter, target, weaponId,
    pHit: fx.from(0.5), roll: fx.from(0.4), willHit: true,
    breakdown: {
      accuracy: fx.from(0.5), rangeFalloff: fx.from(1), coverMod: fx.from(1),
      motionMod: fx.from(1), stanceMod: fx.from(1), suppressionMod: fx.from(1),
    },
  } as unknown as SimEvent;
}

async function lavi() {
  const sim = new Sim({ seed: 1, width: 32, height: 32, capacity: 8 });
  const idx = sim.addUnitType(LAVI);
  const tank = sim.spawn(idx, 0, fx.from(12.5), fx.from(12.5));
  const enemy = sim.spawn(idx, 1, fx.from(18.5), fx.from(12.5));
  const r = new ThreeRenderer(sim, makeOpts());
  const p = r as unknown as Privates;
  p.vehicleMeshTemplates.set('mbt_lavi', buildVehicleMeshTemplate(await parseGlbHeadless(readFileSync(LAVI_GLB)), 'mbt_lavi', true));
  r.useEmitters([fireApfsds] as unknown as EmitterSpec[], (key) => (key.startsWith('#') ? key : '#FFB43C'));
  r.snapshot();
  r.snapshot();
  const tex = (): THREE.DataTexture => new THREE.DataTexture(new Uint8Array(4), 1, 1);
  p.flipbook.setAtlases(tex(), tex());
  r.frame(1, 0); // places the hull and sets the turret pivot's world matrix
  return { sim, r, p, tank, enemy };
}

describe('the muzzle recipe starts at the barrel end (GH-1820)', () => {
  it('the Lavi main gun: the flash origin is the measured tip carried through the pivot, not the pivot plus half a tile', async () => {
    const { r, p, tank, enemy } = await lavi();
    const entity = p.vehicleMeshEntities.get(tank);
    expect(entity?.turretPivot, 'the Lavi must draw as a mesh vehicle with a turret pivot').toBeTruthy();
    const pivot = entity?.turretPivot as THREE.Object3D;
    pivot.updateWorldMatrix(true, false);
    const expected = new THREE.Vector3(...LAVI_TIP).applyMatrix4(pivot.matrixWorld);
    const oldOrigin = new THREE.Vector3().setFromMatrixPosition(pivot.matrixWorld);

    const calls: number[][] = [];
    vi.spyOn(p.flipbook, 'spawnRecipe').mockImplementation(((_recipe: unknown, x: number, y: number, z: number, _power: number, facing: number) => {
      calls.push([x, y, z, facing]);
    }) as never);
    r.onEvents([fireEvent(tank, enemy, 'gun_120')]);

    expect(calls.length, 'the main gun must throw its muzzle recipe').toBe(1);
    const [x, y, z, facing] = calls[0];
    // spawnRecipe(recipe, mzX, mzZ, mzY, ...): the world x, height, map-y.
    expect(x).toBeCloseTo(expected.x, 2); // the literal tip is rounded to a millimetre: well under 0.005 tile
    expect(y).toBeCloseTo(expected.y, 2);
    expect(z).toBeCloseTo(expected.z, 2);
    // It is a barrel length (3.85 m = 1.28 tiles) ahead of the pivot, not the old 0.5 tile, and above the turret ring.
    expect(Math.hypot(x - oldOrigin.x, z - oldOrigin.z)).toBeGreaterThan(1.2);
    expect(y).toBeGreaterThan(oldOrigin.y + 0.02);
    // The heading is the barrel's: along the pivot's +X on the map.
    const dir = new THREE.Vector3(1, 0, 0).transformDirection(pivot.matrixWorld);
    expect(Math.cos(facing)).toBeCloseTo(dir.x, 4);
    expect(Math.sin(facing)).toBeCloseTo(dir.z, 4);
    r.dispose();
  });

  it('the round starts from the same point, at the muzzle height: its tile start is the flash origin and it carries a lift', async () => {
    const { r, p, tank, enemy } = await lavi();
    const origins: number[][] = [];
    vi.spyOn(p.flipbook, 'spawnRecipe').mockImplementation(((_recipe: unknown, x: number, y: number, z: number) => {
      origins.push([x, y, z]);
    }) as never);
    r.onEvents([fireEvent(tank, enemy, 'gun_120')]);
    expect(p.bolts.length, 'the main gun must put a round in flight').toBe(1);
    const round = p.bolts[0];
    expect(round.sx).toBeCloseTo(origins[0][0], 6);
    expect(round.sy).toBeCloseTo(origins[0][2], 6);
    // The barrel stands above the turret ring and well above the ground: the round leaves with a real lift, not the base lift alone.
    expect(round.muzzleLiftPx ?? 0).toBeGreaterThan(0);
    r.dispose();
  });

  // The lead's verdicts of 29 Nov: no bright ball left at the hull front or on the ground, and the light kept low so its glow on
  // the ground stays. Every layer of the shot -- the round, the flipbook, the light and each muzzle particle -- starts at the ONE
  // tip's x/y; the round, flipbook and particles at its height, the light FLASH_HEIGHT over the ground under it. The expected tip
  // comes from the pivot matrix and the LITERAL `LAVI_TIP`, never from the code under test. Red-first, each run and restored
  // (listed in the commit messages): particles spawned with no lift (the old ground-level draw), a constructed 0.3-tile offset on
  // the particles' x, the light lifted to the tip, and the light's x/y left at the turret pivot.
  it('every layer starts at the one tip: round, flipbook, light and each particle (lead, 29 Nov)', async () => {
    const { sim, r, p, tank, enemy } = await lavi();
    const pivot = p.vehicleMeshEntities.get(tank)?.turretPivot as THREE.Object3D;
    pivot.updateWorldMatrix(true, false);
    const tip = new THREE.Vector3(...LAVI_TIP).applyMatrix4(pivot.matrixWorld);
    const ground = groundWorldY((r as unknown as { retained: { elevation: never } }).retained.elevation, sim.width, sim.height, tip.x, tip.z);
    expect(tip.y - ground, 'the Lavi barrel stands well above the ground').toBeGreaterThan(0.3);

    const flips: number[][] = [];
    vi.spyOn(p.flipbook, 'spawnRecipe').mockImplementation(((_recipe: unknown, x: number, y: number, z: number) => {
      flips.push([x, y, z]);
    }) as never);
    r.onEvents([fireEvent(tank, enemy, 'gun_120')]);

    // The round and the flipbook.
    expect(p.bolts[0].sx).toBeCloseTo(tip.x, 2);
    expect(p.bolts[0].sy).toBeCloseTo(tip.z, 2);
    expect(flips[0][0]).toBeCloseTo(tip.x, 2);
    expect(flips[0][1]).toBeCloseTo(tip.y, 2);
    expect(flips[0][2]).toBeCloseTo(tip.z, 2);
    // The light: at the tip's x/y, FLASH_HEIGHT over the ground beneath it (the lead's "keep it", 29 Nov: the glow stays).
    const light = p.flashLights.active[p.flashLights.active.length - 1];
    expect(light, 'fire_apfsds declares a light').toBeTruthy();
    expect(light.x).toBeCloseTo(tip.x, 2);
    expect(light.y).toBeCloseTo(ground + FLASH_HEIGHT, 2);
    expect(light.z).toBeCloseTo(tip.z, 2);
    // Every muzzle particle, on every draw layer, at the tip and drawn at the tip's height above the ground.
    const seen: number[][] = [];
    for (let layer = 0; layer < 4; layer++) {
      p.particleSystem?.forEachLive(layer, (x, y, _c, _a, _r, _s, _seed, lift) => seen.push([x, y, lift]));
    }
    expect(seen.length, 'the main gun must throw muzzle particles (no flash mesh is loaded here)').toBeGreaterThan(5);
    for (const [x, y, lift] of seen) {
      expect(x).toBeCloseTo(tip.x, 2);
      expect(y).toBeCloseTo(tip.z, 2);
      expect(lift).toBeCloseTo(tip.y - ground, 2);
    }
    r.dispose();
  });

  it('follows the turret: a turned turret moves the origin round the pivot', async () => {
    const { r, p, tank, enemy } = await lavi();
    const pivot = p.vehicleMeshEntities.get(tank)?.turretPivot as THREE.Object3D;
    const origins: THREE.Vector3[] = [];
    const headings: number[] = [];
    vi.spyOn(p.flipbook, 'spawnRecipe').mockImplementation(((_recipe: unknown, x: number, y: number, z: number, _power: number, facing: number) => {
      origins.push(new THREE.Vector3(x, y, z));
      headings.push(facing);
    }) as never);
    r.onEvents([fireEvent(tank, enemy, 'gun_120')]);
    pivot.rotation.y += Math.PI / 2;
    r.onEvents([fireEvent(tank, enemy, 'gun_120')]);
    expect(origins.length).toBe(2);
    // A quarter turn about the pivot swings the tip about 1.8 tiles sideways (3.85 m ahead and 0.2 m up, /3 tiles per m).
    expect(origins[0].distanceTo(origins[1])).toBeGreaterThan(1.5);
    // And the heading follows the DRAWN barrel (the pivot's own yaw), not the logged turret angle, which no frame has moved here.
    const turned = Math.abs(Math.atan2(Math.sin(headings[1] - headings[0]), Math.cos(headings[1] - headings[0])));
    expect(turned).toBeCloseTo(Math.PI / 2, 4);
    r.dispose();
  });
});
