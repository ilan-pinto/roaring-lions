/**
 * GH-1958: the ragdoll's static boxes for nearby buildings (GH-1223, `ragdollBoxesNear`) stand as tall as the house the
 * player SEES. A shipped house template is modelled bigger than its plot and drawn fitted (`buildingFitFor`), so its own
 * bounds put the box's top about twice the drawn roof: a body thrown at a low house stopped on an invisible wall over it.
 *
 * Harness: `ThreeRenderer.building-holes.test.ts`'s (a hand-built template, injected; no GLB, no GL). The oracle is the
 * drawn clone's own bounding box, never `drawnBuildingSize`.
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { MESH_SCALE } from './units/mesh-anim';
import type { BuildingMeshTemplate } from './units/mesh-building';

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
    width: 800,
    height: 600,
    tileW: 64,
    tileH: 32,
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
  buildingMeshWreckTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshIdleEntities: Map<number, THREE.Object3D>;
  buildingMeshBounds: Map<string, THREE.Vector3>;
  updateBuildingMeshes(): void;
  ragdollBoxesNear(x: number, z: number): { centre: [number, number, number]; half: [number, number, number] }[];
}

/** A house modelled bigger than its 2x2 plot, as the shipped GLBs are: a 4 x 4 x 4 tile template, which the default
 *  `stretch` fit draws at half size (the tutorial house: 4.24 t in the template, 1.99 t drawn). */
function oversizeTemplate(): BuildingMeshTemplate {
  const root = new THREE.Group();
  root.scale.setScalar(MESH_SCALE);
  const base = new THREE.MeshStandardMaterial({ color: 0xc8b494, roughness: 0.8 });
  const walls = new THREE.Mesh(new THREE.BoxGeometry(10.8, 11.1, 10.8).translate(0, 5.55, 0), base);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(12, 0.9, 12).translate(0, 11.55, 0), base);
  root.add(walls, roof);
  return { root, materials: [base], geometries: [] };
}

describe('GH-1958: a ragdoll\'s building box is the house as drawn, not its template', () => {
  it('a fitted house\'s box tops out at the drawn roof (half its template height), and spans its footprint', () => {
    const W = 40;
    const sim = new Sim({ seed: 1, width: W, height: W, capacity: 4 });
    const house = sim.addStructureType({ id: 'house', hp_per_tile: 4000, height_px: 30, color: 'limestone.3' });
    const s = sim.addStructure(house, [20 * W + 20, 20 * W + 21, 21 * W + 20, 21 * W + 21]);
    const r = new ThreeRenderer(sim, makeOpts());
    r.snapshot();
    r.snapshot();
    const p = r as unknown as Priv;
    const tpl = oversizeTemplate();
    p.buildingMeshIdleTemplates.set('house', tpl);
    p.buildingMeshWreckTemplates.set('house', oversizeTemplate());
    // The loader measures a template as it loads it; the fit reads these bounds, so the house is drawn fitted.
    const templateSize = new THREE.Box3().setFromObject(tpl.root).getSize(new THREE.Vector3());
    p.buildingMeshBounds.set('house', templateSize);
    p.updateBuildingMeshes();

    const drawn = new THREE.Box3().setFromObject(p.buildingMeshIdleEntities.get(s)!);
    // The fixture is what it claims: a template about twice the drawn house.
    expect(templateSize.y / (drawn.max.y - drawn.min.y)).toBeGreaterThan(1.8);

    const boxes = p.ragdollBoxesNear(21, 21);
    expect(boxes).toHaveLength(1);
    const M = 3; // one tile is 3 m (the physics world is in metres)
    const top = (boxes[0].centre[1] + boxes[0].half[1]) / M;
    const bottom = (boxes[0].centre[1] - boxes[0].half[1]) / M;
    // Falsify (the template's height, as before GH-1958): the top reads 4.0, twice the drawn 2.0.
    expect(top).toBeCloseTo(drawn.max.y, 2);
    expect(bottom).toBeCloseTo(drawn.min.y, 2);
    expect([boxes[0].centre[0] / M, boxes[0].centre[2] / M]).toEqual([21, 21]);
    r.dispose();
  });
});
