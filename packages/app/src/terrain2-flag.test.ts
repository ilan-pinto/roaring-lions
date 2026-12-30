/**
 * SPIKE (`&terrain2`, 22 Nov 2026): the sandbox flag for the CC0 ground with height (`terrain2-flag.ts`).
 * Each spec names its one-line falsification, run by hand and listed in the commit message.
 */
import { describe, expect, it } from 'vitest';
import type { RendererOptions } from '@lions/render';
import { T2_GREEN_SOIL_BIAS, TERRAIN2_DEFAULT_ON, terrain2Candidate, withTerrain2 } from './terrain2-flag';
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
  it('on an arid sandbox: terrain2 on, scrub/rock/knoll swapped, the rippled open image KEPT with the aerial mottle under it, soil added', () => {
    // Falsify: swap the open image again, as round 2 did (`groundTextureUrl: swapped(...)` plus a `desert_sand_tile` swap): the
    // ripples go and this reads aerial_sand. (A `desert_sand_tile` entry alone is caught by `tools/src/terrain2-tiles.test.ts`.)
    const r = withTerrain2(arid(), P('?terrain2'), true);
    expect(r.warning).toBeUndefined();
    expect(r.options).toEqual({
      terrain2: true,
      groundTextureUrl: '/textures/desert_sand_tile.jpg',
      rockTextureUrl: '/textures/t2/rock_face_03.png',
      scrubTextureUrl: '/textures/t2/dry_ground_rocks.png',
      groveTextureUrl: '/textures/orchard_floor_tile.jpg',
      knollTextureUrl: '/textures/t2/gravelly_sand.png',
      soilTextureUrl: '/textures/t2/dry_ground_01.png',
      mottleTextureUrl: '/textures/t2/aerial_sand.png',
    });
  });
  it('a green map keeps its own open-ground image, gets the soil bias and NO mottle (round 4: no tyre-track stripes); arid gets the mottle, no bias', () => {
    // Falsify: give green the mottle again (spread `mottleTextureUrl` for both): the green no-mottle check goes red.
    const o = { ...arid(), groundTextureUrl: '/textures/green_basin_tile.jpg' } as RendererOptions;
    const g = withTerrain2(o, P('?terrain2'), true).options;
    expect(g.groundTextureUrl).toBe('/textures/green_basin_tile.jpg');
    expect(g.terrain2SoilBias).toBe(T2_GREEN_SOIL_BIAS);
    expect('mottleTextureUrl' in g).toBe(false);
    const a = withTerrain2(arid(), P('?terrain2'), true).options;
    expect('terrain2SoilBias' in a).toBe(false);
    expect(a.mottleTextureUrl).toBe('/textures/t2/aerial_sand.png');
  });
  it('ON BY DEFAULT on arid and green at high and medium, missions included; low and other themes keep today; =0 is the A/B switch', () => {
    // Falsify: set `TERRAIN2_DEFAULT_ON` back to false: the candidate boots below lose terrain2.
    expect(TERRAIN2_DEFAULT_ON).toBe(true);
    for (const [theme, preset, want] of [
      ['arid', 'high', true], ['arid', 'medium', true], ['arid', 'low', false],
      ['green', 'high', true], ['green', 'medium', true], ['green', 'low', false],
      ['highland', 'high', false], ['wetland', 'high', false],
    ] as const) {
      expect(terrain2Candidate(theme, preset), `${theme}/${preset}`).toBe(want);
      const o = arid();
      const r = withTerrain2(o, P(''), false, { theme, preset });
      if (want) expect(r.options.terrain2, `${theme}/${preset} mission`).toBe(true);
      else expect(r.options, `${theme}/${preset} untouched`).toBe(o);
    }
    const off = arid();
    expect(withTerrain2(off, P('?terrain2=0'), false, { theme: 'arid', preset: 'high' }).options).toBe(off);
    const none = arid();
    expect(withTerrain2(none, P(''), true).options).toBe(none);
  });
  it('an explicit on in a mission keeps the default: a default-on boot keeps terrain2, any other keeps its options, both warn (GH-2617)', () => {
    // Falsify: return the options unchanged for an on value outside a sandbox again (the arid/high cases lose terrain2).
    for (const flag of ['?terrain2', '?terrain2=1']) {
      const r = withTerrain2(arid(), P(flag), false, { theme: 'arid', preset: 'high' });
      expect(r.options.terrain2, `arid/high mission ${flag}`).toBe(true);
      expect(r.warning, flag).toBe('&terrain2 (on) is sandbox-only; a mission keeps its default ground');
    }
    const o = arid();
    const r = withTerrain2(o, P('?terrain2'), false, { theme: 'highland', preset: 'high' });
    expect(r.options).toBe(o);
    expect(r.warning).toBe('&terrain2 (on) is sandbox-only; a mission keeps its default ground');
  });
  it('an explicit on with no default-on candidate, and any on over a rain map, change nothing and warn', () => {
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
