// GH-2190 (the lead's ruling: option B with C as the fallback): a building type's wreck template loads at the FIRST HIT on the
// type, not at level load. A building killed from untouched before its template lands keeps its STANDING clone under the
// collapse cloud until it does, as a cold wreck does (GH-469): never a procedural wreck, never a hole. The renderer,
// `deferBuildingWreckMeshes`, `loadBuildingWreckMesh` and `updateBuildingMeshes` are the shipped ones; only the GLB parse is
// replaced, by a one-mesh template whose arrival the test releases by hand.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { MESH_SCALE } from './units/mesh-anim';
import type { BuildingMeshTemplate } from './units/mesh-building';
import { isColdTexture, markColdTexture } from './units/gltf-loader';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

/** Each wreck parse waits on a gate the test opens; `fail` makes the next parse throw instead. */
const stub = vi.hoisted(() => ({ parses: [] as string[], gates: [] as (() => void)[], fail: false, cold: false, maps: [] as unknown[] }));

vi.mock('./units/mesh-building', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-building')>();
  return {
    ...actual,
    loadBuildingMeshTemplate: async (url: string): Promise<BuildingMeshTemplate> => {
      stub.parses.push(url);
      const fail = stub.fail;
      await new Promise<void>((res) => stub.gates.push(res));
      if (fail) throw new Error(`${url} is gone`);
      const root = new THREE.Group();
      root.scale.setScalar(MESH_SCALE);
      const material = new THREE.MeshStandardMaterial();
      if (stub.cold) {
        // What `coldGltfLoader` leaves: a texture still encoded, decoded at the type's first use (GH-469).
        material.map = new THREE.Texture();
        markColdTexture(material.map, new Blob(['png']));
        stub.maps.push(material.map);
      }
      root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material));
      return { root, materials: [], geometries: [] };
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

interface Priv {
  buildingMeshIdleTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshWreckTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshIdleEntities: Map<number, THREE.Object3D>;
  buildingMeshWreckEntities: Map<number, THREE.Object3D>;
  coldWreckTypes: Set<string>;
  imageDecoder: ((b: Blob) => Promise<ImageBitmap>) | undefined;
  requestWreck(typeId: string): void;
  structureInstances: { hasIdle(s: number): boolean; hasWreck(s: number): boolean };
  updateBuildingMeshes(): void;
  refreshBuildingDamage(s: number): void;
  stepCollapseShrouds(dtMs: number): void;
  beginCollapseShroud(structure: number, cx: number, cy: number): void;
}

/** What draws for structure `s`: its standing building and its wreck, as a clone or as an instance (`hall` draws instanced). */
const standing = (p: Priv, s: number): boolean => p.buildingMeshIdleEntities.has(s) || p.structureInstances.hasIdle(s);
const wrecked = (p: Priv, s: number): boolean => p.buildingMeshWreckEntities.has(s) || p.structureInstances.hasWreck(s);

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
/** Lets every parse waiting at its gate finish. */
const land = async (): Promise<void> => {
  await flush();
  for (const open of stub.gates.splice(0)) open();
  await flush();
};

/** Two types on one map, `shanty` and `hall`, one building each, standing as a clone or an instance; the wrecks deferred to the hit. */
function world() {
  const sim = new Sim({ seed: 1, width: 8, height: 8, capacity: 1 });
  const shanty = sim.addStructureType({ id: 'shanty', hp_per_tile: 50, height_px: 11, color: 'dust.1' });
  const hall = sim.addStructureType({ id: 'hall', hp_per_tile: 50, height_px: 11, color: 'dust.1' });
  const a = sim.addStructure(shanty, [0]);
  const b = sim.addStructure(hall, [5 * 8 + 5]);
  const r = new ThreeRenderer(sim, makeOpts());
  const p = r as unknown as Priv;
  for (const id of ['shanty', 'hall']) p.buildingMeshIdleTemplates.set(id, { root: new THREE.Group(), materials: [], geometries: [] });
  const asked: string[] = [];
  r.deferBuildingWreckMeshes(['shanty', 'hall'], (id) => {
    asked.push(id);
    return r.loadBuildingWreckMesh(id, `${id}_wreck.glb`);
  });
  p.updateBuildingMeshes();
  return { sim, r, p, a, b, asked };
}

beforeEach(() => {
  stub.parses = [];
  stub.gates = [];
  stub.fail = false;
  stub.cold = false;
  stub.maps = [];
});
afterEach(() => vi.restoreAllMocks());

describe('a building wreck loads at the first hit on its type (GH-2190)', () => {
  it('loads nothing at level load, and a type nobody hits never loads its wreck', async () => {
    // Red with the eager load back (every type's wreck started when the loader is handed over).
    const { r, asked } = world();
    await flush();
    expect(asked).toEqual([]);
    expect(stub.parses).toEqual([]);
    r.dispose();
  });

  it('the first hit on a type starts that type\'s load, once, and no other', async () => {
    // Red when `refreshBuildingDamage` does not call `requestWreck`, and when a second hit starts a second load.
    const { sim, r, p, a, asked } = world();
    sim.structures.hp[a] = sim.structures.maxHp[a] - 1;
    p.refreshBuildingDamage(a);
    sim.structures.hp[a] = sim.structures.maxHp[a] - 2;
    p.refreshBuildingDamage(a);
    await flush();
    expect(asked).toEqual(['shanty']);
    expect(stub.parses).toEqual(['shanty_wreck.glb']);
    await land();
    expect(p.buildingMeshWreckTemplates.has('shanty')).toBe(true);
    expect(p.buildingMeshWreckTemplates.has('hall')).toBe(false);
    r.dispose();
  });

  it('a building killed from untouched keeps its standing clone until the wreck lands, then swaps to the mesh wreck', async () => {
    // Red without the `wreckAwaited` hold (the standing clone goes at once and nothing stands in its place) and when the death
    // does not start the load (the hold never ends).
    const { sim, r, p, a } = world();
    expect(standing(p, a)).toBe(true);
    sim.structures.alive[a] = 0; // a charge or a D9: no hit ever cued the load
    p.updateBuildingMeshes();
    expect(standing(p, a)).toBe(true);
    expect(wrecked(p, a)).toBe(false);
    await flush();
    expect(stub.parses).toEqual(['shanty_wreck.glb']);
    for (let i = 0; i < 3; i++) p.updateBuildingMeshes();
    expect(standing(p, a)).toBe(true);
    expect(wrecked(p, a)).toBe(false);
    await land();
    p.updateBuildingMeshes();
    expect(standing(p, a)).toBe(false);
    expect(wrecked(p, a)).toBe(true);
    r.dispose();
  });

  it('a building destroyed while its wreck is in flight is held, then ends with the mesh wreck', async () => {
    // Red without the hold: the first frame after the death drops the clone while the template is still parsing.
    const { sim, r, p, b } = world();
    sim.structures.hp[b] = sim.structures.maxHp[b] - 1;
    p.refreshBuildingDamage(b);
    await flush();
    expect(stub.parses).toEqual(['hall_wreck.glb']);
    sim.structures.alive[b] = 0;
    p.updateBuildingMeshes();
    expect(standing(p, b)).toBe(true);
    expect(wrecked(p, b)).toBe(false);
    await land();
    p.updateBuildingMeshes();
    expect(standing(p, b)).toBe(false);
    expect(wrecked(p, b)).toBe(true);
    // One load: the death did not start a second.
    expect(stub.parses).toEqual(['hall_wreck.glb']);
    r.dispose();
  });

  it('a wreck that fails to load releases the hold, and says so', async () => {
    // Red when a failure leaves the type awaited: the standing clone would stand over a dead building for the rest of the level.
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { sim, r, p, a } = world();
    stub.fail = true;
    sim.structures.alive[a] = 0;
    p.updateBuildingMeshes();
    await land();
    p.updateBuildingMeshes();
    expect(standing(p, a)).toBe(false);
    expect(wrecked(p, a)).toBe(false);
    expect(err.mock.calls.some((c) => String(c[0]).includes('shanty'))).toBe(true);
    r.dispose();
  });

  it('a load that never lands holds the standing clone for the cloud\'s life (2.4 s of the cloud\'s own clock) and no longer', async () => {
    // Red without the cap (a stalled fetch leaves a dead building standing in clear air, read as alive), and when the cap is
    // re-armed every frame rather than run down from the start. The clock is the cloud's (`stepCollapseShrouds`), never the sim's:
    // a pause stops the ticks but not the cloud.
    const { sim, r, p, a } = world();
    sim.structures.alive[a] = 0;
    p.updateBuildingMeshes(); // no cloud spawned here: the hold starts at the first held frame
    await flush();
    p.stepCollapseShrouds(2399);
    p.updateBuildingMeshes();
    expect(standing(p, a)).toBe(true);
    p.stepCollapseShrouds(1);
    p.updateBuildingMeshes();
    expect(standing(p, a)).toBe(false);
    expect(wrecked(p, a)).toBe(false);
    // The file lands late after all: the wreck stands up then.
    await land();
    p.updateBuildingMeshes();
    expect(wrecked(p, a)).toBe(true);
    r.dispose();
  });

  it('the cap is counted from the death, when the cloud spawns, not from the first held frame', async () => {
    // Red when `beginCollapseShroud` does not start the hold: the 420 ms swap hold would then be added to the cloud's life.
    const { sim, r, p, a } = world();
    sim.structures.alive[a] = 0;
    p.beginCollapseShroud(a, 0.5, 0.5);
    p.stepCollapseShrouds(2000); // the swap hold and most of the cloud pass before the first held frame
    p.updateBuildingMeshes();
    expect(standing(p, a)).toBe(true);
    p.stepCollapseShrouds(400);
    p.updateBuildingMeshes();
    expect(standing(p, a)).toBe(false);
    r.dispose();
  });

  it('a parse that lands after dispose is dropped, not filed', async () => {
    // Red without the `disposed` check after the parse in `loadBuildingWreckMesh`.
    const { sim, r, p, a } = world();
    sim.structures.hp[a] = sim.structures.maxHp[a] - 1;
    p.refreshBuildingDamage(a);
    await flush();
    r.dispose();
    await land();
    expect(p.buildingMeshWreckTemplates.size).toBe(0);
  });

  it('a type whose wreck arrived by another path is not loaded again at its first death', async () => {
    // Red without the template check in `requestWreck`: a second load would replace the template and tear down its wrecks.
    const { sim, r, p, a } = world();
    p.buildingMeshWreckTemplates.set('shanty', { root: new THREE.Group(), materials: [], geometries: [] });
    sim.structures.alive[a] = 0;
    p.updateBuildingMeshes();
    await flush();
    expect(stub.parses).toEqual([]);
    expect(wrecked(p, a)).toBe(true);
    r.dispose();
  });

  it('a type whose wreck arrived by another path is not loaded again at its first hit', async () => {
    // Red without the template check in `requestWreck` (the hit path reaches it directly).
    const { sim, r, p, a } = world();
    p.buildingMeshWreckTemplates.set('shanty', { root: new THREE.Group(), materials: [], geometries: [] });
    sim.structures.hp[a] = sim.structures.maxHp[a] - 1;
    p.refreshBuildingDamage(a);
    await flush();
    expect(stub.parses).toEqual([]);
    r.dispose();
  });

  it('nothing is started after dispose', async () => {
    // Red without the `disposed` guard in `requestWreck`: a cue that reaches it after dispose (a late hit or death, a capture's
    // wait) would fetch and parse a wreck for a renderer that is gone.
    const { r, p } = world();
    r.dispose();
    p.requestWreck('shanty');
    await flush();
    expect(stub.parses).toEqual([]);
  });
});

describe('wrecksReady: the capture precondition (GH-2190)', () => {
  it('starts every deferred wreck and resolves true once each has landed', async () => {
    // Red when it resolves before the loads land, and when it does not start the deferred ones.
    const { r, p } = world();
    let done: boolean | null = null;
    void r.wrecksReady().then((v) => (done = v));
    await flush();
    expect(stub.parses.sort()).toEqual(['hall_wreck.glb', 'shanty_wreck.glb']);
    expect(done).toBeNull();
    await land();
    expect(done).toBe(true);
    expect([...p.buildingMeshWreckTemplates.keys()].sort()).toEqual(['hall', 'shanty']);
    r.dispose();
  });

  it('waits for the wreck textures to decode, not only for the files to land', async () => {
    // Red when it does not wait on the decodes: a building that falls in the settle would then be held standing, or not, by
    // whether a decode had finished.
    const { r, p } = world();
    stub.cold = true;
    const decodes: (() => void)[] = [];
    p.imageDecoder = (): Promise<ImageBitmap> => new Promise((res) => decodes.push(() => res({ width: 4, height: 4 } as ImageBitmap)));
    let done: boolean | null = null;
    void r.wrecksReady().then((v) => (done = v));
    await land();
    expect(p.coldWreckTypes.size).toBe(2);
    expect(decodes.length).toBe(2);
    expect(done).toBeNull();
    for (const decode of decodes) decode();
    await flush();
    expect(done).toBe(true);
    expect(p.coldWreckTypes.size).toBe(0);
    expect(stub.maps.every((t) => !isColdTexture(t as THREE.Texture))).toBe(true);
    r.dispose();
  });

  it('resolves false when a texture decode fails', async () => {
    // Red if it reads only that the files landed: a failed decode drops the template, and the wreck would never draw.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { r, p } = world();
    stub.cold = true;
    p.imageDecoder = (): Promise<ImageBitmap> => Promise.reject(new Error('not an image'));
    const ready = r.wrecksReady();
    await land();
    expect(await ready).toBe(false);
    r.dispose();
  });

  it('resolves false when a load fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { r } = world();
    stub.fail = true;
    const ready = r.wrecksReady();
    await land();
    expect(await ready).toBe(false);
    r.dispose();
  });

  it('resolves true at once on a map with no building wrecks', async () => {
    const sim = new Sim({ seed: 1, width: 4, height: 4, capacity: 1 });
    const r = new ThreeRenderer(sim, makeOpts());
    await expect(r.wrecksReady()).resolves.toBe(true);
    r.dispose();
  });
});
