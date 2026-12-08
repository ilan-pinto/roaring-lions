/**
 * GH-2068: the WIRING half of the unit LOD (`units/unit-lod.ts` pins the rules). A real `Sim`, two infantry types whose fixture GLB
 * carries one role mesh each (`face`, which the LOD hides, and `uniform`, which it keeps), and `updateMeshUnits` driven through the
 * zoom band. Harness copied from `ThreeRenderer.gait.test.ts`: `.init()`-free, `WebGLRenderer`-stubbed, templates installed directly.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { buildMeshUnitTemplate, type MeshUnitTemplate, type MeshUnitEntity } from './units/mesh-unit';
import { parseFixture } from './units/mesh-fixture';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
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


const FACE_INF: UnitTypeJson = {
  id: 'lod_face_inf',
  role: 'infantry',
  hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 12, signature: 0.6 },
};
const BODY_INF: UnitTypeJson = { ...FACE_INF, id: 'lod_body_inf' };

interface Priv {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  stepUnitLod(zoom: number): void;
  updateMeshUnits(alpha: number, dtMs: number): void;
}

const FRAME_MS = 1000 / 60;

async function setUp() {
  const sim = new Sim({ seed: 1, width: 32, height: 32, capacity: 8 });
  const faceIdx = sim.addUnitType(FACE_INF);
  const bodyIdx = sim.addUnitType(BODY_INF);
  const faceId = sim.spawn(faceIdx, 0, fx.from(4.5), fx.from(6.5));
  const bodyId = sim.spawn(bodyIdx, 0, fx.from(4.5), fx.from(9.5));
  const renderer = new ThreeRenderer(sim, makeOpts());
  const priv = renderer as unknown as Priv;
  priv.meshUnitTemplates.set(FACE_INF.id, [buildMeshUnitTemplate(await parseFixture({ roleName: 'face', clipName: ['idle', 'move'] }), 'kdf', 'fixture.glb')]);
  priv.meshUnitTemplates.set(BODY_INF.id, [buildMeshUnitTemplate(await parseFixture({ roleName: 'uniform', clipName: ['idle', 'move'] }), 'kdf', 'fixture.glb')]);
  renderer.snapshot();
  renderer.snapshot();
  return { renderer, priv, faceId, bodyId };
}

/** One frame at `zoom`, the order `frame()` runs them in. */
function frameAt(priv: Priv, zoom: number): void {
  priv.stepUnitLod(zoom);
  priv.updateMeshUnits(1, FRAME_MS);
}

function meshOf(priv: Priv, id: number): THREE.Mesh {
  const entity = priv.meshUnitEntities.get(id);
  if (!entity) throw new Error(`no mesh entity for ${id}`);
  let found: THREE.Mesh | null = null;
  entity.root.traverse((o) => {
    const m = o as THREE.Mesh;
    // the figure's own role mesh, not the silhouette attached beside it
    if (m.isMesh === true && (m.userData as { rl_role?: string }).rl_role !== undefined && found === null) found = m;
  });
  if (found === null) throw new Error(`entity ${id} has no role mesh`);
  return found;
}

describe('the unit LOD, wired into updateMeshUnits (GH-2068)', () => {
  it('at zoom 1 every part draws; below 0.7 the face goes and the uniform stays; back above 0.75 both draw', async () => {
    const { renderer, priv, faceId, bodyId } = await setUp();
    frameAt(priv, 1);
    expect(meshOf(priv, faceId).visible).toBe(true);
    expect(meshOf(priv, bodyId).visible).toBe(true);
    expect(renderer.debugUnitLodState()).toEqual({ on: false, hiddenMeshes: 0 });

    frameAt(priv, 0.5);
    expect(meshOf(priv, faceId).visible).toBe(false);
    expect(meshOf(priv, bodyId).visible).toBe(true);
    expect(renderer.debugUnitLodState()).toEqual({ on: true, hiddenMeshes: 1 });

    frameAt(priv, 0.72); // held by the hysteresis
    expect(meshOf(priv, faceId).visible).toBe(false);
    frameAt(priv, 0.75);
    expect(meshOf(priv, faceId).visible).toBe(true);
    expect(renderer.debugUnitLodState()).toEqual({ on: false, hiddenMeshes: 0 });
  });

  it('a unit that first appears while the LOD is on is drawn in it', async () => {
    const { priv, faceId } = await setUp();
    frameAt(priv, 0.4);
    expect(meshOf(priv, faceId).visible).toBe(false);
  });

  it('debugUnitLod(false) holds full art at every zoom, and switching it back on re-hides', async () => {
    const { renderer, priv, faceId } = await setUp();
    renderer.debugUnitLod(false);
    frameAt(priv, 0.4);
    frameAt(priv, 0.4);
    expect(meshOf(priv, faceId).visible).toBe(true);
    expect(renderer.debugUnitLodState().on).toBe(false);
    renderer.debugUnitLod(true);
    frameAt(priv, 0.4);
    expect(meshOf(priv, faceId).visible).toBe(false);
  });

  it('turning the toggle off while the LOD is on restores the hidden part on the next frame', async () => {
    const { renderer, priv, faceId } = await setUp();
    frameAt(priv, 0.4);
    expect(meshOf(priv, faceId).visible).toBe(false);
    renderer.debugUnitLod(false);
    frameAt(priv, 0.4);
    expect(meshOf(priv, faceId).visible).toBe(true);
  });
});

describe('the frame order (GH-2068)', () => {
  it('frame() steps the LOD once before either unit loop reads it', () => {
    // The harness above calls stepUnitLod itself; this is the only check that the frame does. `frame()` needs a live GL context.
    const src = readFileSync(fileURLToPath(new URL('./ThreeRenderer.ts', import.meta.url)), 'utf8');
    const step = src.indexOf('this.stepUnitLod(this.camera.zoom);');
    const infantry = src.indexOf('this.updateMeshUnits(alpha, dtMs);');
    const vehicles = src.indexOf('this.updateVehicleMeshes(alpha, dtMs);');
    expect(step).toBeGreaterThan(0);
    expect(src.indexOf('this.stepUnitLod(this.camera.zoom);', step + 1)).toBe(-1); // once
    expect(step).toBeLessThan(infantry);
    expect(infantry).toBeLessThan(vehicles);
  });
});
