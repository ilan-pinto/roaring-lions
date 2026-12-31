/**
 * GH-3325, the coastal plain's ground (`land.ground: "coast"`): what the app hands the renderer for a map that names it.
 * Oracles are literals typed from `data/palette.json`. Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, palette, paletteColor, parseMap, structures as structureCatalogue, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { buildGroundTiled, buildLandField, crownMask, liftCrowns, LAND_SIZE, quantise, quantisePalette, type DecorPlacement, type TerrainInput } from '@lions/render/terrain';
import { landTonesFor, rendererOptionsFor } from './renderer-options';
import { rampStep, withLandGround } from './land-ground';
import { authoredFor } from './tree-clear';

const COAST_MAPS = ['beit_sahwan_outskirts', 'beit_sahwan_2', 'beit_sahwan_3', 'beit_sahwan_4'] as const;
/** GH-3390: the four Mina Sahil maps, the four Khan Rafid maps, Marj Perimeter, the three Deir Amun maps and the training ground name the same ground. Their own numbers are held in tools/src/coastal_plain_land.test.ts. */
const NAMED = [...COAST_MAPS, 'mina_sahil', 'mina_sahil_2', 'mina_sahil_3', 'mina_sahil_4', 'khan_rafid', 'khan_rafid_2', 'khan_rafid_3', 'khan_rafid_4', 'marj_perimeter', 'deir_amun', 'deir_amun_2', 'deir_amun_3', 'tutorial_ground'] as const;

function choice(json: MapJson, timeOfDay?: string, quality: 'high' | 'low' = 'high'): ReturnType<typeof withLandGround> & { before: ReturnType<typeof rendererOptionsFor> } {
  const parsed = parseMap(json);
  const before = rendererOptionsFor(parsed, { colorVision: 'default', quality }, '/');
  return { ...withLandGround(before, parsed, { preset: quality, ...(timeOfDay === undefined ? {} : { timeOfDay }) }), before };
}
const tones = (timeOfDay?: string): ReturnType<typeof choice>['options']['terrainTones'] => choice(maps.beit_sahwan_outskirts as MapJson, timeOfDay).options.terrainTones;

describe('GH-3325: the coastal plain\'s ground is chosen by the map\'s own block', () => {
  it('the four Beit Sahwan maps, the four Mina Sahil maps, the four Khan Rafid maps, Marj Perimeter, the three Deir Amun maps and the training ground name it, and no other shipped map does', () => {
    // Falsify: take `ground` out of one of the four blocks: the list is one short.
    const named = Object.entries(maps).filter(([, m]) => (m as MapJson).land?.ground === 'coast').map(([id]) => id);
    expect(named.sort()).toEqual([...NAMED].sort());
    for (const id of COAST_MAPS) expect(choice(maps[id] as MapJson).ground, id).toBe('land');
  });

  it('reads the block and nothing else: the same map with the highland\'s ground, with no ground, and another id', () => {
    // Falsify: `const coast = asked === 'coast'` -> `const coast = true`: the calm block reads the sand.
    const json = maps.beit_sahwan_outskirts as MapJson;
    const coast = choice(json).options.terrainTones;
    const calm = choice({ ...json, land: { plants: 'clumps', ground: 'calm' } }).options.terrainTones;
    expect(coast.open).toBe('#D1BE9E');
    expect(calm.open).toBe('#8C7659');
    expect(calm.landFields).toBeUndefined();
    // No ground named: the options object is handed back as it came.
    const none = choice({ ...json, land: { plants: 'clumps' } });
    expect(none.ground).toBe('none');
    expect(none.options).toBe(none.before);
    // The id is not read: the same file under another id draws the same tones.
    expect(choice({ ...json, id: 'tel_marum' }).options.terrainTones.open).toBe('#D1BE9E');
    // Nor is the theme: the block on a highland bundle still asks for the coast's keys (the data gate refuses the file).
    expect(choice({ ...json, terrain: 'highland' }).options.terrainTones.open).toBe('#D1BE9E');
  });

  it('the sand is the palette\'s own sand.0, and it is DRAWN: the ground snaps colours to its palette, and the sand is in it', () => {
    // An earlier round drew plain limestone.2 where the mix was handed over: the handed tone was pinned, the drawn one was not.
    // Falsify: drop `paletteRamps` from the coast tones: the drawn colour reads #D9C7A7.
    const t = tones();
    expect(t.open).toBe('#D1BE9E');
    expect(t.paletteRamps).toEqual(['sand']);
    expect(quantise(t.open, quantisePalette(t))).toBe('#D1BE9E');
    // A theme that does not name the ramp cannot draw the colour, so no other map's ground can move onto it.
    expect(quantise('#D1BE9E', quantisePalette({}))).toBe('#D9C7A7');
    expect(quantisePalette({})).not.toContain('#D1BE9E');
  });

  it('at dusk the sand is limestone.3, a palette colour, and every other key is one step down its ramp', () => {
    // Falsify: `COAST_GROUND_OPEN_DUSK` -> 'limestone.4': the first line reads #B8A182.
    const t = tones('dusk');
    expect(t.open).toBe('#C8B494');
    expect(quantise(t.open, quantisePalette(t))).toBe('#C8B494');
    expect([t.rockLit, t.rock]).toEqual(['#B8A182', '#8C7659']);
    expect(t.macroHue).toEqual(['#C8B494', '#C29455']);
  });

  it('at dusk the field soil is terracotta.2, its ramp\'s last and darkest key: a step down a ramp stops at the ramp\'s end', () => {
    // RL Mac's finding (30 Dec 2026): a step down from terracotta.2 asked for terracotta.3, a key the palette does not have,
    // and the palette answers its missing-key magenta for one. That was the field soil of every coast map at dusk.
    // Falsify: in `rampStep`, `Math.min(Math.max(at, 0), last)` -> `at`: the first line reads #FF00FF.
    expect(tones('dusk').earth).toBe('#7A3B24');
    expect(tones().earth).toBe('#7A3B24');
    expect(rampStep('terracotta.2', 1)).toBe('terracotta.2');
    expect(rampStep('terracotta.1', 1)).toBe('terracotta.2');
    expect(rampStep('limestone.0', -1)).toBe('limestone.0');
    expect(rampStep('limestone.6', 1)).toBe('limestone.7');
    expect(rampStep('limestone.7', 2)).toBe('limestone.8');
  });

  it('every key a land ground asks the palette for is a key the palette has: each map with a ground, each time of day, High and Low', () => {
    // The oracle reads the palette file's own tables, not `paletteColor`, and is shown to tell a key from a missing one.
    // Falsify: `COAST_GROUND.dust` -> 'karst.5' (the ramp has .0 to .4): every coast map names it by day.
    const ramps = palette.ramps as Readonly<Record<string, { readonly colors: readonly string[] }>>;
    const reserved = palette.reserved as Readonly<Record<string, { readonly colors: Readonly<Record<string, string>> }>>;
    const has = (key: string): boolean => {
      const dot = key.indexOf('.');
      const band = key.slice(0, dot);
      const name = key.slice(dot + 1);
      if (dot > 0 && Object.hasOwn(ramps, band)) return /^\d+$/.test(name) && Number(name) < (ramps[band] as { readonly colors: readonly string[] }).colors.length;
      return dot > 0 && Object.hasOwn(reserved, band) && Object.hasOwn((reserved[band] as { readonly colors: object }).colors, name);
    };
    expect([has('terracotta.2'), has('terracotta.3'), has('sand.0'), has('sand.1'), has('nothing.0'), has('terracotta')]).toEqual([true, false, true, false, false, false]);
    const missing: string[] = [];
    const magenta: string[] = [];
    let asked = 0;
    let grounds = 0;
    for (const [id, m] of Object.entries(maps)) {
      const parsed = parseMap(m as MapJson);
      if (parsed.land?.ground === undefined) continue;
      for (const timeOfDay of [undefined, 'dawn', 'day', 'dusk', 'night']) {
        for (const quality of ['high', 'low'] as const) {
          const before = rendererOptionsFor(parsed, { colorVision: 'default', quality }, '/');
          const keys: string[] = [];
          const drawn = withLandGround(before, parsed, { preset: quality, ...(timeOfDay === undefined ? {} : { timeOfDay }) }, new URLSearchParams(), (key) => {
            keys.push(key);
            return paletteColor(key);
          });
          if (drawn.ground === 'none') continue;
          grounds += 1;
          asked += keys.length;
          expect(keys.length, `${id} ${timeOfDay ?? 'unset'} ${quality}`).toBeGreaterThan(5);
          for (const key of keys) if (!has(key)) missing.push(`${id} ${timeOfDay ?? 'unset'} ${quality}: ${key}`);
          // And what was handed over: no tone is the palette's missing-key answer.
          if (JSON.stringify(drawn.options.terrainTones).toUpperCase().includes('#FF00FF')) magenta.push(`${id} ${timeOfDay ?? 'unset'} ${quality}`);
        }
      }
    }
    expect(missing).toEqual([]);
    expect(magenta).toEqual([]);
    // Both grounds, every time of day, both presets: the loop looked at something.
    expect(grounds).toBeGreaterThanOrEqual(COAST_MAPS.length * 10);
    expect(asked).toBeGreaterThan(grounds * 5);
  });

  it('kurkar is limestone.3 lit and limestone.5 in shade, the field soil terracotta.2 at 0.55, the dust karst.1 at 0.85', () => {
    // Falsify: `COAST_EARTH_STRENGTH` -> 0.7: the second line reads 0.7.
    const t = tones();
    expect([t.rockLit, t.rock]).toEqual(['#C8B494', '#A28C6E']);
    expect([t.earth, t.earthStrength]).toEqual(['#7A3B24', 0.55]);
    expect([t.landDust, t.landDustStrength]).toEqual(['#ABA698', 0.85]);
    expect(t.macroHue).toEqual(['#D9C7A7', '#D1A668']);
    expect(t.haze).toBe('#E6D8BE');
    expect(t.landFields).toBe(true);
  });

  it('no picture switch is left: the field soil\'s strength and the sand are not read from the address', () => {
    // Falsify: read `params.get('hamra')` into `earthStrength` again: the first line reads 0.7.
    const parsed = parseMap(maps.beit_sahwan_outskirts as MapJson);
    const before = rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' }, '/');
    const asked = withLandGround(before, parsed, { preset: 'high' }, new URLSearchParams('hamra=0.7&sand=2')).options.terrainTones;
    expect(asked.earthStrength).toBe(0.55);
    expect(asked.open).toBe('#D1BE9E');
  });

  it('on Low the ground program is today\'s, with the coast\'s tones', () => {
    const low = choice(maps.beit_sahwan_outskirts as MapJson, undefined, 'low');
    expect(low.ground).toBe('tones');
    expect(low.options.terrainTones.open).toBe('#D1BE9E');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The four maps as the renderer composes them, with the block their files carry and with it left out ("today").

interface Drawn {
  readonly input: TerrainInput;
  readonly decor: readonly DecorPlacement[];
  readonly triangles: number;
}
const BG = paletteColor('shadow.1');
function draw(id: (typeof COAST_MAPS)[number], block: boolean, quality: 'high' | 'medium' | 'low' = 'high'): Drawn {
  const json = { ...(maps[id as MapId] as MapJson) };
  if (!block) delete json.land;
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const t = withLandGround(rendererOptionsFor(parsed, { colorVision: 'default', quality }, '/'), parsed, { preset: quality }).options.terrainTones;
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, t, paletteColor, BG, crown, false);
  const input = built.composed.input as TerrainInput;
  return { input, decor: built.composed.decorPlacements, triangles: buildGroundTiled(input, t, BG).mesh.indices.length / 3 };
}
const of = (d: Drawn, family: string): string[] => d.decor.filter((p) => p.family === family).map((p) => JSON.stringify(p)).sort();
/** The land field's byte at a world point: channel 0 is field soil, 1 is dust. */
const fieldAt = (f: { data: Uint8Array }, w: number, px: number, pz: number, ch: number): number =>
  f.data[(Math.floor((pz / w) * LAND_SIZE) * LAND_SIZE + Math.floor((px / w) * LAND_SIZE)) * 4 + ch] as number;

describe.each(COAST_MAPS)('GH-3325: %s as it is drawn', (id) => {
  const today = draw(id, false);
  const coast = draw(id, true);

  it('today\'s trees stand where they stood, tree for tree, and no olive grows', () => {
    // Falsify: `const treesStay = input.landFields === true` -> `false` in `emitOpenScatter`: the plain's trees are grouped.
    // Falsify: drop `input.landFields !== true &&` from the grove rule in `emitTerrainDecor`: a grove's trees turn to shrubs.
    expect(of(today, 'desert_tree').length).toBeGreaterThan(40);
    expect(of(coast, 'desert_tree')).toEqual(of(today, 'desert_tree'));
    expect(of(coast, 'olive')).toEqual([]);
    for (const q of ['medium', 'low'] as const) expect(of(draw(id, true, q), 'desert_tree'), q).toEqual(of(draw(id, false, q), 'desert_tree'));
    // The boulder fields are the map's own `b` tiles: the same stones.
    expect(of(coast, 'boulder')).toEqual(of(today, 'boulder'));
  });

  it('the field soil lies in patches off the houses and off the camp, and dust lies at the walls', () => {
    expect(coast.input.landFields).toBe(true);
    expect(today.input.landFields).toBeUndefined();
    const f = buildLandField(coast.input);
    const w = coast.input.width;
    let soil = 0;
    let dust = 0;
    for (let o = 0; o < f.data.length; o += 4) {
      if ((f.data[o] as number) > 128) soil++;
      if ((f.data[o + 1] as number) > 64) dust++;
      expect(f.data[o + 2]).toBe(0);
    }
    const n = LAND_SIZE * LAND_SIZE;
    // Measured 29 Dec 2026: soil 0.133, 0.081, 0.115, 0.110 of the map and dust 0.071, 0.227, 0.290, 0.141 (outskirts, 2, 3, 4).
    expect(soil / n).toBeGreaterThan(0.06);
    expect(soil / n).toBeLessThan(0.2);
    expect(dust / n).toBeGreaterThan(0.05);
    expect(dust / n).toBeLessThan(0.35);
    // No field soil where the force forms up: the manifest's start tiles, which the file's own block puts there.
    // Falsify: take the map out of the manifest (`authoredFor` hands back nothing): the mask has no camp, and a start can lie on soil.
    const starts = authoredFor(id).starts;
    expect(starts.length).toBeGreaterThan(0);
    for (const [x, y] of starts) expect(fieldAt(f, w, x + 0.5, y + 0.5, 0), `start ${x},${y}`).toBe(0);
  });

  it('the block costs the ground a tenth more triangles at the most, and no more decor than a twentieth over today\'s', () => {
    // Measured 29 Dec 2026 (today -> coast): triangles 4,608 -> 4,608; 68,931 -> 72,349; 4,608 -> 4,608; 68,433 -> 73,804.
    // Decor 1,456 -> 1,412; 1,306 -> 1,362; 1,167 -> 1,086; 1,514 -> 1,565.
    expect(coast.triangles).toBeLessThanOrEqual(today.triangles * 1.1);
    expect(coast.decor.length).toBeLessThanOrEqual(today.decor.length * 1.05);
  });
});

describe('GH-3325: with `landFields` the open ground\'s trees stay too, on a theme that grows them there', () => {
  // The arid theme grows its trees on grove tiles alone, so the four maps above never reach the open-ground rule. The
  // highland does grow trees on open ground: Tel Marum's map without its block, drawn with clumps and with the option.
  function highland(tonesOf: (base: ReturnType<typeof landTonesFor>) => ReturnType<typeof landTonesFor>, block: boolean): string[] {
    const json = { ...(maps.tel_marum as MapJson) };
    delete json.land;
    const parsed = parseMap(block ? { ...json, land: { plants: 'clumps' } } : json);
    const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
    applyTerrain(parsed, sim);
    const typeIdx = new Map<string, number>();
    for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
    for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
    const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
    const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tonesOf(landTonesFor(parsed)), paletteColor, BG, crown, false);
    return built.composed.decorPlacements.filter((p) => p.family === 'cedar').map((p) => JSON.stringify(p)).sort();
  }

  it('no tree is grouped, dropped or turned to scrub', () => {
    const today = highland((t) => t, false);
    const clumped = highland((t) => t, true);
    const fields = highland((t) => ({ ...t, landFields: true as const }), true);
    // The check can fail: there are trees, and clumps alone do move them.
    expect(today.length).toBeGreaterThan(20);
    expect(clumped).not.toEqual(today);
    // Falsify, one line each in `emitOpenScatter`: `const treesStay = false`; drop `!treesStay &&` from the foot rule, from
    // the single-tree rule, or from the group rule.
    expect(fields).toEqual(today);
  });
});
