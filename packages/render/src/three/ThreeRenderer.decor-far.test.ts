/** GH-3403: which decor set `ThreeRenderer` draws as the camera pulls back, on a large map and on a 48 x 48 one. */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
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

interface Private {
  decorGroup: THREE.Group | null;
  decorSet: { parts: Map<string, { role: string; geometry: THREE.BufferGeometry }[]> };
  programWarmer: unknown;
}


/** A map with cover tiles all over, a hut that can fall, and a stand-in decor geometry set. */
function setUp(size: number, opts: Partial<RendererOptions> = {}): { r: ThreeRenderer; priv: Private; sim: Sim } {
  const sim = new Sim({ seed: 1, width: size, height: size, capacity: 4 });
  for (let y = 0; y < size; y += 3) for (let x = 0; x < size; x += 3) sim.cover[y * size + x] = 1;
  const hut = sim.addStructureType({ id: 'hut', hp_per_tile: 80, height_px: 14, color: 'dust.1' });
  sim.addStructure(hut, [20 * size + 20]);
  const r = new ThreeRenderer(sim, { ...makeOpts(), ...opts });
  const priv = r as unknown as Private;
  const tri = (): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
    g.setIndex([0, 1, 2]);
    return g;
  };
  for (const family of ['grass', 'bush', 'rock', 'slab', 'boulder', 'tree', 'desert_tree', 'sand']) {
    for (let v = 0; v < 3; v++) priv.decorSet.parts.set(`${family}_${v}`, [{ role: family === 'rock' || family === 'slab' || family === 'boulder' ? 'rock' : family === 'sand' ? 'sand' : 'foliage', geometry: tri() }]);
  }
  r.frame(1, 0);
  return { r, priv, sim };
}

interface Drawn { readonly instanced: boolean; readonly objects: string[] }

/** What the decor draws right now: every object of every visible mesh, by role and matrix. A twice-drawn rock is in the list twice. */
function drawnDecor(priv: Private): Drawn {
  const objects: string[] = [];
  const kinds = new Set<boolean>();
  const m = new THREE.Matrix4();
  (priv.decorGroup as THREE.Group).traverseVisible((o) => {
    const b = o as THREE.BatchedMesh;
    const i = o as THREE.InstancedMesh;
    const n = b.isBatchedMesh ? b.instanceCount : i.isInstancedMesh ? i.count : 0;
    if (n > 0) kinds.add(i.isInstancedMesh === true);
    for (let k = 0; k < n; k++) {
      (b.isBatchedMesh ? b : i).getMatrixAt(k, m);
      objects.push(`${o.name} ${m.elements.map((v) => Math.fround(v)).join(',')}`);
    }
  });
  expect(kinds.size, 'one of the two sets draws, never both and never neither').toBe(1);
  return { instanced: kinds.has(true), objects: objects.sort() };
}

describe('the far-zoom decor set', { timeout: 15_000 }, () => {
  it('80 x 80: is off at play zoom, on from 0.50 outward, off again above 0.55, and never drops or doubles an object', () => {
    const { r, priv } = setUp(80);
    const today = drawnDecor(priv);
    expect(today.instanced).toBe(false);
    expect(today.objects.length).toBeGreaterThan(500);
    expect(new Set(today.objects).size).toBe(today.objects.length);
    const seen: boolean[] = [];
    for (const zoom of [1, 0.6, 0.52, 0.5, 0.35, 0.5, 0.54, 0.56, 0.52, 0.4, 2.5]) {
      r.camera.zoom = zoom;
      r.frame(1, 0);
      const now = drawnDecor(priv);
      expect(now.objects, `zoom ${zoom}`).toEqual(today.objects);
      seen.push(now.instanced);
    }
    expect(seen).toEqual([false, false, false, true, true, true, true, false, false, true, false]);
    r.dispose();
  });

  it('80 x 80: a house that falls while the camera is far out leaves the new set switched the same way', () => {
    const { r, priv, sim } = setUp(80);
    r.camera.zoom = 0.4;
    r.frame(1, 0);
    const old = priv.decorGroup;
    sim.debugDestroyStructure(0);
    r.applyStructureDestroyed(0);
    r.frame(1, 0);
    expect(priv.decorGroup).not.toBe(old);
    const far = drawnDecor(priv);
    expect(far.instanced).toBe(true);
    r.camera.zoom = 1;
    r.frame(1, 0);
    expect(drawnDecor(priv)).toEqual({ instanced: false, objects: far.objects });
    r.dispose();
  });

  it('80 x 80: the decor debug layer hides both sets, and a zoom does not bring one back', () => {
    const { r, priv } = setUp(80);
    r.setDebugLayerVisible('decor', false);
    r.camera.zoom = 0.4;
    r.frame(1, 0);
    expect((priv.decorGroup as THREE.Group).visible).toBe(false);
    r.setDebugLayerVisible('decor', true);
    expect(drawnDecor(priv).instanced).toBe(true);
    r.dispose();
  });

  it('48 x 48: has no second set, at any zoom', () => {
    const { r, priv } = setUp(48);
    const before = [...(priv.decorGroup as THREE.Group).children];
    for (const zoom of [1, 0.5, 0.35]) {
      r.camera.zoom = zoom;
      r.frame(1, 0);
      const now = (priv.decorGroup as THREE.Group).children;
      expect(now).toEqual(before);
      for (const c of now) expect([(c as THREE.BatchedMesh).isBatchedMesh, c.visible]).toEqual([true, true]);
    }
    r.dispose();
  });

  it('80 x 80: the programs of both sets are warmed after every rebuild, before the replaced set is released, and once each', () => {
    const { r, priv, sim } = setUp(80);
    const warmed: { key: string; root: THREE.Object3D }[] = [];
    priv.programWarmer = { warm: (key: string, root: THREE.Object3D) => { if (key.startsWith('decor-far')) warmed.push({ key, root }); return 0; }, dispose: () => {}, byKey: new Map() };
    let released = 0;
    for (const c of (priv.decorGroup as THREE.Group).children) if ((c as THREE.Mesh).isMesh) ((c as THREE.Mesh).material as THREE.Material).addEventListener('dispose', () => { released++; if (warmed.length === 0) released = NaN; });
    sim.debugDestroyStructure(0);
    r.applyStructureDestroyed(0);
    r.frame(1, 0);
    r.frame(1, 0);
    // The whole group, not the far set alone: whichever set is hidden when the house falls has new materials no draw has compiled.
    expect(warmed.map((w) => w.root)).toEqual([priv.decorGroup]);
    expect(released).toBeGreaterThan(0);
    // The warmer compiles a key once, so a second rebuild needs a key of its own.
    priv.decorSet.parts.delete('rock_0');
    (r as unknown as { terrainDirty: boolean }).terrainDirty = true;
    r.frame(1, 0);
    expect(warmed.length).toBe(2);
    expect(warmed[1].key).not.toBe(warmed[0].key);
    r.dispose();
  });
});
