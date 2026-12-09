// GH-2177 (the steward's B1): when a lost graphics context comes back, the held rigged teams (their arrays went at the
// first upload) are taken out of the draw and loaded again from their files, by the renderer itself. Only the GLB fetch is
// replaced, as in `ThreeRenderer.seat-kit-infantry.test.ts`; the renderer, the listener and `loadMeshUnit` are real.
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { Sim, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';

const dom = vi.hoisted(() => {
  const listeners = new Map<string, Set<() => void>>();
  return {
    listeners,
    element: {
      addEventListener: (t: string, f: () => void): void => { (listeners.get(t) ?? listeners.set(t, new Set()).get(t) as Set<() => void>).add(f); },
      removeEventListener: (t: string, f: () => void): void => { listeners.get(t)?.delete(f); },
    },
    fire: (t: string): void => { for (const f of [...(listeners.get(t) ?? [])]) f(); },
  };
});

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = dom.element;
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
    loadMeshUnitTemplate: async (
      url: string,
      faction: Parameters<typeof actual.buildMeshUnitTemplate>[1],
      allowTextured = false,
      _cold?: boolean,
      tiers?: Readonly<Record<string, number>>
    ) => {
      const { parseGlbHeadless: parse } = await import('./units/headless-gltf');
      const t = actual.buildMeshUnitTemplate(await parse(GLB), faction, url, allowTextured, tiers);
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
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};

function makeOpts(): RendererOptions {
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
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  scene: THREE.Scene;
}

function rig(): { renderer: ThreeRenderer; priv: Privates } {
  const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 4 });
  sim.addUnitType(SQUAD);
  const renderer = new ThreeRenderer(sim, makeOpts());
  return { renderer, priv: renderer as unknown as Privates };
}

const bodiesOf = (root: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
};

/** Lets the reload's awaited GLB parse finish. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 40 && stub.made.length < 2; i++) await new Promise((r) => setTimeout(r, 25));
  await new Promise((r) => setTimeout(r, 25));
};

beforeEach(() => {
  stub.made = [];
  dom.listeners.clear();
});

describe('a lost graphics context that comes back: the held teams are loaded again', () => {
  it('takes the figures out of the draw, drops the old templates and entities, and loads the team from its file again', async () => {
    // Red without the `meshUnitLoads.set` (nothing to reload), without the `loadMeshUnit` call in `reloadHeldMeshUnits`, and
    // without the listener in `makeGlRenderer`.
    const { renderer, priv } = rig();
    await renderer.loadMeshUnit('inf_squad', 'inf_squad.glb', 'kdf');
    const first = priv.meshUnitTemplates.get('inf_squad');
    expect(first).toHaveLength(1);
    const entity = instantiateMeshUnit((first as readonly MeshUnitTemplate[])[0], 'inf_squad');
    priv.meshUnitEntities.set(1, entity);
    priv.scene.add(entity.root);
    const bodies = bodiesOf(entity.root);
    expect(bodies.length).toBeGreaterThan(2);
    expect(bodies.every((m) => m.geometry.attributes.position !== undefined)).toBe(true);

    dom.fire('webglcontextlost');
    dom.fire('webglcontextrestored');

    // At once: no mesh of the old figure is left that three would upload from a missing array.
    expect(bodies.every((m) => m.geometry.attributes.position === undefined)).toBe(true);
    expect(priv.meshUnitEntities.has(1)).toBe(false);
    expect(priv.scene.children.includes(entity.root)).toBe(false);
    expect(priv.meshUnitTemplates.has('inf_squad')).toBe(false);

    await settle();
    expect(stub.made).toHaveLength(2);
    const second = priv.meshUnitTemplates.get('inf_squad');
    expect(second).toHaveLength(1);
    expect((second as readonly MeshUnitTemplate[])[0]).toBe(stub.made[1]);
    expect((second as readonly MeshUnitTemplate[])[0]).not.toBe((first as readonly MeshUnitTemplate[])[0]);
    // The new template is held again: its bodies have their geometry.
    expect(bodiesOf((second as readonly MeshUnitTemplate[])[0].root).every((m) => m.geometry.attributes.position !== undefined)).toBe(true);
    renderer.dispose();
  }, 60_000);

  it('dispose() takes the listener off: a restore afterwards loads nothing', async () => {
    const { renderer } = rig();
    await renderer.loadMeshUnit('inf_squad', 'inf_squad.glb', 'kdf');
    expect(stub.made).toHaveLength(1);
    // Two listeners are ours: the terrain's re-cut and the held teams' reload.
    expect(dom.listeners.get('webglcontextrestored')?.size).toBe(2);
    renderer.dispose();
    expect(dom.listeners.get('webglcontextrestored')?.size).toBe(0);
    dom.fire('webglcontextrestored');
    await new Promise((r) => setTimeout(r, 100));
    expect(stub.made).toHaveLength(1);
  }, 60_000);
});
