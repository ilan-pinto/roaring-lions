/**
 * GH-2068: the WIRING half of the unit LOD (`units/unit-lod.ts` pins the rules). A real `Sim`, two infantry types whose fixture GLB
 * carries one role mesh each (`face`, which the LOD hides, and `uniform`, which it keeps), and `updateMeshUnits` driven through the
 * zoom band. Harness copied from `ThreeRenderer.gait.test.ts`: `.init()`-free, `WebGLRenderer`-stubbed, templates installed directly.
 */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { buildMeshUnitTemplate, type MeshUnitTemplate, type MeshUnitEntity } from './units/mesh-unit';
import { parseFixture } from './units/mesh-fixture';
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
  vehicleMeshTemplates: Map<string, VehicleMeshTemplate>;
  vehicleMeshEntities: Map<number, VehicleMeshEntity>;
  stepUnitLod(zoom: number): void;
  updateMeshUnits(alpha: number, dtMs: number): void;
  updateVehicleMeshes(alpha: number, dtMs: number): void;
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

describe('a unit that dies or leaves while the LOD is on (GH-2068, steward review)', () => {
  /** Every mesh under a root that is a figure part (has a role), whatever the silhouette beside it does. */
  const roleMeshes = (root: THREE.Object3D): THREE.Mesh[] => {
    const out: THREE.Mesh[] = [];
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh === true && (m.userData as { rl_role?: string }).rl_role !== undefined) out.push(m);
    });
    return out;
  };

  type Exit = 'killed' | 'evacuated' | 'removed';
  it.each<Exit>(['killed', 'evacuated', 'removed'])('a unit that is %s while zoomed out gets its parts back: leave at zoom 0.5, return to zoom 1, the meshes are visible', async (how) => {
    const { renderer, priv, faceId } = await setUp();
    frameAt(priv, 0.5);
    const entity = priv.meshUnitEntities.get(faceId);
    if (!entity) throw new Error('no entity');
    const root = entity.root;
    expect(roleMeshes(root).length).toBeGreaterThan(0);
    expect(roleMeshes(root).every((m) => !m.visible)).toBe(true); // the face is hidden by the LOD
    expect(renderer.debugUnitLodState().hiddenMeshes).toBe(1);

    const inner = renderer as unknown as { sim: Sim; evacuated: Set<number> };
    if (how === 'evacuated') inner.evacuated.add(faceId);
    if (how === 'removed') inner.sim.removeFromPlay(faceId);
    else inner.sim.debugKill(faceId);
    renderer.snapshot();
    frameAt(priv, 0.5); // the hand-off: the entity leaves meshUnitEntities and its root goes to the death, the evacuation or the removal
    expect(priv.meshUnitEntities.has(faceId)).toBe(false);
    frameAt(priv, 1); // back out
    frameAt(priv, 1);
    expect(roleMeshes(root).every((m) => m.visible)).toBe(true);
    expect(renderer.debugUnitLodState().hiddenMeshes).toBe(0);
  });
});

describe('the vehicle loop calls syncUnitLod (GH-2068, steward review)', () => {
  const DOZER: UnitTypeJson = {
    id: 'dozer_d9',
    role: 'engineer',
    abilities: ['demolish'],
    demolition_time_s: 4,
    hull: { hp: 900, armor: { front: 40, side: 30, rear: 20 } },
    mobility: { speed_tiles_s: 4 },
    sensors: { optics: 2, sight_tiles: 14, signature: 0.9 },
  };

  async function setUpVehicle() {
    const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
    const id = sim.spawn(sim.addUnitType(DOZER), 0, fx.from(9.5), fx.from(11.5));
    const renderer = new ThreeRenderer(sim, makeOpts());
    const priv = renderer as unknown as Priv;
    // The fixture's parts are one 0.2-unit triangle each: about 1 px at zoom 1, so under the 4 px edge at every zoom the LOD covers.
    const gltf = await parseRigidFixture({ parts: [{ nodeName: 'hull_hull', extrasRole: 'hull' }, { nodeName: 'turret_metal', extrasRole: 'hull' }] });
    priv.vehicleMeshTemplates.set(DOZER.id, buildVehicleMeshTemplate(gltf, DOZER.id));
    renderer.snapshot();
    renderer.snapshot();
    return { renderer, priv, id };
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

  it('hides parts under 4 px below 0.7 and restores them above 0.75, through updateVehicleMeshes alone', async () => {
    const { renderer, priv, id } = await setUpVehicle();
    priv.stepUnitLod(1);
    priv.updateVehicleMeshes(1, FRAME_MS);
    const root = priv.vehicleMeshEntities.get(id)?.root;
    if (!root) throw new Error('no vehicle entity');
    expect(liveParts(root).length).toBe(2);
    expect(liveParts(root).every((m) => m.visible)).toBe(true);

    priv.stepUnitLod(0.5);
    priv.updateVehicleMeshes(1, FRAME_MS);
    expect(liveParts(root).every((m) => !m.visible)).toBe(true);
    expect(renderer.debugUnitLodState().on).toBe(true);
    expect(renderer.debugUnitLodState().hiddenMeshes).toBeGreaterThanOrEqual(2); // the two parts, and any further small mesh the template carries

    priv.stepUnitLod(0.8);
    priv.updateVehicleMeshes(1, FRAME_MS);
    expect(liveParts(root).every((m) => m.visible)).toBe(true);
  });

  it('a hull that dies while zoomed out leaves with its parts restored (the no-wreck path: this fixture has no wreck clip)', async () => {
    const { renderer, priv, id } = await setUpVehicle();
    priv.stepUnitLod(0.5);
    priv.updateVehicleMeshes(1, FRAME_MS);
    const root = priv.vehicleMeshEntities.get(id)?.root;
    if (!root) throw new Error('no vehicle entity');
    expect(liveParts(root).every((m) => !m.visible)).toBe(true);
    (renderer as unknown as { sim: Sim }).sim.debugKill(id);
    renderer.snapshot();
    priv.updateVehicleMeshes(1, FRAME_MS);
    expect(priv.vehicleMeshEntities.has(id)).toBe(false);
    priv.stepUnitLod(1);
    expect(liveParts(root).every((m) => m.visible)).toBe(true);
  });
});

describe('the frame order (GH-2068)', () => {
  it('frame() steps the LOD once, before the infantry loop and before the vehicle loop', async () => {
    const { renderer, priv } = await setUp();
    const order: string[] = [];
    const p = priv as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const name of ['stepUnitLod', 'updateMeshUnits', 'updateVehicleMeshes']) {
      const real = p[name].bind(priv);
      p[name] = (...a: unknown[]) => { order.push(name); return real(...a); };
    }
    renderer.frame(1, FRAME_MS);
    expect(order.indexOf('stepUnitLod')).toBeGreaterThanOrEqual(0);
    expect(order.filter((n) => n === 'stepUnitLod').length).toBe(1);
    expect(order.indexOf('stepUnitLod')).toBeLessThan(order.indexOf('updateMeshUnits'));
    expect(order.indexOf('stepUnitLod')).toBeLessThan(order.indexOf('updateVehicleMeshes'));
  });
});
