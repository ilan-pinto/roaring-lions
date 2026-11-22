/**
 * SPIKE (`&terrain2`, 22 Nov 2026): the sandbox flag for the CC0 ground with height (`terrain2-flag.ts`).
 * Each spec names its one-line falsification, run by hand and listed in the commit message.
 */
import { describe, expect, it } from 'vitest';
import type { RendererOptions } from '@lions/render';
import { withTerrain2 } from './terrain2-flag';
import { KNOWN_PARAMS, SANDBOX_FLAGS, sandboxHelp, unknownParams } from './sandbox-help';

const arid = (): RendererOptions =>
  ({
    groundTextureUrl: '/textures/desert_sand_tile.jpg',
    rockTextureUrl: '/textures/rock_ground_tile.jpg',
    scrubTextureUrl: '/textures/rough_scrub_tile.jpg',
    groveTextureUrl: '/textures/orchard_floor_tile.jpg',
    knollTextureUrl: '/textures/knoll_scree_tile.jpg',
  }) as RendererOptions;
const P = (s: string): URLSearchParams => new URLSearchParams(s);

describe('&terrain2 (SPIKE)', () => {
  it('absent, or =0, hands back the SAME options object', () => {
    // Falsify: return a copy on the absent path.
    for (const q of ['?sandbox=x', '?terrain2=0', '?terrain2=off']) {
      const o = arid();
      expect(withTerrain2(o, P(q), true).options).toBe(o);
    }
  });
  it('on an arid sandbox: terrain2 on, the four images with a CC0 swap swapped, the grove kept, the soil added', () => {
    // Falsify: drop the `knollTextureUrl` swap.
    const r = withTerrain2(arid(), P('?terrain2'), true);
    expect(r.warning).toBeUndefined();
    expect(r.options).toEqual({
      terrain2: true,
      groundTextureUrl: '/textures/t2/aerial_sand.png',
      rockTextureUrl: '/textures/t2/rock_face_03.png',
      scrubTextureUrl: '/textures/t2/dry_ground_rocks.png',
      groveTextureUrl: '/textures/orchard_floor_tile.jpg',
      knollTextureUrl: '/textures/t2/gravelly_sand.png',
      soilTextureUrl: '/textures/t2/dry_ground_01.png',
    });
  });
  it('a green map keeps its own open-ground image', () => {
    const o = { ...arid(), groundTextureUrl: '/textures/green_basin_tile.jpg' } as RendererOptions;
    expect(withTerrain2(o, P('?terrain2'), true).options.groundTextureUrl).toBe('/textures/green_basin_tile.jpg');
  });
  it('refused outside a sandbox and on a rain map, with a warning, changing nothing', () => {
    // Falsify: drop the rain check.
    const o = arid();
    expect(withTerrain2(o, P('?terrain2'), false).options).toBe(o);
    const wet = { ...arid(), weather: 'rain' } as RendererOptions;
    const r = withTerrain2(wet, P('?terrain2'), true);
    expect(r.options).toBe(wet);
    expect(r.warning).toMatch(/rain/);
  });
  it('is a known parameter in the help text, not a picker box', () => {
    expect(KNOWN_PARAMS.some((p) => p.name === 'terrain2')).toBe(true);
    expect(unknownParams(P('?sandbox=x&terrain2'))).toEqual([]);
    expect(sandboxHelp({ mapId: 'm', mapIds: ['m'], on: [] })).toContain('terrain2');
    expect(SANDBOX_FLAGS.some((f) => (f.name as string) === 'terrain2')).toBe(false);
  });
});
