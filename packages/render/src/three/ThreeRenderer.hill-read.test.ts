/**
 * GH-3055 (look 3): the renderer's half of the hill read, through the REAL renderer (the faked WebGLRenderer of
 * `ThreeRenderer.set-viewer.test.ts`): `syncHillRead` bakes and binds the field after a terrain build, and does NOTHING for a flat map or a
 * map of gentle swell -- the rule that keeps their ground program and picture where they were. Each case names its one-line falsification.
 */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { terrainSurfaceFrom, type TerrainSurface } from './terrain/surface';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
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
};

interface Privates {
  syncHillRead(s: TerrainSurface): void;
  hillTex: THREE.DataTexture | null;
  groundMat: { hill: boolean; uniforms: Record<string, { value: unknown }> };
  retiredAfterRender: Array<() => void>;
}
const priv = (r: ThreeRenderer): Privates => r as unknown as Privates;
const W = 40;

/** A surface from a level function; nothing is blocked, so nothing is terraced. */
function surf(fn: (x: number, y: number) => number): TerrainSurface {
  const levels = new Uint8Array(W * W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) levels[y * W + x] = fn(x, y);
  return terrainSurfaceFrom(levels, new Uint8Array(W * W), W, W);
}
const ridge = (x: number, y: number): number => (y >= 18 && y < 22 ? 3 : 0) + 0 * x;

function renderer(): ThreeRenderer {
  return new ThreeRenderer(new Sim({ seed: 1, width: W, height: W, capacity: 4 }), OPTS);
}

describe('ThreeRenderer.syncHillRead (GH-3055)', () => {
  it('leaves a flat map and a map of gentle swell with no field, no uniform and the plain program', () => {
    // Falsify: bake without the gate (return the field when `hillWorthDrawing` is false) and the swell case goes red.
    const r = renderer();
    priv(r).syncHillRead(terrainSurfaceFrom(null, new Uint8Array(W * W), W, W));
    priv(r).syncHillRead(surf(() => 2));
    priv(r).syncHillRead(surf((x) => (x >= 20 ? 1 : 0)));
    expect(priv(r).hillTex).toBeNull();
    expect(priv(r).groundMat.hill).toBe(false);
    expect(Object.keys(priv(r).groundMat.uniforms).filter((k) => k.startsWith('uHill'))).toEqual([]);
    r.dispose();
  });

  it('a ridge bakes a field, binds it with the theme\u2019s lit rock tone and the sun\u2019s horizontal direction', () => {
    const r = renderer();
    priv(r).syncHillRead(surf(ridge));
    const m = priv(r).groundMat;
    expect(m.hill).toBe(true);
    expect(priv(r).hillTex).not.toBeNull();
    expect(m.uniforms.uHillField.value).toBe(priv(r).hillTex);
    // The day sun is (-0.406, 0.819, 0.406): horizontal unit (-0.7071, 0.7071).
    const sun = (m.uniforms.uHillSunXZ.value as THREE.Vector2).toArray();
    expect(sun[0]).toBeCloseTo(-Math.SQRT1_2, 3);
    expect(sun[1]).toBeCloseTo(Math.SQRT1_2, 3);
    // `rockLit` #F2E8D5 in linear light (the red channel is 0xF2 / 255 through the sRGB curve, about 0.888).
    expect((m.uniforms.uHillTone.value as THREE.Color).r).toBeCloseTo(0.888, 2);
    r.dispose();
  });

  it('the same surface bakes once; a changed one bakes again and retires the old texture', () => {
    // Falsify: drop the signature compare in `syncHillRead` and the second call replaces the texture.
    const r = renderer();
    const s = surf(ridge);
    priv(r).syncHillRead(s);
    const first = priv(r).hillTex;
    priv(r).syncHillRead(s);
    priv(r).syncHillRead(surf(ridge));
    expect(priv(r).hillTex).toBe(first);
    const retired = priv(r).retiredAfterRender.length;
    priv(r).syncHillRead(surf((x, y) => ridge(x, y) + (x === 5 && y === 5 ? 2 : 0)));
    expect(priv(r).hillTex).not.toBe(first);
    expect(priv(r).retiredAfterRender.length).toBe(retired + 1);
    r.dispose();
  });
});
