/**
 * GH-3167: the first frame of a mission draws every vehicle type it has loaded, so that no later frame is the first to draw one.
 *
 * What costs the freeze is a first DRAW: three uploads a picture and compiles a program when a mesh is first handed to it. So the fake
 * `WebGLRenderer` below records what each render really submits (visible, and either in view or not culled), one key per mesh: the mesh
 * object itself for an instanced set, its geometry, material and picture. The claim is that the frame a wave's vehicle arrives in, and
 * the frame it first moves in, submit no key that the first frame did not. Real uploads and compiles are counted on Metal by the
 * table in `docs/notes/gh3167-vehicle-warmup/README.md`.
 *
 * Falsified by hand, each red: see the list at the end of that note.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { buildVehicleMeshTemplate, type VehicleMeshEntity, type VehicleMeshTemplate } from './units/mesh-vehicle';
import { parseRigidFixture } from './units/rigid-mesh-fixture';
import { parseRunningGear } from './units/running-gear';
import { RG_TRACK_GEOMETRY_ATTR, RG_WHEEL_GEOMETRY_ATTR } from './units/running-gear-material';

interface Draw {
  key: string;
  name: string;
  /** Stands off the map, where the warm's figures do. */
  far: boolean;
  inView: boolean;
  culls: boolean;
}
const seam = vi.hoisted(() => ({ frames: [] as unknown[][] }));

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
    render(scene: THREE.Scene, camera: THREE.Camera): void {
      scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      const frustum = new actual.Frustum().setFromProjectionMatrix(new actual.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const frame: Draw[] = [];
      scene.traverseVisible((o) => {
        const mesh = o as THREE.InstancedMesh;
        if (!mesh.isMesh || Array.isArray(mesh.material)) return;
        const inst = mesh.isInstancedMesh === true;
        if (inst && mesh.count === 0) return;
        const at = new actual.Matrix4();
        if (inst) mesh.getMatrixAt(0, at);
        else at.copy(mesh.matrixWorld);
        const p = new actual.Vector3().setFromMatrixPosition(at);
        const inView = frustum.containsPoint(p);
        if (mesh.frustumCulled && !inView) return;
        const m = mesh.material as THREE.MeshStandardMaterial;
        frame.push({
          key: [inst ? mesh.uuid : 'clone', mesh.geometry.uuid, inst ? m.uuid : m.type, m.map?.uuid ?? '-'].join('|'),
          name: mesh.name,
          far: p.x < -1000,
          inView,
          culls: mesh.frustumCulled,
        });
      });
      seam.frames.push(frame);
    }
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
  vehicleMeshEntities: Map<number, VehicleMeshEntity>;
  coldUnitTypes: Set<string>;
  swarmBatches: Map<string, unknown>;
  programWarmer: { warmed: Set<string> } | null;
  runningGear: { moved: Uint8Array };
  vehicleInstances: { meshes(): THREE.InstancedMesh[] };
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

const FIELDED = 'mbt_lavi';
/** Wears an insignia, so its hull draws on a material minted from the template's (`vehicleTeamFor`). */
const WAVE = 'apc_eitan';
const ORDERED = 'dozer_d9';

async function setUp(loaded: readonly string[] = [FIELDED, WAVE, ORDERED], over: Partial<RendererOptions> = {}) {
  seam.frames.length = 0;
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const types = Object.fromEntries([FIELDED, WAVE, ORDERED].map((id) => [id, sim.addUnitType(vehicle(id))]));
  const spawn = (id: string, side: number, x: number): number => sim.spawn(types[id], side, fx.from(x), fx.from(11.5));
  spawn(FIELDED, 0, 9.5);
  const renderer = new ThreeRenderer(sim, { ...OPTS, ...over });
  const priv = renderer as unknown as Privates;
  for (const id of loaded) priv.vehicleMeshTemplates.set(id, await template(id));
  priv.coldUnitTypes.add(ORDERED);
  renderer.camera.x = 11;
  renderer.camera.y = 11.5;
  renderer.snapshot();
  renderer.snapshot();
  const frame = (): Draw[] => {
    renderer.frame(1, 16);
    return seam.frames[seam.frames.length - 1] as Draw[];
  };
  const seen = new Set<string>();
  const fresh = (): string[] => {
    const now = frame();
    const out = now.filter((d) => !seen.has(d.key)).map((d) => d.name);
    for (const d of now) seen.add(d.key);
    return out;
  };
  return { sim, renderer, priv, spawn, frame, fresh };
}

afterEach(() => {
  delete (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm;
});

describe('GH-3167: the first frame draws every loaded vehicle type', () => {
  it('a wave vehicle arrives, and drives off, on nothing the first frame did not draw', async () => {
    const g = await setUp();
    expect(g.fresh().length).toBeGreaterThan(0);
    g.fresh();
    const id = g.spawn(WAVE, 1, 11.5);
    g.renderer.snapshot();
    g.renderer.snapshot();
    expect(g.fresh()).toEqual([]);
    expect(g.priv.vehicleMeshEntities.has(id)).toBe(true); // it was really drawn
    g.priv.runningGear.moved[id] = 1;
    expect(g.fresh()).toEqual([]);
    expect(g.priv.vehicleInstances.meshes().some((m) => m.name.endsWith(':gear') && m.count === 1)).toBe(true);
  });

  it('without the warm both frames draw something new (the check can fail)', async () => {
    (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm = false;
    const g = await setUp();
    expect(g.frame().filter((d) => d.far)).toEqual([]);
    g.fresh();
    const id = g.spawn(WAVE, 1, 11.5);
    g.renderer.snapshot();
    g.renderer.snapshot();
    expect(g.fresh()).toEqual(expect.arrayContaining(['vehicle-part:hull_hull', 'vehicle-part:gun_barrel']));
    g.priv.runningGear.moved[id] = 1;
    expect(g.fresh()).toContain('vehicle-part:hull_hull:gear');
  });

  it('nothing of it is in view, it lasts one frame, and the sets cull again after it', async () => {
    const g = await setUp();
    const first = g.frame();
    const far = first.filter((d) => d.far);
    // The wave's type through its three sets (hull parked, hull moving, gun) and its outline.
    expect(far.map((d) => d.name).filter((n) => n.startsWith('vehicle-part:')).length).toBeGreaterThanOrEqual(3);
    expect(far.some((d) => !d.name.startsWith('vehicle-part:'))).toBe(true);
    expect(far.filter((d) => d.inView || d.culls)).toEqual([]);
    const second = g.frame();
    expect(second.filter((d) => d.far)).toEqual([]);
    expect(g.priv.vehicleInstances.meshes().every((m) => m.frustumCulled)).toBe(true);
    expect(g.priv.scene.children.filter((c) => c.position.x < -1000)).toEqual([]);
    expect(g.priv.vehicleMeshEntities.size).toBe(1);
  });

  it('compiles the death of a type nobody on the field is of', async () => {
    const g = await setUp();
    g.frame();
    expect(g.priv.programWarmer?.warmed.has(WAVE)).toBe(true);
  });

  /** The sets drawing `id`'s own geometry. */
  const setsOf = (g: Awaited<ReturnType<typeof setUp>>, id: string): THREE.InstancedMesh[] => {
    const geometries = new Set<string>();
    g.priv.vehicleMeshTemplates.get(id)?.root.traverse((o) => (o as THREE.Mesh).isMesh && geometries.add((o as THREE.Mesh).geometry.uuid));
    expect(geometries.size).toBeGreaterThan(0);
    return g.priv.vehicleInstances.meshes().filter((m) => geometries.has(m.geometry.uuid));
  };

  it('a build-menu type, whose pictures are not decoded, is left alone', async () => {
    const g = await setUp();
    g.frame();
    expect(setsOf(g, ORDERED)).toEqual([]);
    expect(setsOf(g, WAVE).length).toBeGreaterThan(0);
  });

  it('a swarm, which its own batch draws, is left alone', async () => {
    const g = await setUp();
    g.priv.swarmBatches.set(WAVE, { dispose(): void {} });
    g.frame();
    expect(setsOf(g, WAVE)).toEqual([]);
  });

  it('a type that lands after the first frame is not warmed in play', async () => {
    const g = await setUp();
    g.frame();
    g.priv.vehicleMeshTemplates.set('gun_truck', await template('gun_truck'));
    expect(g.frame().filter((d) => d.far)).toEqual([]);
  });

  it('nor does the first type to land, when the first frame found none', async () => {
    const g = await setUp([]);
    g.frame();
    g.priv.vehicleMeshTemplates.set(WAVE, await template(WAVE));
    expect(g.frame().filter((d) => d.far)).toEqual([]);
  });
});

/**
 * The memory rule on made-up missions. Pictures are plain sizes: nothing here uploads one. The limit is 865 MiB of what the renderer counts, of which
 * the shadow map is 64 (the default 4096 square) and a 2048 x 2048 picture with its mips 21.33.
 */
describe('GH-3167: the first frame stops before the mission would pass its graphics memory limit', () => {
  const SMALL = 'attack_drone';
  /** A picture of `mib` MiB, mips included. */
  const picture = (mib: number): THREE.Texture => new THREE.Texture({ width: 1024, height: mib * 192 } as unknown as HTMLImageElement);
  const paint = (root: THREE.Object3D, mib: number): void => {
    const map = picture(mib);
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) ((o as THREE.Mesh).material as THREE.MeshStandardMaterial).map = map;
    });
  };
  /** Three wave types of 50, 60 and 1 MiB, brought in that order (the player's own is not named, and still comes first); `ballast` MiB of everything else, held by `where`. */
  async function mission(ballast: number, where: 'scene' | 'soldiers' | 'buildings' | 'ruins' | 'own vehicle') {
    const g = await setUp([SMALL, 'technical', FIELDED, 'gun_truck'], { vehicleOrder: ['technical', 'gun_truck', SMALL] });
    const p = g.priv as unknown as Record<string, Map<string, unknown>>;
    const t = (id: string): THREE.Object3D => (g.priv.vehicleMeshTemplates.get(id) as VehicleMeshTemplate).root;
    for (const [id, mib] of [[FIELDED, 1], ['technical', 50], ['gun_truck', 60], [SMALL, 1]] as const) paint(t(id), mib);
    const box = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: picture(ballast) }));
    if (where === 'scene') g.priv.scene.add(box);
    // A whole template as far as a clone reads one: GH-3181's first frame stands a figure of every soldier type too.
    else if (where === 'soldiers') p.meshUnitTemplates.set('x', [{ root: box, clips: new Map(), clipScale: new Map() }]);
    else if (where === 'buildings') p.buildingMeshIdleTemplates.set('x', { root: box });
    else if (where === 'ruins') p.buildingMeshWreckTemplates.set('x', { root: box });
    else paint(t(FIELDED), ballast);
    g.frame();
    const names = ['technical', 'gun_truck', SMALL].filter((id) => {
      const geometries = new Set<string>();
      t(id).traverse((o) => (o as THREE.Mesh).isMesh && geometries.add((o as THREE.Mesh).geometry.uuid));
      return g.priv.vehicleInstances.meshes().some((m) => geometries.has(m.geometry.uuid));
    });
    const own = (seam.frames[0] as Draw[]).some((d) => d.far);
    return { names, own };
  }

  it('one with room draws every type', async () => {
    expect(await mission(656, 'scene')).toEqual({ names: ['technical', 'gun_truck', SMALL], own: true });
  });
  it.each(['scene', 'soldiers', 'buildings', 'ruins', 'own vehicle'] as const)(
    'one that would pass it draws the types that come first, and leaves the rest as they were: counted in the %s',
    async (where) => {
      expect(await mission(706, where)).toEqual({ names: ['technical'], own: true });
    }
  );
  it('one already over it draws nothing extra, not even what the player has on the field', async () => {
    expect(await mission(806, 'scene')).toEqual({ names: [], own: false });
  });
});
