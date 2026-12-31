/**
 * GH-3424: on a large map the first full zoom-out uploaded the pictures of every unit that had stood out of view since boot, inside
 * that one frame. The first frame now uploads the pictures of each unit type on the field, both sides, and each warmed program gets
 * its first use once it has linked. A REAL `ThreeRenderer` over a stubbed `WebGLRenderer` that records `initTexture`, with the real
 * template builders fed fixture GLBs; each file's template is given one picture named after it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { QUALITY_PRESETS } from '../quality';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import type { MeshFaction } from './units/mesh-role';
import { parseRigidFixture } from './units/rigid-mesh-fixture';
import { parseFixture } from './units/mesh-fixture';
import { markColdTexture } from './units/gltf-loader';

const gl = vi.hoisted(() => ({
  uploaded: [] as string[],
  programs: [] as { id: number; ready: boolean; used: number; isReady(): boolean; getUniforms(): void; getAttributes(): void }[],
  /** Files whose picture is still encoded. */
  cold: new Set<string>(),
}));

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    shadowMap = { enabled: false, type: actual.PCFShadowMap };
    info = { reset(): void {}, render: { calls: 0, triangles: 0 }, autoReset: true, programs: gl.programs };
    setClearColor(): void {}
    render(): void {}
    initTexture(t: { name: string }): void {
      gl.uploaded.push(t.name);
    }
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

/** One picture on every standard material under `root`, named `url`. */
function picture(root: THREE.Object3D, url: string): void {
  const map = new THREE.Texture();
  map.name = url;
  if (gl.cold.has(url)) markColdTexture(map, new Blob([url]));
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (m?.isMeshStandardMaterial) m.map = map;
  });
}

vi.mock('./units/mesh-vehicle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-vehicle')>();
  return {
    ...actual,
    loadVehicleMeshTemplate: async (url: string) => {
      const fixture = await parseRigidFixture({ parts: [{ nodeName: 'hull_hull', extrasRole: 'hull' }], clipNames: ['idle', 'wreck'], deathRoot: { parts: ['hull_hull'] } });
      const built = actual.buildVehicleMeshTemplate(fixture, 'mbt_lavi');
      picture(built.root, url);
      return built;
    },
  };
});
vi.mock('./units/mesh-unit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-unit')>();
  return {
    ...actual,
    loadMeshUnitTemplate: async (url: string, faction: MeshFaction, textured: boolean, _cold: boolean, tiers: undefined, kitOn: boolean, surfaces: never) => {
      const built = actual.buildMeshUnitTemplate(await parseFixture({ roleName: 'uniform', clipName: 'idle' }), faction, url, textured, tiers, kitOn, surfaces);
      picture(built.root, url);
      return built;
    },
  };
});

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
};

const OPTS: RendererOptions = {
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
  quality: QUALITY_PRESETS.low,
  environmentLight: false,
};

const vehicle = (id: string): UnitTypeJson => ({
  id,
  role: 'tank',
  hull: { hp: 1800, armor: { front: 700, side: 300, rear: 120 } },
  mobility: { speed_tiles_s: 6, wheeled: false },
  sensors: { optics: 3, sight_tiles: 14, signature: 1 },
});
const squad = (id: string): UnitTypeJson => ({
  id,
  role: 'infantry',
  hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } },
  mobility: { speed_tiles_s: 0.5 },
  sensors: { optics: 1, sight_tiles: 6, signature: 0.6 },
});

/**
 * A KDF tank and a KDF squad, an enemy tank and an enemy squad, a type that is loaded but has nobody on the field, and a type whose
 * only unit is dead.
 */
async function boot() {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const types = {
    kdfTank: sim.addUnitType(vehicle('kdf_tank')),
    kdfSquad: sim.addUnitType(squad('kdf_squad')),
    enemyTank: sim.addUnitType(vehicle('enemy_tank')),
    enemySquad: sim.addUnitType(squad('enemy_squad')),
    lost: sim.addUnitType(vehicle('lost_tank')),
  };
  sim.addUnitType(vehicle('absent_tank'));
  sim.spawn(types.kdfTank, 0, fx.from(3.5), fx.from(3.5));
  sim.spawn(types.kdfSquad, 0, fx.from(5.5), fx.from(3.5));
  sim.spawn(types.enemyTank, 1, fx.from(20.5), fx.from(20.5));
  sim.spawn(types.enemySquad, 1, fx.from(18.5), fx.from(20.5));
  const dead = sim.spawn(types.lost, 0, fx.from(9.5), fx.from(9.5));
  sim.debugKill(dead);
  const r = new ThreeRenderer(sim, OPTS);
  for (const id of ['kdf_tank', 'enemy_tank', 'lost_tank', 'absent_tank']) await r.loadVehicleMesh(id, `${id}.glb`);
  for (const id of ['kdf_squad', 'enemy_squad']) await r.loadMeshUnit(id, [`${id}.glb`], 'kdf');
  r.snapshot();
  r.snapshot();
  return { sim, r };
}

const program = (ready: boolean) => {
  const p = {
    id: gl.programs.length,
    ready,
    used: 0,
    isReady: (): boolean => p.ready,
    getUniforms: (): void => {
      p.used++;
    },
    getAttributes: (): void => {},
  };
  return p;
};

afterEach(() => {
  gl.uploaded.length = 0;
  gl.programs.length = 0;
  gl.cold.clear();
  delete (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm;
});

describe('the pictures of every unit type on the field are uploaded by the first frame (GH-3424)', () => {
  it.each(['kdf_tank', 'kdf_squad', 'enemy_tank', 'enemy_squad'])('%s', async (id) => {
    const { r } = await boot();
    expect(gl.uploaded).toEqual([]);
    r.frame(1, 16);
    expect(gl.uploaded).toContain(`${id}.glb`);
    r.dispose();
  });

  it('and no others: not a type with nobody on the field, not one whose only unit is dead', async () => {
    const { r } = await boot();
    r.frame(1, 16);
    expect([...gl.uploaded].sort()).toEqual(['enemy_squad.glb', 'enemy_tank.glb', 'kdf_squad.glb', 'kdf_tank.glb']);
    r.dispose();
  });

  it('once: later frames upload nothing', async () => {
    const { r } = await boot();
    r.frame(1, 16);
    const after = gl.uploaded.length;
    r.frame(1, 16);
    r.frame(1, 16);
    expect(gl.uploaded).toHaveLength(after);
    r.dispose();
  });

  it('a picture still encoded is left alone', async () => {
    gl.cold.add('enemy_tank.glb');
    const { r } = await boot();
    r.frame(1, 16);
    expect(gl.uploaded).not.toContain('enemy_tank.glb');
    expect(gl.uploaded).toContain('kdf_tank.glb');
    r.dispose();
  });

  it('a frame with no unit yet does not spend the one look', async () => {
    const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 2 });
    const type = sim.addUnitType(vehicle('kdf_tank'));
    const r = new ThreeRenderer(sim, OPTS);
    await r.loadVehicleMesh('kdf_tank', 'kdf_tank.glb');
    r.frame(1, 16);
    sim.spawn(type, 0, fx.from(3.5), fx.from(3.5));
    r.snapshot();
    r.snapshot();
    r.frame(1, 16);
    expect(gl.uploaded).toEqual(['kdf_tank.glb']);
    r.dispose();
  });

  it('`__rlProgramWarm = false` (the A/B arm) uploads and first-uses nothing', async () => {
    (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm = false;
    const { r } = await boot();
    const p = program(true);
    gl.programs.push(p);
    r.frame(1, 16);
    r.frame(1, 16);
    expect(gl.uploaded).toEqual([]);
    expect(p.used).toBe(0);
    r.dispose();
  });
});

describe('a warmed program gets its first use once it has linked (GH-3424)', () => {
  it('not while the link is still running, then once', async () => {
    const { r } = await boot();
    const p = program(false);
    gl.programs.push(p);
    r.frame(1, 16);
    r.frame(1, 16);
    expect(p.used).toBe(0);
    p.ready = true;
    r.frame(1, 16);
    r.frame(1, 16);
    expect(p.used).toBe(1);
    r.dispose();
  });
});
