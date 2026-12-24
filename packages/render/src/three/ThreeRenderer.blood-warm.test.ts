/**
 * GH-3117: on a node boot the frame of a mission's first fallen man, and of its first wounded man, asks the GPU for no new pipeline.
 *
 * WebGPU has no usable "compile this for later" here (`units/node-draw-warm.ts` says why), so the warm is a REAL draw: a man already
 * bleeding, far outside the view, drawn once by the first frame that finds his type loaded, and a standing man beside him if nobody on
 * the field is of that type, so that a later wave's arrival is covered too. What a spec can hold is the
 * thing that decides a pipeline: WHAT the backend is handed to draw. The mocked backend below records one key per visible mesh of
 * every render (the material's program key, whether its node twin is the one drawn, instanced or skinned, the stencil and
 * blend state, the vertex attributes), and
 * the claim is that the frames after the fall add no key. Real pipelines are counted on Metal by `tools/blood-programs.mjs GPU=webgpu`.
 *
 * Falsified by hand, each red: drop the `warmSoldiersOnNode` call; skip `ensureSpatter` there; skip the probe's `queueNodeAdoption`;
 * skip the outline's stencil; skip the wounded type; draw it in view; ignore `__rlProgramWarm`; draw the whole soldier;
 * draw only the wounded man's stain; cut the blood from the node twin (`legacyOf` in `bloodifyEntity`); leave the probe culled
 * (`frustumCulled` true); never take it out; take it out of a frame that drew nothing; no standing man for a type not on the field; a
 * standing man for every type; a late type all in one frame; no second look when a type lands or is decoded; a cold type; civilians; the
 * wound ring not shown, or shown for ever. One stays green, and is no change: with Blood off a template has no parts to cut, so dropping
 * the `bleeds` test there draws nothing more.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { QUALITY_PRESETS } from '../quality';
import type { RendererOptions, TerrainTones } from '../api';
import type { MaterialKit, RenderBackend } from './backend/backend';
import { ThreeRenderer } from './ThreeRenderer';
import { isTwin, legacyOf, TWIN_LEGACY_KEY } from './twin-identity';
import type { MeshFaction } from './units/mesh-role';
import { parseFixture } from './units/mesh-fixture';
import { BLOOD_RECORD_KEY } from './units/blood-maths';
import { NodeDrawWarm } from './units/node-draw-warm';

/** One mesh of one render, as the backend was handed it. */
interface Draw {
  key: string;
  blood: boolean;
  spatter: boolean;
  /** Its centre is inside the camera's view: a player could see it. */
  inView: boolean;
  culled: boolean;
  /** Part of the warm's figure, standing off the map. */
  far: boolean;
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
          const material = mesh.material as THREE.Material;
          const inView = frustum.containsPoint(new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld));
          const legacy = legacyOf(material, mesh);
          const kind = `${legacy.type}|twin ${isTwin(material)}|instanced ${mesh.isInstancedMesh === true}|skinned ${(o as THREE.SkinnedMesh).isSkinnedMesh === true}|stencil ${legacy.stencilWrite} ${legacy.stencilZPass}|side ${legacy.side}|transparent ${legacy.transparent}`;
          frame.push({
            key: `${kind}|${legacy.customProgramCacheKey().length > 400 ? legacy.name : legacy.customProgramCacheKey()}|${Object.keys(mesh.geometry.attributes).sort().join(',')}`,
            blood: legacy.userData[BLOOD_RECORD_KEY] !== undefined,
            spatter: mesh.name === 'rl-blood-spatter',
            inView,
            culled: mesh.frustumCulled && !inView,
            far: mesh.matrixWorld.elements[12] < -1000,
          });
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

/** The fixture's one-triangle figure with a man's torso: its two bones take the names a kit rig gives a pelvis and a spine. */
vi.mock('./units/mesh-unit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-unit')>();
  return {
    ...actual,
    loadMeshUnitTemplate: async (url: string, faction: MeshFaction, textured: boolean, _cold: boolean, tiers: undefined, kitOn: boolean, surfaces: never) => {
      const gltf = await parseFixture({ roleName: 'uniform', clipName: ['idle', 'down'] });
      const bones: THREE.Object3D[] = [];
      gltf.scene.traverse((o) => {
        if ((o as THREE.Bone).isBone) bones.push(o);
      });
      ['f0_pelvis', 'f0_spine'].forEach((name, k) => {
        const bone = bones[k];
        if (bone === undefined) throw new Error('spec: the fixture has fewer than two bones');
        for (const clip of gltf.animations) for (const t of clip.tracks) if (t.name.startsWith(`${bone.name}.`)) t.name = name + t.name.slice(bone.name.length);
        bone.name = name;
      });
      const built = actual.buildMeshUnitTemplate(gltf, faction, url, textured, tiers, kitOn, surfaces);
      // The shipped wounded man is not the standing man's material (his albedo floor, his culling): his programs are his own here too.
      if (url.includes('wounded')) for (const m of built.materials) m.side = THREE.DoubleSide;
      // A type of its own look, for the same reason: what it needs must not be covered by the squad's.
      if (url.includes('late')) for (const m of built.materials) m.side = THREE.BackSide;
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
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};
const opts = (blood: boolean, quality: RendererOptions['quality']): RendererOptions => ({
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
  quality,
  environmentLight: false,
  gpu: 'webgpu',
  blood,
});

const MAN: UnitTypeJson = {
  id: 'inf_squad',
  role: 'infantry',
  hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 }, wounds: { wound_chance: 1, bleed_s: 60, type: 'wounded_kdf' } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 10, signature: 0.6 },
};
const WOUNDED: UnitTypeJson = {
  id: 'wounded_kdf',
  role: 'wounded',
  hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } },
  mobility: { speed_tiles_s: 0.5 },
  sensors: { optics: 1, sight_tiles: 6, signature: 0.6 },
};

const CIVILIAN: UnitTypeJson = {
  id: 'civilians',
  role: 'infantry',
  hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 6, signature: 0.6 },
};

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
const childCount = (r: ThreeRenderer): number => (r as unknown as { scene: THREE.Scene }).scene.children.length;

async function boot({ blood = true, quality = QUALITY_PRESETS.high as RendererOptions['quality'] } = {}) {
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const man = sim.addUnitType(MAN);
  const wounded = sim.addUnitType(WOUNDED);
  const id = sim.spawn(man, 0, fx.from(6.5), fx.from(6.5));
  sim.spawn(man, 0, fx.from(8.5), fx.from(6.5)); // the watcher: the spatter is thrown only where the viewer sees it
  const r = new ThreeRenderer(sim, opts(blood, quality));
  await r.init(HOST);
  Object.assign(r.camera, { x: 8, y: 7, zoom: 1 }); // on the men
  await r.loadMeshUnit('inf_squad', 'inf_squad.glb', 'kdf');
  await r.loadMeshUnit('wounded_kdf', 'wounded_kdf.glb', 'kdf');
  return { sim, r, id, wounded };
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

/** The keys drawn from frame `from` on that no earlier frame drew: what the GPU would be asked to build then, the wounded man's ring included. */
function freshKeys(from: number): string[] {
  const drawn = (list: Draw[][]): Set<string> => new Set(list.flat().filter((d) => !d.culled).map((d) => d.key));
  const known = drawn(frames().slice(0, from));
  return [...drawn(frames().slice(from))].filter((k) => !known.has(k));
}

/** Boots, draws four calm frames, kills the man, then lets a wounded man come on; returns the frame the fall began at. */
async function fall(over: Parameters<typeof boot>[0] = {}) {
  const b = await boot(over);
  for (let i = 0; i < 4; i++) b.r.frame(1, 16);
  const at = frames().length;
  b.sim.debugKill(b.id);
  b.sim.tick();
  for (let i = 0; i < 6; i++) b.r.frame(1, 16);
  b.sim.spawn(b.wounded, 0, fx.from(9.5), fx.from(7.5));
  b.sim.tick();
  b.r.snapshot(); // a unit spawned mid-mission is stood up only once snapshotted
  for (let i = 0; i < 4; i++) b.r.frame(1, 16);
  return { ...b, at };
}

describe('GH-3117: the first bleeding man on a node boot draws only what a frame has already drawn', () => {
  it('the frames after the first fall and the first wounded man hand the backend no new program', async () => {
    const { r, at } = await fall();
    // Not vacuous: a bleeding body, the wounded man's too, and the spatter are really drawn after the fall, in view.
    const after = frames().slice(at).flat();
    expect(after.some((d) => d.blood && d.inView), 'a bleeding body is drawn').toBe(true);
    expect(after.some((d) => d.blood && d.inView && d.key.includes(`side ${THREE.DoubleSide}`)), 'the wounded man is drawn, bleeding').toBe(true);
    expect(after.some((d) => d.spatter), 'the spatter is drawn').toBe(true);
    expect(freshKeys(at)).toEqual([]);
    r.dispose();
  });

  it('the oracle sees it: with the warm off, the fall brings the blood body and the spatter as new programs', async () => {
    (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm = false;
    const { r, at } = await fall();
    const fresh = freshKeys(at);
    expect(fresh.some((k) => k.includes('blood')), fresh.join('\n')).toBe(true);
    expect(fresh.some((k) => k.includes('MeshBasicMaterial') && k.includes('instanced true')), fresh.join('\n')).toBe(true);
    r.dispose();
  });

  it('no player sees the warm: the figure is out of the view, it is drawn as its node twin, and it is gone after one drawn frame', async () => {
    const { r } = await boot();
    r.frame(1, 16);
    const probe = (frames().at(-1) as Draw[]).filter((d) => d.blood);
    expect(probe.length).toBeGreaterThan(0);
    expect(probe.every((d) => !d.inView && !d.culled && d.key.includes('twin true')), JSON.stringify(probe)).toBe(true);
    // A standing man has drawn the rest of himself already: his figure draws only what the cut touched. The wounded man's draws whole.
    const plain = (frames().at(-1) as Draw[]).filter((d) => d.far && !d.blood);
    expect(plain.length, JSON.stringify(plain)).toBe(1); // the wounded man's outline
    const n = childCount(r);
    r.frame(1, 16);
    expect((frames().at(-1) as Draw[]).filter((d) => d.blood)).toEqual([]);
    expect(childCount(r)).toBe(n);
    // The wounded man's ring was shown empty for that one frame too.
    const rings = frames().map((f) => f.filter((d) => d.key.includes('aArc')).length);
    expect(rings, 'ring draws, by frame').toEqual([1, 0]);
    r.dispose();
  });

  it('a type nobody on the field has drawn is warmed with the rest at load: his arrival, and his fall, bring nothing new', async () => {
    const { sim, r } = await boot();
    const late = sim.addUnitType({ ...MAN, id: 'at_team', hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } } });
    await r.loadMeshUnit('at_team', 'at_team_late.glb', 'kdf');
    for (let i = 0; i < 4; i++) r.frame(1, 16);
    // All of him in the FIRST frame, the one behind the loading screen: standing, and bleeding.
    const first = (frames()[0] as Draw[]).filter((d) => d.far && d.key.includes(`side ${THREE.BackSide}`) && !d.key.includes('outline'));
    expect(first.map((d) => d.blood).sort(), JSON.stringify(first)).toEqual([false, true]);
    const at = frames().length;
    const id = sim.spawn(late, 0, fx.from(9.5), fx.from(7.5));
    sim.tick();
    r.snapshot();
    for (let i = 0; i < 3; i++) r.frame(1, 16);
    sim.debugKill(id);
    sim.tick();
    for (let i = 0; i < 3; i++) r.frame(1, 16);
    const after = frames().slice(at).flat().filter((d) => d.inView);
    expect(after.some((d) => d.blood && d.key.includes(`side ${THREE.BackSide}`)), 'he is drawn, bleeding').toBe(true);
    expect(freshKeys(at)).toEqual([]);
    r.dispose();
  });

  it('a type that lands in play is warmed one mesh a frame, and all of it is gone at the end', async () => {
    const { sim, r } = await boot();
    for (let i = 0; i < 4; i++) r.frame(1, 16);
    const n = childCount(r);
    const at = frames().length;
    sim.addUnitType({ ...MAN, id: 'at_team' });
    await r.loadMeshUnit('at_team', 'at_team_late.glb', 'kdf');
    for (let i = 0; i < 12; i++) r.frame(1, 16);
    const far = frames().slice(at).map((f) => f.filter((d) => d.far).length);
    expect(Math.max(...far), JSON.stringify(far)).toBe(1);
    expect(far.reduce((q, k) => q + k, 0), 'the standing man, his outline and the bleeding part').toBe(3);
    expect(childCount(r)).toBe(n);
    r.dispose();
  });

  it('a frame that did not draw the scene does not count: the figure waits for one that does', async () => {
    const { r } = await boot();
    seam.draws = false;
    r.frame(1, 16);
    seam.draws = true;
    r.frame(1, 16);
    expect((frames().at(-1) as Draw[]).some((d) => d.blood && !d.culled)).toBe(true);
    r.dispose();
  });

  it('a figure with nothing to draw is not kept waiting in the scene', () => {
    const scene = new THREE.Scene();
    new NodeDrawWarm().add(scene, new THREE.Group());
    expect(scene.children).toEqual([]);
  });

  it('a map of civilians warms nothing: they never bleed', async () => {
    const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
    sim.spawn(sim.addUnitType(CIVILIAN), 2, fx.from(6.5), fx.from(6.5));
    const r = new ThreeRenderer(sim, opts(true, QUALITY_PRESETS.high));
    await r.init(HOST);
    await r.loadMeshUnit('civilians', 'civilians.glb', 'civilian');
    for (let i = 0; i < 3; i++) r.frame(1, 16);
    // Not vacuous: his figure was stood up (the fog hides him from side 0), which is when a type warms.
    expect((r as unknown as { meshUnitEntities: Map<number, unknown> }).meshUnitEntities.size).toBe(1);
    expect(frames().flat().some((d) => d.blood || d.spatter)).toBe(false);
    // Nor is one who is not on the field yet: loading would pay for every one of their looks.
    await r.loadMeshUnit('civilians_late', 'civilians.glb', 'civilian');
    for (let i = 0; i < 3; i++) r.frame(1, 16);
    expect(frames().flat().some((d) => d.far)).toBe(false);
    r.dispose();
  });

  it('a type whose textures are still encoded waits; decoding it (the player ordered it) warms it', async () => {
    const { sim, r } = await boot();
    sim.addUnitType({ ...MAN, id: 'at_team' });
    await r.loadMeshUnit('at_team', 'at_team_late.glb', 'kdf');
    (r as unknown as { coldUnitTypes: Set<string> }).coldUnitTypes.add('at_team');
    const late = (from: number): number => frames().slice(from).flat().filter((d) => d.far && d.key.includes(`side ${THREE.BackSide}`) && !d.key.includes('outline')).length;
    for (let i = 0; i < 4; i++) r.frame(1, 16);
    expect(late(0)).toBe(0);
    const at = frames().length;
    r.warmUnitMesh('at_team');
    await vi.waitFor(() => expect(r.isUnitMeshCold('at_team')).toBe(false));
    for (let i = 0; i < 8; i++) r.frame(1, 16);
    expect(late(at), 'standing, and bleeding').toBe(2);
    r.dispose();
  });

  it('Blood off draws no figure and no spatter; the low preset (no spatter) warms the body alone', async () => {
    const off = await fall({ blood: false });
    expect(frames().flat().some((d) => d.blood || d.spatter)).toBe(false);
    // The wounded man, not on the field yet, still gets his one standing figure (body and outline): his arrival costs the same.
    expect((frames()[0] as Draw[]).filter((d) => d.far).length).toBe(2);
    off.r.dispose();
    seam.frames = [];
    const low = await fall({ quality: QUALITY_PRESETS.low });
    expect(frames().slice(0, low.at).flat().some((d) => d.blood)).toBe(true);
    expect(frames().flat().some((d) => d.spatter)).toBe(false);
    expect(freshKeys(low.at)).toEqual([]);
    low.r.dispose();
  });
});
