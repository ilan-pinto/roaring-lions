/**
 * The minimap's ground photograph is taken at ONE foliage-sway phase, never at the clock the scene was last framed at
 * (`relief` run-to-run noise: the memo is retaken whenever something drops it, and two runs of one tick caught the sway at different
 * times). The sway clock itself keeps running on the sim clock, and is put back after the photograph.
 */
import { describe, expect, it, vi } from 'vitest';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';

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
      (globalThis as { __onPhotoRender?: () => void }).__onPhotoRender?.();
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
    ...extra,
  };
}


interface Private {
  sway: { time: { value: number } };
  disturbU: { amp: { value: number } };
  tunnelXray: { group: { visible: boolean }; beam: { visible: boolean } };
  invalidateGroundPhoto(): void;
}
const priv = (r: ThreeRenderer): Private => r as unknown as Private;

function seen(r: ThreeRenderer, sim: Sim, ticks: number): number[] {
  const out: number[] = [];
  for (let t = 0; t < ticks; t++) sim.tick();
  r.snapshot();
  r.frame(1, 0);
  priv(r).invalidateGroundPhoto();
  (globalThis as { __onPhotoRender?: () => void }).__onPhotoRender = () => out.push(priv(r).sway.time.value);
  r.captureGroundAlbedo(64);
  (globalThis as { __onPhotoRender?: () => void }).__onPhotoRender = undefined;
  return out;
}

describe('the ground photograph is taken at one sway phase', () => {
  it('reads the same clock at tick 3 and at tick 500, and puts the live clock back', () => {
    const sim = new Sim({ seed: 1, width: 40, height: 24, capacity: 4 });
    const r = new ThreeRenderer(sim, makeOpts());
    r.setDecor(new Uint8Array(40 * 24));
    r.snapshot();
    r.frame(1, 0);
    const early = seen(r, sim, 3);
    const live0 = priv(r).sway.time.value;
    const late = seen(r, sim, 497);
    // Anti-vacuity: a photograph really rendered, and the live clock really moved between the two.
    expect(early.length).toBeGreaterThan(0);
    expect(late.length).toBeGreaterThan(0);
    expect(priv(r).sway.time.value).toBeGreaterThan(live0 + 20);
    expect(new Set([...early, ...late])).toEqual(new Set([0]));
    // The live clock is the sim clock (tick 500 at alpha 1 = 25 s), not the pinned phase.
    expect(priv(r).sway.time.value).toBeCloseTo(25, 6);
    r.dispose();
  });
});

describe('the ground photograph never shows the tunnel x-ray (GH-1780)', () => {
  // The x-ray (route strength, discovery sweep and flash, figures, and for 1.2 sim seconds after a first find a beam from the
  // finder to the route) is a live reading of the sim clock, and a photograph retaken inside that window froze the beam into the
  // minimap as a pale diagonal line. The photograph is taken with the whole group hidden, and puts it back as it was.
  function xrayDuringPhoto(r: ThreeRenderer, sim: Sim): boolean[] {
    const out: boolean[] = [];
    r.snapshot();
    r.frame(1, 0);
    sim.tick();
    priv(r).invalidateGroundPhoto();
    (globalThis as { __onPhotoRender?: () => void }).__onPhotoRender = () => out.push(priv(r).tunnelXray.group.visible);
    r.captureGroundAlbedo(64);
    (globalThis as { __onPhotoRender?: () => void }).__onPhotoRender = undefined;
    return out;
  }

  it('hides the group, with its beam live, for the render and restores it afterwards', () => {
    const sim = new Sim({ seed: 1, width: 40, height: 24, capacity: 4 });
    const r = new ThreeRenderer(sim, makeOpts());
    r.setDecor(new Uint8Array(40 * 24));
    priv(r).tunnelXray.beam.visible = true; // a beam showing the way it does for 1.2 sim seconds after a discovery
    expect(priv(r).tunnelXray.group.visible).toBe(true);
    const during = xrayDuringPhoto(r, sim);
    // Anti-vacuity: a photograph really rendered.
    expect(during.length).toBeGreaterThan(0);
    expect(during).toEqual(during.map(() => false));
    expect(priv(r).tunnelXray.group.visible).toBe(true);
    r.dispose();
  });

  it('puts back a group that was already hidden, not a blanket true', () => {
    const sim = new Sim({ seed: 1, width: 40, height: 24, capacity: 4 });
    const r = new ThreeRenderer(sim, makeOpts());
    r.setDecor(new Uint8Array(40 * 24));
    priv(r).tunnelXray.group.visible = false;
    const during = xrayDuringPhoto(r, sim);
    expect(during.length).toBeGreaterThan(0);
    expect(priv(r).tunnelXray.group.visible).toBe(false);
    r.dispose();
  });
});

describe('the ground photograph is taken with the foliage at rest (GH-1780)', () => {
  function ampDuringPhoto(r: ThreeRenderer, sim: Sim): number[] {
    const out: number[] = [];
    r.snapshot();
    r.frame(1, 0);
    sim.tick();
    priv(r).invalidateGroundPhoto();
    (globalThis as { __onPhotoRender?: () => void }).__onPhotoRender = () => out.push(priv(r).disturbU.amp.value);
    r.captureGroundAlbedo(64);
    (globalThis as { __onPhotoRender?: () => void }).__onPhotoRender = undefined;
    return out;
  }

  it('reads the disturbance amplitude as 0 for the render and puts it back', () => {
    const sim = new Sim({ seed: 1, width: 40, height: 24, capacity: 4 });
    const r = new ThreeRenderer(sim, makeOpts());
    r.setDecor(new Uint8Array(40 * 24));
    expect(priv(r).disturbU.amp.value).toBe(1); // the shipped amplitude, so the 0 below is the pin and not a default
    const during = ampDuringPhoto(r, sim);
    expect(during.length).toBeGreaterThan(0); // a photograph really rendered
    expect(during).toEqual(during.map(() => 0));
    expect(priv(r).disturbU.amp.value).toBe(1);
    r.dispose();
  });

  it('puts back an amplitude the disturb debug layer had set, not a blanket 1', () => {
    const sim = new Sim({ seed: 1, width: 40, height: 24, capacity: 4 });
    const r = new ThreeRenderer(sim, makeOpts());
    r.setDecor(new Uint8Array(40 * 24));
    priv(r).disturbU.amp.value = 0.5;
    const during = ampDuringPhoto(r, sim);
    expect(during.length).toBeGreaterThan(0);
    expect(priv(r).disturbU.amp.value).toBe(0.5);
    r.dispose();
  });
});

describe('retakeGroundPhoto drops the memo (GH-1780)', () => {
  it('the same ImageData is handed back until it runs, and a new one after', () => {
    const sim = new Sim({ seed: 1, width: 40, height: 24, capacity: 4 });
    const r = new ThreeRenderer(sim, makeOpts());
    r.setDecor(new Uint8Array(40 * 24));
    r.snapshot();
    r.frame(1, 0);
    const first = r.captureGroundAlbedo(64);
    expect(first).not.toBeNull();
    // Anti-vacuity: without the retake the memo answers by identity, so the new object below is the retake's doing.
    expect(r.captureGroundAlbedo(64)).toBe(first);
    r.retakeGroundPhoto();
    const second = r.captureGroundAlbedo(64);
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    r.dispose();
  });
});

