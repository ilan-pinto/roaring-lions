/**
 * GH-3100: what the frame a house falls pays for, and when the minimap's ground photograph is taken.
 *
 * Three rules, each pinned through the renderer's own `frame()` and `captureGroundAlbedo()`:
 *
 *  1. The frame a house falls cuts NO terrain chunk. Every chunk keeps the mesh it had, in the scene, so that frame draws the old
 *     ground (never a hole); the footprint's chunk is cut by the next frame, and the rest one a frame, oldest first. The frames
 *     that cut them are the renderer's, not the sim's: they come with the game paused, stepped, or frozen by a hit-stop.
 *  2. The photograph is HELD off those frames. An ask while a rebuild is due or a chunk waits is answered with the photograph
 *     already held (the same object, so the minimap redraws nothing) and draws nothing. The first ask with nothing due and
 *     nothing waiting takes one new photograph. After `GROUND_PHOTO_HOLD_TICKS` (one second) of waiting chunks it is taken
 *     anyway and takes that frame's chunk slot; never on a frame whose rebuild is still due.
 *  3. The output pass and the two targets a photograph draws through are made once and kept, so no photograph after the first
 *     compiles a program; `dispose()` releases them.
 *
 * What stays at once, held or not: the first photograph, a map change (`setDecor`, `setElevation`), a late ground texture and
 * the visual gate's `retakeGroundPhoto`.
 *
 * Harness: `ThreeRenderer.material-seam.test.ts`'s faked `WebGLRenderer`, real `Sim` and stubbed post chain, with the render
 * target calls `ThreeRenderer.ground-albedo.test.ts`'s fake has, so a legacy `init`, `frame` and photograph all run headless.
 * Each test has a one-line mutation that turns it red (listed in the commit message).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import { QUALITY_PRESETS } from '../quality';
import type { RendererOptions, TerrainTones } from '../api';
import type { RenderBackend } from './backend/backend';
import { GROUND_PHOTO_HOLD_TICKS, ThreeRenderer } from './ThreeRenderer';
import { NULL_P3_SLOTS } from './node-material-adoption';
import { ChunkedMeshLayer } from './terrain/chunk-layer';

/** What the fake renderer was asked for since the spec last cleared it. */
const gl = vi.hoisted(() => ({ readbacks: 0, sceneRendersIntoTarget: 0, targetsMade: 0, nodePhotographs: 0 }));

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    toneMapping = actual.ACESFilmicToneMapping;
    toneMappingExposure = 1;
    domElement: unknown = {};
    shadowMap = { enabled: false, autoUpdate: true, type: actual.PCFShadowMap };
    info = { reset(): void {}, render: { calls: 0, triangles: 0 }, autoReset: true, programs: [] as unknown[] };
    private target: unknown = null;
    setClearColor(): void {}
    setPixelRatio(): void {}
    getPixelRatio(): number {
      return 1;
    }
    setSize(): void {}
    setRenderTarget(t: unknown): void {
      this.target = t;
    }
    getRenderTarget(): unknown {
      return this.target;
    }
    clear(): void {}
    render(subject: THREE.Object3D): void {
      if ((subject as THREE.Scene).isScene === true && this.target !== null) gl.sceneRendersIntoTarget++;
    }
    readRenderTargetPixels(_t: unknown, _x: number, _y: number, w: number, h: number, buffer: Uint8Array): void {
      gl.readbacks++;
      buffer.fill(7, 0, w * h * 4);
    }
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  class CountingRenderTarget extends actual.WebGLRenderTarget {
    constructor(...args: ConstructorParameters<typeof actual.WebGLRenderTarget>) {
      super(...args);
      gl.targetsMade++;
    }
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer, WebGLRenderTarget: CountingRenderTarget };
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

// A node boot whose photograph answers (`ThreeRenderer.photo-alpha.test.ts`'s stand-in), counting each one it is asked for.
vi.mock('./backend/node-backend', async () => {
  const { censusUnported: census } = await vi.importActual<typeof import('./backend/unported')>('./backend/unported');
  return {
    createNodeBackend: async (): Promise<{ backend: RenderBackend }> => {
      const backend = {
        kind: 'node-webgl2',
        adapter: 'webgl2',
        domElement: {} as HTMLCanvasElement,
        setPixelRatio(): void {},
        getPixelRatio: () => 1,
        setSize(): void {},
        kit: { fog: null, ao: null, bloom: null },
        materials: { ...NULL_P3_SLOTS, ground: null, ring: null, foliage: null },
        setFog(): void {},
        setOutputMaths(): void {},
        bloom: { setEnabled: () => false, setFade(): void {}, strength: 0, built: false, readPreBloom: async () => null },
        pmrem: {},
        ao: null,
        configure(): void {},
        post: null,
        async prepare(scene: THREE.Scene): Promise<void> {
          census(scene);
        },
        render(scene: THREE.Scene): void {
          census(scene);
        },
        photographGround: async (_s: THREE.Scene, _c: THREE.Camera, size: number) => {
          gl.nodePhotographs++;
          return { data: new Uint8Array(size * size * 4).fill(9), width: size, height: size };
        },
        captureView: async () => null,
        whenSubmitted: async () => {},
        unported: () => [],
        stats: () => ({ calls: 0, triangles: 0 }),
        dispose(): void {},
      };
      return { backend: backend as unknown as RenderBackend };
    },
  };
});

class ImageDataShim {
  readonly colorSpace: PredefinedColorSpace = 'srgb';
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number
  ) {}
}
if (typeof globalThis.ImageData === 'undefined') (globalThis as { ImageData?: typeof ImageData }).ImageData = ImageDataShim as unknown as typeof ImageData;

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};

function makeOpts(gpu?: RendererOptions['gpu']): RendererOptions {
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
    // `low`: no dust to cover the frame (the manager's condition), and the smallest boot for a spec.
    quality: QUALITY_PRESETS.low,
    environmentLight: false,
    ...(gpu !== undefined ? { gpu } : {}),
  };
}

interface Layer {
  pendingCount: number;
  meshAt(c: number): THREE.Mesh | null;
  chunkMeshes: readonly THREE.Mesh[];
}
interface Private {
  scene: THREE.Scene;
  groundLayer: Layer;
  scatterLayer: Layer;
  terrainDirty: boolean;
  hitStop: { remainingMs: number };
  groundPhotoRig: { linear: THREE.WebGLRenderTarget; encoded: THREE.WebGLRenderTarget; output: { dispose(): void }; size: number } | null;
}

const HOST = { clientWidth: 320, clientHeight: 240, appendChild(): void {} } as unknown as HTMLElement;
const SIZE = 80;
const PX = 64;
/** A hut on the corner where four 32-tile chunks meet: its collapse touches four chunks, each holding a footprint tile. */
const CORNER = [31 * SIZE + 31, 31 * SIZE + 32, 32 * SIZE + 31, 32 * SIZE + 32];
/** Structure 1: a hut far from the corner, in a chunk none of the corner's four is (the last of the nine). */
const FAR = [72 * SIZE + 72];

async function boot(gpu?: RendererOptions['gpu']): Promise<{ r: ThreeRenderer; priv: Private; sim: Sim }> {
  const sim = new Sim({ seed: 1, width: SIZE, height: SIZE, capacity: 4 });
  const hut = sim.addStructureType({ id: 'hut', hp_per_tile: 80, height_px: 14, color: 'dust.1' });
  sim.addStructure(hut, CORNER);
  sim.addStructure(hut, FAR);
  const r = new ThreeRenderer(sim, makeOpts(gpu));
  await r.init(HOST);
  r.frame(1, 0);
  return { r, priv: r as unknown as Private, sim };
}

/** Runs `body`, counting the chunks each layer cut inside it. */
function counting(priv: Private, body: () => void): { ground: number; scatter: number } {
  const proto = ChunkedMeshLayer.prototype as unknown as { cutChunk: (...a: unknown[]) => void };
  const orig = proto.cutChunk;
  const n = { ground: 0, scatter: 0 };
  proto.cutChunk = function (this: unknown, ...a: unknown[]): void {
    if (this === priv.groundLayer) n.ground++;
    else if (this === priv.scatterLayer) n.scatter++;
    orig.apply(this, a);
  };
  try {
    body();
  } finally {
    proto.cutChunk = orig;
  }
  return n;
}

const fall = (r: ThreeRenderer, sim: Sim, structure: number): void => {
  sim.debugDestroyStructure(structure);
  r.applyStructureDestroyed(structure);
};
const ticks = (sim: Sim, n: number): void => {
  for (let i = 0; i < n; i++) sim.tick();
};
/** Frames until no chunk waits. Bounded: a renderer that stopped cutting must fail the test, not hang the run. */
const drain = (r: ThreeRenderer, priv: Private, each: () => void = () => undefined): void => {
  for (let f = 0; f < 40 && priv.groundLayer.pendingCount > 0; f++) {
    each();
    r.frame(1, 16);
  }
  expect(priv.groundLayer.pendingCount, 'every waiting chunk was cut').toBe(0);
};
/** The chunk of the 3 x 3 grid (32-tile chunks on an 80-tile map) that holds tile (x, y). */
const chunkOf = (x: number, y: number): number => Math.floor(y / 32) * 3 + Math.floor(x / 32);
const CORNER_CHUNKS = [chunkOf(31, 31), chunkOf(32, 31), chunkOf(31, 32), chunkOf(32, 32)];

beforeEach(() => {
  gl.readbacks = 0;
  gl.sceneRendersIntoTarget = 0;
  gl.targetsMade = 0;
  gl.nodePhotographs = 0;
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

describe('the frame a house falls cuts no terrain chunk (GH-3100)', { timeout: 60_000 }, () => {
  it('that frame keeps every chunk mesh it had, in the scene; the frame after cuts ONE chunk, and it holds the footprint', async () => {
    const { r, priv, sim } = await boot();
    const all = Array.from({ length: 9 }, (_, c) => priv.groundLayer.meshAt(c));
    expect(all.filter((m) => m !== null), 'an 80-tile map is nine chunks').toHaveLength(9);
    fall(r, sim, 0);
    const own = counting(priv, () => r.frame(1, 16));
    expect(own, 'the frame the house falls').toEqual({ ground: 0, scatter: 0 });
    expect(priv.groundLayer.pendingCount, 'all four corner chunks wait').toBe(4);
    for (let c = 0; c < 9; c++) {
      const mesh = priv.groundLayer.meshAt(c);
      expect(mesh, `chunk ${c} is the mesh it was`).toBe(all[c]);
      expect(mesh?.parent?.parent, `chunk ${c} is in the scene`).toBe(priv.scene);
      expect(mesh?.visible, `chunk ${c} is drawn`).toBe(true);
    }
    const next = counting(priv, () => r.frame(1, 16));
    expect(next, 'the frame after').toEqual({ ground: 1, scatter: 1 });
    const replaced = CORNER_CHUNKS.filter((c) => priv.groundLayer.meshAt(c) !== all[c]);
    expect(replaced, 'one of the four chunks that hold the footprint').toHaveLength(1);
    r.dispose();
  });

  it('the chunks still come with the game paused, stepped or frozen: one a frame at dt 0, and under a hit-stop', async () => {
    const { r, priv, sim } = await boot();
    fall(r, sim, 0);
    r.frame(1, 16);
    expect(priv.groundLayer.pendingCount).toBe(4);
    // paused: no sim tick, the same alpha, no time passes
    expect(counting(priv, () => r.frame(1, 0))).toEqual({ ground: 1, scatter: 1 });
    // frozen by a hit-stop: `frame` withholds the time and holds the alpha, and the chunk still comes
    priv.hitStop = { remainingMs: 500 };
    expect(counting(priv, () => r.frame(0.5, 16))).toEqual({ ground: 1, scatter: 1 });
    expect(priv.hitStop.remainingMs, 'the frame really was frozen').toBeGreaterThan(0);
    // stepped: one tick, one frame
    sim.tick();
    expect(counting(priv, () => r.frame(1, 0))).toEqual({ ground: 1, scatter: 1 });
    expect(counting(priv, () => r.frame(1, 0))).toEqual({ ground: 1, scatter: 1 });
    expect(priv.groundLayer.pendingCount).toBe(0);
    expect(priv.scatterLayer.pendingCount).toBe(0);
    r.dispose();
  });

  it('two houses on one tick: nothing in their frame, then one chunk a frame per layer, every touched chunk cut once', async () => {
    const { r, priv, sim } = await boot();
    const all = Array.from({ length: 9 }, (_, c) => priv.groundLayer.meshAt(c));
    fall(r, sim, 0);
    fall(r, sim, 1);
    expect(counting(priv, () => r.frame(1, 16))).toEqual({ ground: 0, scatter: 0 });
    const waiting = priv.groundLayer.pendingCount;
    expect(waiting, 'the corner\'s four chunks and the far hut\'s').toBe(5);
    const order: number[] = [];
    for (let f = 0; f < waiting; f++) {
      expect(counting(priv, () => r.frame(1, 16)), `frame ${f + 1} after`).toEqual({ ground: 1, scatter: 1 });
      for (let c = 0; c < 9; c++) if (priv.groundLayer.meshAt(c) !== all[c] && !order.includes(c)) order.push(c);
    }
    expect(priv.groundLayer.pendingCount).toBe(0);
    expect([...order].sort((a, b) => a - b), 'none forgotten').toEqual([...CORNER_CHUNKS, chunkOf(72, 72)].sort((a, b) => a - b));
    expect(counting(priv, () => r.frame(1, 16)), 'and nothing after the last').toEqual({ ground: 0, scatter: 0 });
    r.dispose();
  });
});

describe('the minimap photograph is held off the collapse frame and the chunk frames (GH-3100)', { timeout: 60_000 }, () => {
  it('the ask on the tick a house falls, and every ask while a chunk waits, gets the photograph already held and draws nothing', async () => {
    const { r, priv, sim } = await boot();
    const held = r.captureGroundAlbedo(PX);
    expect(held, 'the load photograph').not.toBeNull();
    expect(gl.readbacks).toBe(1);
    fall(r, sim, 0);
    // the minimap asks between the event and the frame, as the app's tick does
    expect(r.captureGroundAlbedo(PX), 'the ask on the tick the house falls').toBe(held);
    expect(priv.terrainDirty, 'the ask did not do the rebuild either: the frame does').toBe(true);
    r.frame(1, 16);
    for (let f = 0; priv.groundLayer.pendingCount > 0; f++) {
      expect(r.captureGroundAlbedo(PX), `the ask with ${priv.groundLayer.pendingCount} chunks waiting`).toBe(held);
      expect(counting(priv, () => r.frame(1, 16)).ground, `frame ${f}: the held ask cost the frame no chunk`).toBe(1);
    }
    expect(gl.readbacks, 'no photograph was taken in any of those frames').toBe(1);
    expect(gl.sceneRendersIntoTarget).toBe(1);
    expect(r.groundPhotoStats()).toMatchObject({ taken: 1, held: 5, forced: 0 });
    r.dispose();
  });

  it('the first ask with nothing due and nothing waiting takes ONE new photograph, and the next ask gets the same one', async () => {
    const { r, priv, sim } = await boot();
    const held = r.captureGroundAlbedo(PX);
    fall(r, sim, 0);
    r.frame(1, 16);
    drain(r, priv);
    const fresh = r.captureGroundAlbedo(PX);
    expect(fresh).not.toBeNull();
    expect(fresh, 'a new photograph of the fallen house').not.toBe(held);
    expect(gl.readbacks).toBe(2);
    expect(r.captureGroundAlbedo(PX), 'the memo answers the next ask').toBe(fresh);
    expect(gl.readbacks).toBe(2);
    expect(r.groundPhotoStats()).toMatchObject({ taken: 2, held: 0, forced: 0 });
    r.dispose();
  });

  it('a house that falls on a map left whole (48 x 48 or less) holds the photograph for that tick only', async () => {
    const sim = new Sim({ seed: 1, width: 32, height: 32, capacity: 4 });
    const hut = sim.addStructureType({ id: 'hut', hp_per_tile: 80, height_px: 14, color: 'dust.1' });
    sim.addStructure(hut, [10 * 32 + 10]);
    const r = new ThreeRenderer(sim, makeOpts());
    await r.init(HOST);
    r.frame(1, 0);
    const held = r.captureGroundAlbedo(PX);
    fall(r, sim, 0);
    expect(r.captureGroundAlbedo(PX)).toBe(held);
    r.frame(1, 16);
    expect(r.captureGroundAlbedo(PX), 'the next ask: the ground is rebuilt, nothing waits').not.toBe(held);
    r.dispose();
  });

  it(`after ${GROUND_PHOTO_HOLD_TICKS} ticks with chunks still waiting it is taken anyway, and that frame cuts no chunk`, async () => {
    const { r, priv, sim } = await boot();
    const held = r.captureGroundAlbedo(PX);
    fall(r, sim, 0);
    r.frame(1, 16);
    expect(priv.groundLayer.pendingCount).toBe(4);
    // no frame runs, so the four chunks keep waiting while the sim's clock goes on
    ticks(sim, GROUND_PHOTO_HOLD_TICKS - 1);
    expect(r.captureGroundAlbedo(PX), 'one tick short of the limit').toBe(held);
    ticks(sim, 1);
    const forced = r.captureGroundAlbedo(PX);
    expect(forced, 'at the limit').not.toBe(held);
    expect(forced).not.toBeNull();
    expect(r.groundPhotoStats()).toMatchObject({ taken: 2, forced: 1 });
    expect(counting(priv, () => r.frame(1, 16)), 'the photograph took this frame\'s chunk slot').toEqual({ ground: 0, scatter: 0 });
    expect(counting(priv, () => r.frame(1, 16)), 'and the next frame cuts one again').toEqual({ ground: 1, scatter: 1 });
    // that photograph showed chunks still waiting, so it is held in its turn and retaken once nothing waits
    expect(r.captureGroundAlbedo(PX)).toBe(forced);
    drain(r, priv);
    expect(r.captureGroundAlbedo(PX), 'the last word, with nothing waiting').not.toBe(forced);
    expect(r.groundPhotoStats()).toMatchObject({ taken: 3, forced: 1 });
    r.dispose();
  });

  it('past the limit it is still never taken on a tick whose rebuild is due', async () => {
    const { r, priv, sim } = await boot();
    const held = r.captureGroundAlbedo(PX);
    fall(r, sim, 0);
    r.frame(1, 16);
    ticks(sim, GROUND_PHOTO_HOLD_TICKS + 5);
    fall(r, sim, 1); // a second house, on the very tick the minimap asks
    expect(r.captureGroundAlbedo(PX), 'the collapse frame is not given a photograph too').toBe(held);
    expect(priv.terrainDirty).toBe(true);
    expect(counting(priv, () => r.frame(1, 16)), 'the second house\'s own frame').toEqual({ ground: 0, scatter: 0 });
    expect(r.captureGroundAlbedo(PX), 'the next ask, with no rebuild due').not.toBe(held);
    expect(r.groundPhotoStats()).toMatchObject({ taken: 2, forced: 1 });
    r.dispose();
  });

  it('a retake the gate asks for and a map change are answered at once, chunks waiting or not', async () => {
    const { r, priv, sim } = await boot();
    const held = r.captureGroundAlbedo(PX);
    fall(r, sim, 0);
    r.frame(1, 16);
    expect(priv.groundLayer.pendingCount).toBe(4);
    expect(r.groundPhotoStats().holding).toBe(true);
    r.retakeGroundPhoto();
    expect(r.groundPhotoStats().holding, 'a retake holds nothing').toBe(false);
    const retaken = r.captureGroundAlbedo(PX);
    expect(retaken).not.toBeNull();
    expect(retaken, 'the gate\'s retake').not.toBe(held);
    // a chunk is cut, so the retaken photograph is held in its turn, with chunks still waiting: the map changes NOW
    r.frame(1, 16);
    r.frame(1, 16);
    expect(priv.groundLayer.pendingCount).toBeGreaterThan(0);
    expect(r.groundPhotoStats().holding).toBe(true);
    r.setDecor(new Uint8Array(SIZE * SIZE));
    const changed = r.captureGroundAlbedo(PX);
    expect(changed, 'a map change').not.toBe(retaken);
    expect(changed).not.toBeNull();
    expect(priv.terrainDirty, 'and it built the new map first').toBe(false);
    // the same for new heights, with the first map change's chunks... none wait after a full build, so make some wait again
    fall(r, sim, 1);
    r.frame(1, 16);
    expect(priv.groundLayer.pendingCount).toBeGreaterThan(0);
    expect(r.captureGroundAlbedo(PX), 'held again').toBe(changed);
    r.setElevation(new Uint8Array(SIZE * SIZE));
    const relief = r.captureGroundAlbedo(PX);
    expect(relief, 'new heights').not.toBe(changed);
    expect(relief).not.toBeNull();
    expect(r.groundPhotoStats()).toMatchObject({ taken: 4, forced: 0 });
    r.dispose();
  });
});

describe('a gate that opens or closes holds the photograph like a house that falls (GH-3100)', { timeout: 60_000 }, () => {
  it('the ask on the gate\'s tick gets the photograph already held; the ask after its frame takes the new one', async () => {
    const { r, priv } = await boot();
    const held = r.captureGroundAlbedo(PX);
    r.onEvents([{ kind: 'gateOpened', tick: 0, structure: 0 }]);
    expect(priv.terrainDirty).toBe(true);
    expect(r.captureGroundAlbedo(PX), 'the gate\'s own tick').toBe(held);
    expect(priv.terrainDirty, 'the ask did not do the rebuild').toBe(true);
    r.frame(1, 16);
    drain(r, priv);
    const fresh = r.captureGroundAlbedo(PX);
    expect(fresh).not.toBeNull();
    expect(fresh).not.toBe(held);
    expect(r.groundPhotoStats()).toMatchObject({ taken: 2, holding: false });
    r.dispose();
  });

  it('a rebuild no event announced (a building\'s model that lands late) is followed by a new photograph', async () => {
    const { r, priv } = await boot();
    const held = r.captureGroundAlbedo(PX);
    priv.terrainDirty = true;
    r.frame(1, 16);
    expect(priv.terrainDirty).toBe(false);
    const fresh = r.captureGroundAlbedo(PX);
    expect(fresh).not.toBeNull();
    expect(fresh, 'the photograph of the ground before the rebuild is not kept').not.toBe(held);
    r.dispose();
  });
});

describe('a node boot holds its photograph the same way (GH-3100)', { timeout: 60_000 }, () => {
  it('held while the house\'s chunks wait, then ONE new photograph, which lands a few frames later as the node path\'s always has', async () => {
    const { r, priv, sim } = await boot('webgl2');
    const held = await r.captureGroundAlbedoAsync(PX);
    expect(held).not.toBeNull();
    expect(gl.nodePhotographs).toBe(1);
    fall(r, sim, 0);
    expect(r.captureGroundAlbedo(PX), 'the ask on the tick the house falls').toBe(held);
    expect(priv.terrainDirty).toBe(true);
    r.frame(1, 16);
    expect(priv.groundLayer.pendingCount).toBe(4);
    drain(r, priv, () => expect(r.captureGroundAlbedo(PX)).toBe(held));
    expect(gl.nodePhotographs, 'none was started while a chunk waited').toBe(1);
    // nothing waits: the ask starts the new one; until it lands the node path answers null, and a second ask starts no second
    expect(r.captureGroundAlbedo(PX)).toBeNull();
    expect(r.captureGroundAlbedo(PX)).toBeNull();
    await r.groundPhotoSettled();
    const fresh = r.captureGroundAlbedo(PX);
    expect(fresh).not.toBeNull();
    expect(fresh).not.toBe(held);
    expect(gl.nodePhotographs).toBe(2);
    expect(r.groundPhotoStats()).toMatchObject({ taken: 2, forced: 0 });
    r.dispose();
  });
});

describe('the photograph\'s output pass and targets are made once (GH-3100)', { timeout: 60_000 }, () => {
  it('two photographs share one pass and one pair of targets; dispose releases them', async () => {
    const { r, priv } = await boot();
    const made = gl.targetsMade;
    r.captureGroundAlbedo(PX);
    expect(gl.targetsMade - made, 'the scene target and the byte target').toBe(2);
    const rig = priv.groundPhotoRig as NonNullable<Private['groundPhotoRig']>;
    expect(rig).not.toBeNull();
    const released = [vi.spyOn(rig.linear, 'dispose'), vi.spyOn(rig.encoded, 'dispose'), vi.spyOn(rig.output, 'dispose')];
    r.retakeGroundPhoto();
    r.captureGroundAlbedo(PX);
    expect(gl.readbacks).toBe(2);
    expect(gl.targetsMade - made, 'the second photograph made no target').toBe(2);
    expect(priv.groundPhotoRig, 'and no pass').toBe(rig);
    expect(released.map((d) => d.mock.calls.length), 'nothing was released between photographs').toEqual([0, 0, 0]);
    r.dispose();
    expect(released.map((d) => d.mock.calls.length), 'dispose releases the scene target, the byte target and the pass').toEqual([1, 1, 1]);
    expect(priv.groundPhotoRig).toBeNull();
  });

  it('another size makes a new pair and releases the old one', async () => {
    const { r, priv } = await boot();
    r.captureGroundAlbedo(PX);
    const old = priv.groundPhotoRig as NonNullable<Private['groundPhotoRig']>;
    const released = [vi.spyOn(old.linear, 'dispose'), vi.spyOn(old.encoded, 'dispose'), vi.spyOn(old.output, 'dispose')];
    const made = gl.targetsMade;
    r.captureGroundAlbedo(PX * 2);
    expect(gl.targetsMade - made).toBe(2);
    expect(released.map((d) => d.mock.calls.length), 'the old pair and its pass').toEqual([1, 1, 1]);
    expect(priv.groundPhotoRig?.size).toBe(PX * 2);
    r.dispose();
  });
});
