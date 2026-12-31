/**
 * GH-3394: a wadi's ground (`land.ground: "gravel"`) and a salt flat's (`"salt"`), as the app hands them to the renderer and as the
 * four maps compose, the two small ones and their large twins. Colour oracles are literals typed from `data/palette.json`. Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, paletteColor, parseMap, structures as structureCatalogue, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { buildLandField, crownMask, liftCrowns, landFieldSize, lowGroundAt, lowPlanOf, quantise, quantisePalette, type DecorPlacement, type TerrainInput } from '@lions/render/terrain';
import { landTonesFor, rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';

const PAIRS = [['wadi_tarfan', 'gravel'], ['milh_flats', 'salt'], ['wadi_tarfan_l', 'gravel'], ['milh_flats_l', 'salt']] as const;
type Id = (typeof PAIRS)[number][0];

function choice(json: MapJson, timeOfDay?: string, quality: 'high' | 'low' = 'high'): ReturnType<typeof withLandGround> {
  const parsed = parseMap(json);
  return withLandGround(rendererOptionsFor(parsed, { colorVision: 'default', quality }, '/'), parsed, { preset: quality, ...(timeOfDay === undefined ? {} : { timeOfDay }) });
}
type Tones = ReturnType<typeof choice>['options']['terrainTones'];
function compose(id: Id): { input: TerrainInput; tones: Tones; decor: readonly DecorPlacement[] } {
  const parsed = parseMap(maps[id as MapId] as MapJson);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const tones = choice(maps[id as MapId] as MapJson).options.terrainTones;
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, paletteColor('shadow.1'), crown, false);
  return { input: built.composed.input as TerrainInput, tones, decor: built.composed.decorPlacements };
}

describe('GH-3394: the tones, by the map\'s own block', () => {
  it('names the four maps, and reads the block and no id', () => {
    // Falsify: `return ground === 'gravel' || ground === 'salt'` -> `return ground === 'gravel'`: milh_flats reads 'none'.
    for (const [id, ground] of PAIRS) {
      const json = maps[id as MapId] as MapJson;
      const c = choice(json);
      expect(c.ground, id).toBe('land');
      expect(c.options.terrainTones.lowGround, id).toBe(ground);
      expect(choice({ ...json, id: 'tel_marum' }).options.terrainTones.lowGround, id).toBe(ground);
      expect('lowGround' in choice({ ...json, land: { plants: 'clumps', ground: 'coast' } }).options.terrainTones, id).toBe(false);
      expect(choice({ ...json, land: { plants: 'clumps' } }).ground, id).toBe('none');
    }
  });

  it('the open ground is today\'s limestone.3 on all four, and is drawn as it is handed', () => {
    // Falsify: `open: 'limestone.3'` -> 'karst.0' in either table: the drawn colour is another one.
    for (const [id] of PAIRS) {
      const t = choice(maps[id as MapId] as MapJson).options.terrainTones;
      expect(t.open, id).toBe('#C8B494');
      expect(landTonesFor(parseMap(maps[id as MapId] as MapJson)).open, id).toBe('#C8B494');
      expect(quantise(t.open, quantisePalette(t)), id).toBe('#C8B494');
    }
  });

  it('a wadi is a limestone.1 bed at 0.8 with a limestone.7 bank line at 0.7; the crust is limestone.0 at 0.65 in a karst.2 rim at 0.3', () => {
    // Falsify: any one number of `LOW_GROUNDS`.
    const read = (id: Id): unknown[] => {
      const t = choice(maps[id as MapId] as MapJson).options.terrainTones;
      return [t.earth, t.earthStrength, t.landDust, t.landDustStrength];
    };
    for (const id of ['wadi_tarfan', 'wadi_tarfan_l'] as const) expect(read(id), id).toEqual(['#75624A', 0.7, '#E6D8BE', 0.8]);
    for (const id of ['milh_flats', 'milh_flats_l'] as const) expect(read(id), id).toEqual(['#F2E8D5', 0.65, '#8A857A', 0.3]);
  });

  it('the block\'s own numbers win, and a rock step moves the rock alone', () => {
    // Falsify: `land.soil ?? g.soil` -> `g.soil`: the first line reads 0.7.
    const json = maps.wadi_tarfan as MapJson;
    const t = choice({ ...json, land: { plants: 'clumps', ground: 'gravel', soil: 0.2, dust: 0, rock_step: 1 } }).options.terrainTones;
    expect([t.earthStrength, t.landDustStrength]).toEqual([0.2, 0]);
    expect([t.rockLit, t.rock, t.blocked]).toEqual(['#B8A182', '#8C7659', '#A28C6E']);
    expect(t.open).toBe('#C8B494');
  });

  it('every key has a step below it for dusk, and Low draws the tones on today\'s program', () => {
    // Falsify: `layer2: 'karst.2'` -> 'karst.4': dusk asks for a colour the palette has not got, and throws.
    for (const [id] of PAIRS) {
      expect(choice(maps[id as MapId] as MapJson, 'dusk').options.terrainTones.open, id).toBe('#B8A182');
      expect(choice(maps[id as MapId] as MapJson, undefined, 'low').ground, id).toBe('tones');
    }
  });
});

describe('GH-3394: the four maps as they compose', () => {
  const at = (input: TerrainInput, x: number, y: number, c: 0 | 1): number => {
    const f = (field.get(input) ?? field.set(input, buildLandField(input).data).get(input)) as Uint8Array;
    const size = Math.sqrt(f.length / 4);
    const i = Math.floor(((x + 0.5) / input.width) * size);
    const j = Math.floor(((y + 0.5) / input.height) * size);
    return f[(j * size + i) * 4 + c] as number;
  };
  const field = new Map<TerrainInput, Uint8Array>();
  const WADIS = (['wadi_tarfan', 'wadi_tarfan_l'] as const).map((id) => ({ id, ...compose(id) }));
  const FLATS = (['milh_flats', 'milh_flats_l'] as const).map((id) => ({ id, ...compose(id) }));
  const ALL = [...WADIS, ...FLATS];
  /** A count on a 48x48 map, scaled to this one's tiles. */
  const scaled = (input: TerrainInput, n: number): number => (n * input.width * input.height) / 2304;

  it('the rock models are the grey of Tel Marum\'s on all four maps', () => {
    // Falsify: 'boulder:rock' -> 'karst.4'.
    for (const { tones } of ALL) expect(['boulder:rock', 'rock:rock', 'slab:rock'].map((k) => tones.decorColors?.[k])).toEqual(['#8A857A', '#8A857A', '#6E6960']);
  });

  it('wadi: the bed is the lowest level, and neither the silt nor the soil line climbs high ground', () => {
    // Falsify: `BED_LEVELS` -> 1: half as much silt again. `HIGH_LEVELS` -> 9 reads in `low-ground.test.ts`.
    for (const { id, input } of WADIS) {
      let silt = 0;
      const { width: w, height: h } = input;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const e = (input.elevation as Uint8Array)[y * w + x] as number;
        if (at(input, x, y, 1) > 50) silt++;
        if (e >= 3) expect([at(input, x, y, 0), at(input, x, y, 1)], `${id} ${x},${y}`).toEqual([0, 0]);
      }
      expect(silt, id).toBeGreaterThan(scaled(input, 150));
      expect(silt, id).toBeLessThan(scaled(input, 420));
    }
  });

  it('wadi: the bank is as sharp a line on the large map as on the small one', () => {
    // Falsify: `LAND_SIZE * Math.max(1, ...)` -> `LAND_SIZE`: the large map keeps 0.68 of its line. `ceil` -> `floor`: a 64-tile map gets 256.
    // Read as the ground's shader reads it, between four texels, wherever the soil line is drawn at more than 0.8.
    const kept = WADIS.map(({ input }) => {
      const { size, data } = buildLandField(input);
      const plan = lowPlanOf(input);
      let [line, drawn] = [0, 0];
      for (let z = 1; z < input.height - 1; z += 0.13) for (let x = 1; x < input.width - 1; x += 0.13) {
        const want = lowGroundAt('gravel', plan, input.width, input.height, x, z)[0];
        if (want <= 0.8) continue;
        const [u, v] = [(x / input.width) * size - 0.5, (z / input.height) * size - 0.5];
        const [i, j] = [Math.floor(u), Math.floor(v)];
        const r = (a: number, b: number): number => (data[((j + b) * size + i + a) * 4] as number) / 255;
        line += want;
        drawn += (r(0, 0) * (1 - u + i) + r(1, 0) * (u - i)) * (1 - v + j) + (r(0, 1) * (1 - u + i) + r(1, 1) * (u - i)) * (v - j);
      }
      expect(line).toBeGreaterThan(50);
      return drawn / line;
    });
    expect(kept[0]).toBeGreaterThan(0.78);
    expect(kept[1]).toBeGreaterThan(0.78);
    const side = (n: number, lowGround?: 'gravel' | 'salt'): number => landFieldSize({ width: n, height: n, ...(lowGround === undefined ? {} : { lowGround }) });
    expect([side(48, 'gravel'), side(64, 'gravel'), side(96, 'gravel'), side(96, 'salt'), side(96)]).toEqual([256, 512, 512, 256, 256]);
  });

  it('salt: crust and damp ground both show, and the crust is not the whole map', () => {
    // Falsify: `PAN_LO` -> -1: the crust covers the map.
    for (const { id, input } of FLATS) {
      let crust = 0;
      let damp = 0;
      const { width: w, height: h } = input;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (at(input, x, y, 0) > 127) crust++;
        if (at(input, x, y, 1) > 127) damp++;
      }
      expect(crust / (w * h), id).toBeGreaterThan(0.2);
      expect(crust / (w * h), id).toBeLessThan(0.55);
      expect(damp / (w * h), id).toBeGreaterThan(0.08);
    }
  });

  it('the second layer never lies on the middle of a cover tile', () => {
    // Falsify: drop `* tileBilinear(openShare, ...)` in `buildLandField`: cover tiles in the bed read up to 255.
    for (const { id, input } of ALL) {
      let covered = 0;
      const { width: w, height: h } = input;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((input.cover[y * w + x] as number) > 0) {
        covered++;
        expect(at(input, x, y, 1), `${id} ${x},${y}`).toBeLessThan(100);
      }
      expect(covered).toBeGreaterThan(20);
    }
  });

  it('nothing new to hide behind: no boulder and no tree is added, a new stone stands on a boulder tile alone, and a shrub is low', () => {
    // Falsify: drop `lowGround === undefined` from the stone groups' line: the boulder count grows. Drop the boulder test in
    // `emitBarRocks`: stones stand on open ground. `LOW_SHRUB_SHARE` -> 1: twice the shrubs.
    const bare = (id: Id): readonly DecorPlacement[] => {
      const parsed = parseMap({ ...(maps[id as MapId] as MapJson), land: undefined } as MapJson);
      const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
      applyTerrain(parsed, sim);
      const typeIdx = new Map<string, number>();
      for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
      for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
      const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
      return composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, landTonesFor(parsed), paletteColor, paletteColor('shadow.1'), crown, false).composed.decorPlacements;
    };
    for (const now of ALL) {
      const { id } = now;
      const before = bare(id);
      const w = now.input.width;
      for (const family of ['boulder', 'desert_tree', 'slab', 'ditch'] as const) {
        expect(now.decor.filter((d) => d.family === family).length, `${id} ${family}`).toBe(before.filter((d) => d.family === family).length);
      }
      // Falsify: `sandKeep: 0` -> 1: the arid theme's tan discs lie on the pale ground.
      expect(now.decor.filter((d) => d.family === 'sand').length, `${id} sand`).toBe(0);
      expect(now.decor.length / before.length, `${id} objects`).toBeLessThan(1.2);
      const onBoulder = (d: DecorPlacement): boolean => now.input.boulder?.[Math.floor(d.z) * w + Math.floor(d.x)] === 1;
      const rocks = (list: readonly DecorPlacement[]): DecorPlacement[] => list.filter((d) => d.family === 'rock' && !onBoulder(d));
      expect(rocks(now.decor).length, `${id} loose rocks`).toBe(rocks(before).length);
      for (const d of now.decor) if (d.family === 'rock' && onBoulder(d)) expect(d.scale).toBeLessThan(0.6);
      const open = (d: DecorPlacement): boolean => d.family === 'bush' && now.input.cover[Math.floor(d.z) * w + Math.floor(d.x)] === 0;
      const shrubs = now.decor.filter(open);
      if (now.input.lowGround === 'salt') expect(shrubs.length).toBe(before.filter(open).length);
      else {
        expect(shrubs.length).toBeGreaterThan(scaled(now.input, 100));
        expect(shrubs.length, id).toBeLessThan(scaled(now.input, 300));
        for (const s of shrubs) {
          expect(s.scale).toBeLessThan(0.78);
        }
      }
    }
  });
});
