/**
 * GH-1438 E2: a gate's ART swings through the real renderer. `loadBuildingMesh` is fed fixture templates (the GLTF fetch is
 * the one stand-in, as in the sibling building specs), then the real `updateBuildingMeshes` stands the clone up and the
 * layer turns its `leaf_l` / `leaf_r`. Each spec names the one-line mutation of ThreeRenderer.ts that turns it red.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GATE_OPEN, Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import type { BuildingMeshTemplate } from './units/mesh-building';
import { GateArtLayer, GateProxyLayer, GATE_OPEN_RAD } from './gate-mesh';

const fixture = vi.hoisted(() => ({ next: null as unknown }));
vi.mock('./units/mesh-building', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-building')>();
  return { ...actual, loadBuildingMeshTemplate: async () => fixture.next };
});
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

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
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

interface Priv {
  buildingMeshIdleTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshIdleEntities: Map<number, THREE.Object3D>;
  buildingMeshWreckTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshWreckEntities: Map<number, THREE.Object3D>;
  gateArt: GateArtLayer;
  gateProxies: GateProxyLayer | null;
  updateBuildingMeshes(): void;
  updateGateProxies(alpha: number): void;
}

const W = 16;
function world(): { sim: Sim; r: ThreeRenderer; p: Priv; gate: number } {
  const sim = new Sim({ seed: 1, width: W, height: W, capacity: 1 });
  const t = sim.addStructureType({
    id: 'compound_gate', hp_per_tile: 600, height_px: 14, color: 'signal.1', low_profile: true,
    gate: { open_radius_tiles: 4, hold_open_s: 3, swing_s: 2 },
  } as never);
  const gate = sim.addStructure(t, [8 * W + 4, 8 * W + 5]);
  const r = new ThreeRenderer(sim, makeOpts());
  r.snapshot();
  r.snapshot();
  return { sim, r, p: r as unknown as Priv, gate };
}

function template(leaves: { l: boolean; r: boolean } = { l: true, r: true }): BuildingMeshTemplate {
  const root = new THREE.Group();
  root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)));
  const leaf = (name: string, x: number): void => {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(x, 0, 0);
    g.add(new THREE.Mesh(new THREE.BoxGeometry(2.7, 2.4, 0.12)));
    root.add(g);
  };
  if (leaves.l) leaf('leaf_l', -3);
  if (leaves.r) leaf('leaf_r', 3);
  return { root, materials: [], geometries: [] };
}
const yawOf = (n: THREE.Object3D): number => 2 * Math.atan2(n.quaternion.y, n.quaternion.w);

afterEach(() => vi.restoreAllMocks());

describe('the gate art through ThreeRenderer', () => {
  // Mutation: delete the `this.gateArt.bind(s, type.id, root)` line, or the `gateArt.update(...)` call in frame().
  it('stands a clone up, turns ITS leaves with the sim, leaves the shared template alone, and the proxy stands down', () => {
    const { sim, r, p, gate } = world();
    const tpl = template();
    fixture.next = tpl;
    return r.loadBuildingMesh('compound_gate', 'x.glb', null).then(() => {
      expect(p.buildingMeshIdleTemplates.has('compound_gate')).toBe(true);
      r.frame(1, 16); // the real frame(): stands the clone up, then the layer turns it
      const clone = p.buildingMeshIdleEntities.get(gate) as THREE.Object3D;
      expect(clone).toBeDefined();
      expect(p.gateArt.count).toBe(1);
      const l = clone.getObjectByName('leaf_l') as THREE.Object3D;
      const r2 = clone.getObjectByName('leaf_r') as THREE.Object3D;
      expect(l).not.toBe(tpl.root.getObjectByName('leaf_l')); // a clone's own nodes
      expect(yawOf(l)).toBeCloseTo(0, 12);
      sim.structures.gate[gate] = GATE_OPEN;
      sim.tickCount = 400; // the sim clock moves on (a test's stand-in for 400 ticks)
      r.frame(1, 16);
      expect(yawOf(l)).toBeCloseTo(GATE_OPEN_RAD, 9);
      expect(yawOf(r2)).toBeCloseTo(-GATE_OPEN_RAD, 9);
      // The template, shared by every gate of the type, is untouched.
      expect(tpl.root.getObjectByName('leaf_l')?.quaternion.angleTo(new THREE.Quaternion())).toBe(0);
      expect(tpl.root.getObjectByName('leaf_r')?.quaternion.angleTo(new THREE.Quaternion())).toBe(0);
      // With art loaded the proxy draws nothing.
      expect(p.gateProxies?.count ?? 0).toBe(0);
      // Teardown forgets every rig with the clones it turned. Mutation: drop `this.gateArt.clear()` from releaseResources.
      r.dispose();
      expect(p.gateArt.count).toBe(0);
    });
  });

  // Mutation: remove the `if (missing.length > 0) { ... return; }` block in loadBuildingMesh.
  it('a GLB missing a leaf node is NOT registered: the proxy draws, with ONE console.error naming the file and the node', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { r, p } = world();
    fixture.next = template({ l: true, r: false });
    return r.loadBuildingMesh('compound_gate', 'x.glb', null).then(() => {
      expect(p.buildingMeshIdleTemplates.has('compound_gate')).toBe(false);
      r.frame(1, 16);
      r.frame(1, 16);
      expect(p.buildingMeshIdleEntities.size).toBe(0);
      expect(p.gateArt.count).toBe(0);
      expect(p.gateProxies?.count).toBe(1);
      const gateErrors = err.mock.calls.filter((c) => String(c[0]).includes('compound_gate'));
      expect(gateErrors).toHaveLength(1); // the proxy does not add its own "not shipped"
      expect(String(gateErrors[0][0])).toContain('buildings/compound_gate.glb');
      expect(String(gateErrors[0][0])).toContain('"leaf_r"');
    });
  });

  // Mutation: bind the wreck clone too (`gateArt.bind` in the wreck branch), or let the idle rig survive its death.
  it('the wreck is static: a dead gate swaps to its wreck clone, which no rig turns', () => {
    const { sim, r, p, gate } = world();
    fixture.next = template();
    return r.loadBuildingMesh('compound_gate', 'x.glb', null).then(() => {
      p.buildingMeshWreckTemplates.set('compound_gate', template());
      r.frame(1, 16);
      sim.structures.gate[gate] = GATE_OPEN;
      sim.tickCount = 400;
      r.frame(1, 16);
      expect(p.gateArt.count).toBe(1);
      sim.structures.alive[gate] = 0;
      sim.tickCount = 800;
      r.frame(1, 16);
      const wreck = p.buildingMeshWreckEntities.get(gate) as THREE.Object3D;
      expect(wreck).toBeDefined();
      r.frame(1, 16);
      expect(p.gateArt.count).toBe(0);
      for (const n of ['leaf_l', 'leaf_r']) {
        expect(wreck.getObjectByName(n)?.quaternion.angleTo(new THREE.Quaternion())).toBe(0);
      }
    });
  });
});
