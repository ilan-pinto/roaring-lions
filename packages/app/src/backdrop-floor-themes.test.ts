/**
 * GH-1402 S1: the backdrop floor tone is chosen per theme, next to `TERRAIN_THEMES`, never per map id. Green and
 * wetland name none, so the three maps that carry a block today (Wadi Halam IV, Ein Qasab III, Jebel Matar) draw the
 * pasture byte for byte (`backdrop-floor.test.ts` pins those bytes); highland and arid name their own.
 *
 * Falsification, run and watched (the commit message lists each): a `backdropFloor` added to the green theme; a key
 * misspelt in the highland floor; `fen.0` (theme-only, the wetland's) put in the arid floor.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TERRAIN_THEMES } from './terrain-themes';

type Ramp = { colors: string[] | Record<string, string>; theme_only?: boolean };
const palette = JSON.parse(readFileSync(join(__dirname, '../../../data/palette.json'), 'utf8')) as { ramps: Record<string, Ramp> };

/** Every key of a theme's floor that the palette has no entry for, or that is theme-only and not the theme's. */
function floorProblems(theme: keyof typeof TERRAIN_THEMES): string[] {
  const t = TERRAIN_THEMES[theme];
  const f = t.backdropFloor;
  if (f === undefined) return [];
  const out: string[] = [];
  for (const key of [...f.ground, ...f.patch, ...(f.join ? [f.join.tone] : [])]) {
    const [ramp, idx] = key.split('.');
    const r = palette.ramps[ramp];
    if (r === undefined || !Array.isArray(r.colors) || r.colors[Number(idx)] === undefined) out.push(`${theme}: no palette entry ${key}`);
    else if (r.theme_only === true && !(t.paletteRamps ?? []).includes(ramp)) out.push(`${theme}: ${key} is theme-only and not this theme's`);
  }
  if (!(f.patchShare > 0 && f.patchShare < 1)) out.push(`${theme}: patchShare must be inside (0, 1)`);
  return out;
}

describe('the backdrop floor, per theme', () => {
  it('green and wetland name none: the maps with a block today draw the approved pasture', () => {
    expect(TERRAIN_THEMES.green.backdropFloor).toBeUndefined();
    expect(TERRAIN_THEMES.wetland.backdropFloor).toBeUndefined();
  });
  it('highland is terra rossa and arid is dust: each names its own floor', () => {
    expect(TERRAIN_THEMES.highland.backdropFloor?.patch).toEqual(['terracotta.1', 'terracotta.2']);
    expect(TERRAIN_THEMES.arid.backdropFloor?.ground[0]).toBe('limestone.3');
  });
  it('only the highland floor joins the map in one earth tone (GH-3308)', () => {
    expect(TERRAIN_THEMES.highland.backdropFloor?.join).toEqual({ tone: 'dust.5', share: 0.85, tiles: 5 });
    expect(TERRAIN_THEMES.arid.backdropFloor?.join).toBeUndefined();
  });
  it('every key is a palette entry the theme may use', () => {
    const themes = Object.keys(TERRAIN_THEMES) as (keyof typeof TERRAIN_THEMES)[];
    expect(themes.length).toBeGreaterThanOrEqual(4);
    expect(themes.flatMap(floorProblems)).toEqual([]);
  });
});
