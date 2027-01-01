/**
 * GH-3392: a pasture (`land.ground: "pasture"`) booted through a real `ThreeRenderer` with a fake GPU. `packages/app/src/land-pasture.test.ts`
 * holds what the app asks for and what the terrain composes; this holds the two places in the renderer that carry it to the ground
 * program, and a map with no rock tile at all, as every green map is.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import type { GroundMaterial } from './terrain/mesh';

const asked = vi.hoisted(() => [] as string[]);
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
  class FakeTextureLoader {
    load(url: string): unknown {
      asked.push(url);
      return new actual.Texture();
    }
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer, TextureLoader: FakeTextureLoader };
});

/** Today's ground, and the same with what the app's `pastureTones` adds. */
const TODAY: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'sward', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};
const PASTURE: TerrainTones = {
  ...TODAY, soilSoft: true, landform: true, landFields: true, pasture: true,
  landRock: '#D9C7A7', landRockStrength: 0.8, landJoint: '#A28C6E', landJointStrength: 0.4, landDust: '#8AB04E', landDustStrength: 0.5,
};
const SIZE = 16;

function boot(terrainTones: TerrainTones): GroundMaterial {
  const sim = new Sim({ seed: 1, width: SIZE, height: SIZE, capacity: 4 });
  const opts: RendererOptions = {
    background: '#14150F',
    teamColors: ['#C8B494', '#6E7449', '#8E9491'],
    hullColors: ['#8F9464', '#6E7449', '#4E5433'],
    infantryColors: ['#8F9464', '#6E7449', '#4E5433'],
    groupColors: ['#C8B494', '#6E7449', '#8E9491', '#3A3C33', '#E6D8BE', '#4E5433', '#8E9491', '#F2E8D5', '#6E7449'],
    terrainTones,
    tracerColors: ['#F2E8D5', '#E6D8BE'],
    shellColors: ['#FFB43C', '#E8541E'],
    flashColor: '#F2E8D5',
    nearMissColor: '#6E7449',
    interceptColor: '#8E9491',
    environmentLight: false,
    terrain2: true,
    groundTextureUrl: '/textures/green_basin_tile.jpg',
    rockTextureUrl: '/textures/rock_ground_tile.jpg',
  };
  const r = new ThreeRenderer(sim, opts);
  r.setDecor(new Uint8Array(SIZE * SIZE));
  r.setElevation(Uint8Array.from({ length: SIZE * SIZE }, (_, t) => (t % SIZE > 7 ? 2 : 1)));
  r.frame(1, 0);
  const inside = r as unknown as { groundMat: GroundMaterial; loadGroundTexture(): void };
  inside.loadGroundTexture();
  r.dispose();
  return inside.groundMat;
}

describe('GH-3392: a pasture as the renderer boots it', () => {
  beforeEach(() => {
    asked.length = 0;
  });

  it('its ground program is the one that draws limestone, with the tones\' own strength in it', () => {
    // Falsify: drop `limestone:` from the `GroundMaterial` options in `ThreeRenderer`.
    const ground = boot(PASTURE);
    expect(ground.customProgramCacheKey()).toMatch(/rl-ground-t2-soft-land-lime$/);
    expect((ground.uniforms.uLandRock?.value as THREE.Vector4 | undefined)?.w).toBe(0.8);
    expect(boot({ ...PASTURE, pasture: undefined }).uniforms.uLandRock).toBeUndefined();
  });

  it('it fetches the rock image, which no tile of the map asks for and the stone is drawn with', () => {
    // Falsify: drop `pasture` from `loadGroundTexture`'s `groundAlbedoSlotsUsed`.
    boot(PASTURE);
    expect(asked).toContain('/textures/rock_ground_tile.jpg');
    asked.length = 0;
    boot({ ...PASTURE, pasture: undefined });
    expect(asked).toContain('/textures/green_basin_tile.jpg');
    expect(asked).not.toContain('/textures/rock_ground_tile.jpg');
  });
});
