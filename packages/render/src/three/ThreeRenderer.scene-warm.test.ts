/**
 * GH-3424: the first full zoom-out on a large map compiled 11 programs in one frame (soldiers, vehicle sets and their
 * outlines that had stood out of view since boot). The renderer now compiles everything in its scene at the end of its
 * first frame's updates. A REAL `ThreeRenderer` over a stubbed `WebGLRenderer` whose `compile` walks what it is given as
 * three's does, hidden objects included, and records the materials (the GPU side is witnessed by
 * `tools/src/perf/zoom-programs.ts`, not here).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { QUALITY_PRESETS, type RenderQuality } from '../quality';
import { ThreeRenderer } from './ThreeRenderer';

const calls = vi.hoisted(() => ({ compiled: [] as string[][], mapped: [] as string[][], arrive: [] as (() => void)[] }));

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
    compile(root: { traverse(f: (o: unknown) => void): void }): void {
      const names: string[] = [];
      const mapped: string[] = [];
      root.traverse((o) => {
        const m = (o as { material?: { name: string; map?: unknown } }).material;
        if (m === undefined) return;
        names.push(m.name);
        if (m.map) mapped.push(m.name);
      });
      calls.compiled.push(names);
      calls.mapped.push(mapped);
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
  // A load is in flight until a test calls its `arrive` entry: that is the ground texture landing over the network.
  class FakeTextureLoader {
    load(_url: string, onLoad: (tex: unknown) => void): void {
      calls.arrive.push(() => onLoad(new actual.Texture()));
    }
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer, TextureLoader: FakeTextureLoader };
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
  scene: THREE.Scene;
  skirtMesh: { material: THREE.MeshStandardMaterial };
  loadGroundTexture: () => void;
  updateMeshUnits: (alpha: number, dtMs: number) => void;
  updateVehicleMeshes: (alpha: number, dtMs: number) => void;
}

const named = (name: string): THREE.MeshStandardMaterial => Object.assign(new THREE.MeshStandardMaterial(), { name });
const tri = (): THREE.BufferGeometry =>
  new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));

/** A renderer before its first frame, whose unit and vehicle updates each stand one hidden mesh up, as the first frame does. */
function boot(): { r: ThreeRenderer; p: Priv } {
  calls.compiled.length = 0;
  calls.mapped.length = 0;
  calls.arrive.length = 0;
  const sim = new Sim({ seed: 1, width: 12, height: 12, capacity: 2 });
  const r = new ThreeRenderer(sim, {
    ...makeOpts(QUALITY_PRESETS.high),
    groundTextureUrl: 'https://example.test/assets/desert_sand_tile.jpg',
  });
  r.snapshot();
  r.snapshot();
  const p = r as unknown as Priv;
  const standing = new THREE.Mesh(tri(), named('standing-at-boot'));
  standing.visible = false;
  p.scene.add(standing);
  const addOnce = (name: string, mesh: THREE.Mesh): void => {
    if (!p.scene.getObjectByName(name)) p.scene.add(Object.assign(mesh, { name }));
  };
  const units = p.updateMeshUnits.bind(p);
  p.updateMeshUnits = (alpha, dtMs) => {
    units(alpha, dtMs);
    addOnce('rig', new THREE.SkinnedMesh(tri(), named('soldier-rig')));
  };
  const vehicles = p.updateVehicleMeshes.bind(p);
  p.updateVehicleMeshes = (alpha, dtMs) => {
    vehicles(alpha, dtMs);
    addOnce('set', new THREE.InstancedMesh(tri(), named('vehicle-set'), 4));
  };
  return { r, p };
}

const timesCompiled = (name: string): number => calls.compiled.filter((names) => names.includes(name)).length;

afterEach(() => {
  delete (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm;
});

describe('everything in the scene is compiled at the first frame, in view or not (GH-3424)', () => {
  it.each(['standing-at-boot', 'soldier-rig', 'vehicle-set'])('%s is compiled by the first frame', (name) => {
    const { r } = boot();
    expect(timesCompiled(name)).toBe(0);
    r.frame(1, 16);
    expect(timesCompiled(name)).toBeGreaterThan(0);
    r.dispose();
  });

  it('the skirt beyond the map is compiled again when its image lands after the first frame', () => {
    const { r, p } = boot();
    p.skirtMesh.material.name = 'skirt';
    p.loadGroundTexture();
    r.frame(1, 16);
    expect(timesCompiled('skirt')).toBeGreaterThan(0);
    expect(calls.mapped.flat()).not.toContain('skirt');
    expect(calls.arrive).toHaveLength(1);
    calls.arrive[0]();
    expect(calls.mapped.flat()).toContain('skirt');
    r.dispose();
  });

  it('only once: a later frame compiles the scene no more', () => {
    const { r } = boot();
    r.frame(1, 16);
    const after = timesCompiled('standing-at-boot');
    r.frame(1, 16);
    r.frame(1, 16);
    expect(timesCompiled('standing-at-boot')).toBe(after);
    r.dispose();
  });

  it('`__rlProgramWarm = false` (the A/B arm) compiles nothing', () => {
    (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm = false;
    const { r } = boot();
    r.frame(1, 16);
    expect(calls.compiled).toEqual([]);
    r.dispose();
  });
});
