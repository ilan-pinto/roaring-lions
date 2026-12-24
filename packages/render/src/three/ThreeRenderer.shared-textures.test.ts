// GH-3146: a ruin whose picture is its standing building's picture draws with the standing building's texture. Nothing of
// its own is decoded or uploaded, and the texture the two share is released by the last of them. The renderer,
// `loadBuildingMesh` and `loadBuildingWreckMesh` are the shipped ones; only the GLB parse is replaced, by a one-mesh template
// whose pictures are named as `keyGltfTextures` names them from a file's bytes.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { MESH_SCALE } from './units/mesh-anim';
import type { BuildingMeshTemplate } from './units/mesh-building';
import { markColdTexture } from './units/gltf-loader';
import { setImageKey } from './units/shared-textures';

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
    initTexture(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

/** What each file's pictures are named, slot by slot: the test's stand-in for the bytes. A wreck arrives cold, as it ships. */
const files = vi.hoisted(() => ({ pictures: {} as Record<string, Record<string, string>>, made: [] as { url: string; slot: string; texture: unknown }[] }));

vi.mock('./units/mesh-building', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./units/mesh-building')>();
  return {
    ...actual,
    loadBuildingMeshTemplate: async (url: string, _c: string, _s: unknown, _t?: boolean, cold = false): Promise<BuildingMeshTemplate> => {
      const root = new THREE.Group();
      root.scale.setScalar(MESH_SCALE);
      const material = new THREE.MeshStandardMaterial();
      for (const [slot, name] of Object.entries(files.pictures[url] ?? {})) {
        const texture = new THREE.Texture();
        if (cold) markColdTexture(texture, new Blob([name]));
        setImageKey(texture, name);
        (material as unknown as Record<string, unknown>)[slot] = texture;
        files.made.push({ url, slot, texture });
      }
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
      root.add(mesh);
      return { root, materials: [material], geometries: [mesh.geometry] };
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
  buildingMeshWreckTemplates: Map<string, BuildingMeshTemplate>;
  coldWreckTypes: Set<string>;
}
type Slots = { map: THREE.Texture | null; normalMap: THREE.Texture | null };
const slotsOf = (t: BuildingMeshTemplate | undefined): Slots => (t?.materials[0] ?? { map: null, normalMap: null }) as unknown as Slots;

/** Counts `dispose()` on a texture: the event three fires to free it on the graphics card. */
function disposals(t: THREE.Texture): { n: number } {
  const seen = { n: 0 };
  t.addEventListener('dispose', () => seen.n++);
  return seen;
}

function world(types: readonly string[]) {
  const sim = new Sim({ seed: 1, width: 8, height: 8, capacity: 1 });
  types.forEach((id, i) => sim.addStructure(sim.addStructureType({ id, hp_per_tile: 50, height_px: 11, color: 'dust.1' }), [i * 9]));
  const r = new ThreeRenderer(sim, makeOpts());
  return { sim, r, p: r as unknown as Priv };
}

beforeEach(() => {
  files.pictures = {};
  files.made = [];
});

describe('a ruin with its standing building\'s pictures', () => {
  it('draws with the standing building\'s textures, loads none of its own, and is not cold', async () => {
    // Red before the pool: the ruin kept its own two textures, cold, to be decoded at the first hit and uploaded at the first draw.
    files.pictures = { 'wall.glb': { map: 'wall-base', normalMap: 'wall-normal' }, 'wall_wreck.glb': { map: 'wall-base', normalMap: 'wall-normal' } };
    const { r, p } = world(['wall']);
    await r.loadBuildingMesh('wall', 'wall.glb', 'wall_wreck.glb');
    const standing = slotsOf(p.buildingMeshIdleTemplates.get('wall'));
    const ruin = slotsOf(p.buildingMeshWreckTemplates.get('wall'));
    expect(standing.map).not.toBeNull();
    expect(ruin.map).toBe(standing.map);
    expect(ruin.normalMap).toBe(standing.normalMap);
    expect(p.coldWreckTypes.has('wall')).toBe(false);
    r.dispose();
  });

  it('keeps its own picture when the bytes differ, and waits for it cold as before', async () => {
    files.pictures = { 'house.glb': { map: 'house-base' }, 'house_wreck.glb': { map: 'house-ruin-base' } };
    const { r, p } = world(['house']);
    await r.loadBuildingMesh('house', 'house.glb', 'house_wreck.glb');
    const ruin = slotsOf(p.buildingMeshWreckTemplates.get('house'));
    expect(ruin.map).not.toBe(slotsOf(p.buildingMeshIdleTemplates.get('house')).map);
    expect(ruin.map).toBe(files.made.find((m) => m.url === 'house_wreck.glb')?.texture);
    expect(p.coldWreckTypes.has('house')).toBe(true);
    r.dispose();
  });

  it('shares one slot and keeps another: the base colour re-baked, the normal map the same', async () => {
    files.pictures = { 'hall.glb': { map: 'hall-base', normalMap: 'hall-normal' }, 'hall_wreck.glb': { map: 'hall-ruin-base', normalMap: 'hall-normal' } };
    const { r, p } = world(['hall']);
    await r.loadBuildingMesh('hall', 'hall.glb', 'hall_wreck.glb');
    const standing = slotsOf(p.buildingMeshIdleTemplates.get('hall'));
    const ruin = slotsOf(p.buildingMeshWreckTemplates.get('hall'));
    expect(ruin.normalMap).toBe(standing.normalMap);
    expect(ruin.map).not.toBe(standing.map);
    expect(p.coldWreckTypes.has('hall')).toBe(true);
    r.dispose();
  });

  it('keeps the shared texture when the standing model is loaded again, and frees it with the last user', async () => {
    // Red without the guard: `disposeBuildingMeshTemplate` freed the old standing template's map, which the ruin still draws with,
    // and its decoded copy was closed after its upload, so the ruin would draw black.
    files.pictures = { 'wall.glb': { map: 'wall-base' }, 'wall_wreck.glb': { map: 'wall-base' } };
    const { r, p } = world(['wall']);
    await r.loadBuildingMesh('wall', 'wall.glb', 'wall_wreck.glb');
    const shared = slotsOf(p.buildingMeshWreckTemplates.get('wall')).map as THREE.Texture;
    const freed = disposals(shared);
    await r.loadBuildingMesh('wall', 'wall.glb', null);
    expect(freed.n).toBe(0);
    // The new standing model takes the texture the ruin already holds: still one texture for the picture.
    expect(slotsOf(p.buildingMeshIdleTemplates.get('wall')).map).toBe(shared);
    r.dispose();
    expect(freed.n).toBe(1);
  });

  it('keeps the shared texture when the ruin is loaded again', async () => {
    files.pictures = { 'wall.glb': { map: 'wall-base' }, 'wall_wreck.glb': { map: 'wall-base' } };
    const { r, p } = world(['wall']);
    await r.loadBuildingMesh('wall', 'wall.glb', 'wall_wreck.glb');
    const shared = slotsOf(p.buildingMeshIdleTemplates.get('wall')).map as THREE.Texture;
    const freed = disposals(shared);
    await r.loadBuildingWreckMesh('wall', 'wall_wreck.glb');
    expect(freed.n).toBe(0);
    expect(slotsOf(p.buildingMeshWreckTemplates.get('wall')).map).toBe(shared);
    r.dispose();
    expect(freed.n).toBe(1);
  });

  it('shares across types: one picture for two buildings is one texture', async () => {
    files.pictures = { 'clinic.glb': { map: 'clinic-base' }, 'militia_field_clinic.glb': { map: 'clinic-base' } };
    const { r, p } = world(['clinic', 'militia_field_clinic']);
    await r.loadBuildingMesh('clinic', 'clinic.glb', null);
    await r.loadBuildingMesh('militia_field_clinic', 'militia_field_clinic.glb', null);
    expect(slotsOf(p.buildingMeshIdleTemplates.get('militia_field_clinic')).map).toBe(slotsOf(p.buildingMeshIdleTemplates.get('clinic')).map);
    r.dispose();
  });
});
