/**
 * GH-1705 A1: the ground photograph (the minimap, the briefing ground) is opaque on both backends, whatever the scene's alpha holds.
 *
 * Since A1 the FX write their transmittance into the scene target's alpha (`fx-transmittance.ts`), and the photo's `OutputPass`
 * passes alpha through; the minimap draws the photo with `putImageData` then `drawImage`, so its alpha is used. The readback here
 * is faked to come back at alpha 77 (a smoke puff over the ground), and every alpha byte the renderer hands out must be 255 with the
 * colour bytes untouched.
 *
 * Falsify (run red, then put back): delete `opaqueAlpha(pixels)` in `photographGround` (the legacy spec goes red), or
 * `opaqueAlpha(raw.data)` in `photographGroundNode` (the node spec goes red).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import type { RenderBackend } from './backend/backend';
import { ThreeRenderer } from './ThreeRenderer';
import { NULL_P3_SLOTS } from './node-material-adoption';

/** The colour every faked readback returns, and the alpha a smoke puff left in it. */
const RGB = [120, 101, 82] as const;
const SMOKE_ALPHA = 77;

function fillSmoked(buffer: Uint8Array, n: number): void {
  for (let i = 0; i < n; i++) {
    buffer[i * 4] = RGB[0];
    buffer[i * 4 + 1] = RGB[1];
    buffer[i * 4 + 2] = RGB[2];
    buffer[i * 4 + 3] = SMOKE_ALPHA;
  }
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
    setClearColor(): void {}
    setRenderTarget(t: unknown): void {
      this.target = t;
    }
    getRenderTarget(): unknown {
      return this.target;
    }
    clear(): void {}
    render(): void {}
    readRenderTargetPixels(_t: unknown, _x: number, _y: number, w: number, h: number, buffer: Uint8Array): void {
      fillSmoked(buffer, w * h);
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
          fillSmoked(data, size * size);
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
const PHOTO = 32;
const HOST = { clientWidth: 320, clientHeight: 240, appendChild(): void {} } as unknown as HTMLElement;

/** Every pixel's alpha byte that is not 255, and every colour byte that moved, as counts. */
function audit(img: ImageData): { translucent: number; recoloured: number; pixels: number } {
  let translucent = 0;
  let recoloured = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] !== 255) translucent++;
    if (img.data[i] !== RGB[0] || img.data[i + 1] !== RGB[1] || img.data[i + 2] !== RGB[2]) recoloured++;
  }
  return { translucent, recoloured, pixels: img.data.length / 4 };
}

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

describe('GH-1705 A1: the ground photograph is opaque', () => {
  it('legacy: a readback at alpha 77 comes out at 255 on every pixel, colour untouched', () => {
    const sim = new Sim({ seed: 1, width: MAP, height: MAP, capacity: 4 });
    const r = new ThreeRenderer(sim, makeOpts());
    live.push(r);
    r.frame(1, 0);
    const img = r.captureGroundAlbedo(PHOTO);
    expect(img).not.toBeNull();
    expect(audit(img as ImageData)).toEqual({ translucent: 0, recoloured: 0, pixels: PHOTO * PHOTO });
  });

  it('node: the async photograph does the same', async () => {
    const sim = new Sim({ seed: 1, width: MAP, height: MAP, capacity: 4 });
    const r = new ThreeRenderer(sim, makeOpts({ gpu: 'webgl2' }));
    live.push(r);
    await r.init(HOST);
    r.frame(1, 0);
    const img = await r.captureGroundAlbedoAsync(PHOTO);
    expect(img).not.toBeNull();
    expect(audit(img as ImageData)).toEqual({ translucent: 0, recoloured: 0, pixels: PHOTO * PHOTO });
  });
});
