/**
 * GH-2217 (the first blast): the debris pool and the blast rings stand in the scene from boot and draw nothing until the first
 * landing, so their programs used to compile inside that frame (Metal, `backend-curve-gate.ts --trace-draw-states`: the debris
 * colour and depth programs at render#7 and the additive ring's two at render#151 of the 65 checkpoint). The renderer now hands
 * both groups to the `ProgramWarmer` at its first frame. A REAL `ThreeRenderer` over a stubbed `WebGLRenderer` whose `compile`
 * records what it was given (the GPU side of `compile` is three's own and is witnessed on Metal, not here).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { QUALITY_PRESETS, type RenderQuality } from '../quality';
import { ThreeRenderer } from './ThreeRenderer';

const calls = vi.hoisted(() => ({ compiled: [] as { root: string; camera: string }[] }));

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    shadowMap = { enabled: true, type: actual.PCFSoftShadowMap };
    info = { programs: [] as { id: number }[] };
    private target: unknown = null;
    setClearColor(): void {}
    render(): void {}
    compile(root: { name: string }, camera: { type: string }): void {
      calls.compiled.push({ root: root.name, camera: camera.type });
    }
    getRenderTarget(): unknown {
      return this.target;
    }
    setRenderTarget(t: unknown): void {
      this.target = t;
    }
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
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

function makeOpts(quality: RenderQuality): RendererOptions {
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
    quality,
  };
}

interface Priv {
  debris: { group: THREE.Group } | null;
}

function boot(quality: RenderQuality = QUALITY_PRESETS.high): { r: ThreeRenderer; p: Priv } {
  calls.compiled.length = 0;
  const sim = new Sim({ seed: 1, width: 12, height: 12, capacity: 2 });
  const r = new ThreeRenderer(sim, makeOpts(quality));
  r.snapshot();
  r.snapshot();
  return { r, p: r as unknown as Priv };
}

const roots = (): string[] => calls.compiled.map((c) => c.root);

afterEach(() => {
  delete (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm;
});

describe("the first blast's programs are warmed at the first frame (GH-2217)", () => {
  it('the first frame compiles the blast rings and the debris, the debris twice (colour, then depth from a sun-like camera)', () => {
    const { r, p } = boot();
    expect(p.debris).not.toBeNull();
    expect(roots()).toEqual([]);
    r.frame(1, 16);
    expect(calls.compiled).toContainEqual({ root: 'blast-rings', camera: expect.any(String) });
    const debris = calls.compiled.filter((c) => c.root === 'debris');
    // Colour from the view camera, then the shadow-depth program from the warmer's orthographic sun camera (the pool casts on high).
    expect(debris.map((c) => c.camera)).toEqual([expect.any(String), 'OrthographicCamera']);
    r.dispose();
  });

  it('only once: a later frame compiles neither again', () => {
    const { r } = boot();
    r.frame(1, 16);
    const after = roots().filter((n) => n === 'blast-rings' || n === 'debris').length;
    r.frame(1, 16);
    r.frame(1, 16);
    expect(roots().filter((n) => n === 'blast-rings' || n === 'debris')).toHaveLength(after);
    r.dispose();
  });

  it('a preset with no debris pool warms the rings alone', () => {
    const { r, p } = boot({ ...QUALITY_PRESETS.high, debris: { ...QUALITY_PRESETS.high.debris!, pool: 0 } });
    expect(p.debris).toBeNull();
    r.frame(1, 16);
    expect(roots()).toContain('blast-rings');
    expect(roots()).not.toContain('debris');
    r.dispose();
  });

  it('`__rlProgramWarm = false` (the A/B arm) warms nothing', () => {
    (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm = false;
    const { r } = boot();
    r.frame(1, 16);
    expect(roots()).not.toContain('blast-rings');
    expect(roots()).not.toContain('debris');
    r.dispose();
  });
});
