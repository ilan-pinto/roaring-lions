/**
 * GH-3100: the renderer hands a vehicle type's running-gear sets to the `ProgramWarmer` at the type's first clone, so the frame a
 * hull first moves compiles nothing. A REAL `ThreeRenderer` over a stubbed `WebGLRenderer` whose `compile` records what it was
 * given, the method of `ThreeRenderer.blast-warm.test.ts`. What three compiles for those roots, and that a moving frame then finds
 * every program cached, is `units/gear-warm.test.ts` and `units/gear-warm-shipped.test.ts` on three's own program cache.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { QUALITY_PRESETS, type RenderQuality } from '../quality';
import { ThreeRenderer } from './ThreeRenderer';
import { buildVehicleMeshTemplate, type VehicleMeshTemplate } from './units/mesh-vehicle';
import { parseRigidFixture } from './units/rigid-mesh-fixture';
import { parseRunningGear } from './units/running-gear';

const calls = vi.hoisted(() => ({ compiled: [] as { root: string; camera: string; cameraId: string; scene: unknown; visible: boolean; count: number }[] }));

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    shadowMap = { enabled: true, type: actual.PCFSoftShadowMap };
    info = { programs: [] as { id: number }[] };
    private target: unknown = null;
    setClearColor(): void {}
    render(): void {}
    compile(root: { name: string; visible: boolean; count?: number }, camera: { type: string; uuid: string }, scene: unknown): void {
      calls.compiled.push({ root: root.name, camera: camera.type, cameraId: camera.uuid, scene, visible: root.visible, count: root.count ?? -1 });
    }
    getRenderTarget(): unknown {
      return this.target;
    }
    setRenderTarget(t: unknown): void {
      this.target = t;
    }
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const RG_SPEC = parseRunningGear(
  { rl_running_gear: { version: 1, wheels: [{ side: 'r', index: 0, centre: [1, 0.4, 0.9], radius: 0.4, cutRadius: 0.41, steer: false, maxSteerRad: 0 }], tracks: [] } },
  'fixture'
);

const fixture = vi.hoisted(() => ({ gear: true }));

/** A team mark (`units/team-mask.test.ts`'s fixture): with it the hull draws on its side's VARIANT of the material, as the Lavi does. */
const MARK = {
  version: 1,
  roof: { x: [-1.7, -0.4], z_half: 0.7, y: [2.28, 2.56], min_ny: 0.6 },
  band: { x: [-1.7, -0.4], y: [2.12, 2.3], min_nz: 0.6 },
  exclude_uv: [[0.28149, 0.21069], [0.26978, 0.26538], [0.86938, 0.82397]],
  exclude_radius: 0.0002,
  luma: 0.17655,
  team_fraction: 0.021,
};

/** One hull, `idle` and `wreck`, team-marked, its geometry wheel-tagged (a gear part); `fixture.gear = false` makes it a type with no running gear. */
async function tankTemplate(): Promise<VehicleMeshTemplate> {
  const built = buildVehicleMeshTemplate(
    await parseRigidFixture({ parts: [{ nodeName: 'hull_hull', extrasRole: 'hull' }], clipNames: ['idle', 'wreck'], deathRoot: { parts: ['hull_hull'] } }),
    'mbt_lavi'
  );
  if (!fixture.gear) return built;
  built.root.traverse((o: THREE.Object3D) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.name.startsWith('WRECK_')) return;
    const m = mesh.material as THREE.MeshStandardMaterial;
    m.map = new THREE.Texture();
    m.userData = { ...(m.userData as Record<string, unknown>), rl_team_mark: MARK };
    const n = mesh.geometry.getAttribute('position').count;
    mesh.geometry.setAttribute('_rl_wheel', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
    mesh.geometry.setAttribute('_rl_track', new THREE.BufferAttribute(new Float32Array(n).fill(-1), 1));
  });
  return { ...built, runningGear: RG_SPEC };
}

vi.mock('./units/mesh-vehicle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-vehicle')>();
  return { ...actual, loadVehicleMeshTemplate: async () => tankTemplate() };
});

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
};

function makeOpts(quality: RenderQuality): RendererOptions {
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
    quality,
  };
}

const TANK: UnitTypeJson = {
  id: 'mbt_lavi',
  role: 'tank',
  hull: { hp: 1800, armor: { front: 700, side: 300, rear: 120 } },
  mobility: { speed_tiles_s: 6, wheeled: false },
  sensors: { optics: 3, sight_tiles: 14, signature: 1 },
};

const CARRIER: UnitTypeJson = { ...TANK, id: 'apc_eitan', role: 'apc' };

interface Priv {
  scene: THREE.Scene;
  viewCamera: THREE.Camera;
  vehicleInstances: { gearInstances: number; meshes(): THREE.InstancedMesh[] };
  vehicleMeshEntities: Map<number, unknown>;
  runningGear: { moved: Uint8Array };
}

const GEAR_SET = 'vehicle-part:hull_hull:gear';
const gearCompiles = (): typeof calls.compiled => calls.compiled.filter((c) => c.root === GEAR_SET);

/** A sim with two parked tanks of one type, the mesh loaded, nothing drawn yet. */
async function boot(opts: { quality?: RenderQuality; before?: (r: ThreeRenderer) => void; carrier?: boolean; hostile?: boolean } = {}) {
  calls.compiled.length = 0;
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 4 });
  const tank = sim.addUnitType(TANK);
  const a = sim.spawn(tank, 0, fx.from(6.5), fx.from(6.5));
  const b = sim.spawn(tank, 0, fx.from(12.5), fx.from(6.5));
  if (opts.carrier) sim.spawn(sim.addUnitType(CARRIER), 0, fx.from(9.5), fx.from(12.5));
  if (opts.hostile) sim.spawn(tank, 1, fx.from(9.5), fx.from(8.5));
  const r = new ThreeRenderer(sim, makeOpts(opts.quality ?? QUALITY_PRESETS.high));
  await r.loadVehicleMesh('mbt_lavi', 'mbt_lavi.glb');
  if (opts.carrier) await r.loadVehicleMesh('apc_eitan', 'apc_eitan.glb');
  opts.before?.(r);
  r.snapshot();
  r.snapshot();
  return { r, p: r as unknown as Priv, a, b };
}

afterEach(() => {
  delete (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm;
  fixture.gear = true;
});

describe("a vehicle type's running-gear programs are warmed at its first clone (GH-3100)", () => {
  it('the first frame compiles the gear set of the parked hull: colour from the view camera, then depth from a camera of the warmer', async () => {
    const { r, p } = await boot();
    expect(gearCompiles()).toEqual([]);
    r.frame(1, 16);
    expect(p.vehicleMeshEntities.size).toBe(2);
    // Two compiles: the colour program, then (the hull casts a shadow) the depth program, from the warmer's own sun-like camera.
    expect(gearCompiles().map((c) => c.camera)).toEqual([expect.any(String), 'OrthographicCamera']);
    expect(gearCompiles()[0].cameraId).toBe(p.viewCamera.uuid);
    expect(gearCompiles()[1].cameraId).not.toBe(p.viewCamera.uuid);
    // Against the game's own scene both times: its lights are part of a program's key, so another scene compiles another program.
    expect(gearCompiles().map((c) => c.scene === p.scene)).toEqual([true, true]);
    r.dispose();
  });

  it('and the set it compiled is empty and hidden, then and on every parked frame after: no hull draws through it', async () => {
    const { r, p } = await boot();
    r.frame(1, 16);
    expect(gearCompiles().map((c) => [c.visible, c.count])).toEqual([[false, 0], [false, 0]]);
    r.frame(1, 16);
    r.frame(1, 16);
    const sets = p.vehicleInstances.meshes().filter((m) => m.name === GEAR_SET);
    expect(sets).toHaveLength(1);
    expect([sets[0].visible, sets[0].count]).toEqual([false, 0]);
    expect(p.vehicleInstances.gearInstances).toBe(0);
    r.dispose();
  });

  it('once per type: the second hull and the later frames compile it no more', async () => {
    const { r } = await boot();
    r.frame(1, 16);
    const after = gearCompiles().length;
    expect(after).toBe(2);
    r.frame(1, 16);
    r.frame(1, 16);
    expect(gearCompiles()).toHaveLength(after);
    r.dispose();
  });

  it('each type is warmed: a second type on the field has its own gear set compiled', async () => {
    const { r, p } = await boot({ carrier: true });
    r.frame(1, 16);
    expect(p.vehicleMeshEntities.size).toBe(3);
    expect(gearCompiles()).toHaveLength(4);
    expect(p.vehicleInstances.meshes().filter((m) => m.name === GEAR_SET)).toHaveLength(2);
    r.dispose();
  });

  it('the hull that then moves draws through the set that was warmed: no second set appears', async () => {
    const { r, p, a } = await boot();
    r.frame(1, 16);
    const warmed = p.vehicleInstances.meshes().filter((m) => m.name === GEAR_SET);
    expect(warmed).toHaveLength(1);
    p.runningGear.moved[a] = 1;
    r.frame(1, 16);
    const after = p.vehicleInstances.meshes().filter((m) => m.name.endsWith(':gear'));
    expect(after).toEqual(warmed);
    expect([warmed[0].visible, warmed[0].count]).toEqual([true, 1]);
    expect(p.vehicleInstances.gearInstances).toBe(1);
    r.dispose();
  });

  it('the gear set is cut from the material as the hull finally draws it: it carries the outline stencil stamp', async () => {
    // `attachMeshSilhouette` stamps a body material into the silhouette stencil, and the gear set's material is a CLONE: cut before
    // the stamp, a moving hull would stop masking its own outline and every other unit's.
    const { r, p } = await boot();
    r.frame(1, 16);
    const sets = p.vehicleInstances.meshes().filter((m) => m.name === GEAR_SET);
    expect(sets).toHaveLength(1);
    const m = sets[0].material as THREE.Material;
    expect([m.stencilWrite, m.stencilZPass, m.stencilZFail]).toEqual([true, THREE.ReplaceStencilOp, THREE.ReplaceStencilOp]);
    r.dispose();
  });

  it('a hostile hull of the type has its own gear set made at its clone, stamped too, and nothing more is compiled for it', async () => {
    const { r, p } = await boot({ hostile: true });
    r.frame(1, 16);
    expect(p.vehicleMeshEntities.size).toBe(3);
    const sets = p.vehicleInstances.meshes().filter((m) => m.name === GEAR_SET);
    expect(sets).toHaveLength(2); // the own side's variant and the hostile's: two materials, so two sets
    for (const s of sets) expect([(s.material as THREE.Material).stencilWrite, s.visible, s.count]).toEqual([true, false, 0]);
    expect(gearCompiles()).toHaveLength(2); // once for the type: the variants share the program
    r.dispose();
  });

  it('on every preset: low compiles it too', async () => {
    const { r } = await boot({ quality: QUALITY_PRESETS.low });
    r.frame(1, 16);
    expect(gearCompiles().length).toBeGreaterThanOrEqual(1);
    r.dispose();
  });

  it('a type with no running gear makes no gear set and compiles none', async () => {
    fixture.gear = false;
    const { r, p } = await boot();
    r.frame(1, 16);
    expect(p.vehicleMeshEntities.size).toBe(2);
    expect(gearCompiles()).toEqual([]);
    expect(p.vehicleInstances.meshes().filter((m) => m.name.endsWith(':gear'))).toEqual([]);
    r.dispose();
  });

  it('`__rlProgramWarm = false` (the A/B arm) warms nothing and makes no set', async () => {
    (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm = false;
    const { r, p } = await boot();
    r.frame(1, 16);
    expect(gearCompiles()).toEqual([]);
    expect(p.vehicleInstances.meshes().filter((m) => m.name.endsWith(':gear'))).toEqual([]);
    r.dispose();
  });

  it('with the instanced draw switched off there is no gear set to warm', async () => {
    const { r, p } = await boot({ before: (x) => x.debugVehicleInstancing(false) });
    r.frame(1, 16);
    expect(gearCompiles()).toEqual([]);
    expect(p.vehicleInstances.meshes().filter((m) => m.name.endsWith(':gear'))).toEqual([]);
    r.dispose();
  });
});
