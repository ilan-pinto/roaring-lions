/**
 * GH-3167, case 2: a unit ordered from the build menu has its pictures on the graphics card, and its first draw made ready, before it
 * drives out. The renderer is the shipped one, driven by whole frames. The fake `WebGLRenderer` is a small model of the card: it keeps
 * three's own upload rule (a picture drawn at a version it does not hold goes up WHOLE, in that frame), counts the tiles of a tiled
 * upload, and says so when something draws a picture that is only partly there. Real frame times are Metal's to read, not this spec's.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { markColdTexture, warmColdTextures } from './units/gltf-loader';
import { parseFixture } from './units/mesh-fixture';
import { buildMeshUnitTemplate, type MeshUnitTemplate } from './units/mesh-unit';
import { buildVehicleMeshTemplate, type VehicleMeshEntity, type VehicleMeshTemplate } from './units/mesh-vehicle';
import { parseRigidFixture } from './units/rigid-mesh-fixture';
import { parseRunningGear } from './units/running-gear';
import { RG_TRACK_GEOMETRY_ATTR, RG_WHEEL_GEOMETRY_ATTR } from './units/running-gear-material';

interface Upload {
  readonly kind: 'whole' | 'allocate' | 'tile';
  readonly picture: string;
}
interface Card {
  /** Everything sent since the last `take()`. */
  sent: Upload[];
  /** Pictures drawn while only partly there, by name. */
  torn: string[];
  held: Map<THREE.Texture, { version: number; missing: number }>;
  /** What each render drew, and whether it stands off the map, where the warm figures do. */
  drawn: Map<string, boolean>[];
  lost: boolean;
}
const seam = vi.hoisted(() => ({ card: null as unknown }));
const card = (): Card => seam.card as Card;

/** What `loadVehicleMesh` finds at any address: set by the tests that load a type a second time. */
const loaded = vi.hoisted(() => ({ template: null as unknown, colds: [] as boolean[], warm: null as unknown }));
vi.mock('./units/mesh-vehicle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-vehicle')>();
  return {
    ...actual,
    // As the shipped loader: the fifth argument keeps the pictures encoded; without it they come decoded.
    loadVehicleMeshTemplate: async (...args: unknown[]) => {
      const cold = args[4] === true;
      const made = await (loaded.template as () => Promise<VehicleMeshTemplate>)();
      loaded.colds.push(cold);
      if (!cold) await (loaded.warm as (root: THREE.Object3D) => Promise<unknown>)(made.root);
      return made;
    },
  };
});

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => card().lost };
    }
    forceContextLoss(): void {}
    dispose(): void {}
    initTexture(t: THREE.Texture): void {
      const image = t.image as { width: number; height: number };
      card().sent.push({ kind: 'allocate', picture: t.name });
      card().held.set(t, { version: t.version, missing: Math.ceil(image.width / 512) * Math.ceil(image.height / 512) });
    }
    copyTextureToTexture(_src: THREE.Texture, t: THREE.Texture): void {
      card().sent.push({ kind: 'tile', picture: t.name });
      const h = card().held.get(t);
      if (h === undefined) throw new Error(`tile for ${t.name}, which was never allocated`);
      h.missing--;
    }
    render(scene: THREE.Scene, camera: THREE.Camera): void {
      scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      const frustum = new actual.Frustum().setFromProjectionMatrix(new actual.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const frame = new Map<string, boolean>();
      scene.traverseVisible((o) => {
        const mesh = o as THREE.InstancedMesh;
        if (!mesh.isMesh || Array.isArray(mesh.material)) return;
        const inst = mesh.isInstancedMesh === true;
        if (inst && mesh.count === 0) return;
        const at = new actual.Matrix4();
        if (inst) mesh.getMatrixAt(0, at);
        else at.copy(mesh.matrixWorld);
        const p = new actual.Vector3().setFromMatrixPosition(at);
        if (mesh.frustumCulled && !frustum.containsPoint(p)) return;
        const m = mesh.material as THREE.MeshStandardMaterial;
        frame.set([mesh.name, inst ? mesh.uuid : 'clone', mesh.geometry.uuid, inst ? m.uuid : m.type, m.map?.uuid ?? '-'].join('|'), p.x < -1000);
        const t = m.map;
        if (!t || t.version === 0) return;
        const h = card().held.get(t);
        if (h !== undefined && h.version === t.version) {
          if (h.missing > 0) card().torn.push(t.name);
          return;
        }
        card().sent.push({ kind: 'whole', picture: t.name });
        card().held.set(t, { version: t.version, missing: 0 });
        t.onUpdate?.(t);
      });
      card().drawn.push(frame);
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
};
const unit = (id: string, role: string): UnitTypeJson => ({
  id,
  role,
  hull: { hp: 1800, armor: { front: 700, side: 300, rear: 120 } },
  mobility: { speed_tiles_s: 6, wheeled: false },
  sensors: { optics: 3, sight_tiles: 6, signature: 1 },
});
const GEAR = parseRunningGear(
  { rl_running_gear: { version: 1, wheels: [{ side: 'r', index: 0, centre: [0, 0.4, 1], radius: 0.4, cutRadius: 0.41, steer: false, maxSteerRad: 0 }], tracks: [] } },
  'fixture'
);

interface Priv {
  vehicleMeshTemplates: Map<string, VehicleMeshTemplate>;
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  vehicleMeshEntities: Map<number, VehicleMeshEntity>;
  meshUnitEntities: Map<number, unknown>;
  coldUnitTypes: Set<string>;
  vehicleLoads: Map<string, unknown>;
  meshUnitLoads: Map<string, unknown>;
  reloadHeldMeshUnits(): void;
  swarmBatches: Map<string, unknown>;
  programWarmer: { warmed: Set<string> } | null;
  glRenderer: unknown;
  frameLive: boolean;
  updateVehicleMeshes(alpha: number, dtMs: number): void;
  stepOrderedUnits(): void;
  stepTiledUploads(): void;
  imageDecoder: (b: Blob) => Promise<ImageBitmap>;
  runningGear: { moved: Uint8Array };
  vehicleWarmFigures: { entity: VehicleMeshEntity }[];
  scene: THREE.Scene;
}

const FIELDED = 'mbt_lavi';
const JEEP = 'jeep_shoded';
const EITAN = 'apc_eitan';
const SQUAD = 'inf_squad';
/** Two pictures of 1024 x 1024: an allocation and four tiles each. */
const STEPS = 10;
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** A cold picture as the loader files it: encoded bytes, and a 1x1 stand-in. */
function coldPicture(name: string): THREE.Texture {
  const t = new THREE.Texture();
  t.name = name;
  t.flipY = false;
  markColdTexture(t, new Blob(['png']));
  return t;
}

/** A hull with a wheel cut into it and a gun, a picture of its own on each. */
async function vehicleTemplate(id: string, label = id): Promise<VehicleMeshTemplate> {
  const gltf = await parseRigidFixture({
    parts: [
      { nodeName: 'hull_hull', extrasRole: 'hull' },
      { nodeName: 'gun_barrel', extrasRole: 'hull' },
    ],
    clipNames: ['idle', 'wreck'],
    deathRoot: { parts: ['hull_hull'] },
  });
  const built = buildVehicleMeshTemplate(gltf, id);
  const pictures = { hull_hull: coldPicture(`${label}:hull`), gun_barrel: coldPicture(`${label}:gun`) };
  built.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = (mesh.material as THREE.MeshStandardMaterial).clone();
    (mesh.material as THREE.MeshStandardMaterial).map = mesh.name === 'gun_barrel' ? pictures.gun_barrel : pictures.hull_hull;
    if (mesh.name !== 'hull_hull') return;
    const n = mesh.geometry.getAttribute('position').count;
    mesh.geometry.setAttribute(RG_WHEEL_GEOMETRY_ATTR, new THREE.BufferAttribute(new Float32Array(n), 1));
    mesh.geometry.setAttribute(RG_TRACK_GEOMETRY_ATTR, new THREE.BufferAttribute(new Float32Array(n).fill(-1), 1));
  });
  return { ...built, runningGear: GEAR };
}

/** `ticksLeft` of an item being built; `ahead` is what is in front of it on its line. */
const order = (id: string, ticksLeft = 240, ahead = 0) => ({ unit: id, totalTicks: 240, ticksLeft: ticksLeft + ahead });

async function setUp() {
  seam.card = { sent: [], torn: [], held: new Map(), drawn: [], lost: false } satisfies Card;
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const types: Record<string, number> = {
    [FIELDED]: sim.addUnitType(unit(FIELDED, 'tank')),
    [JEEP]: sim.addUnitType(unit(JEEP, 'vehicle')),
    [EITAN]: sim.addUnitType(unit(EITAN, 'vehicle')),
    [SQUAD]: sim.addUnitType(unit(SQUAD, 'infantry')),
  };
  const renderer = new ThreeRenderer(sim, OPTS);
  const priv = renderer as unknown as Priv;
  const decode = vi.fn(async () => {
    const image = { width: 1024, height: 1024, close: () => void Object.assign(image, { width: 0, height: 0 }) };
    return image as unknown as ImageBitmap;
  });
  priv.imageDecoder = decode;
  loaded.colds = [];
  loaded.warm = (root: THREE.Object3D) => warmColdTextures(root, decode);
  for (const id of [JEEP, EITAN]) {
    priv.vehicleMeshTemplates.set(id, await vehicleTemplate(id));
    priv.coldUnitTypes.add(id);
  }
  const squad = buildMeshUnitTemplate(await parseFixture({ roleName: 'uniform', clipName: 'idle' }), 'kdf');
  const cloth = coldPicture(`${SQUAD}:cloth`);
  squad.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) (m.material as THREE.MeshStandardMaterial).map = cloth;
  });
  priv.meshUnitTemplates.set(SQUAD, [squad]);
  priv.coldUnitTypes.add(SQUAD);
  // A hull on the field from the start, with no picture: what every unit shares (a ring) is then not new when the order arrives.
  const fielded = await vehicleTemplate(FIELDED);
  for (const m of fielded.root.children.flatMap((c) => (c as THREE.Mesh).material ?? [])) (m as THREE.MeshStandardMaterial).map = null;
  priv.vehicleMeshTemplates.set(FIELDED, fielded);
  sim.spawn(types[FIELDED], 0, fx.from(9.5), fx.from(11.5));
  renderer.camera.x = 11;
  renderer.camera.y = 11.5;
  renderer.snapshot();
  renderer.snapshot();
  /** One frame of the app's loop (or a paint by hand): what it sent to the card. */
  const frame = (live = true): Upload[] => {
    card().sent = [];
    renderer.frame(1, 16, live);
    return card().sent;
  };
  const frames = (n: number): Upload[][] => Array.from({ length: n }, () => frame());
  const spawn = (id: string, x = 11.5): number => {
    const e = sim.spawn(types[id], 0, fx.from(x), fx.from(11.5));
    renderer.snapshot();
    renderer.snapshot();
    return e;
  };
  /** The names of what the last frame drew that no frame before it had. */
  const firstDrawn = (): string[] => {
    const all = card().drawn;
    const before = new Set(all.slice(0, -1).flatMap((s) => [...s.keys()]));
    return [...all[all.length - 1].keys()].filter((k) => !before.has(k)).map((k) => k.split('|')[0]);
  };
  /** The parts drawn off the map, for each of the last `n` renders: a warm figure's. */
  const figures = (n: number): string[][] =>
    card().drawn.slice(-n).map((s) => [...s].filter(([k, far]) => far && k.startsWith('vehicle-part')).map(([k]) => k.split('|')[0]).sort());
  frame(); // the mission's first frame, before anything is ordered
  return { sim, renderer, priv, decode, frame, frames, spawn, firstDrawn, figures };
}
const names = (sent: Upload[][]): string[] => sent.flat().map((u) => u.picture);
const whole = (sent: Upload[][]): string[] => sent.flat().filter((u) => u.kind === 'whole').map((u) => u.picture);

afterEach(() => {
  expect(card().torn).toEqual([]); // in every test: nothing ever draws a picture that is only partly there
  delete (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm;
});

describe('GH-3167: an ordered vehicle is on the graphics card before it drives out', () => {
  it('sends one piece a frame while it is built, and its first frame and first metre send and draw nothing new', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    const building = g.frames(STEPS + 6);
    expect(building.map((f) => f.length)).toEqual([...Array(STEPS).fill(1), ...Array(6).fill(0)]);
    expect(whole(building)).toEqual([]);
    g.renderer.setBuildOrders([]); // built: gone from the list in the tick the unit appears
    const id = g.spawn(JEEP);
    expect(g.frame()).toEqual([]);
    expect(g.priv.vehicleMeshEntities.has(id)).toBe(true);
    expect(g.firstDrawn()).toEqual([]);
    g.priv.runningGear.moved[id] = 1;
    g.frame();
    expect(g.firstDrawn()).toEqual([]);
    expect([...card().drawn[card().drawn.length - 1].keys()].some((k) => k.startsWith('vehicle-part:hull_hull:gear'))).toBe(true);
    expect(g.renderer.tiledUploadStats()).toEqual({ queued: 0, pictures: 2, steps: STEPS, finished: 2, rushed: 0 });
  });

  it('makes the first draw ready in three frames, never two of its jobs in one, and takes the figure away', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.frames(STEPS + 1);
    expect(g.priv.programWarmer?.warmed.has(JEEP) ?? false).toBe(false);
    g.frames(1);
    expect(g.priv.programWarmer?.warmed.has(JEEP)).toBe(true);
    g.frames(4);
    expect(g.figures(6)).toEqual([
      [], // the last piece is seen to have landed
      [], // its programs are compiled, nothing is drawn
      ['vehicle-part:gun_barrel', 'vehicle-part:hull_hull'], // parked
      ['vehicle-part:gun_barrel', 'vehicle-part:gun_barrel:gear', 'vehicle-part:hull_hull', 'vehicle-part:hull_hull:gear'], // and moving
      [],
      [],
    ]);
    expect(g.priv.vehicleWarmFigures).toHaveLength(0);
  });

  it('is loaded without a picture on the card, or decoded, until it is ordered (GH-469)', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([]);
    await flush();
    expect(names(g.frames(30))).toEqual([]);
    expect(g.decode).not.toHaveBeenCalled();
    expect(g.renderer.tiledUploadStats().pictures).toBe(0);
  });

  it('a paint made by hand sends nothing, and starts no figure', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    for (let i = 0; i < 5; i++) expect(g.frame(false)).toEqual([]);
    g.frames(STEPS + 1); // its pictures are there, and the figure is due
    for (let i = 0; i < 5; i++) g.frame(false);
    expect(g.figures(5).flat()).toEqual([]);
    expect(g.priv.programWarmer?.warmed.has(JEEP) ?? false).toBe(false);
  });

  it('without the program warm-up (the A/B switch) the pictures still go up in pieces, and no figure stands', async () => {
    const g = await setUp();
    (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm = false;
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    expect(names(g.frames(STEPS + 5))).toHaveLength(STEPS);
    expect(g.figures(STEPS + 5).flat()).toEqual([]);
  });
});

describe('GH-3167: a vehicle that is ready before its pictures', () => {
  it('is drawn in the frame it appears: a started picture is finished, the other goes up whole, as before', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.frames(3);
    g.renderer.setBuildOrders([]);
    const id = g.spawn(JEEP);
    const sent = g.frame();
    expect(g.priv.vehicleMeshEntities.has(id)).toBe(true);
    expect(sent.map((u) => u.kind)).toEqual(['tile', 'tile', 'whole']);
    expect(new Set(sent.map((u) => u.picture)).size).toBe(2);
    expect(g.renderer.tiledUploadStats()).toMatchObject({ queued: 0, rushed: 1 });
    expect(names(g.frames(10))).toEqual([]); // nothing is sent twice, and no figure stands for a type already on the field
    expect(g.priv.vehicleWarmFigures).toHaveLength(0);
  });

  it.each([STEPS, STEPS + 1])('ready between its pictures and its figure (frame %i), it still draws, and no figure follows', async (n) => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.frames(n);
    const id = g.spawn(JEEP);
    expect(g.frame()).toEqual([]);
    expect(g.priv.vehicleMeshEntities.has(id)).toBe(true);
    g.frames(4);
    expect(g.figures(5).flat()).toEqual([]);
  });

  it('ready before its first piece, with a second one being built behind it: it goes up whole, and the queue never touches it again', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.renderer.setBuildOrders([order(JEEP)]); // the second of the pair, now in its own turn
    g.spawn(JEEP);
    expect(g.frame().map((u) => u.kind)).toEqual(['whole', 'whole']);
    expect(names(g.frames(STEPS))).toEqual([]);
  });

  it('on a node boot nothing is queued, and it draws as before', async () => {
    const g = await setUp();
    g.priv.glRenderer = null;
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    // The rig has no node backend to run a whole frame on: the calls a frame makes, in its order.
    const step = (): void => {
      g.priv.updateVehicleMeshes(1, 16);
      g.priv.stepOrderedUnits();
      g.priv.stepTiledUploads();
    };
    g.priv.frameLive = true;
    for (let i = 0; i < 5; i++) step();
    expect(g.renderer.tiledUploadStats()).toMatchObject({ queued: 0, pictures: 0, steps: 0 });
    const id = g.spawn(JEEP);
    step();
    expect(g.priv.vehicleMeshEntities.has(id)).toBe(true);
  });

  it('a squad is sent the same way, and drawn complete when it is early', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(SQUAD)]);
    await flush();
    expect(g.frames(2).map((f) => f.map((u) => u.kind))).toEqual([['allocate'], ['tile']]);
    const id = g.spawn(SQUAD);
    expect(g.frame().map((u) => u.kind)).toEqual(['tile', 'tile', 'tile']);
    expect(g.priv.meshUnitEntities.has(id)).toBe(true);
  });
});

describe('GH-3167: more than one order', () => {
  it('two camps: the one that is ready first goes first, whole, then the other', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(EITAN, 200), order(JEEP, 100)]);
    await flush();
    const sent = names(g.frames(2 * STEPS + 12));
    expect(sent).toHaveLength(2 * STEPS);
    expect(new Set(sent.slice(0, STEPS))).toEqual(new Set([`${JEEP}:hull`, `${JEEP}:gun`]));
    expect(new Set(sent.slice(STEPS))).toEqual(new Set([`${EITAN}:hull`, `${EITAN}:gun`]));
    g.spawn(JEEP, 10.5);
    g.spawn(EITAN, 12.5);
    expect(g.frame()).toEqual([]);
    expect(g.firstDrawn()).toEqual([]);
  });

  it('one that waits behind another on its line is decoded, and sent only when its own turn comes', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP), order(EITAN, 240, 240)]);
    await flush();
    expect(g.decode).toHaveBeenCalledTimes(4);
    const first = names(g.frames(STEPS + 20));
    expect(first.filter((n) => n.startsWith(EITAN))).toEqual([]);
    g.renderer.setBuildOrders([order(EITAN)]);
    expect(names(g.frames(STEPS + 5)).filter((n) => n.startsWith(EITAN))).toHaveLength(STEPS);
  });
});

describe('GH-3167: a picture that is on the card already', () => {
  it('counts as arrived: a second type that shares it sends only its own', async () => {
    const g = await setUp();
    const part = (id: string, name: string): THREE.MeshStandardMaterial => (g.priv.vehicleMeshTemplates.get(id)!.root.getObjectByName(name) as THREE.Mesh).material as THREE.MeshStandardMaterial;
    part(EITAN, 'gun_barrel').map = part(JEEP, 'gun_barrel').map;
    g.renderer.setBuildOrders([order(JEEP, 100), order(EITAN, 200)]);
    await flush();
    const sent = names(g.frames(2 * STEPS + 12));
    expect(sent.filter((n) => n === `${JEEP}:gun`)).toHaveLength(STEPS / 2);
    expect(sent.filter((n) => n === `${EITAN}:hull`)).toHaveLength(STEPS / 2);
    expect(sent).toHaveLength(STEPS * 1.5);
  });
});

describe('GH-3167: a type whose file is loaded again', () => {
  it('in the middle of its upload: the old pictures leave the queue, no figure stands on the new one until it is there', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.frames(3);
    loaded.template = () => vehicleTemplate(JEEP, 'again');
    await g.renderer.loadVehicleMesh(JEEP, 'jeep.glb', { cold: true });
    expect(names(g.frames(6))).toEqual([]);
    expect(g.figures(6).flat()).toEqual([]);
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    expect(new Set(names(g.frames(STEPS + 5)))).toEqual(new Set(['again:hull', 'again:gun']));
    g.spawn(JEEP);
    expect(g.frame()).toEqual([]);
  });

  it('when its figure is due: no figure stands on the new one, which is still encoded', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.frames(STEPS + 1);
    loaded.template = () => vehicleTemplate(JEEP, 'again');
    await g.renderer.loadVehicleMesh(JEEP, 'jeep.glb', { cold: true });
    g.frames(5);
    expect(g.figures(5).flat()).toEqual([]);
  });

  it('while it waits for its turn: the old pictures are never sent', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP, 240, 240)]);
    await flush();
    loaded.template = () => vehicleTemplate(JEEP, 'again');
    await g.renderer.loadVehicleMesh(JEEP, 'jeep.glb', { cold: true });
    g.renderer.setBuildOrders([order(JEEP)]);
    expect(names(g.frames(1))).toEqual([]);
    await flush();
    expect(new Set(names(g.frames(STEPS + 5)))).toEqual(new Set(['again:hull', 'again:gun']));
  });
});

describe('GH-3167: a graphics context that is lost and comes back', () => {
  /** What the renderer's own `webglcontextrestored` handler runs, on an empty card. */
  const restore = (g: Awaited<ReturnType<typeof setUp>>): void => {
    g.priv.vehicleLoads.clear();
    g.priv.vehicleLoads.set(JEEP, { glbUrl: 'jeep.glb' });
    loaded.template = () => vehicleTemplate(JEEP, 'again');
    card().held.clear();
    g.priv.reloadHeldMeshUnits();
  };

  it.each([
    ['in the middle of the upload', 3],
    ['with everything on the card already', STEPS + 1],
  ])('%s: the type is loaded cold again, the old pictures are not sent, the new ones go up in pieces', async (_when, frames) => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.frames(frames);
    restore(g);
    expect(names(g.frames(2))).toEqual([]);
    await flush();
    expect(loaded.colds).toEqual([true]);
    expect(names(g.frames(4))).toEqual([]);
    expect(g.figures(4).flat()).toEqual([]); // no figure on a template that is still encoded
    g.renderer.setBuildOrders([order(JEEP)]); // the next tick
    await flush();
    const again = g.frames(STEPS + 6);
    expect(whole(again)).toEqual([]);
    expect(new Set(names(again))).toEqual(new Set(['again:hull', 'again:gun']));
    g.spawn(JEEP);
    expect(g.frame()).toEqual([]);
    expect(g.firstDrawn()).toEqual([]);
  });

  it('while it waits behind another: loaded cold too', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP, 240, 240)]);
    await flush();
    restore(g);
    await flush();
    expect(loaded.colds).toEqual([true]);
  });

  it('with one on the field, or none on order: loaded decoded, so nothing on the field waits for an order', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.frames(STEPS);
    const id = g.spawn(JEEP);
    g.frame();
    restore(g); // a second one is being built
    await flush();
    g.frame();
    expect(g.priv.vehicleMeshEntities.has(id)).toBe(true);
    g.renderer.setBuildOrders([]);
    g.sim.state.alive[id] = 0;
    g.priv.vehicleMeshEntities.delete(id);
    restore(g);
    await flush();
    expect(loaded.colds).toEqual([false, false]);
  });

  it('a squad on order is loaded cold again when none is on the field, and decoded when one is', async () => {
    const g = await setUp();
    const args = { glbUrl: 'squad.glb', faction: 'kdf', opts: {} };
    const template = g.priv.meshUnitTemplates.get(SQUAD) as readonly MeshUnitTemplate[];
    const load = vi.spyOn(g.renderer, 'loadMeshUnit').mockResolvedValue(undefined);
    g.priv.meshUnitLoads.set(SQUAD, args);
    g.renderer.setBuildOrders([order(SQUAD)]);
    await flush();
    g.priv.reloadHeldMeshUnits();
    g.priv.meshUnitTemplates.set(SQUAD, template);
    const id = g.spawn(SQUAD);
    g.frame();
    expect(g.priv.meshUnitEntities.has(id)).toBe(true);
    g.priv.reloadHeldMeshUnits();
    expect(load.mock.calls.map((c) => c[3])).toEqual([{ cold: true }, { cold: false }]);
  });

  it('while its pictures are being decoded: the old ones are never queued, and the new file is still known to be cold', async () => {
    const g = await setUp();
    let land = (): void => undefined;
    const wait = new Promise<void>((r) => (land = r));
    const decode = g.priv.imageDecoder;
    g.priv.imageDecoder = async (b) => wait.then(() => decode(b));
    g.renderer.setBuildOrders([order(JEEP)]);
    restore(g);
    await flush();
    land();
    await flush();
    expect(names(g.frames(3))).toEqual([]);
    expect(g.priv.coldUnitTypes.has(JEEP)).toBe(true);
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    expect(new Set(names(g.frames(STEPS + 5)))).toEqual(new Set(['again:hull', 'again:gun']));
  });
});

describe('GH-3167: a cancelled order', () => {
  it('before its first piece: nothing reaches the card, and a new order needs no second decode', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    g.renderer.setBuildOrders([]);
    await flush();
    expect(names(g.frames(STEPS))).toEqual([]);
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    expect(names(g.frames(STEPS + 5))).toHaveLength(STEPS);
    expect(g.decode).toHaveBeenCalledTimes(2);
  });

  it('half way: the picture under way is finished, the other stays off, and a new order sends only that one', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    const started = names(g.frames(2))[0];
    g.renderer.setBuildOrders([]);
    expect(names(g.frames(20))).toEqual([started, started, started]);
    expect(g.renderer.tiledUploadStats()).toMatchObject({ queued: 0, pictures: 1, finished: 1, rushed: 0 });
    g.renderer.setBuildOrders([order(JEEP)]);
    const rest = names(g.frames(20));
    expect(rest).toHaveLength(STEPS / 2);
    expect(rest).not.toContain(started);
    g.spawn(JEEP);
    expect(g.frame()).toEqual([]);
    expect(g.firstDrawn()).toEqual([]);
    expect(g.decode).toHaveBeenCalledTimes(2);
  });
});

describe('GH-3167: when the mission or the card goes away', () => {
  it('left in the middle of an upload: nothing more is sent, whether the decode had landed or not', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.frames(3);
    g.renderer.setBuildOrders([order(JEEP), order(EITAN)]);
    card().sent = [];
    g.renderer.dispose();
    await flush();
    expect(card().sent).toEqual([]);
    expect(g.renderer.tiledUploadStats().queued).toBe(0);
  });

  it('left while the figure stands: the figure goes with the scene', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.frames(STEPS + 3);
    expect(g.priv.vehicleWarmFigures).toHaveLength(1);
    const root = g.priv.vehicleWarmFigures[0].entity.root;
    expect(root.parent).toBe(g.priv.scene);
    g.renderer.dispose();
    expect(root.parent).toBeNull();
  });

  it('a lost graphics context starts the pictures again, from the beginning, when it is back', async () => {
    const g = await setUp();
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.frames(3);
    card().lost = true;
    expect(names(g.frames(3))).toEqual([]);
    expect(g.renderer.tiledUploadStats().pictures).toBe(2); // not queued again and again while there is no card
    card().lost = false;
    card().held.clear();
    const again = g.frames(STEPS + 5);
    expect(names(again)).toHaveLength(STEPS);
    expect(whole(again)).toEqual([]);
    g.spawn(JEEP);
    expect(g.frame()).toEqual([]);
  });

  it('a drone swarm is left to three: its batch draws with no first clone to finish the pictures for', async () => {
    const g = await setUp();
    g.priv.swarmBatches.set(JEEP, { dispose: () => undefined, step: () => undefined, drawnCount: () => 0 });
    g.renderer.warmUnitMesh(JEEP);
    g.renderer.setBuildOrders([order(JEEP)]);
    await flush();
    g.priv.swarmBatches.delete(JEEP);
    expect(names(g.frames(STEPS))).toEqual([]);
  });
});
