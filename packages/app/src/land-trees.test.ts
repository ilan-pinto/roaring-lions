/**
 * GH-3187: a map's `land.trees: "terebinth"`, held on the four Tel Marum maps with the block written into their JSON here
 * (no shipped map carries it yet; the first test pins that).
 *
 * What it serves: the Sur hills grow terebinths, not cedars, and the swap is a swap. Every tree stands where the cedar
 * stood, at the same turn and size; nothing else on the map moves; the model is fetched; its bark is grey.
 * Oracles are literals: the two tones are typed from `data/palette.json`, and the family names are spelled out.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson, type ParsedMap } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { crownMask, liftCrowns, windClassOfKey, WIND_CLASS_TREE, type DecorPlacement } from '@lions/render/terrain';
import { DECOR_MESHES, decorFamiliesFor } from './mesh-catalogue';
import { landTonesFor } from './renderer-options';
import { TERRAIN_THEMES, terrainTonesFor } from './terrain-themes';

const BG = paletteColor('shadow.1');
const MAPS = ['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3'] as const;
type Land = NonNullable<MapJson['land']>;

function placed(json: MapJson): { parsed: ParsedMap; decor: readonly DecorPlacement[] } {
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, landTonesFor(parsed), paletteColor, BG, crown, false);
  return { parsed, decor: built.composed.decorPlacements };
}
const withLand = (id: string, land: Land): MapJson => ({ ...(maps[id as MapId] as MapJson), land });
const count = (decor: readonly DecorPlacement[], family: string): number => decor.filter((p) => p.family === family).length;

describe('GH-3187 land.trees: no shipped map names a tree yet', () => {
  it('every shipped map has no `land.trees`, and is handed the tones it was always handed', () => {
    for (const [id, json] of Object.entries(maps)) {
      const parsed = parseMap(json as MapJson);
      expect(parsed.land?.trees, id).toBeUndefined();
      expect(terrainTonesFor(parsed).groveFamily, id).not.toBe('terebinth');
      expect(terrainTonesFor(parsed).openScatter?.tree, id).not.toBe('terebinth');
    }
    // The highland's own bundle names the cedar and carries no terebinth tone.
    expect(TERRAIN_THEMES.highland.groveFamily).toBe('cedar');
    expect(TERRAIN_THEMES.highland.openScatter?.tree).toBe('cedar');
    expect(Object.keys(TERRAIN_THEMES.highland.decorColors ?? {}).filter((k) => k.startsWith('terebinth'))).toEqual([]);
    // And a Tel Marum map with a land block that names no tree is still handed the theme itself.
    expect(terrainTonesFor(parseMap(withLand('tel_marum', { plants: 'clumps' })))).toBe(TERRAIN_THEMES.highland);
  });
});

describe('GH-3187 land.trees: the tones of a map that names the terebinth', () => {
  const tones = terrainTonesFor(parseMap(withLand('tel_marum', { trees: 'terebinth' })));
  const theme = TERRAIN_THEMES.highland;

  it('grows it on grove tiles and on open ground, at the cedar\'s own rates', () => {
    expect(tones.groveFamily).toBe('terebinth');
    expect(tones.openScatter).toEqual({ ...theme.openScatter, tree: 'terebinth' });
    // LITERALS from terrain-themes.ts: the highland's two tree rates.
    expect(tones.openScatter?.treePlain).toBe(0.008);
    expect(tones.openScatter?.treeFoothill).toBe(0.035);
  });

  it('draws its leaves on scrub.1 and its bark on karst.3, a grey, and keeps every tone the theme had', () => {
    // LITERALS from data/palette.json.
    expect(tones.decorColors?.['terebinth:foliage']).toBe('#3E5C2E');
    expect(tones.decorColors?.['terebinth:trunk']).toBe('#6E6960');
    // Grey: the three channels within 0.15 of the largest. The theme's own trunk ramp starts at dust.3, #AC8248: 0.58.
    const [r, g, b] = [0x6e, 0x69, 0x60];
    expect((Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b)).toBeLessThan(0.15);
    expect((0xac - 0x48) / 0xac).toBeGreaterThan(0.5);
    for (const [k, v] of Object.entries(theme.decorColors ?? {})) expect(tones.decorColors?.[k], k).toBe(v);
    // Nothing else of the bundle moves.
    expect({ ...tones, groveFamily: theme.groveFamily, openScatter: theme.openScatter, decorColors: theme.decorColors }).toEqual(theme);
  });

  it('leaves a map\'s own grove choice alone: Umm Zeitoun\'s olive terraces stay olive, and its hill trees turn', () => {
    const uz = maps.umm_zeitoun as MapJson;
    // LITERAL: Umm Zeitoun is the highland map that sets `grove: "olive"`.
    expect(uz.grove).toBe('olive');
    const t = terrainTonesFor(parseMap({ ...uz, land: { trees: 'terebinth' } }));
    expect(t.groveFamily).toBe('tree');
    expect(t.openScatter?.tree).toBe('terebinth');
  });

  it('sways as a tree, and lists one model for each of the three variants the placer rolls', () => {
    expect(windClassOfKey('terebinth_0')).toBe(WIND_CLASS_TREE);
    expect(windClassOfKey('terebinth_2')).toBe(WIND_CLASS_TREE);
    expect(DECOR_MESHES.terebinth).toEqual(['decor/terebinth_0.glb', 'decor/terebinth_0.glb', 'decor/terebinth_0.glb']);
  });
});

describe.each(MAPS)('GH-3187 land.trees on %s: a swap, and nothing else moves', (id) => {
  for (const base of [{}, { plants: 'clumps' }, { plants: 'clumps', cliffs: 'blocks' }] as Land[]) {
    const label = Object.keys(base).length === 0 ? 'alone' : `with ${Object.keys(base).join(' and ')}`;
    it(`${label}: every cedar is a terebinth at the same place, turn, size and variant, and no other placement differs`, () => {
      // With no other part the block would be empty, which the parser refuses: the cedar side is then the plain map.
      const cedar = placed(Object.keys(base).length === 0 ? (maps[id] as MapJson) : withLand(id, base));
      const tereb = placed(withLand(id, { ...base, trees: 'terebinth' }));
      expect(count(cedar.decor, 'cedar')).toBeGreaterThan(15);
      expect(count(cedar.decor, 'terebinth')).toBe(0);
      expect(count(tereb.decor, 'cedar')).toBe(0);
      expect(count(tereb.decor, 'terebinth')).toBe(count(cedar.decor, 'cedar'));
      expect(tereb.decor.map((p) => (p.family === 'terebinth' ? { ...p, family: 'cedar' } : p))).toEqual(cedar.decor);
    });
  }

  it('the model is fetched and the cedar is not, and every family the placer places with the whole block is fetched', () => {
    const json = withLand(id, { plants: 'clumps', cliffs: 'blocks', trees: 'terebinth' });
    const { parsed, decor } = placed(json);
    const planned = decorFamiliesFor(parsed);
    expect(planned.has('terebinth')).toBe(true);
    expect(planned.has('cedar')).toBe(false);
    expect([...new Set(decor.map((p) => p.family))].filter((f) => !planned.has(f)).sort()).toEqual([]);
    // And without the tree, with the cliffs and the clumps on: the same question for the two earlier parts.
    const two = placed(withLand(id, { plants: 'clumps', cliffs: 'blocks' }));
    const plannedTwo = decorFamiliesFor(two.parsed);
    expect(plannedTwo.has('cedar')).toBe(true);
    expect([...new Set(two.decor.map((p) => p.family))].filter((f) => !plannedTwo.has(f)).sort()).toEqual([]);
  });
});
