/**
 * GH-1226 S5: the app half of the height blend's wiring. `packages/render` may not import `@lions/data`, so the tones and the map
 * opt-out are pinned here.
 *  - `highland` and `arid` carry `heightBlend`, resolved from the same palette KEYS the render side's table names
 *    (`HEIGHT_BLEND_THEMES`, read as the independent oracle for the keys; the hexes come from the palette, not retyped), with the
 *    design's amplitudes as literals (tuned 4 Dec 2026, GH-1226: highland aR 0.90 and aH 0.25, arid rock karst.1 and the 8 to 26 degree slope band); arid has no joint and no `aJ`; `green` and `wetland` carry none (decision 1);
 *  - `ground_blend: false` is on Rujm Sawda and on no other shipped map, `parseMap` reads it, and `terrainTonesFor` hands that map its
 *    theme without the blend (every other field of the bundle untouched), while every other map gets its theme by identity,
 *    bar a map whose `land` block names a tree (GH-3187), which gets a copy that differs in the tree alone.
 *
 * Falsified by (commit message): dropping the `groundBlend === false` branch of `terrainTonesFor` (Rujm Sawda keeps the blend);
 * a wrong palette key in a theme; `ground_blend: false` removed from `data/maps/rujm_sawda.json`.
 */
import { describe, expect, it } from 'vitest';
import { parseMap, paletteColor, type MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import { HEIGHT_BLEND_THEMES } from '../../render/src/three/terrain/height-blend';
import { TERRAIN_THEMES, terrainTonesFor } from './terrain-themes';

const MAP_IDS = Object.keys(maps) as MapId[];

describe('GH-1226 S5: the theme tones', () => {
  it('highland: karst.1 rock at 0.90, terracotta.1 joints at 0.6 and hollows at 0.25, chips softened 40%, and NO band of its own (the default 10 to 22)', () => {
    const t = TERRAIN_THEMES.highland.heightBlend;
    const k = HEIGHT_BLEND_THEMES.highland;
    expect(t).toEqual({
      rock: paletteColor(k.rock.key),
      joint: paletteColor(k.joint?.key ?? 'missing'),
      hollow: paletteColor(k.hollow.key),
      aR: 0.9,
      aJ: 0.6,
      aH: 0.25,
      kH: 0.4,
    });
    expect(t).not.toHaveProperty('slope');
    expect([k.rock.key, k.joint?.key, k.hollow.key]).toEqual(['karst.1', 'terracotta.1', 'terracotta.1']);
  });

  it('arid: karst.1 rock at 0.7 (was karst.0), loess (limestone.4) hollows at 0.6, no joint and no aJ, the 8 to 26 degree slope band', () => {
    const t = TERRAIN_THEMES.arid.heightBlend;
    const k = HEIGHT_BLEND_THEMES.arid;
    expect(t).toEqual({ rock: paletteColor(k.rock.key), hollow: paletteColor(k.hollow.key), aR: 0.7, aH: 0.6, kH: 0.5, slope: { loDeg: 8, hiDeg: 26 } });
    expect(t).not.toHaveProperty('joint');
    expect(t).not.toHaveProperty('aJ');
    expect([k.rock.key, k.hollow.key]).toEqual(['karst.1', 'limestone.4']);
  });

  it('the app and render tables agree on the band, and ONLY arid carries one: no other theme (highland included) gets 8 to 26', () => {
    expect(HEIGHT_BLEND_THEMES.arid.slope).toEqual(TERRAIN_THEMES.arid.heightBlend?.slope);
    const withBand = (Object.keys(TERRAIN_THEMES) as Array<keyof typeof TERRAIN_THEMES>).filter((id) => TERRAIN_THEMES[id].heightBlend?.slope !== undefined);
    expect(withBand).toEqual(['arid']);
    const withRenderBand = Object.entries(HEIGHT_BLEND_THEMES).filter(([, th]) => th.slope !== undefined).map(([id]) => id);
    expect(withRenderBand).toEqual(['arid']);
    // The highland theme draws the default band: nothing in its record names 8 or 26.
    expect(JSON.stringify(TERRAIN_THEMES.highland.heightBlend)).not.toMatch(/loDeg|hiDeg/);
    // A map reaches its band through its theme: every shipped arid map with the blend has 8 to 26, every highland one has none.
    for (const id of MAP_IDS) {
      const pm = parseMap(maps[id]);
      const hb = terrainTonesFor(pm).heightBlend;
      if (hb === undefined) continue;
      expect(hb.slope, `${id} (${pm.terrain})`).toEqual(pm.terrain === 'arid' ? { loDeg: 8, hiDeg: 26 } : undefined);
    }
  });

  it('green and wetland carry no blend (decision 1)', () => {
    expect(TERRAIN_THEMES.green.heightBlend).toBeUndefined();
    expect(TERRAIN_THEMES.wetland.heightBlend).toBeUndefined();
  });
});

describe('GH-1226 S5: the map opt-out', () => {
  it('ground_blend: false is on rujm_sawda and on no other shipped map', () => {
    const off = MAP_IDS.filter((id) => (maps[id] as { ground_blend?: boolean }).ground_blend === false);
    expect(off).toEqual(['rujm_sawda']);
    expect(MAP_IDS.filter((id) => parseMap(maps[id]).groundBlend === false)).toEqual(['rujm_sawda']);
  });

  it('rujm_sawda draws its arid theme without the blend, every other field of the bundle unchanged', () => {
    const pm = parseMap(maps.rujm_sawda);
    expect(pm.terrain).toBe('arid');
    const tones = terrainTonesFor(pm);
    expect(tones.heightBlend).toBeUndefined();
    expect(tones).toEqual({ ...TERRAIN_THEMES.arid, heightBlend: undefined });
    expect(Object.keys(tones)).not.toContain('heightBlend');
  });

  it('every other highland and arid map gets the blend, by identity unless its grove or its land tree overrides', () => {
    // Three reasons a map is not handed its theme's own object: the opt-out above, a grove override, and a land block
    // that names a tree (GH-3187: `land.trees` stands its tree where the theme stands its own, so the bundle is a copy).
    // A land-tree map still carries the theme's blend by identity, and WITHOUT its block it is the theme's own object:
    // the tree is the only reason, so this stays able to fail for it and for every map without one.
    let blended = 0;
    const landTrees: string[] = [];
    for (const id of MAP_IDS) {
      if (id === 'rujm_sawda') continue;
      const pm = parseMap(maps[id]);
      const tones = terrainTonesFor(pm);
      if (pm.terrain === 'highland' || pm.terrain === 'arid') {
        expect(tones.heightBlend, id).toBe(TERRAIN_THEMES[pm.terrain].heightBlend);
        blended++;
      } else {
        expect(tones.heightBlend, id).toBeUndefined();
      }
      if (pm.grove !== null) continue;
      if (pm.land?.trees === undefined) {
        expect(tones, id).toBe(TERRAIN_THEMES[pm.terrain]);
        continue;
      }
      landTrees.push(id);
      expect(tones, id).not.toBe(TERRAIN_THEMES[pm.terrain]);
      expect(terrainTonesFor({ ...pm, land: undefined }), `${id} without its land block`).toBe(TERRAIN_THEMES[pm.terrain]);
      // The copy differs from the theme in the tree and in nothing else.
      const differing = Object.keys(tones).filter((k) => (tones as never)[k] !== (TERRAIN_THEMES[pm.terrain] as never)[k]);
      expect(differing.sort(), id).toEqual(['decorColors', 'groveFamily', 'openScatter']);
    }
    expect(blended).toBeGreaterThan(20);
    // The maps a land tree is the reason for, by name: another must be added here, with its picture.
    expect(landTrees.sort()).toEqual(['qarn_hadid', 'qarn_hadid_2', 'qarn_hadid_3', 'tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3']);
  });
});
