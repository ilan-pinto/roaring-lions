import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { paletteColor, paletteTeamColors, parseMap, type MapJson } from '@lions/data';
import { maps as shipped } from '@lions/data/content';
// Every map as its file drew before a `land` block (GH-3187): these tests pin each THEME's bundle, which a block changes.
import { maps } from './land-before.fixture';
import { QUALITY_PRESETS } from '@lions/render';
import { dracoDecoderPath } from './mesh-catalogue';
import { rendererOptionsFor, windFor } from './renderer-options';
import { TERRAIN_THEMES, TERRAIN_WIND } from './terrain-themes';

const arid = parseMap(maps.beit_sahwan_outskirts);
const green = parseMap(maps.wadi_halam_basin);
const HIGH = { colorVision: 'default', quality: 'high' } as const;
// A literal wetland map, until the Ein Qasab greybox (Task 7) exists.
const WET_JSON: MapJson = {
  id: 'wet_fixture',
  name: 'Wet fixture',
  width: 4,
  height: 3,
  terrain: 'wetland',
  rows: ['....', '.1..', '....'],
  markers: { entry: [0, 2] },
  zones: { yard: [1, 0, 2, 2] },
};

describe('rendererOptionsFor', () => {
  // The two reads bootBattlefield made off `map.terrain` (main.ts:1583, :1623
  // at 2d92cbad). A theme that drew the wrong ground is a map in the wrong biome.
  it('chooses the tones and the open-ground albedo by the map theme', () => {
    const a = rendererOptionsFor(arid, HIGH, '/');
    const g = rendererOptionsFor(green, HIGH, '/');
    expect(a.terrainTones).toBe(TERRAIN_THEMES.arid);
    expect(g.terrainTones).toBe(TERRAIN_THEMES.green);
    expect(a.groundTextureUrl).toBe('/textures/desert_sand_tile.jpg');
    expect(g.groundTextureUrl).toBe('/textures/green_basin_tile.jpg');
  });

  // GH-322: the Sur highland is a third theme, and Umm Zeitoun overrides
  // its grove species inside it.
  it('resolves the highland theme for a Sur map, with its own ground image', () => {
    const hill = parseMap(maps.tel_marum);
    expect(hill.terrain).toBe('highland');
    const o = rendererOptionsFor(hill, HIGH, '/');
    expect(o.terrainTones).toBe(TERRAIN_THEMES.highland);
    expect(o.terrainTones.groveFamily).toBe('cedar');
    expect(o.terrainTones.openScatter?.tree).toBe('cedar');
    expect(o.terrainTones.paletteRamps).toEqual(['karst']);
    expect(o.terrainTones.open).toBe(paletteColor('dust.5'));
    expect(o.terrainTones.decorColors?.['cedar:foliage']).toBe(paletteColor('scrub.1'));
    expect(o.groundTextureUrl).toBe('/textures/highland_v2_tile.jpg');
  });

  it('keeps olive groves on Umm Zeitoun and changes nothing else about the highland', () => {
    for (const id of ['umm_zeitoun', 'umm_zeitoun_3', 'umm_zeitoun_4'] as const) {
      const m = parseMap(maps[id]);
      expect(m.grove, id).toBe('olive');
      const t = rendererOptionsFor(m, HIGH, '/').terrainTones;
      expect(t.groveFamily, id).toBe('tree');
      // The open-ground cedars stay: only the `o` tiles are olive terraces.
      expect(t.openScatter?.tree, id).toBe('cedar');
      expect({ ...t, groveFamily: 'cedar' }).toEqual(TERRAIN_THEMES.highland);
    }
  });

  // GH-871 P2 T4: the wetland is the fourth theme, and the only one that rains.
  it('resolves the wetland theme by identity, its ground image and the rain weather seam', () => {
    const wet = parseMap(WET_JSON);
    expect(wet.terrain).toBe('wetland');
    const o = rendererOptionsFor(wet, HIGH, '/');
    expect(o.terrainTones).toBe(TERRAIN_THEMES.wetland);
    // P3: the wetland's own five images. Was green_basin_tile.
    expect(o.groundTextureUrl).toBe('/textures/wetland_open_tile.jpg');
    expect(o.weather).toBe('rain');
    // Was rock_ground_tile, rough_scrub_tile, orchard_floor_tile and knoll_scree_tile (R-2's shared four).
    expect(o.rockTextureUrl).toBe('/textures/basalt_rock_tile.jpg');
    expect(o.scrubTextureUrl).toBe('/textures/wet_scrub_tile.jpg');
    expect(o.groveTextureUrl).toBe('/textures/oak_litter_tile.jpg');
    expect(o.knollTextureUrl).toBe('/textures/basalt_scree_tile.jpg');
    expect(o.terrainTones.familyRemap).toEqual({ grass: 'wet_grass', bush: 'shrub' });
    expect(o.terrainTones.waterside).toEqual({ tree: 'willow', p: 0.12, reach: 1 });
    // mud.2 (#584535), lifted one step from mud.3 (#413327) at S-6; rut/spoil/trunk stay mud.3.
    expect(o.terrainTones.marsh).toBe('#584535');
    expect(o.terrainTones.marsh).toBe(paletteColor('mud.2'));
    expect(o.terrainTones.rut).toBe('#413327');
    expect(o.terrainTones.spoil).toBe('#413327');
    expect(o.terrainTones.trunk).toBe('#413327');
  });

  it('gives a shipped theme no weather key at all (G-3: absent, not "clear")', () => {
    const hill = parseMap(maps.tel_marum);
    for (const [name, m] of [['arid', arid], ['green', green], ['highland', hill]] as const) {
      const o = rendererOptionsFor(m, HIGH, '/');
      expect('weather' in o, name).toBe(false);
    }
  });

  it('hands a map without a grove override its theme bundle by identity', () => {
    expect(arid.grove).toBeNull();
    expect(green.grove).toBeNull();
    expect(rendererOptionsFor(parseMap(maps.qarn_hadid), HIGH, '/').terrainTones).toBe(TERRAIN_THEMES.highland);
  });

  // VR-05 gave arid (not green, by the lead's ruling; pinned in
  // tools/src/foliage-figure-ground.test.ts) a foliage `decorColors` tint; the
  // rest stays highland-only.
  it('gives arid and green none of the highland-only fields, so they draw as before', () => {
    for (const t of [TERRAIN_THEMES.arid, TERRAIN_THEMES.green]) {
      expect(t.paletteRamps).toBeUndefined();
      expect(t.openScatter).toBeUndefined();
      expect(t.macroHue).toBeUndefined();
    }
    // GH-871: nor the wetland-only fields, on any of the three shipped themes.
    for (const t of [TERRAIN_THEMES.arid, TERRAIN_THEMES.green, TERRAIN_THEMES.highland]) {
      expect(t.familyRemap).toBeUndefined();
      expect(t.waterside).toBeUndefined();
      expect(t.marsh).toBeUndefined();
    }
    expect(Object.keys(TERRAIN_THEMES.arid.decorColors ?? {}).sort()).toEqual(
      ['bush', 'cedar', 'desert_tree', 'grass', 'tree'].map((f) => `${f}:foliage`).sort()
    );
    expect(TERRAIN_THEMES.green.decorColors).toBeUndefined();
  });

  // GH-871 P2 T1: the four slot images (rock, scrub, grove, knoll) are the same
  // four files for every shipped theme today, and every map's tiles sample them.
  // A theme that gives one slot its own image (the wetland's) must change this
  // pin for ITS maps only, so arid, green and highland are pinned as literals.
  it('names the same four slot images for the arid, green and highland themes', () => {
    const highland = parseMap(maps.tel_marum);
    expect(highland.terrain).toBe('highland');
    for (const [name, m] of [['arid', arid], ['green', green], ['highland', highland]] as const) {
      const o = rendererOptionsFor(m, HIGH, '/');
      expect(o.rockTextureUrl, name).toBe('/textures/rock_ground_tile.jpg');
      expect(o.scrubTextureUrl, name).toBe('/textures/rough_scrub_tile.jpg');
      expect(o.groveTextureUrl, name).toBe('/textures/orchard_floor_tile.jpg');
      expect(o.knollTextureUrl, name).toBe('/textures/knoll_scree_tile.jpg');
    }
  });

  it('serves every ground texture from the deploy base', () => {
    const o = rendererOptionsFor(arid, HIGH, '/roaring-lions/');
    const urls = [o.groundTextureUrl, o.rockTextureUrl, o.scrubTextureUrl, o.groveTextureUrl, o.knollTextureUrl];
    for (const url of urls) expect(url?.startsWith('/roaring-lions/textures/'), String(url)).toBe(true);
  });

  it('serves both flipbook atlases from the deploy base, files that exist', () => {
    const o = rendererOptionsFor(arid, HIGH, '/roaring-lions/');
    expect(o.flipbookFireUrl).toBe('/roaring-lions/textures/vfx/flipbook_fire.png');
    expect(o.flipbookSmokeUrl).toBe('/roaring-lions/textures/vfx/flipbook_smoke.png');
    const assets = new URL('../../../assets/', import.meta.url);
    for (const url of [o.flipbookFireUrl, o.flipbookSmokeUrl]) {
      const rel = String(url).replace('/roaring-lions/', '');
      expect(existsSync(new URL(rel, assets)), rel).toBe(true);
    }
  });

  it('serves the insignia distance field from the deploy base, a file that exists (GH-1096 S1)', () => {
    const o = rendererOptionsFor(arid, HIGH, '/roaring-lions/');
    expect(o.insigniaSdfUrl).toBe('/roaring-lions/textures/insignia/roaring_lion_sdf.png');
    const rel = String(o.insigniaSdfUrl).replace('/roaring-lions/', '');
    expect(existsSync(new URL(rel, new URL('../../../assets/', import.meta.url))), rel).toBe(true);
  });

  it('no longer asks for a road image', () => {
    // #226: the road is drawn procedurally from control texture B's
    // distance field, tone and grain both -- there is no wheel-track image
    // left for `RendererOptions` to name.
    expect('roadTextureUrl' in rendererOptionsFor(arid, HIGH, '/')).toBe(false);
  });

  it('carries the player quality preset by identity', () => {
    expect(rendererOptionsFor(arid, { colorVision: 'default', quality: 'low' }, '/').quality).toBe(QUALITY_PRESETS.low);
  });

  // GH-3103: the "Blood" setting reaches the renderer at boot, and absent means off.
  it('carries the Blood setting only when it is on', () => {
    expect(rendererOptionsFor(arid, { colorVision: 'default', quality: 'high', blood: true }, '/').blood).toBe(true);
    expect('blood' in rendererOptionsFor(arid, { colorVision: 'default', quality: 'high', blood: false }, '/')).toBe(false);
    expect('blood' in rendererOptionsFor(arid, HIGH, '/')).toBe(false);
  });

  // Task 12 of Phase 1: the tuple AND the string-keyed resolver must agree, or
  // the silhouette, HP bars and zone tints stay on the default palette.
  it('routes the team colours through the chosen variant, tuple and resolver alike', () => {
    const o = rendererOptionsFor(arid, { colorVision: 'deuteranopia', quality: 'high' }, '/');
    const v = paletteTeamColors('deuteranopia');
    expect(o.teamColors).toEqual(v);
    expect(o.resolveColor?.('team.hostile')).toBe(v[1]);
    expect(o.resolveColor?.('dust.0')).toBe(paletteColor('dust.0'));
  });

  it('asks for the Draco decoder at the catalogue’s one spelling', () => {
    expect(rendererOptionsFor(arid, HIGH, '/').dracoDecoderPath).toBe(dracoDecoderPath());
  });

  it('keeps the palette entries bootBattlefield always used', () => {
    const o = rendererOptionsFor(arid, HIGH, '/');
    expect(o.background).toBe(paletteColor('shadow.1'));
    expect(o.hullColors).toEqual([paletteColor('olive.1'), paletteColor('dust.2'), paletteColor('limestone.1')]);
    expect(o.infantryColors).toEqual([paletteColor('olive.0'), paletteColor('dust.0'), paletteColor('limestone.1')]);
    expect(o.shellColors).toEqual([paletteColor('vfx.fire'), paletteColor('vfx.ember')]);
    expect(o.groupColors).toHaveLength(9);
    expect(o.groupColors[8]).toBe(paletteColor('group.g9'));
  });
});

describe('the wind (GH-984 N1)', () => {
  it('pins the theme defaults as literals: arid 1.0, green 0.8, highland 1.3, wetland 1.0, all east with no skew', () => {
    expect(TERRAIN_WIND).toEqual({
      arid: { strength: 1.0, side: 'east', skewDeg: 0 },
      green: { strength: 0.8, side: 'east', skewDeg: 0 },
      highland: { strength: 1.3, side: 'east', skewDeg: 0 },
      wetland: { strength: 1.0, side: 'east', skewDeg: 0 },
    });
  });

  it('hands the renderer the theme`s wind when the map names none', () => {
    expect(rendererOptionsFor(arid, HIGH, '/').wind).toEqual({ strength: 1, side: 'east', skewDeg: 0 });
    expect(rendererOptionsFor(green, HIGH, '/').wind).toEqual({ strength: 0.8, side: 'east', skewDeg: 0 });
    expect(rendererOptionsFor(parseMap(maps.tel_marum), HIGH, '/').wind?.strength).toBe(1.3);
    expect(rendererOptionsFor(parseMap(WET_JSON), HIGH, '/').wind?.strength).toBe(1);
  });

  it('lets a map override field by field, and falls back to the theme for the rest', () => {
    const own = (w: Record<string, unknown>) => windFor(parseMap({ ...maps.wadi_halam_basin, wind: w } as MapJson));
    expect(own({ strength: 2 })).toEqual({ strength: 2, side: 'east', skewDeg: 0 });
    expect(own({ side: 'west', skew_deg: 25 })).toEqual({ strength: 0.8, side: 'west', skewDeg: 25 });
    expect(own({ strength: 0, side: 'west', skew_deg: -30 })).toEqual({ strength: 0, side: 'west', skewDeg: -30 });
  });
});

describe('rendererOptionsFor: the player\'s preset reaches a land block\'s small growth (GH-3187)', () => {
  const land = parseMap({ ...(maps.tel_marum as MapJson), land: { cliffs: 'blocks', plants: 'clumps' } });
  const plain = parseMap(maps.tel_marum);
  const tonesOn = (m: typeof land, quality: 'high' | 'medium' | 'low') => rendererOptionsFor(m, { colorVision: 'default', quality }, '/').terrainTones;

  it('High has no key, Medium and Low carry their own name', () => {
    expect('landDetail' in tonesOn(land, 'high')).toBe(false);
    expect(tonesOn(land, 'medium').landDetail).toBe('medium');
    expect(tonesOn(land, 'low').landDetail).toBe('low');
    expect(tonesOn(land, 'low').cliffs).toBe(true);
    expect(tonesOn(land, 'low').clumps).toBe(true);
  });

  it('the shipped tel_marum file is handed its block: stepped cliffs, clumps and the keep-clear mask, and the preset', () => {
    const file = parseMap(shipped.tel_marum as MapJson);
    expect(file.land).toEqual({ cliffs: 'blocks', plants: 'clumps', ground: 'calm', trees: 'olive' });
    for (const q of ['high', 'medium', 'low'] as const) {
      const t = tonesOn(file, q);
      expect(t.cliffs).toBe(true);
      expect(t.clumps).toBe(true);
      expect(t.treeClear).toBeInstanceOf(Uint8Array);
      expect(t.openScatter?.tree).toBe('old_olive');
      expect(t.landDetail).toBe(q === 'high' ? undefined : q);
    }
  });

  it('a map without the block gets the very tones on every preset: no key', () => {
    for (const q of ['high', 'medium', 'low'] as const) {
      expect('landDetail' in tonesOn(plain, q)).toBe(false);
      expect(tonesOn(plain, q)).toEqual(tonesOn(plain, 'high'));
    }
  });
});
