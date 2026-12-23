// GH-3000: the renderer's half of the ragdoll rehearsal. `RagdollSystem.rehearse` is tested on its own (`physics/ragdoll-rehearsal.test.ts`),
// but nothing there reads the CALL: without `this.ragdolls.rehearse(...)` in `loadMeshUnit`, or without the window that shuts it at the
// first `frame()`, every system test stays green and the first death pays the 90 ms cold start again. This builds the REAL renderer (only
// the GLB fetch and the GL context are replaced) on the shipped quality presets and the real Rapier.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Sim, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { QUALITY_PRESETS, type RenderQuality } from '../quality';
import { ThreeRenderer } from './ThreeRenderer';
import type { MeshUnitTemplate } from './units/mesh-unit';
import { rehearsalCount, resetRehearsalForTests } from './physics/ragdoll-system';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    render(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const GLB = readFileSync(new URL('../../../../art/meshes/inf_squad.glb', import.meta.url));
const stub = vi.hoisted(() => ({ made: [] as MeshUnitTemplate[] }));

vi.mock('./units/mesh-unit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-unit')>();
  return {
    ...actual,
    loadMeshUnitTemplate: async (url: string, faction: Parameters<typeof actual.buildMeshUnitTemplate>[1], allowTextured = false) => {
      const { parseGlbHeadless: parse } = await import('./units/headless-gltf');
      const t = actual.buildMeshUnitTemplate(await parse(GLB), faction, url, allowTextured);
      stub.made.push(t);
      return t;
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

const SQUAD: UnitTypeJson = {
  id: 'inf_squad',
  role: 'rifle',
  hull: { hp: 100, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 1.5 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.5 },
};

interface Privates {
  ragdolls: { rehearse(t: MeshUnitTemplate, id: string): void };
}

function rig(quality: RenderQuality): { renderer: ThreeRenderer; priv: Privates; calls: [MeshUnitTemplate, string][] } {
  const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 4 });
  sim.addUnitType(SQUAD);
  const renderer = new ThreeRenderer(sim, makeOpts(quality));
  const priv = renderer as unknown as Privates;
  const calls: [MeshUnitTemplate, string][] = [];
  const real = priv.ragdolls.rehearse.bind(priv.ragdolls);
  priv.ragdolls.rehearse = (t, id): void => {
    calls.push([t, id]);
    real(t, id);
  };
  return { renderer, priv, calls };
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 600));

beforeEach(() => {
  stub.made = [];
  resetRehearsalForTests();
});

describe('loadMeshUnit asks for the ragdoll rehearsal (GH-3000)', () => {
  it('on high: asks once with the template it filed, and the rehearsal runs', async () => {
    // Red without the `this.ragdolls.rehearse(...)` line in `loadMeshUnit`.
    const { renderer, calls } = rig(QUALITY_PRESETS.high);
    await new Promise((r) => setTimeout(r, 0));
    await renderer.loadMeshUnit('inf_squad', 'inf_squad.glb', 'kdf');
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toBe('inf_squad');
    expect(calls[0][0]).toBe(stub.made[0]);
    await settle();
    expect(rehearsalCount()).toBe(1);
    renderer.dispose();
  }, 60_000);

  it('after the first frame the window is shut: it asks, and nothing runs', async () => {
    // Red without the `framesStarted` line in `frame()` (or with the constructor's window argument dropped).
    const { renderer, calls } = rig(QUALITY_PRESETS.high);
    await new Promise((r) => setTimeout(r, 0));
    renderer.snapshot();
    renderer.frame(1, 16);
    await renderer.loadMeshUnit('inf_squad', 'inf_squad.glb', 'kdf');
    expect(calls).toHaveLength(1);
    await settle();
    expect(rehearsalCount()).toBe(0);
    renderer.dispose();
  }, 60_000);

  it('on low (a cap of 0) nothing runs, and disposing the renderer cancels a rehearsal still waiting', async () => {
    const low = rig(QUALITY_PRESETS.low);
    await low.renderer.loadMeshUnit('inf_squad', 'inf_squad.glb', 'kdf');
    await settle();
    expect(rehearsalCount()).toBe(0);
    low.renderer.dispose();

    // Red without `dispose()` cancelling the timers: the renderer is torn down before its first task fires.
    const hi = rig(QUALITY_PRESETS.high);
    await new Promise((r) => setTimeout(r, 0));
    await hi.renderer.loadMeshUnit('inf_squad', 'inf_squad.glb', 'kdf');
    hi.renderer.dispose();
    await settle();
    expect(rehearsalCount()).toBe(0);
  }, 60_000);
});
