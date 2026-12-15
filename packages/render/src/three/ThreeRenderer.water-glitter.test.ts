/**
 * GH-2251 (GH-1361 W, the lead's ruling D3): the water glitter's renderer wiring. The shader's own terms are `terrain/mesh.test.ts`'s
 * and `terrain/wet-shading.test.ts`'s; this file holds what only the renderer can get wrong: the fog gate samples the SAME shroud
 * texture the fog pass does, the gain follows the `glint` layer's flag across a repaint, reduced motion turns it off, the debug
 * reveal reaches it, and `high` alone compiles it.
 */
/**
 * The falling rain, wired into the renderer (GH-871 P4 Task 8).
 *
 * `units/rain-maths.test.ts` pins the maths and `units/rain-batch.test.ts` the one draw and the
 * GLSL; this file pins what only the renderer does:
 *
 *  - the batch is built ONLY under `weather: 'rain'`, after the terrain exists, and nowhere else;
 *  - its instance count is the preset's: 6000 / 3500 / 525, `high`'s when the quality has no
 *    opinion, none at all when a ladder step took the count to 0;
 *  - it runs on the SIM clock: two `frame(1, 0)` at one tick read the same uniforms, wall-clock time
 *    passing (`performance.now`, `Date.now`) moves nothing, a tick does;
 *  - `photographGround` hides it (the minimap shows the wet tones, no streaks) and puts back what it
 *    found;
 *  - the `rain` debug layer is a flag the per-frame visibility write consults;
 *  - its colour clears the bloom bar on dawn, day and dusk, with the day figure as a literal;
 *  - a terrain rebuild re-bakes the height texture from the new ground.
 *
 * Harness: a faked `WebGLRenderer` (the `ThreeRenderer.wet-ground.test.ts` shape), a real `Sim`,
 * `frame()` driving the build the way the app does.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { QUALITY_PRESETS } from '../quality';
import { HDR_GAINS } from './units/hdr-gains';
import { setSunGlintPass } from './units/sun-glint';
import { ThreeRenderer } from './ThreeRenderer';

let onRender: (() => void) | null = null;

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
    render(): void {
      onRender?.();
    }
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
    // L1 (GH-943) is ON by default; the tests below pin the preset, override and haze
    // machinery against the PRE-L1 lights (hemisphere 0.9 / 0.75 / 0.7), so they ask for the
    // `&envlight=0` path. The default path's lights are `ThreeRenderer.environment.test.ts`'s.
    environmentLight: false,
    ...extra,
  };
}

interface Private {
  groundMat: { wet: boolean; uniforms: Record<string, THREE.IUniform>; wetProgramNow: { glitter: boolean } };
  shroud: { texture: THREE.Texture };
  fogPass: { uniforms: { uShroud: THREE.IUniform; uRevealAll: THREE.IUniform } } | null;
  resolvedLights: { direction: THREE.Vector3 };
}
const priv = (r: ThreeRenderer): Private => r as unknown as Private;

const MAP = 24;
const RAIN = { weather: 'rain' } as const;

function setUp(extra: Partial<RendererOptions> = {}): ThreeRenderer {
  const sim = new Sim({ seed: 1, width: MAP, height: MAP, capacity: 4 });
  const r = new ThreeRenderer(sim, makeOpts(extra));
  r.frame(1, 0);
  return r;
}

const u = (r: ThreeRenderer, name: string): unknown => priv(r).groundMat.uniforms[name]?.value;

afterEach(() => {
  setSunGlintPass(true);
  vi.restoreAllMocks();
  onRender = null;
});

describe('the water glitter on a rain map (GH-2251)', () => {
  it("gates on the fog pass's OWN shroud texture, and tests for the sun along the light's own direction", () => {
    const r = setUp(RAIN);
    const p = priv(r);
    expect(p.groundMat.wet).toBe(true);
    expect(p.groundMat.wetProgramNow.glitter, 'high compiles the glitter').toBe(true);
    // The object both fog passes are built on (`new FogOfWarPass(this.shroud.texture, ...)`, `new FogUniforms(this.shroud.texture, ...)`):
    // `ShroudTexture.update` re-uploads it in place, so binding it once keeps the gate on this frame's shroud.
    expect(u(r, 'uGlitShroud')).toBe(p.shroud.texture);
    const sun = u(r, 'uGlitSun') as THREE.Vector3;
    const d = p.resolvedLights.direction.clone().normalize();
    expect(sun.distanceTo(d)).toBeLessThan(1e-9);
    // Non-vacuous: the sun is not the default up vector the uniform starts at.
    expect(sun.y).toBeLessThan(0.99);
    r.dispose();
  });

  it("writes HDR_GAINS.waterGlitter (3) while the glint layer shows, 0 while it is hidden, holding across a repaint", () => {
    const r = setUp(RAIN);
    expect(u(r, 'uGlitGain')).toBe(HDR_GAINS.waterGlitter);
    expect(HDR_GAINS.waterGlitter).toBe(3);
    // The ground counts as one thing the layer reached (there is no unit glint clone on this empty map).
    expect(r.setDebugLayerVisible('glint', false)).toBeGreaterThanOrEqual(1);
    expect(u(r, 'uGlitGain')).toBe(0);
    r.frame(1, 0);
    expect(u(r, 'uGlitGain'), 'the repaint must not undo the hide').toBe(0);
    r.setDebugLayerVisible('glint', true);
    r.frame(1, 0);
    expect(u(r, 'uGlitGain')).toBe(3);
    r.dispose();
  });

  it('is 0 under reduced motion (the glitter is motion; reduced motion adds none)', () => {
    const r = setUp({ ...RAIN, reducedMotion: () => true });
    expect(u(r, 'uGlitGain')).toBe(0);
    r.dispose();
  });

  it("follows the fog pass's debug reveal, so the gate shows what the shroud shows", () => {
    const r = setUp(RAIN);
    expect(u(r, 'uGlitReveal')).toBe(0);
    // The fog pass is built by `init()`, which needs a GL context this harness does not have (the backdrop test's stand-in): the
    // one uniform the glitter reads, at the reveal's value; every other method is a no-op.
    const uniforms = { uRevealAll: { value: 1 } };
    priv(r).fogPass = new Proxy({ uniforms } as unknown as NonNullable<Private['fogPass']>, {
      get: (t, k) => (k in t ? (t as unknown as Record<PropertyKey, unknown>)[k] : (): void => {}),
    });
    r.frame(1, 0);
    expect(u(r, 'uGlitReveal')).toBe(1);
    uniforms.uRevealAll.value = 0;
    r.frame(1, 0);
    expect(u(r, 'uGlitReveal')).toBe(0);
    priv(r).fogPass = null;
    r.dispose();
  });

  it('is high\'s alone: medium and low compile no glitter, and the glint layer does not count their ground', () => {
    for (const q of ['medium', 'low'] as const) {
      const r = setUp({ ...RAIN, quality: QUALITY_PRESETS[q] });
      expect(priv(r).groundMat.wetProgramNow.glitter, q).toBe(false);
      expect(r.setDebugLayerVisible('glint', false), q).toBe(0);
      r.dispose();
    }
  });

  it('a dry map has no glitter uniforms and draws as before', () => {
    const r = setUp({ weather: 'clear' });
    expect(priv(r).groundMat.wet).toBe(false);
    expect(u(r, 'uGlitGain')).toBeUndefined();
    expect(() => r.frame(1, 0)).not.toThrow();
    r.dispose();
  });
});
