/**
 * GH-2647 review: the renderer's half of the rock detail layer, which the material tests cannot see.
 *  - the pass-through: every `buildDecorMesh` the renderer runs receives ITS `rockDetail` record (the debug layer writes that object;
 *    a build that fell back to the parameter's default would draw a private record no layer reaches);
 *  - the `low` preset hands `null` (the plain ramp material, dev's batch), `high` and `medium` the record;
 *  - the `rock-detail` debug layer drives that record 1 -> 0 and back, says when it changed, and a repaint does not undo it.
 * The legacy renderer, with three's `WebGLRenderer` faked (the `ThreeRenderer.wind-clock.test.ts` harness).
 */
import { describe, expect, it, vi } from 'vitest';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { QUALITY_PRESETS } from '../quality';
import { ThreeRenderer } from './ThreeRenderer';
import type { RockDetailUniforms } from './terrain/rock-detail';

const calls = vi.hoisted(() => ({ rockDetail: [] as unknown[] }));

vi.mock('./terrain/decor-mesh', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./terrain/decor-mesh')>();
  return {
    ...actual,
    buildDecorMesh: (...args: Parameters<typeof actual.buildDecorMesh>) => {
      calls.rockDetail.push(args.length >= 6 ? args[5] : 'absent');
      return actual.buildDecorMesh(...args);
    },
  };
});

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    toneMapping = actual.ACESFilmicToneMapping;
    toneMappingExposure = 1;
    domElement: unknown = {};
    shadowMap = { enabled: false, autoUpdate: true, type: 0 };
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
      buffer.fill(255, 0, w * h * 4);
    }
    setPixelRatio(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

if (typeof globalThis.ImageData === 'undefined') {
  (globalThis as { ImageData?: unknown }).ImageData = class {
    readonly colorSpace = 'srgb';
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number
    ) {}
  };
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
    ...extra,
  };
}

const MAP = 16;
function boot(extra: Partial<RendererOptions> = {}): ThreeRenderer {
  calls.rockDetail.length = 0;
  const sim = new Sim({ seed: 1, width: MAP, height: MAP, capacity: 2 });
  const r = new ThreeRenderer(sim, makeOpts(extra));
  r.setDecor(new Uint8Array(MAP * MAP));
  r.camera.x = MAP / 2;
  r.camera.y = MAP / 2;
  r.snapshot();
  r.frame(1, 0);
  return r;
}
const recordOf = (r: ThreeRenderer): RockDetailUniforms => (r as unknown as { rockDetail: RockDetailUniforms }).rockDetail;

describe('GH-2647: the renderer hands the decor build its rock detail record', () => {
  it('high (and the default): every decor build receives the renderer`s own record, by reference', () => {
    for (const quality of [undefined, QUALITY_PRESETS.high, QUALITY_PRESETS.medium]) {
      const r = boot(quality === undefined ? {} : { quality });
      expect(calls.rockDetail.length).toBeGreaterThan(0);
      for (const a of calls.rockDetail) expect(a).toBe(recordOf(r));
      r.dispose();
    }
  });

  it('low: every decor build receives null, the plain ramp material (dev`s batch)', () => {
    const r = boot({ quality: QUALITY_PRESETS.low });
    expect(calls.rockDetail.length).toBeGreaterThan(0);
    for (const a of calls.rockDetail) expect(a).toBeNull();
    r.dispose();
  });

  it('the `rock-detail` layer drives that record to 0 and back, says when it changed, and a repaint keeps it', () => {
    const r = boot();
    const rec = recordOf(r);
    expect(rec.strength.value).toBe(1);
    expect(r.setDebugLayerVisible('rock-detail', false)).toBe(1);
    expect(rec.strength.value).toBe(0);
    expect(r.setDebugLayerVisible('rock-detail', false)).toBe(0);
    r.frame(1, 0);
    expect(rec.strength.value).toBe(0);
    expect(r.setDebugLayerVisible('rock-detail', true)).toBe(1);
    expect(rec.strength.value).toBe(1);
    r.dispose();
  });
});
