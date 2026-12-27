/**
 * GH-943 P2 (T1): the material seam. `adoptNodeMaterials` swaps a legacy material for its node twin (`RenderBackend.materials`) on a
 * node boot, before the first census, and again at every rebuild that makes a ground, chunk or decor mesh; a legacy boot never
 * reaches the kit. The production kit is all `null` in T1, so these specs hand the renderer a STUB kit, through a mocked
 * `./backend/node-backend` (node arm) or the renderer's own `nodeMaterialKit` field (legacy arm); production defaults are untouched.
 *
 * Each spec has a one-line falsification, run by hand and listed in the commit message:
 *  - legacy never touches the kit: delete `adoptNodeMaterials`' `if (this.nodeBackend === null) return 0;`;
 *  - the first census sees twins only: move `init`'s `this.adoptNodeMaterials(this.scene)` after `prepare()`;
 *  - adoption survives a rebuild: adopt the ground in `rebuildTerrain` only on a FULL build (skip the splice path); since GH-3100
 *    it is the spec on a map left whole that goes red (a chunked map's collapse cuts its chunks in later frames).
 *
 * Harness: `ThreeRenderer.chunks.test.ts`'s faked `WebGLRenderer` and real `Sim`, plus a stubbed legacy post chain (so a legacy
 * `init` runs headless) and a fake node backend whose census is the real `censusUnported`, run at `prepare` and every `render`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import { QUALITY_PRESETS } from '../quality';
import type { RendererOptions, TerrainTones } from '../api';
import type { MaterialKit, RenderBackend } from './backend/backend';
import { censusUnported, type UnportedHook } from './backend/unported';
import { ThreeRenderer } from './ThreeRenderer';
import { ChunkedMeshLayer } from './terrain/chunk-layer';
import { NULL_P3_SLOTS } from './node-material-adoption';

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

// The legacy chain needs a live GL context; this suite is about materials, so a legacy init gets a stand-in with the members
// `init` and `frame` touch.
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

const seam = vi.hoisted(() => ({ kit: null as MaterialKit | null, created: 0 }));

vi.mock('./backend/node-backend', async () => {
  const { censusUnported: census } = await vi.importActual<typeof import('./backend/unported')>('./backend/unported');
  return {
    createNodeBackend: async (): Promise<{ backend: RenderBackend }> => {
      seam.created++;
      const kit = seam.kit;
      if (kit === null) throw new Error('spec: no stub kit');
      const hooks = new Map<string, UnportedHook>();
      const run = (scene: THREE.Object3D): void => {
        for (const h of census(scene)) hooks.set(`${h.kind}|${h.key}`, h);
      };
      const backend = {
        kind: 'node-webgl2',
        adapter: 'webgl2',
        domElement: {} as HTMLCanvasElement,
        setPixelRatio(): void {},
        getPixelRatio: () => 1,
        setSize(): void {},
        kit: { fog: null, ao: null, bloom: null },
        materials: kit,
        setFog(): void {},
        setOutputMaths(): void {},
        bloom: { setEnabled: () => false, setFade(): void {}, strength: 0, built: false, readPreBloom: async () => null },
        pmrem: {},
        ao: null,
        configure(): void {},
        post: null,
        async prepare(scene: THREE.Scene): Promise<void> {
          run(scene);
        },
        render(scene: THREE.Scene): void {
          run(scene);
        },
        photographGround: async () => null,
        captureView: async () => null,
        whenSubmitted: async () => {},
        unported: () => [...hooks.values()],
        stats: () => ({ calls: 0, triangles: 0 }),
        dispose(): void {},
      };
      return { backend: backend as unknown as RenderBackend };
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

function makeOpts(gpu: RendererOptions['gpu']): RendererOptions {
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
    quality: QUALITY_PRESETS.low,
    environmentLight: false,
    ...(gpu !== undefined ? { gpu } : {}),
  };
}

interface Private {
  scene: THREE.Scene;
  groundMat: THREE.Material & { uniforms: Record<string, { value: unknown }> };
  nodeMaterialKit: MaterialKit | null;
  terrainMesh: THREE.Object3D | null;
  groundLayer: { pendingCount: number; meshAt(c: number): THREE.Mesh | null } | null;
  decorGroup: THREE.Group | null;
  selectionRing: { mesh: THREE.Mesh; material: THREE.ShaderMaterial };
  teamRing: { mesh: THREE.Mesh; material: THREE.ShaderMaterial };
  woundRing: { mesh: THREE.Mesh; material: THREE.ShaderMaterial };
  decorSet: { parts: Map<string, { role: string; geometry: THREE.BufferGeometry }[]> };
}

interface StubKit extends MaterialKit {
  readonly calls: { ground: number; foliage: number; ring: number };
}

/** A stub kit: each factory returns a fresh stock material named after its slot, and counts its calls. */
function stubKit(): StubKit {
  const calls = { ground: 0, foliage: 0, ring: 0 };
  const make = (slot: keyof typeof calls) => (): THREE.Material => {
    calls[slot]++;
    return new THREE.MeshBasicMaterial({ name: `stub-twin-${slot}` });
  };
  return { ...NULL_P3_SLOTS, ground: make('ground'), foliage: make('foliage'), ring: make('ring'), calls };
}

const HOST = { clientWidth: 320, clientHeight: 240, appendChild(): void {} } as unknown as HTMLElement;

/** The legacy keys a twin replaces, as the census names them. */
const ADOPTED_KEYS = /^(rl-ground|rl-foliage-sway|rl-trunk-sway|rl-selection-ring)/;
const adoptedHooks = (hooks: readonly UnportedHook[]): string[] => hooks.filter((h) => ADOPTED_KEYS.test(h.key)).map((h) => `${h.kind}:${h.key}`);

const meshes = (root: THREE.Object3D | null): THREE.Mesh[] =>
  root === null ? [] : (root as THREE.Mesh).isMesh ? [root as THREE.Mesh] : root.children.filter((c): c is THREE.Mesh => (c as THREE.Mesh).isMesh);

/** A size x size map with a one-tile hut at (20, 20), scattered cover, and a stand-in decor set with foliage and trunks. */
function build(size: number, gpu: RendererOptions['gpu'], hutTiles?: number[]): { r: ThreeRenderer; priv: Private; sim: Sim } {
  const sim = new Sim({ seed: 1, width: size, height: size, capacity: 4 });
  const hut = sim.addStructureType({ id: 'hut', hp_per_tile: 80, height_px: 14, color: 'dust.1' });
  sim.addStructure(hut, hutTiles ?? [20 * size + 20]);
  for (let y = 0; y < size; y += 3) for (let x = 0; x < size; x += 3) if (x !== 20 || y !== 20) sim.cover[y * size + x] = 1;
  const r = new ThreeRenderer(sim, makeOpts(gpu));
  const priv = r as unknown as Private;
  const tri = (): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
    g.setIndex([0, 1, 2]);
    return g;
  };
  for (const family of ['grass', 'bush', 'tree', 'desert_tree']) {
    for (let v = 0; v < 3; v++) {
      priv.decorSet.parts.set(`${family}_${v}`, [
        { role: 'foliage', geometry: tri() },
        { role: 'trunk', geometry: tri() },
      ]);
    }
  }
  return { r, priv, sim };
}

const rings = (priv: Private): Array<{ mesh: THREE.Mesh; material: THREE.ShaderMaterial }> => [priv.selectionRing, priv.teamRing, priv.woundRing];

beforeEach(() => {
  seam.kit = null;
  seam.created = 0;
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

// Per-describe timeout: measured 1.1-4.3 s per test under CPU load (5 s default flaked); 15 s = 3x the worst.
describe('a legacy boot never touches the kit', { timeout: 15_000 }, () => {
  it('init, the first build, a collapse splice: no factory is called, every material stays legacy', async () => {
    const kit = stubKit();
    seam.kit = kit;
    const { r, priv, sim } = build(80, undefined);
    // The stub kit handed to a LEGACY renderer: only adoptNodeMaterials' node-only guard keeps it out.
    priv.nodeMaterialKit = kit;
    await r.init(HOST);
    r.frame(1, 0);
    sim.debugDestroyStructure(0);
    r.applyStructureDestroyed(0);
    r.frame(1, 0);
    expect(r.debugTerrainRebuild().full).toBe(false);
    expect(seam.created).toBe(0);
    expect(kit.calls).toEqual({ ground: 0, foliage: 0, ring: 0 });
    const ground = meshes(priv.terrainMesh);
    expect(ground.length).toBe(9);
    for (const m of ground) expect(m.material).toBe(priv.groundMat);
    for (const ring of rings(priv)) expect(ring.mesh.material).toBe(ring.material);
    r.dispose();
  });
});

describe('a node boot adopts before the first census', { timeout: 15_000 }, () => {
  it('right after init: the rings are twins, none is hidden, and the census names no adopted legacy key', async () => {
    const kit = stubKit();
    seam.kit = kit;
    const { r, priv } = build(48, 'webgl2');
    // Rings start hidden (nothing selected); shown here so a census that hid them would be seen doing it.
    for (const ring of rings(priv)) ring.mesh.visible = true;
    await r.init(HOST);
    expect(seam.created).toBe(1);
    expect(r.backendInfo().kind).toBe('node-webgl2');
    expect(adoptedHooks(r.unportedHooks())).toEqual([]);
    for (const ring of rings(priv)) {
      expect(ring.mesh.material).not.toBe(ring.material);
      expect((ring.mesh.material as THREE.Material).name).toBe('stub-twin-ring');
      expect(ring.mesh.visible).toBe(true);
    }
    // One twin per legacy object: three batches, three ring materials.
    expect(kit.calls.ring).toBe(3);
    r.dispose();
  });

  it('the first frame builds the ground and decor and adopts them before its census: one ground twin for every chunk', async () => {
    const kit = stubKit();
    seam.kit = kit;
    const { r, priv } = build(80, 'webgl2');
    await r.init(HOST);
    r.frame(1, 0);
    expect(adoptedHooks(r.unportedHooks())).toEqual([]);
    const ground = meshes(priv.terrainMesh);
    expect(ground.length).toBe(9);
    const twin = ground[0]?.material as THREE.Material;
    expect(twin.name).toBe('stub-twin-ground');
    for (const m of ground) expect(m.material).toBe(twin);
    expect(kit.calls.ground).toBe(1);
    const decor = (priv.decorGroup as THREE.Group).children as THREE.Mesh[];
    expect(decor.map((b) => b.name).sort()).toEqual(['decor-foliage', 'decor-trunk']);
    for (const b of decor) expect((b.material as THREE.Material).name).toBe('stub-twin-foliage');
    // The legacy material keeps owning its uniforms: the debug setters still write the legacy object.
    const legacy = priv.groundMat;
    legacy.uniforms.uRoadOn.value = 1;
    expect(r.setDebugLayerVisible('roads', false)).toBe(1);
    expect(legacy.uniforms.uRoadOn.value).toBe(0);
    // Already hidden: the setter reports no change and the value stays 0.
    expect(r.setDebugLayerVisible('roads', false)).toBe(0);
    expect(legacy.uniforms.uRoadOn.value).toBe(0);
    r.dispose();
  });
});

describe('adoption survives a rebuild', { timeout: 15_000 }, () => {
  it('a collapse splice on a chunked map re-slices chunks and rebuilds the decor, and the census still reads no adopted legacy key', async () => {
    const kit = stubKit();
    seam.kit = kit;
    const { r, priv, sim } = build(80, 'webgl2');
    await r.init(HOST);
    r.frame(1, 0);
    const before = new Set(meshes(priv.terrainMesh));
    sim.debugDestroyStructure(0);
    r.applyStructureDestroyed(0);
    r.frame(1, 0);
    expect(r.debugTerrainRebuild().full).toBe(false);
    // GH-3100: the frame a house falls cuts no chunk; the footprint's comes with the next frame.
    expect(meshes(priv.terrainMesh).filter((m) => !before.has(m))).toHaveLength(0);
    r.frame(1, 0);
    const after = meshes(priv.terrainMesh);
    // The splice really made a new chunk mesh (from the legacy material)...
    expect(after.filter((m) => !before.has(m)).length).toBeGreaterThan(0);
    // ...and every one of them draws the twin, which is still the one twin.
    for (const m of after) expect((m.material as THREE.Material).name).toBe('stub-twin-ground');
    expect(kit.calls.ground).toBe(1);
    expect(adoptedHooks(r.unportedHooks())).toEqual([]);
    expect(adoptedHooks(censusUnported(priv.scene))).toEqual([]);
    for (const b of (priv.decorGroup as THREE.Group).children as THREE.Mesh[]) expect((b.material as THREE.Material).name).toBe('stub-twin-foliage');
    r.dispose();
  });
});

describe('adoption survives a rebuild on a map left whole', { timeout: 15_000 }, () => {
  // GH-3100: on a chunked map a collapse's rebuild cuts no chunk any more, so the spec above no longer reaches the adoption
  // inside `rebuildTerrain` for a splice. A map of 48 x 48 or less rebuilds its ONE mesh there, on every splice.
  it('a collapse splice makes the one ground mesh again, and it is the twin', async () => {
    const kit = stubKit();
    seam.kit = kit;
    const { r, priv, sim } = build(40, 'webgl2');
    await r.init(HOST);
    r.frame(1, 0);
    const before = meshes(priv.terrainMesh);
    expect(before).toHaveLength(1);
    sim.debugDestroyStructure(0);
    r.applyStructureDestroyed(0);
    r.frame(1, 0);
    expect(r.debugTerrainRebuild().full).toBe(false);
    const after = meshes(priv.terrainMesh);
    expect(after).toHaveLength(1);
    expect(after[0], 'the splice made a new mesh').not.toBe(before[0]);
    expect((after[0].material as THREE.Material).name).toBe('stub-twin-ground');
    expect(adoptedHooks(censusUnported(priv.scene))).toEqual([]);
    r.dispose();
  });
});

/**
 * GH-943 P2 T5 (debug round): a ground photograph on a node boot puts each overlay back to what IT was. The node census hides the
 * unported overlay batches (ShaderMaterials) and leaves the ring and zone-band groups shown; the photograph's restore used to read
 * the whole `overlays` layer's state off `overlayBatch.mesh.visible`, so the first minimap photograph hid every ring for the rest of
 * the mission (the node `selection-ring` A/B read 0 px on both node arms while L-matched read 4546). Falsified by each of:
 *  - the old read, `const overlaysWereVisible = this.overlayBatch.mesh.visible;` (with the per-object line deleted): the rings stay hidden;
 *  - deleting the per-object restore line: the census-hidden overlay batch is shown again;
 *  - reading the layer state from `overlayBatch.mesh.visible` with the per-object line kept: the layer flag reads hidden.
 */
describe('a ground photograph on a node boot keeps every overlay as it was', { timeout: 15_000 }, () => {
  interface Overlays {
    overlayBatch: { mesh: THREE.Mesh };
    selectionRingGroup: THREE.Group;
    zoneBandGroup: THREE.Group;
    smokeOutlinesHidden: boolean;
  }

  it('the census-hidden overlay batch stays hidden, and the ring and zone-band groups stay shown', async () => {
    seam.kit = stubKit();
    const { r, priv } = build(48, 'webgl2');
    const o = priv as unknown as Overlays;
    await r.init(HOST);
    r.frame(1, 0);
    // The precondition the defect needs, read rather than assumed: the census hid the unported batch, and not the ring group.
    expect((o.overlayBatch.mesh.material as THREE.Material).type).toBe('ShaderMaterial');
    expect(o.overlayBatch.mesh.visible).toBe(false);
    expect(o.selectionRingGroup.visible).toBe(true);
    expect(o.zoneBandGroup.visible).toBe(true);
    // The photograph runs (it reaches the backend's `photographGround`, which this stub answers with null).
    expect(await r.captureGroundAlbedoAsync(32)).toBeNull();
    expect(o.selectionRingGroup.visible).toBe(true);
    expect(o.zoneBandGroup.visible).toBe(true);
    expect(o.overlayBatch.mesh.visible).toBe(false);
    expect(o.smokeOutlinesHidden).toBe(false);
    r.dispose();
  });

  it('a layer the harness switched off stays off across the photograph, and comes back when it is switched on', async () => {
    seam.kit = stubKit();
    const { r, priv } = build(48, 'webgl2');
    const o = priv as unknown as Overlays;
    await r.init(HOST);
    r.frame(1, 0);
    r.setDebugLayerVisible('overlays', false);
    await r.captureGroundAlbedoAsync(32);
    expect(o.selectionRingGroup.visible).toBe(false);
    expect(o.zoneBandGroup.visible).toBe(false);
    expect(o.smokeOutlinesHidden).toBe(true);
    r.setDebugLayerVisible('overlays', true);
    expect(o.selectionRingGroup.visible).toBe(true);
    r.dispose();
  });
});

describe('a node boot adopts the terrain chunks a collapse cuts one frame at a time (GH-1819, cut C)', { timeout: 30_000 }, () => {
  // A hut on the corner where four 32-tile chunks meet, so its collapse touches four chunks: one is cut in the frame the
  // structure falls (and adopted by `rebuildTerrain`), the other three one a frame by `advanceTerrainChunks`.
  const CORNER = [31 * 80 + 31, 31 * 80 + 32, 32 * 80 + 31, 32 * 80 + 32];

  it('every chunk is a twin once the queue has drained, the ones cut by a later frame included', async () => {
    const kit = stubKit();
    seam.kit = kit;
    const { r, priv, sim } = build(80, 'webgl2', CORNER);
    await r.init(HOST);
    r.frame(1, 0);
    const twinName = 'stub-twin-ground';
    const all = (): THREE.Mesh[] => meshes(priv.terrainMesh);
    expect(all().length).toBe(9);
    for (const m of all()) expect((m.material as THREE.Material).name).toBe(twinName);
    sim.debugDestroyStructure(0);
    r.applyStructureDestroyed(0);
    r.frame(1, 0);
    const layer = priv.groundLayer as NonNullable<Private['groundLayer']>;
    expect(layer.pendingCount, 'a corner collapse leaves chunks waiting after its own frame').toBeGreaterThanOrEqual(2);
    let frames = 0;
    while (layer.pendingCount > 0 && frames < 10) {
      r.frame(1, 0);
      frames++;
      // after EACH frame, every chunk the scene draws carries the twin, never the stock ground material
      for (const m of all()) {
        expect(m.material, `frame ${frames}: a chunk cut this frame is still the legacy material`).not.toBe(priv.groundMat);
        expect((m.material as THREE.Material).name).toBe(twinName);
      }
    }
    expect(layer.pendingCount).toBe(0);
    expect(frames).toBeGreaterThanOrEqual(2);
    r.dispose();
  });

  it('a legacy boot is untouched: the chunks cut a frame at a time keep the legacy material and no factory is called', async () => {
    const kit = stubKit();
    seam.kit = kit;
    const { r, priv, sim } = build(80, undefined, CORNER);
    priv.nodeMaterialKit = kit;
    await r.init(HOST);
    r.frame(1, 0);
    sim.debugDestroyStructure(0);
    r.applyStructureDestroyed(0);
    r.frame(1, 0);
    const layer = priv.groundLayer as NonNullable<Private['groundLayer']>;
    // bounded: a renderer that stopped cutting must fail here, not hang the run (GH-3100)
    for (let f = 0; f < 32 && layer.pendingCount > 0; f++) r.frame(1, 0);
    expect(layer.pendingCount).toBe(0);
    for (const m of meshes(priv.terrainMesh)) expect(m.material).toBe(priv.groundMat);
    expect(kit.calls).toEqual({ ground: 0, foliage: 0, ring: 0 });
    r.dispose();
  });
});

describe('no frame cuts more than one terrain chunk per layer, by any path (GH-1819, cut C)', { timeout: 60_000 }, () => {
  // RL Mac measured, on Metal, the frame two after a corner collapse paying for several chunks at once. The cause was the
  // minimap's ground photograph: `captureGroundAlbedo` settled the terrain by DRAINING the queue. These pin the frame: whatever
  // else happens in it (a second collapse, a late rebuild from a decor or wreck landing, the minimap's photograph), the ground
  // and the scatter each cut at most one chunk, and a photograph never cuts one.
  const CORNER = [31 * 80 + 31, 31 * 80 + 32, 32 * 80 + 31, 32 * 80 + 32];

  /** Runs `body`, counting the chunks each layer cut inside it. */
  function counting(priv: Private, scatter: () => unknown, body: () => void): { ground: number; scatter: number } {
    const proto = ChunkedMeshLayer.prototype as unknown as { cutChunk: (...a: unknown[]) => void };
    const orig = proto.cutChunk;
    const n = { ground: 0, scatter: 0 };
    proto.cutChunk = function (this: unknown, ...a: unknown[]): void {
      if (this === priv.groundLayer) n.ground++;
      else if (this === scatter()) n.scatter++;
      orig.apply(this, a);
    };
    try {
      body();
    } finally {
      proto.cutChunk = orig;
    }
    return n;
  }

  type Wider = Private & { scatterLayer: unknown; terrainDirty: boolean };

  async function corner(farHut = false): Promise<{ r: ThreeRenderer; priv: Wider; sim: Sim }> {
    seam.kit = stubKit();
    const { r, priv, sim } = build(80, undefined, CORNER);
    if (farHut) sim.addStructure(0, [5 * 80 + 5]); // structure 1, in a chunk of its own (type 0 is `build`'s hut)
    await r.init(HOST);
    r.frame(1, 0);
    return { r, priv: priv as Wider, sim };
  }

  it('a corner collapse: one chunk per layer on every frame, a forced late rebuild and a second collapse included', async () => {
    const { r, priv, sim } = await corner();
    const layer = priv.groundLayer as NonNullable<Private['groundLayer']>;
    sim.debugDestroyStructure(0);
    r.applyStructureDestroyed(0);
    const seen: number[] = [];
    for (let f = 0; f < 8; f++) {
      if (f === 1) priv.terrainDirty = true; // a decor or wreck template landing: a rebuild with no tile changed
      if (f === 2) r.applyStructureDestroyed(0); // the event arrives again
      const n = counting(priv, () => priv.scatterLayer, () => r.frame(1, 0));
      expect(n.ground, `frame ${f}: ground chunks cut`).toBeLessThanOrEqual(1);
      expect(n.scatter, `frame ${f}: scatter chunks cut`).toBeLessThanOrEqual(1);
      seen.push(n.ground);
    }
    expect(layer.pendingCount).toBe(0);
    // the pin is not vacuous: the queue really took several frames, one chunk each
    expect(seen.filter((c) => c === 1).length).toBeGreaterThanOrEqual(3);
    r.dispose();
  });

  it('a photograph that settles a collapse, then a SECOND collapse before the next frame: neither rebuild cuts a chunk (GH-3100), and none is lost', async () => {
    const { r, priv, sim } = await corner(true);
    const layer = priv.groundLayer as NonNullable<Private['groundLayer']>;
    sim.debugDestroyStructure(0);
    r.applyStructureDestroyed(0);
    const n = counting(priv, () => priv.scatterLayer, () => {
      // the minimap's photograph settles the first collapse (this stand-in holds no photograph to keep, so the ask rebuilds) ...
      try { r.captureGroundAlbedo(64); } catch { /* the stand-in has no render target */ }
      // ... and a second structure falls before the frame comes: its rebuild is in `frame()`. A rebuild cuts no chunk itself.
      sim.debugDestroyStructure(1);
      r.applyStructureDestroyed(1);
      r.frame(1, 0);
    });
    expect(n.ground, 'ground chunks cut between the previous frame and this one').toBe(0);
    expect(n.scatter, 'scatter chunks cut between the previous frame and this one').toBe(0);
    expect(layer.pendingCount, 'the corner\'s four chunks and the far hut\'s wait').toBeGreaterThanOrEqual(4);
    // nothing is lost: both collapses' chunks are queued and cut one a frame after
    for (let f = 0; f < 8 && layer.pendingCount > 0; f++) {
      const m = counting(priv, () => priv.scatterLayer, () => r.frame(1, 0));
      expect(m.ground).toBeLessThanOrEqual(1);
    }
    expect(layer.pendingCount).toBe(0);
    r.dispose();
  });

  it('the minimap\'s photograph never drains the queue: a photograph and the frame after it cut at most one chunk per layer between them', async () => {
    const { r, priv, sim } = await corner();
    const layer = priv.groundLayer as NonNullable<Private['groundLayer']>;
    sim.debugDestroyStructure(0);
    r.applyStructureDestroyed(0);
    let firstInterval = -1;
    for (let f = 0; f < 8; f++) {
      const waiting = layer.pendingCount;
      // the photograph BEFORE the frame (the minimap redraws between frames), then the frame
      const between = counting(priv, () => priv.scatterLayer, () => {
        // The fake WebGL renderer cannot draw the photograph itself (no render target); what is under test is what the photograph
        // does to the terrain BEFORE it draws, which is settle it.
        try { r.captureGroundAlbedo(64); } catch { /* the stand-in has no render target */ }
        r.frame(1, 0);
      });
      expect(between.ground, `interval ${f}: ground chunks cut by a photograph and its frame`).toBeLessThanOrEqual(1);
      expect(between.scatter, `interval ${f}: scatter chunks cut by a photograph and its frame`).toBeLessThanOrEqual(1);
      expect(layer.pendingCount, `interval ${f}: the queue only shrinks, one at a time`).toBeGreaterThanOrEqual(waiting - 1);
      if (f === 0) firstInterval = between.ground;
    }
    // the first photograph came with a collapse still to build: it did the rebuild, which cuts no chunk (GH-3100), and the frame
    // after it cut the first one
    expect(firstInterval).toBe(1);
    expect(layer.pendingCount).toBe(0);
    r.dispose();
  });
});
