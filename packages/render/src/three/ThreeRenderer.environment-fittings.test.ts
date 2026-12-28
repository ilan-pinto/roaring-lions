/**
 * GH-3301: the garrison flags, the tunnel pieces, a half-built field work and the garrison floor slab take the sky, built through
 * the shipped paths and read back off the material that draws. GL-free: the sky is a stand-in texture from a node PMREM host.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { fx, Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { QUALITY_PRESETS } from '../quality';
import type { MaterialKit, RenderBackend } from './backend/backend';
import { ENV_CLASSES, type EnvClass } from './environment-classes';
import type { NodePmremHost } from './environment';
import { ThreeRenderer } from './ThreeRenderer';
import { NULL_P3_SLOTS } from './node-material-adoption';
import { isTwin } from './twin-identity';
import type { TunnelProps } from './tunnel-props';
import type { BuildingMeshTemplate } from './units/mesh-building';

const sky = vi.hoisted(() => ({ texture: null as unknown }));
const seam = vi.hoisted(() => ({ kit: null as unknown }));

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    shadowMap = { enabled: false, type: actual.PCFShadowMap };
    info = { reset(): void {}, render: { calls: 0, triangles: 0 }, autoReset: true };
    setClearColor(): void {}
    setPixelRatio(): void {}
    getPixelRatio(): number {
      return 1;
    }
    setSize(): void {}
    render(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

vi.mock('./post-chain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./post-chain')>();
  return {
    ...actual,
    createPostChain: () => ({
      setFogPass(): void {},
      setAoPass(): void {},
      setBloomPass(): void {},
      setSize(): void {},
      render(): void {},
      dispose(): void {},
      vignette: { enabled: false },
      grade: { apply(): void {}, enabled: false },
    }),
  };
});

vi.mock('./backend/node-backend', () => ({
  createNodeBackend: async (): Promise<{ backend: RenderBackend }> => {
    const backend = {
      kind: 'node-webgl2',
      adapter: 'webgl2',
      domElement: {} as HTMLCanvasElement,
      setPixelRatio(): void {},
      getPixelRatio: () => 1,
      setSize(): void {},
      kit: { fog: null, ao: null, bloom: null },
      materials: seam.kit,
      setFog(): void {},
      setOutputMaths(): void {},
      bloom: { setEnabled: () => false, setFade(): void {}, strength: 0, built: false, readPreBloom: async () => null },
      pmrem: { isNodePmremHost: true, bake: () => ({ texture: sky.texture, dispose(): void {} }) },
      ao: null,
      configure(): void {},
      post: null,
      async prepare(): Promise<void> {},
      render(): void {},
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

// The construction GLB is not under test: a one-box template stands for it, so the loader's own adoption is what is read.
vi.mock('./units/mesh-building', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-building')>();
  return {
    ...actual,
    loadBuildingMeshTemplate: async (): Promise<BuildingMeshTemplate> => {
      const geometry = new THREE.BoxGeometry(6, 6, 6).translate(0, 3, 0);
      const material = new THREE.MeshStandardMaterial();
      const root = new THREE.Group();
      root.add(new THREE.Mesh(geometry, material));
      return { root, materials: [material], geometries: [geometry] };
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
  quality: QUALITY_PRESETS.high,
};
const HOST = { clientWidth: 320, clientHeight: 240, appendChild(): void {} } as unknown as HTMLElement;
const W = 16;

interface Private {
  scene: THREE.Scene;
  environment: { attach(host: NodePmremHost): void } | null;
  garrisonBanners: { mesh: THREE.Mesh };
  tunnelProps: TunnelProps;
  buildingMeshConstructionTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshIdleTemplates: Map<string, BuildingMeshTemplate>;
  buildingConstruction: Map<number, { clip: { materials: readonly THREE.Material[] } }>;
  garrisonFloors: Map<number, THREE.Mesh>;
  stepConstructionSite(s: number, t: BuildingMeshTemplate, typeId: string, elevation: unknown): void;
  retained: { elevation: unknown };
  updateBuildingMeshes(): void;
  syncGarrisonFloors(want: ReadonlySet<number>): void;
}

function make(extra: Partial<RendererOptions> = {}, typeId = 'house') {
  const sim = new Sim({ seed: 1, width: W, height: W, capacity: 8 });
  const type = sim.addStructureType({ id: typeId, hp_per_tile: 200, height_px: 22, color: 'limestone.3', garrison_slots: 4, floors: 2 });
  const s = sim.addStructure(type, [5 * W + 5, 5 * W + 6, 6 * W + 5, 6 * W + 6]);
  const r = new ThreeRenderer(sim, { ...OPTS, ...extra });
  return { sim, s, r, priv: r as unknown as Private };
}

/** A legacy renderer with its sky painted: a stand-in host, since the legacy PMREM needs a context. */
function lit(extra: Partial<RendererOptions> = {}, typeId = 'house') {
  const made = make(extra, typeId);
  made.priv.environment?.attach({ isNodePmremHost: true, bake: () => ({ texture: sky.texture as THREE.Texture, dispose(): void {} }) });
  return made;
}

/** The sky is on `m`, at `cls`'s strength. */
function expectSky(m: THREE.Material, cls: EnvClass, what: string): void {
  const std = m as THREE.MeshStandardMaterial;
  expect(std.envMap, `${what}: the sky`).toBe(sky.texture);
  expect(std.envMapIntensity, `${what}: ${cls}`).toBe(ENV_CLASSES[cls].intensity);
}

const meshMaterials = (root: THREE.Object3D): THREE.Material[] => {
  const out: THREE.Material[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push((o as THREE.Mesh).material as THREE.Material);
  });
  return out;
};

function tunnelPieces(priv: Private): THREE.Material[] {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const route = { alive: true, contactLevel: 2, ventOpen: true, progressTiles: 9, lengthTiles: 9, mouth: [3, 3], vent: [8, 8], digHead: [6, 6], digHeadSeen: true };
  const set = { parts: new Map([['tunnel_mouth', [{ geometry }]], ['tunnel_vent', [{ geometry }]]]) };
  const n = priv.tunnelProps.update({ routes: [route], groundY: () => 0 } as never, set as never);
  expect(n, 'pieces placed').toBe(2);
  return meshMaterials(priv.tunnelProps.group);
}

/** Stands a half-built site up through the loader and the per-frame step, and returns the template's and the clip's materials. */
async function halfBuilt(made: ReturnType<typeof lit>): Promise<{ template: THREE.Material[]; clip: THREE.Material[] }> {
  const { r, priv, s, sim } = made;
  await r.loadBuildingConstructionMesh('kdf_outpost', 'kdf_outpost_construction.glb');
  const template = priv.buildingMeshConstructionTemplates.get('kdf_outpost');
  if (!template) throw new Error('no construction template');
  sim.structures.progress[s] = fx.from(0);
  priv.stepConstructionSite(s, template, 'kdf_outpost', priv.retained.elevation);
  const site = priv.buildingConstruction.get(s);
  if (!site) throw new Error('no site');
  return { template: [...template.materials], clip: [...site.clip.materials] };
}

function floorSlab(made: ReturnType<typeof lit>): THREE.Material {
  const { priv, s } = made;
  const geometry = new THREE.BoxGeometry(6, 6, 6).translate(0, 3, 0);
  const material = new THREE.MeshStandardMaterial();
  const root = new THREE.Group();
  root.add(new THREE.Mesh(geometry, material));
  priv.buildingMeshIdleTemplates.set('house', { root, materials: [material], geometries: [geometry] });
  priv.updateBuildingMeshes();
  priv.syncGarrisonFloors(new Set([s]));
  const slab = priv.garrisonFloors.get(s);
  if (!slab) throw new Error('no floor slab');
  return slab.material as THREE.Material;
}

beforeEach(() => {
  sky.texture = new THREE.Texture();
  seam.kit = null;
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    disconnect(): void {}
  });
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GH-3301: the sky light on what the renderer builds beside the units', () => {
  it('the garrison flags take the units\' cloth class', () => {
    const { r, priv } = lit();
    expectSky(priv.garrisonBanners.mesh.material as THREE.Material, 'unitDielectric', 'flag');
    r.dispose();
  });

  it('the tunnel pieces take the scenery class', () => {
    const { r, priv } = lit();
    const mats = tunnelPieces(priv);
    expect(mats.length).toBeGreaterThan(0);
    for (const m of mats) expectSky(m, 'prop', 'tunnel piece');
    r.dispose();
  });

  it('a half-built field work takes the building class: the template, and the clipped clones that draw', async () => {
    const made = lit({}, 'kdf_outpost');
    const { template, clip } = await halfBuilt(made);
    expect(clip.length).toBeGreaterThan(0);
    for (const m of template) expectSky(m, 'building', 'construction template');
    for (const m of clip) expectSky(m, 'building', 'site clone');
    made.r.dispose();
  });

  it('the clipped clones are in the registry, so the environment layer reaches them', async () => {
    const made = lit({}, 'kdf_outpost');
    const { clip } = await halfBuilt(made);
    made.r.setDebugLayerVisible('environment', false);
    for (const m of clip) expect((m as THREE.MeshStandardMaterial).envMapIntensity).toBe(0);
    made.r.dispose();
  });

  it('the floor slab under a garrison takes the building class, as its walls do', () => {
    const made = lit();
    expectSky(floorSlab(made), 'building', 'floor slab');
    made.r.dispose();
  });

  it('`&envlight=0` draws the old look: none of them is given a sky', async () => {
    const made = lit({ environmentLight: false }, 'kdf_outpost');
    const { template, clip } = await halfBuilt(made);
    const house = lit({ environmentLight: false });
    const all = [made.priv.garrisonBanners.mesh.material as THREE.Material, ...tunnelPieces(made.priv), ...template, ...clip, floorSlab(house)];
    for (const m of all) expect((m as THREE.MeshStandardMaterial).envMap).toBeNull();
    made.r.dispose();
    house.r.dispose();
  });
});

describe('GH-3301: the flag on the node backend', () => {
  async function boot(extra: Partial<RendererOptions> = {}) {
    const WG = await import('three/webgpu');
    const TSL = await import('three/tsl');
    const { createNodeBannerMaterial } = await import('./units/garrison-banner.node');
    const { MATERIAL_MATHS } = await import('./material-maths');
    const kit: MaterialKit = {
      ...NULL_P3_SLOTS,
      ground: null,
      foliage: null,
      ring: null,
      banner: (legacy) => {
        const banner = legacy as THREE.MeshStandardMaterial & { rlBanner: never };
        return createNodeBannerMaterial({ W: WG, TSL, maths: MATERIAL_MATHS.banner }, banner, banner.rlBanner);
      },
    };
    seam.kit = kit;
    const made = make({ gpu: 'webgl2', ...extra });
    await made.r.init(HOST);
    const twin = made.priv.garrisonBanners.mesh.material as THREE.MeshStandardMaterial;
    expect(isTwin(twin), 'the flag draws its twin').toBe(true);
    return { ...made, twin };
  }

  it('the twin that draws carries the sky at the same strength, and the environment layer reaches it', async () => {
    const { r, twin } = await boot();
    expectSky(twin, 'unitDielectric', 'flag twin');
    r.setDebugLayerVisible('environment', false);
    expect(twin.envMapIntensity).toBe(0);
    r.setDebugLayerVisible('environment', true);
    expect(twin.envMapIntensity).toBe(ENV_CLASSES.unitDielectric.intensity);
    r.dispose();
  });

  it('`&envlight=0`: the twin has no sky', async () => {
    const { r, twin } = await boot({ environmentLight: false });
    expect(twin.envMap).toBeNull();
    r.dispose();
  });
});
