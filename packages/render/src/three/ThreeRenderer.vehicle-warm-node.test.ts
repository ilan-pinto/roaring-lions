/**
 * GH-3167, the node half: on a WebGPU boot the first frames draw every loaded vehicle type alive, moving, dying and as a wreck, so a wave
 * vehicle's arrival, its first metre and its death ask for nothing new. `ThreeRenderer.vehicle-warm.test.ts` is the legacy half; the
 * backend is the recording stand-in of `ThreeRenderer.blood-warm.test.ts`. Real pipelines and milliseconds: `docs/notes/gh3167-vehicle-warmup`.
 *
 * Falsified by hand, each red: see the list at the end of that note.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import type { MaterialKit, RenderBackend } from './backend/backend';
import { ThreeRenderer } from './ThreeRenderer';
import { isTwin, legacyOf, TWIN_LEGACY_KEY } from './twin-identity';
import { buildVehicleMeshTemplate, type VehicleMeshTemplate } from './units/mesh-vehicle';
import { parseRigidFixture } from './units/rigid-mesh-fixture';
import { parseRunningGear } from './units/running-gear';
import { RG_TRACK_GEOMETRY_ATTR, RG_WHEEL_GEOMETRY_ATTR } from './units/running-gear-material';

interface Draw {
  key: string;
  name: string;
  inView: boolean;
  culled: boolean;
  /** Stands off the map, where the warm's figures do. */
  far: boolean;
  transparent: boolean;
}
const seam = vi.hoisted(() => ({ kit: null as unknown, frames: [] as unknown[][], draws: true }));

vi.mock('./backend/node-backend', () => ({
  createNodeBackend: async (): Promise<{ backend: RenderBackend }> => {
    const backend = {
      kind: 'node-webgpu',
      adapter: 'webgpu',
      domElement: {} as HTMLCanvasElement,
      setPixelRatio(): void {},
      getPixelRatio: () => 1,
      setSize(): void {},
      kit: { fog: null, ao: null, bloom: null },
      materials: seam.kit,
      setFog(): void {},
      setOutputMaths(): void {},
      bloom: { setEnabled: () => false, setFade(): void {}, strength: 0, built: false, readPreBloom: async () => null },
      pmrem: {},
      ao: null,
      configure(): void {},
      post: null,
      async prepare(): Promise<void> {},
      render(scene: THREE.Scene, camera: THREE.Camera): void {
        const frame: Draw[] = [];
        seam.frames.push(frame);
        if (!seam.draws) return; // the second frame of one animation frame: the chain runs, the scene is not drawn
        scene.updateMatrixWorld();
        const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        scene.traverseVisible((o) => {
          const mesh = o as THREE.InstancedMesh;
          if (!mesh.isMesh || Array.isArray(mesh.material) || !mesh.layers.test(camera.layers)) return;
          if (mesh.isInstancedMesh === true && mesh.count === 0) return;
          const material = mesh.material as THREE.Material;
          const legacy = legacyOf(material, mesh);
          const at = new THREE.Matrix4();
          if (mesh.isInstancedMesh === true) mesh.getMatrixAt(0, at);
          else at.copy(mesh.matrixWorld);
          const p = new THREE.Vector3().setFromMatrixPosition(at);
          const inView = frustum.containsPoint(p);
          // A set is one object for the mission, so it is its own key; a clone's draw is keyed by what decides its pipeline.
          const who = mesh.isInstancedMesh === true ? mesh.uuid : `clone|${mesh.geometry.uuid}|transparent ${legacy.transparent}|stencil ${legacy.stencilWrite} ${legacy.stencilZPass}`;
          frame.push({ key: `${who}|twin ${isTwin(material)}|side ${legacy.side}`, name: mesh.name, inView, culled: mesh.frustumCulled && !inView, far: p.x < -1000, transparent: legacy.transparent });
          if (!(mesh.frustumCulled && !inView)) mesh.onAfterRender(null as never, scene, camera, mesh.geometry, material, null as never);
        });
      },
      photographGround: async () => null,
      captureView: async () => null,
      whenSubmitted: async () => {},
      unported: () => [],
      stats: () => ({ calls: 0, triangles: 0 }),
      dispose(): void {},
    };
    return { backend: backend as unknown as RenderBackend };
  },
}));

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
  environmentLight: false,
  gpu: 'webgpu',
};
const vehicle = (id: string): UnitTypeJson => ({
  id,
  role: 'tank',
  hull: { hp: 1800, armor: { front: 700, side: 300, rear: 120 } },
  mobility: { speed_tiles_s: 6, wheeled: false },
  sensors: { optics: 3, sight_tiles: 6, signature: 1 },
});
const GEAR = parseRunningGear(
  {
    rl_running_gear: {
      version: 1,
      wheels: [{ side: 'r', index: 0, centre: [0, 0.4, 1], radius: 0.4, cutRadius: 0.41, steer: false, maxSteerRad: 0 }],
      tracks: [],
    },
  },
  'fixture'
);


interface Privates {
  vehicleMeshTemplates: Map<string, VehicleMeshTemplate>;
  runningGear: { moved: Uint8Array };
  scene: THREE.Scene;
}

/** A hull with wheels, a turret and a picture of its own: two parts, one of them gear. */
async function template(id: string): Promise<VehicleMeshTemplate> {
  const gltf = await parseRigidFixture({
    parts: [
      { nodeName: 'hull_hull', extrasRole: 'hull' },
      { nodeName: 'gun_barrel', extrasRole: 'hull' },
    ],
    clipNames: ['idle', 'wreck'],
    deathRoot: { parts: ['hull_hull'] },
  });
  const built = buildVehicleMeshTemplate(gltf, id);
  built.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = (mesh.material as THREE.MeshStandardMaterial).clone();
    (mesh.material as THREE.MeshStandardMaterial).map = new THREE.Texture();
    if (mesh.name !== 'hull_hull') return;
    const n = mesh.geometry.getAttribute('position').count;
    mesh.geometry.setAttribute(RG_WHEEL_GEOMETRY_ATTR, new THREE.BufferAttribute(new Float32Array(n), 1));
    mesh.geometry.setAttribute(RG_TRACK_GEOMETRY_ATTR, new THREE.BufferAttribute(new Float32Array(n).fill(-1), 1));
  });
  return { ...built, runningGear: GEAR };
}

function stubKit(): MaterialKit {
  const make = (slot: string) => (legacy: THREE.Material): THREE.Material => {
    const twin = new MeshStandardNodeMaterial({ name: `stub-twin-${slot}` });
    Object.defineProperty(twin.userData, TWIN_LEGACY_KEY, { value: legacy, enumerable: false, configurable: true, writable: true });
    return twin;
  };
  const slots = ['ground', 'foliage', 'ring', 'unit', 'outline', 'banner', 'backdrop', 'decal', 'overlay', 'zoneBand', 'supplyRoute', 'trail', 'xray', 'particle', 'tracer', 'vfxMesh', 'rimFade', 'beam', 'rotor'] as const;
  return { flipbook: null, smokeScreen: null, ...Object.fromEntries(slots.map((s) => [s, make(s)])) } as unknown as MaterialKit;
}


const HOST = { clientWidth: 320, clientHeight: 240, appendChild(): void {} } as unknown as HTMLElement;
const frames = (): Draw[][] => seam.frames as Draw[][];
const FIELDED = 'mbt_lavi';
const WAVE = 'apc_eitan';

async function boot() {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const types = Object.fromEntries([FIELDED, WAVE].map((id) => [id, sim.addUnitType(vehicle(id))]));
  sim.spawn(types[FIELDED], 0, fx.from(9.5), fx.from(11.5));
  const r = new ThreeRenderer(sim, OPTS);
  await r.init(HOST);
  Object.assign(r.camera, { x: 11, y: 11.5, zoom: 1 });
  const priv = r as unknown as Privates;
  for (const id of [FIELDED, WAVE]) priv.vehicleMeshTemplates.set(id, await template(id));
  return { sim, r, priv, types };
}

/** Six calm frames, then a wave vehicle comes, drives, and dies. Per step, the keys no earlier frame had drawn. */
async function life() {
  const b = await boot();
  const seen = new Set<string>();
  const run = (n: number, dt = 16): Draw[] => {
    const at = frames().length;
    for (let i = 0; i < n; i++) b.r.frame(1, dt);
    return frames().slice(at).flat().filter((d) => !d.culled);
  };
  const step = (n: number, dt = 16) => {
    const drawn = run(n, dt);
    const fresh = [...new Set(drawn.filter((d) => !seen.has(d.key)).map((d) => d.key))];
    for (const d of drawn) seen.add(d.key);
    return { drawn, fresh };
  };
  step(6);
  const id = b.sim.spawn(b.types[WAVE], 0, fx.from(11.5), fx.from(11.5));
  b.r.snapshot();
  b.r.snapshot();
  const arrive = step(3);
  b.priv.runningGear.moved[id] = 1;
  const move = step(3);
  b.sim.debugKill(id);
  b.sim.tick();
  const die = step(90);
  return { ...b, arrive, move, die };
}

beforeEach(() => {
  seam.kit = stubKit();
  seam.frames = [];
  seam.draws = true;
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    disconnect(): void {}
  });
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
  delete (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GH-3167 on a node boot: a vehicle type is drawn alive, moving and dead before it comes', () => {
  it('its arrival, its first metre, its death and its wreck draw nothing new', async () => {
    const g = await life();
    // Not vacuous: each step really draws the vehicle, in view: its sets, its gear set, its fading clone, its wreck.
    expect(g.arrive.drawn.some((d) => d.inView && d.name === 'vehicle-part:gun_barrel')).toBe(true);
    expect(g.move.drawn.some((d) => d.inView && d.name.endsWith(':gear'))).toBe(true);
    expect(g.die.drawn.some((d) => d.inView && d.transparent && d.key.startsWith('clone'))).toBe(true);
    expect(g.die.drawn.some((d) => d.inView && d.name.startsWith('WRECK_'))).toBe(true);
    expect(g.arrive.fresh).toEqual([]);
    expect(g.move.fresh).toEqual([]);
    expect(g.die.fresh).toEqual([]);
    g.r.dispose();
  });

  it('with the warm off every step brings something new (the check can fail)', async () => {
    (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm = false;
    const g = await life();
    for (const step of [g.arrive, g.move, g.die]) expect(step.fresh.length).toBeGreaterThan(0);
    expect(frames().flat().filter((d) => d.far)).toEqual([]);
    g.r.dispose();
  });

  it('is out of view, counts only frames that drew the scene, and leaves nothing behind', async () => {
    const { r, priv } = await boot();
    seam.draws = false;
    for (let i = 0; i < 3; i++) r.frame(1, 16);
    seam.draws = true;
    r.frame(1, 16);
    const far = (n: number): Draw[] => (frames()[n] as Draw[]).filter((d) => d.far);
    expect(far(3).length).toBeGreaterThan(0);
    expect(far(3).filter((d) => d.inView || d.culled)).toEqual([]);
    r.frame(1, 16);
    expect(far(4).length).toBeGreaterThan(0);
    r.frame(1, 16);
    expect(far(5)).toEqual([]);
    expect(priv.scene.children.filter((c) => c.position.x < -1000)).toEqual([]);
    r.dispose();
  });
});
