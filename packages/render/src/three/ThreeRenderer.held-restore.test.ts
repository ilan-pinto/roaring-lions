// GH-2177 (the steward's B1): when a lost graphics context comes back, the held rigged teams (their arrays went at the
// first upload) are taken out of the draw and loaded again from their files, by the renderer itself. Only the GLB fetch is
// replaced, as in `ThreeRenderer.seat-kit-infantry.test.ts`; the renderer, the listener and `loadMeshUnit` are real.
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { Sim, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import { instantiateVehicleMesh, type VehicleMeshEntity, type VehicleMeshTemplate } from './units/mesh-vehicle';
import { isHeldGeometry } from './units/mesh-geometry-hold';

const dom = vi.hoisted(() => {
  const listeners = new Map<string, Set<() => void>>();
  return {
    listeners,
    element: {
      addEventListener: (t: string, f: () => void): void => { (listeners.get(t) ?? listeners.set(t, new Set()).get(t) as Set<() => void>).add(f); },
      removeEventListener: (t: string, f: () => void): void => { listeners.get(t)?.delete(f); },
    },
    fire: (t: string): void => { for (const f of [...(listeners.get(t) ?? [])]) f(); },
  };
});

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = dom.element;
    setClearColor(): void {}
    render(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const GLB = readFileSync(new URL('../../../../art/meshes/inf_squad.glb', import.meta.url));

const stub = vi.hoisted(() => ({ made: [] as MeshUnitTemplate[], colds: [] as boolean[], vehicles: [] as unknown[], vehicleColds: [] as boolean[], glb: '' }));

vi.mock('./units/mesh-unit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-unit')>();
  return {
    ...actual,
    loadMeshUnitTemplate: async (
      url: string,
      faction: Parameters<typeof actual.buildMeshUnitTemplate>[1],
      allowTextured = false,
      cold?: boolean,
      tiers?: Readonly<Record<string, number>>
    ) => {
      stub.colds.push(cold === true);
      const { parseGlbHeadless: parse } = await import('./units/headless-gltf');
      const t = actual.buildMeshUnitTemplate(await parse(GLB), faction, url, allowTextured, tiers);
      stub.made.push(t);
      return t;
    },
  };
});

// GH-2177 part 2: a rigid vehicle's template, from its real GLB, parsed headlessly; the renderer, `loadVehicleMesh`, the hold
// and the reload are the shipped ones.
vi.mock('./units/mesh-vehicle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-vehicle')>();
  return {
    ...actual,
    loadVehicleMeshTemplate: async (
      _url: string,
      id: string,
      allowTextured = false,
      tiers?: Readonly<Record<string, number>>,
      cold = false,
      surfaces?: Parameters<typeof actual.buildVehicleMeshTemplate>[4]
    ) => {
      stub.vehicleColds.push(cold);
      const { parseGlbHeadless: parse } = await import('./units/headless-gltf');
      const { readFileSync: read } = await import('node:fs');
      const t = actual.buildVehicleMeshTemplate(await parse(read(new URL(`../../../../art/meshes/vehicles/${id}.glb`, import.meta.url))), id, allowTextured, tiers, surfaces);
      stub.vehicles.push(t);
      return t;
    },
  };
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

const TECHNICAL: UnitTypeJson = {
  id: 'technical',
  role: 'technical',
  hull: { hp: 120, armor: { front: 2, side: 2, rear: 2 } },
  mobility: { speed_tiles_s: 6 },
  sensors: { optics: 1, sight_tiles: 9, signature: 0.7 },
};

const SQUAD: UnitTypeJson = {
  id: 'inf_squad',
  role: 'rifle',
  hull: { hp: 100, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 1.5 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.5 },
};

interface Privates {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  vehicleMeshTemplates: Map<string, VehicleMeshTemplate>;
  vehicleMeshEntities: Map<number, VehicleMeshEntity>;
  vehicleMeshBounds: Map<string, THREE.Vector3>;
  vehicleLoads: Map<string, unknown>;
  coldUnitTypes: Set<string>;
  scene: THREE.Scene;
}

function rig(): { renderer: ThreeRenderer; priv: Privates } {
  const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 4 });
  sim.addUnitType(SQUAD);
  sim.addUnitType(TECHNICAL);
  const renderer = new ThreeRenderer(sim, makeOpts());
  return { renderer, priv: renderer as unknown as Privates };
}

const bodiesOf = (root: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
};

/** Lets the reload's awaited GLB parse finish. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 40 && stub.made.length < 2; i++) await new Promise((r) => setTimeout(r, 25));
  await new Promise((r) => setTimeout(r, 25));
};

beforeEach(() => {
  stub.made = [];
  stub.colds = [];
  stub.vehicles = [];
  stub.vehicleColds = [];
  dom.listeners.clear();
});

describe('a lost graphics context that comes back: the held teams are loaded again', () => {
  it('takes the figures out of the draw, drops the old templates and entities, and loads the team from its file again', async () => {
    // Red without the `meshUnitLoads.set` (nothing to reload), without the `loadMeshUnit` call in `reloadHeldMeshUnits`, and
    // without the listener in `makeGlRenderer`.
    const { renderer, priv } = rig();
    await renderer.loadMeshUnit('inf_squad', 'inf_squad.glb', 'kdf');
    const first = priv.meshUnitTemplates.get('inf_squad');
    expect(first).toHaveLength(1);
    const entity = instantiateMeshUnit((first as readonly MeshUnitTemplate[])[0], 'inf_squad');
    priv.meshUnitEntities.set(1, entity);
    priv.scene.add(entity.root);
    const bodies = bodiesOf(entity.root);
    expect(bodies.length).toBeGreaterThan(0); // a team is one merged mesh a draw state (GH-2066), not its old parts
    expect(bodies.every((m) => m.geometry.attributes.position !== undefined)).toBe(true);

    dom.fire('webglcontextlost');
    dom.fire('webglcontextrestored');

    // At once: no mesh of the old figure is left that three would upload from a missing array.
    expect(bodies.every((m) => m.geometry.attributes.position === undefined)).toBe(true);
    expect(priv.meshUnitEntities.has(1)).toBe(false);
    expect(priv.scene.children.includes(entity.root)).toBe(false);
    expect(priv.meshUnitTemplates.has('inf_squad')).toBe(false);

    await settle();
    expect(stub.made).toHaveLength(2);
    const second = priv.meshUnitTemplates.get('inf_squad');
    expect(second).toHaveLength(1);
    expect((second as readonly MeshUnitTemplate[])[0]).toBe(stub.made[1]);
    expect((second as readonly MeshUnitTemplate[])[0]).not.toBe((first as readonly MeshUnitTemplate[])[0]);
    // The new template is held again: its bodies have their geometry.
    expect(bodiesOf((second as readonly MeshUnitTemplate[])[0].root).every((m) => m.geometry.attributes.position !== undefined)).toBe(true);
    renderer.dispose();
  }, 60_000);

  it('dispose() takes the listener off: a restore afterwards loads nothing', async () => {
    const { renderer } = rig();
    await renderer.loadMeshUnit('inf_squad', 'inf_squad.glb', 'kdf');
    expect(stub.made).toHaveLength(1);
    // Two listeners are ours: the terrain's re-cut and the held teams' reload.
    expect(dom.listeners.get('webglcontextrestored')?.size).toBe(2);
    renderer.dispose();
    expect(dom.listeners.get('webglcontextrestored')?.size).toBe(0);
    dom.fire('webglcontextrestored');
    await new Promise((r) => setTimeout(r, 100));
    expect(stub.made).toHaveLength(1);
  }, 60_000);
});

/** Lets a reload's awaited vehicle GLB parse finish: `n` templates made in all. */
const settleVehicles = async (n: number): Promise<void> => {
  for (let i = 0; i < 80 && stub.vehicles.length < n; i++) await new Promise((r) => setTimeout(r, 25));
  await new Promise((r) => setTimeout(r, 25));
};

describe('a lost graphics context that comes back: the held vehicles are loaded again (GH-2177 part 2)', () => {
  it('takes the hulls out of the draw, drops the old templates, entities and bounds, and loads the type from its file again, held', async () => {
    // Red without `vehicleLoads.set` (nothing to reload), without `unloadVehicleType` (the old template would stay filed and
    // be drawn from arrays that are gone), and without `holdVehicleTemplateOnGpu` in `loadVehicleMesh` (the new template
    // would not be held).
    const { renderer, priv } = rig();
    await renderer.loadVehicleMesh('technical', 'technical.glb');
    const first = priv.vehicleMeshTemplates.get('technical') as VehicleMeshTemplate;
    expect(first).toBeDefined();
    expect(first.geometries.some((g) => isHeldGeometry(g))).toBe(true);
    const entity = instantiateVehicleMesh(first, 'technical');
    priv.vehicleMeshEntities.set(1, entity);
    priv.scene.add(entity.root);
    const hull: THREE.Mesh[] = [];
    entity.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && isHeldGeometry((o as THREE.Mesh).geometry)) hull.push(o as THREE.Mesh);
    });
    expect(hull.length).toBeGreaterThan(2);

    dom.fire('webglcontextlost');
    dom.fire('webglcontextrestored');

    expect(hull.every((m) => m.geometry.attributes.position === undefined)).toBe(true);
    expect(priv.vehicleMeshEntities.has(1)).toBe(false);
    expect(priv.scene.children.includes(entity.root)).toBe(false);
    expect(priv.vehicleMeshTemplates.has('technical')).toBe(false);
    expect(priv.vehicleMeshBounds.has('technical')).toBe(false);

    await settleVehicles(2);
    expect(stub.vehicles).toHaveLength(2);
    const second = priv.vehicleMeshTemplates.get('technical') as VehicleMeshTemplate;
    expect(second).toBe(stub.vehicles[1]);
    expect(second).not.toBe(first);
    expect(second.geometries.some((g) => isHeldGeometry(g))).toBe(true);
    expect(priv.vehicleMeshBounds.has('technical')).toBe(true);
    renderer.dispose();
  }, 60_000);
});

describe('a held type reloads cold only while it is still cold (the steward\'s note on `meshUnitLoads`)', () => {
  it('a rigged team first loaded cold and warmed since reloads warm; one still cold reloads cold', async () => {
    // Red if the reload passes the options as first filed: the warmed team would decode its textures again, and a team
    // first loaded warm that is cold now (never in play, but the flag is the type's, not the call's) would load warm.
    const { renderer, priv } = rig();
    await renderer.loadMeshUnit('inf_squad', 'inf_squad.glb', 'kdf', { cold: true });
    expect(stub.colds).toEqual([true]);
    expect(priv.coldUnitTypes.has('inf_squad')).toBe(false);
    dom.fire('webglcontextrestored');
    await settle();
    expect(stub.colds).toEqual([true, false]);

    priv.coldUnitTypes.add('inf_squad');
    dom.fire('webglcontextrestored');
    for (let i = 0; i < 80 && stub.colds.length < 3; i++) await new Promise((r) => setTimeout(r, 25));
    expect(stub.colds).toEqual([true, false, true]);
    renderer.dispose();
  }, 60_000);

  it('a vehicle first loaded cold and warmed since reloads warm; one still cold reloads cold', async () => {
    const { renderer, priv } = rig();
    await renderer.loadVehicleMesh('technical', 'technical.glb', { cold: true });
    expect(stub.vehicleColds).toEqual([true]);
    expect(priv.coldUnitTypes.has('technical')).toBe(false);
    dom.fire('webglcontextrestored');
    await settleVehicles(2);
    expect(stub.vehicleColds).toEqual([true, false]);

    priv.coldUnitTypes.add('technical');
    dom.fire('webglcontextrestored');
    await settleVehicles(3);
    expect(stub.vehicleColds).toEqual([true, false, true]);
    renderer.dispose();
  }, 60_000);
});
