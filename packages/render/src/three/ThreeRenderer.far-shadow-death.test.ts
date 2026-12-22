/**
 * GH-2067: the zoomed-out shadow cut (`units/far-shadow.ts`) follows a foot figure into death. A body, a
 * ragdoll-free corpse and a body settled from a load are foot figures as much as a living one, so each casts at play
 * zoom and leaves the sun's depth pass when the camera is zoomed far out -- whatever the zoom was when it died. The
 * harness is `ThreeRenderer.mesh-death.test.ts`'s (a REAL `ThreeRenderer` with a stubbed `WebGLRenderer`, the
 * fixture GLB installed as the template); `sim.state.alive[id] = 0` stands in for a kill, as there. `farShadow` is
 * written directly: the state `updateFarShadow` derives from the camera's zoom (`nextFarShadow` is tested on its own).
 */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { buildMeshUnitTemplate } from './units/mesh-unit';
import { parseFixture } from './units/mesh-fixture';
import type { DyingMeshUnit, MeshWreck } from './units/mesh-death';
import type { MeshUnitTemplate, MeshUnitEntity } from './units/mesh-unit';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    // `ThreeRenderer.dispose` loses the context last (`context-release.ts`).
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
  crownRatio: 0.52, scatter: 'stone',
    groveFamily: 'desert_tree',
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

const INF: UnitTypeJson = {
  id: 'mesh_test_inf',
  role: 'infantry',
  hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 12, signature: 0.6 },
};

interface Privates {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  meshDying: DyingMeshUnit[];
  meshWrecks: MeshWreck[];
  farShadow: boolean;
  updateMeshUnits(alpha: number, dtMs: number): void;
}

async function setUp() {
  const sim = new Sim({ seed: 1, width: 10, height: 10, capacity: 4 });
  const typeIdx = sim.addUnitType(INF);
  const id = sim.spawn(typeIdx, 0, fx.from(4.5), fx.from(6.5));
  const renderer = new ThreeRenderer(sim, makeOpts());
  const priv = renderer as unknown as Privates;
  const gltf = await parseFixture({ roleName: 'uniform', clipName: ['idle', 'down', 'wreck'] });
  priv.meshUnitTemplates.set(INF.id, [buildMeshUnitTemplate(gltf, 'kdf')]);
  renderer.snapshot();
  renderer.snapshot();
  return { sim, renderer, priv, id };
}

/** The meshes under `root` that cast now; the fixture's one skinned mesh casts at play zoom. */
function casting(root: THREE.Object3D): number {
  let k = 0;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).castShadow) k++;
  });
  return k;
}

describe('the zoomed-out shadow cut follows a foot figure into death (GH-2067)', () => {
  it('a figure killed while zoomed out casts again, dying and as a corpse, once the camera comes back to play zoom', async () => {
    const { sim, priv, id } = await setUp();
    priv.updateMeshUnits(1, 16);
    const root = priv.meshUnitEntities.get(id)!.root;
    const near = casting(root);
    expect(near).toBeGreaterThan(0);

    priv.farShadow = true;
    priv.updateMeshUnits(1, 16);
    expect(casting(root)).toBe(0);

    sim.state.alive[id] = 0; // killed while zoomed out
    priv.updateMeshUnits(1, 16);
    expect(priv.meshDying.map((d) => d.entity.root)).toContain(root);
    expect(casting(root)).toBe(0);

    priv.farShadow = false; // back to play zoom while it falls
    priv.updateMeshUnits(1, 16);
    expect(casting(root)).toBe(near);

    for (let i = 0; i < 20; i++) priv.updateMeshUnits(1, 200);
    expect(priv.meshWrecks.map((w) => w.root)).toContain(root);
    expect(casting(root)).toBe(near);
  });

  it('a figure killed at play zoom leaves the pass, dying and as a corpse, when the camera zooms far out', async () => {
    const { sim, priv, id } = await setUp();
    priv.updateMeshUnits(1, 16);
    const root = priv.meshUnitEntities.get(id)!.root;
    const near = casting(root);

    sim.state.alive[id] = 0;
    priv.updateMeshUnits(1, 16);
    expect(casting(root)).toBe(near);

    priv.farShadow = true;
    priv.updateMeshUnits(1, 16);
    expect(casting(root)).toBe(0);

    for (let i = 0; i < 20; i++) priv.updateMeshUnits(1, 200);
    expect(priv.meshWrecks.map((w) => w.root)).toContain(root);
    expect(casting(root)).toBe(0);
    priv.farShadow = false;
    priv.updateMeshUnits(1, 16);
    expect(casting(root)).toBe(near);
  });

  it('a body settled from a load (`settleDead`) follows the zoom like any corpse', async () => {
    const { sim, renderer, priv, id } = await setUp();
    sim.state.alive[id] = 0;
    priv.farShadow = true;
    renderer.settleDead();
    priv.updateMeshUnits(1, 16);
    expect(priv.meshWrecks).toHaveLength(1);
    const root = priv.meshWrecks[0].root;
    expect(casting(root)).toBe(0);
    priv.farShadow = false;
    priv.updateMeshUnits(1, 16);
    expect(casting(root)).toBeGreaterThan(0);
  });
});
