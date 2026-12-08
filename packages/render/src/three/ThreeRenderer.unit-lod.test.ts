/**
 * GH-2068: the WIRING half of the vehicle LOD (`units/unit-lod.ts` pins the rules, `units/vehicle-instances.test.ts` the per-set
 * decision). A real `Sim`, a vehicle whose fixture GLB carries two parts under 4 px at every zoom the LOD covers, and `updateVehicleMeshes`
 * driven through the zoom band. Harness copied from `ThreeRenderer.gait.test.ts`: `.init()`-free, `WebGLRenderer`-stubbed, templates
 * installed directly. Since GH-2099 a vehicle's rigid parts draw through instanced sets: the readback is `debugVehicleInstanceStats`.
 */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { buildVehicleMeshTemplate, type VehicleMeshTemplate, type VehicleMeshEntity } from './units/mesh-vehicle';
import { parseRigidFixture } from './units/rigid-mesh-fixture';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    render(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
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


const DOZER: UnitTypeJson = {
  id: 'dozer_d9',
  role: 'engineer',
  abilities: ['demolish'],
  demolition_time_s: 4,
  hull: { hp: 900, armor: { front: 40, side: 30, rear: 20 } },
  mobility: { speed_tiles_s: 4 },
  sensors: { optics: 2, sight_tiles: 14, signature: 0.9 },
};

interface Priv {
  vehicleMeshTemplates: Map<string, VehicleMeshTemplate>;
  vehicleMeshEntities: Map<number, VehicleMeshEntity>;
  stepUnitLod(zoom: number): void;
  updateVehicleMeshes(alpha: number, dtMs: number): void;
}

const FRAME_MS = 1000 / 60;

/** `count` dozers on a map, each part of the fixture one 0.2-unit triangle: about 2 px at zoom 1, under the 4 px edge at every zoom the LOD covers. */
async function setUp(count = 1) {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const idx = sim.addUnitType(DOZER);
  const ids: number[] = [];
  for (let k = 0; k < count; k++) ids.push(sim.spawn(idx, 0, fx.from(9.5), fx.from(11.5 + k * 3)));
  const renderer = new ThreeRenderer(sim, makeOpts());
  const priv = renderer as unknown as Priv;
  const gltf = await parseRigidFixture({ parts: [{ nodeName: 'hull_hull', extrasRole: 'hull' }, { nodeName: 'turret_metal', extrasRole: 'hull' }] });
  priv.vehicleMeshTemplates.set(DOZER.id, buildVehicleMeshTemplate(gltf, DOZER.id));
  renderer.snapshot();
  renderer.snapshot();
  return { renderer, priv, sim, ids };
}

/** One frame at `zoom`, the order `frame()` runs them in. */
function frameAt(priv: Priv, zoom: number): void {
  priv.stepUnitLod(zoom);
  priv.updateVehicleMeshes(1, FRAME_MS);
}

const liveParts = (root: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  const walk = (o: THREE.Object3D): void => {
    if (o.name === 'death_root') return;
    const m = o as THREE.Mesh;
    if (m.isMesh === true && (m.userData as { rl_role?: string }).rl_role !== undefined) out.push(m);
    for (const c of o.children) walk(c);
  };
  walk(root);
  return out;
};

describe('the vehicle LOD, decided per instanced set (GH-2068 on GH-2099)', () => {
  it('at zoom 1 the parts draw (as instances); below 0.7 they leave their sets; above 0.75 they come back', async () => {
    const { renderer, priv } = await setUp();
    frameAt(priv, 1);
    expect(renderer.debugVehicleInstanceStats().instances).toBe(2);
    expect(renderer.debugUnitLodState()).toEqual({ on: false, hiddenMeshes: 0 });

    frameAt(priv, 0.5);
    expect(renderer.debugVehicleInstanceStats().instances).toBe(0);
    expect(renderer.debugUnitLodState()).toEqual({ on: true, hiddenMeshes: 2 });

    frameAt(priv, 0.72); // held by the hysteresis
    expect(renderer.debugVehicleInstanceStats().instances).toBe(0);
    frameAt(priv, 0.75);
    expect(renderer.debugVehicleInstanceStats().instances).toBe(2);
    expect(renderer.debugUnitLodState()).toEqual({ on: false, hiddenMeshes: 0 });
  });

  it('does not depend on when a hull spawned: one that was drawn as an instance BEFORE the LOD turned on leaves its set like one spawned after', async () => {
    const { renderer, priv, sim } = await setUp(1);
    frameAt(priv, 1); // the first hull is instanced at full art
    expect(renderer.debugVehicleInstanceStats().instances).toBe(2);
    sim.spawn(0, 0, fx.from(12.5), fx.from(11.5)); // a second hull, spawned later
    renderer.snapshot();
    renderer.snapshot();
    frameAt(priv, 0.5);
    expect(priv.vehicleMeshEntities.size).toBe(2);
    expect(renderer.debugVehicleInstanceStats().instances).toBe(0); // before the rework the early hull's parts, already visible=false, kept drawing
    expect(renderer.debugUnitLodState().hiddenMeshes).toBe(4);
  });

  it('debugUnitLod(false) holds full art at every zoom, and switching it back on re-hides', async () => {
    const { renderer, priv } = await setUp();
    renderer.debugUnitLod(false);
    frameAt(priv, 0.4);
    frameAt(priv, 0.4);
    expect(renderer.debugVehicleInstanceStats().instances).toBe(2);
    expect(renderer.debugUnitLodState().on).toBe(false);
    renderer.debugUnitLod(true);
    frameAt(priv, 0.4);
    expect(renderer.debugVehicleInstanceStats().instances).toBe(0);
  });

  it('hides a part the clone draws too (instancing off), and shows it again above the band', async () => {
    const { renderer, priv, ids } = await setUp();
    renderer.debugVehicleInstancing(false);
    frameAt(priv, 1);
    const root = priv.vehicleMeshEntities.get(ids[0])?.root;
    if (!root) throw new Error('no vehicle entity');
    expect(liveParts(root).length).toBe(2);
    expect(liveParts(root).every((m) => m.visible)).toBe(true);
    frameAt(priv, 0.5);
    expect(liveParts(root).every((m) => !m.visible)).toBe(true);
    frameAt(priv, 0.8);
    expect(liveParts(root).every((m) => m.visible)).toBe(true);
  });

  it('a hull that dies while zoomed out leaves with its parts visible (the no-wreck path: this fixture has no wreck clip)', async () => {
    const { renderer, priv, sim, ids } = await setUp();
    frameAt(priv, 0.5);
    const root = priv.vehicleMeshEntities.get(ids[0])?.root;
    if (!root) throw new Error('no vehicle entity');
    sim.debugKill(ids[0]);
    renderer.snapshot();
    priv.updateVehicleMeshes(1, FRAME_MS);
    expect(priv.vehicleMeshEntities.has(ids[0])).toBe(false);
    expect(liveParts(root).every((m) => m.visible)).toBe(true);
  });
});

describe('the frame order (GH-2068)', () => {
  it('frame() steps the LOD once, before the vehicle loop', async () => {
    const { renderer, priv } = await setUp();
    const order: string[] = [];
    const p = priv as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const name of ['stepUnitLod', 'updateVehicleMeshes']) {
      const real = p[name].bind(priv);
      p[name] = (...a: unknown[]) => { order.push(name); return real(...a); };
    }
    renderer.frame(1, FRAME_MS);
    expect(order.filter((n) => n === 'stepUnitLod').length).toBe(1);
    expect(order.indexOf('stepUnitLod')).toBeLessThan(order.indexOf('updateVehicleMeshes'));
  });
});
