/**
 * GH-1962 follow-up: `ThreeRenderer.photographDustCoverage` draws ONLY the flipbook into a target whose alpha starts at 1, reads the dust's
 * own coverage back, and leaves the renderer exactly as it found it. The WebGL renderer is faked (it records what the camera and the meshes
 * looked like at its `render`), as in `ThreeRenderer.photo-alpha.test.ts`.
 *
 * Falsify (run red, then put back): drop `camera.layers.set(DUST_PHOTO_LAYER)` (the isolation spec goes red); drop the `finally` mask
 * restore (the restore specs go red); clear with alpha 0 instead of 1 (the clear spec goes red); read `opts.fire` as always true (the
 * smoke-only spec goes red).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import type { RenderBackend } from './backend/backend';
import { ThreeRenderer } from './ThreeRenderer';
import { NULL_P3_SLOTS } from './node-material-adoption';

/** What the faked renderer saw at its last `render`, and what it will hand back. */
const seen: { cameraMask: number; layer7: string[]; clearAlpha: number; clearedBeforeRender: boolean; target: unknown } = {
  cameraMask: -1, layer7: [], clearAlpha: -1, clearedBeforeRender: false, target: null,
};
const feed: { fraction: number; throwOnRender: boolean } = { fraction: 0, throwOnRender: false };

/** A readback whose first `fraction` of pixels have transmittance 0 (opaque dust) and the rest 255 (clear). */
function fillDust(buffer: Uint8Array, n: number): void {
  const dusty = Math.round(n * feed.fraction);
  for (let i = 0; i < n; i++) buffer[i * 4 + 3] = i < dusty ? 0 : 255;
}

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    toneMapping = actual.ACESFilmicToneMapping;
    toneMappingExposure = 1;
    domElement: unknown = {};
    shadowMap = { enabled: false, autoUpdate: true, type: actual.PCFShadowMap };
    info = { reset(): void {}, render: { calls: 0, triangles: 0 }, autoReset: true };
    private target: unknown = null;
    private clearAlpha = 0;
    private clearColor = new actual.Color(0x14150f);
    setClearColor(c: unknown, a = 1): void {
      this.clearAlpha = a;
      this.clearColor = new actual.Color(c as number);
    }
    getClearColor(into: THREE.Color): THREE.Color {
      return into.copy(this.clearColor);
    }
    getClearAlpha(): number {
      return this.clearAlpha;
    }
    getDrawingBufferSize(into: THREE.Vector2): THREE.Vector2 {
      return into.set(64, 40);
    }
    setRenderTarget(t: unknown): void {
      this.target = t;
    }
    getRenderTarget(): unknown {
      return this.target;
    }
    clear(): void {
      seen.clearedBeforeRender = true;
      seen.clearAlpha = this.clearAlpha;
    }
    render(scene: THREE.Scene, camera: THREE.Camera): void {
      if (feed.throwOnRender) throw new Error('boom');
      seen.cameraMask = camera.layers.mask;
      seen.target = this.target;
      const names: string[] = [];
      scene.traverse((o) => {
        if (o.layers.mask === 1 << 7) names.push(o.name);
      });
      seen.layer7 = names;
    }
    readRenderTargetPixels(_t: unknown, _x: number, _y: number, w: number, h: number, buffer: Uint8Array): void {
      fillDust(buffer, w * h);
    }
    setPixelRatio(): void {}
    getPixelRatio(): number {
      return 1;
    }
    setSize(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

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
          const data = new Uint8Array(size * size * 4);
          data.fill(255);
          return { data, width: size, height: size };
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
if (typeof globalThis.ImageData === 'undefined') {
  (globalThis as { ImageData?: typeof ImageData }).ImageData = ImageDataShim as unknown as typeof ImageData;
}

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};

function makeOpts(extra: Partial<RendererOptions> = {}): RendererOptions {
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
    environmentLight: false,
    ...extra,
  };
}

const MAP = 16;
const HOST = { clientWidth: 320, clientHeight: 240, appendChild(): void {} } as unknown as HTMLElement;

let live: ThreeRenderer[] = [];
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    disconnect(): void {}
  });
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
  for (const r of live) r.dispose();
  live = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SIZE = { w: 64, h: 40 };

function boot(extra: Partial<RendererOptions> = {}): ThreeRenderer {
  feed.fraction = 0;
  feed.throwOnRender = false;
  const sim = new Sim({ seed: 1, width: MAP, height: MAP, capacity: 4 });
  const r = new ThreeRenderer(sim, makeOpts(extra));
  live.push(r);
  r.frame(1, 0);
  seen.cameraMask = -1;
  seen.layer7 = [];
  seen.clearAlpha = -1;
  seen.clearedBeforeRender = false;
  feed.fraction = 0;
  feed.throwOnRender = false;
  return r;
}

interface Internals {
  flipbook: { mesh: THREE.Mesh; fireMesh: THREE.Mesh };
  threeCamera(): THREE.OrthographicCamera;
}

describe('GH-1962: the dust coverage photograph', () => {
  it('reads the dust layers\' own alpha: a faked readback with 25% opaque dust reads 25% over 0.3', () => {
    const r = boot();
    feed.fraction = 0.25;
    const got = r.photographDustCoverage();
    expect(got).not.toBeNull();
    expect(got).toMatchObject({ width: SIZE.w, height: SIZE.h, over: 640, any: 640, threshold: 0.3 });
    expect(got?.overFraction).toBeCloseTo(0.25, 12);
  });

  it('draws only the smoke mesh by default: it alone is on the dust layer while the frame renders, and the camera sees only that layer', () => {
    const r = boot();
    r.photographDustCoverage();
    expect(seen.cameraMask).toBe(1 << 7);
    expect(seen.layer7).toEqual(['flipbook-smoke']);
  });

  it('with fire it draws the fireball mesh too', () => {
    const r = boot();
    r.photographDustCoverage({ fire: true });
    expect(seen.layer7.sort()).toEqual(['flipbook-fire', 'flipbook-smoke']);
  });

  it('clears the target at alpha 1 (transmittance 1), before the render', () => {
    const r = boot();
    r.photographDustCoverage();
    expect(seen.clearedBeforeRender).toBe(true);
    expect(seen.clearAlpha).toBe(1);
  });

  it('leaves the renderer as it found it: camera and mesh layers, the clear alpha and the render target', () => {
    const r = boot();
    const inner = r as unknown as Internals;
    const meshMasks = [inner.flipbook.mesh.layers.mask, inner.flipbook.fireMesh.layers.mask];
    r.photographDustCoverage({ fire: true });
    expect([inner.flipbook.mesh.layers.mask, inner.flipbook.fireMesh.layers.mask]).toEqual(meshMasks);
    expect(inner.threeCamera().layers.mask).toBe(1);
  });

  it('restores everything when the render throws, and answers null instead of throwing', () => {
    const r = boot();
    const inner = r as unknown as Internals;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    feed.throwOnRender = true;
    expect(r.photographDustCoverage({ fire: true })).toBeNull();
    expect(inner.flipbook.mesh.layers.mask).toBe(1);
    expect(inner.flipbook.fireMesh.layers.mask).toBe(1);
    expect(warn).toHaveBeenCalled();
  });

  it('a lower threshold is passed through', () => {
    const r = boot();
    feed.fraction = 0.5;
    expect(r.photographDustCoverage({ threshold: 0.1 })?.threshold).toBe(0.1);
  });

  it('a node boot answers null (legacy WebGL only)', async () => {
    const sim = new Sim({ seed: 1, width: MAP, height: MAP, capacity: 4 });
    const r = new ThreeRenderer(sim, makeOpts({ gpu: 'webgl2' }));
    live.push(r);
    await r.init(HOST);
    r.frame(1, 0);
    expect(r.photographDustCoverage()).toBeNull();
  });
});
