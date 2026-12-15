/**
 * The unit value gate's two renderer doors (GH-2048): `debugSetSunShadows` and `debugTintUnits`, both on the CONCRETE class
 * only. The harness is `tools/src/perf/value-census.ts`; this file pins the wiring it relies on, with no GPU:
 *
 *  - the sun's shadow goes off, STAYS off across a repaint (even if something else writes `castShadow` back), and comes back;
 *  - the tint reaches a unit's mesh by EVERY route a unit's material takes: a template's shared material, a per-entity clone,
 *    a skinned mesh, an array of materials, a nested child, and the swarm's InstancedMesh; the occlusion silhouette is left
 *    alone; a per-entity level reaches only that entity; `null` puts the originals back by identity.
 *
 * Falsified (run red, then put back; the lines are in the commit message): the swarm route removed; the silhouette skip
 * removed; the per-entity lookup replaced by one level; the restore left out; `debugSetSunShadows` made a no-op.
 */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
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
};

const TANK: UnitTypeJson = {
  id: 'mbt_lavi',
  role: 'armor',
  hull: { hp: 1200, armor: { front: 60, side: 40, rear: 25 } },
  mobility: { speed_tiles_s: 1.1 },
  sensors: { optics: 2, sight_tiles: 14, signature: 1 },
};

interface Private {
  sceneLights: { sun: THREE.DirectionalLight };
  meshUnitEntities: Map<number, { root: THREE.Object3D }>;
  vehicleMeshEntities: Map<number, { root: THREE.Object3D }>;
  swarmBatches: Map<string, { bodies: THREE.InstancedMesh }>;
}
const priv = (r: ThreeRenderer): Private => r as unknown as Private;

function setUp(): ThreeRenderer {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const t = sim.addUnitType(TANK);
  sim.spawn(t, 0, fx.from(9.5), fx.from(11.5));
  const r = new ThreeRenderer(sim, OPTS);
  r.frame(1, 0);
  return r;
}

/** The fake entities hold no mixer, so they leave before the renderer disposes. */
function done(r: ThreeRenderer): void {
  priv(r).meshUnitEntities.clear();
  priv(r).vehicleMeshEntities.clear();
  priv(r).swarmBatches.clear();
  r.dispose();
}

const std = (hex: number): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color: hex });
const geo = (): THREE.BufferGeometry => new THREE.BoxGeometry(1, 1, 1);

describe('debugSetSunShadows: a held toggle', () => {
  it('goes off, stays off across a repaint and across a write that turns it back on, and returns', () => {
    const r = setUp();
    const sun = priv(r).sceneLights.sun;
    expect(sun.castShadow).toBe(true);
    expect(r.debugSetSunShadows(false)).toBe(false);
    expect(sun.castShadow).toBe(false);
    r.frame(1, 0);
    expect(sun.castShadow).toBe(false);
    sun.castShadow = true; // whatever writes it back, the next frame takes it down again
    r.frame(1, 0);
    expect(sun.castShadow).toBe(false);
    expect(r.debugSetSunShadows(true)).toBe(true);
    r.frame(1, 0);
    expect(sun.castShadow).toBe(true);
    r.dispose();
  });

  it('a renderer nobody asked keeps its shadow through a frame', () => {
    const r = setUp();
    r.frame(1, 0);
    expect(priv(r).sceneLights.sun.castShadow).toBe(true);
    r.dispose();
  });
});

describe('debugTintUnits: the colour reaches every route a unit\'s material takes', () => {
  const linearOf = (m: THREE.Material | THREE.Material[]): [number, number, number] => {
    const mat = m as THREE.MeshBasicMaterial;
    return [mat.color.r, mat.color.g, mat.color.b];
  };

  function world(r: ThreeRenderer): {
    shared: THREE.Mesh[];
    clone: THREE.Mesh;
    skinned: THREE.SkinnedMesh;
    multi: THREE.Mesh;
    nested: THREE.Mesh;
    silhouette: THREE.Mesh;
    vehicleHull: THREE.Mesh;
    swarm: THREE.InstancedMesh;
    originals: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  } {
    const template = std(0x336699);
    const shared = [new THREE.Mesh(geo(), template), new THREE.Mesh(geo(), template)];
    const clone = new THREE.Mesh(geo(), template.clone());
    const skinned = new THREE.SkinnedMesh(geo(), std(0x884422));
    const multi = new THREE.Mesh(geo(), [std(0x112233), std(0x445566)]);
    const nested = new THREE.Mesh(geo(), std(0x778899));
    const silhouette = new THREE.Mesh(geo(), new THREE.MeshBasicMaterial({ color: 0xff00ff, side: THREE.BackSide }));
    silhouette.userData = { rl_silhouette: true };
    const rigA = new THREE.Group();
    rigA.add(shared[0], clone, skinned, silhouette);
    const inner = new THREE.Group();
    inner.add(nested);
    rigA.add(inner);
    const rigB = new THREE.Group();
    rigB.add(shared[1], multi);
    const vehicleHull = new THREE.Mesh(geo(), std(0x556655));
    const rigV = new THREE.Group();
    rigV.add(vehicleHull);
    priv(r).meshUnitEntities.set(7, { root: rigA });
    priv(r).meshUnitEntities.set(8, { root: rigB });
    priv(r).vehicleMeshEntities.set(9, { root: rigV });
    const swarm = new THREE.InstancedMesh(geo(), new THREE.MeshStandardMaterial({ vertexColors: true }), 4);
    priv(r).swarmBatches.set('swarm-a', { bodies: swarm });
    const originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    for (const m of [...shared, clone, skinned, multi, nested, silhouette, vehicleHull, swarm]) originals.set(m, m.material);
    return { shared, clone, skinned, multi, nested, silhouette, vehicleHull, swarm, originals };
  }

  it('one level for every unit: shared, cloned, skinned, array, nested, vehicle and instanced meshes all take it', () => {
    const r = setUp();
    const w = world(r);
    const n = r.debugTintUnits(0.25);
    expect(n).toBe(8); // 2 shared + clone + skinned + multi + nested + vehicle hull + swarm bodies; not the silhouette
    for (const m of [...w.shared, w.clone, w.skinned, w.multi, w.nested, w.vehicleHull, w.swarm]) {
      expect(Array.isArray(m.material), 'a single flat material').toBe(false);
      expect(linearOf(m.material)).toEqual([0.25, 0.25, 0.25]);
      expect((m.material as THREE.Material).type).toBe('MeshBasicMaterial');
    }
    // the occlusion silhouette is not a unit surface: untouched, magenta still
    expect(w.silhouette.material).toBe(w.originals.get(w.silhouette));
    // the shared template material was NOT written (a swap, not an edit): the template still holds its own colour
    expect((w.originals.get(w.shared[0]) as THREE.MeshStandardMaterial).color.getHex()).toBe(new THREE.Color(0x336699).getHex());
    done(r);
  });

  it('a level per entity reaches that entity alone, and the swarm takes the mean', () => {
    const r = setUp();
    const w = world(r);
    r.debugTintUnits(new Map([[7, 0.1], [9, 0.5]]));
    expect(linearOf(w.shared[0].material)).toEqual([0.1, 0.1, 0.1]);
    expect(linearOf(w.nested.material)).toEqual([0.1, 0.1, 0.1]);
    expect(linearOf(w.vehicleHull.material)).toEqual([0.5, 0.5, 0.5]);
    expect(w.shared[1].material, 'entity 8 named no level: left as it was').toBe(w.originals.get(w.shared[1]));
    expect(w.multi.material).toBe(w.originals.get(w.multi));
    expect(linearOf(w.swarm.material)).toEqual([0.3, 0.3, 0.3]);
    done(r);
  });

  it('null puts every original material back, by identity, and a second tint starts from the originals', () => {
    const r = setUp();
    const w = world(r);
    r.debugTintUnits(0.4);
    r.debugTintUnits(0.2); // a retint is a swap of a swap: the originals must still be the ones recorded first
    expect(linearOf(w.shared[0].material)).toEqual([0.2, 0.2, 0.2]);
    const restored = r.debugTintUnits(null);
    expect(restored).toBe(8);
    for (const [mesh, was] of w.originals) expect(mesh.material).toBe(was);
    expect(r.debugTintUnits(null)).toBe(0);
    done(r);
  });

  it('refuses a level that is not a number', () => {
    const r = setUp();
    world(r);
    expect(() => r.debugTintUnits(Number.NaN)).toThrow(/linear grey/);
    expect(() => r.debugTintUnits(-0.1)).toThrow(/linear grey/);
    done(r);
  });
});
