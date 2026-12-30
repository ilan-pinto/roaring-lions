/**
 * GH-3394: a wadi's ground (`land.ground: "gravel"`) and a salt flat's (`"salt"`), as the app hands them to the renderer and as the
 * two maps compose. Colour oracles are literals typed from `data/palette.json`. Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, paletteColor, parseMap, structures as structureCatalogue, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { buildLandField, buildScatterTiled, crownMask, liftCrowns, LAND_SIZE, quantise, quantisePalette, type DecorPlacement, type TerrainInput } from '@lions/render/terrain';
import { landTonesFor, rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';

const PAIRS = [['wadi_tarfan', 'gravel'], ['milh_flats', 'salt']] as const;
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
  it('names the two maps, and reads the block and no id', () => {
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

  it('the open ground is today\'s limestone.3 on both, and is drawn as it is handed', () => {
    // Falsify: `open: 'limestone.3'` -> 'karst.0' in either table: the drawn colour is another one.
    for (const [id] of PAIRS) {
      const t = choice(maps[id as MapId] as MapJson).options.terrainTones;
      expect(t.open, id).toBe('#C8B494');
      expect(landTonesFor(parseMap(maps[id as MapId] as MapJson)).open, id).toBe('#C8B494');
      expect(quantise(t.open, quantisePalette(t)), id).toBe('#C8B494');
    }
  });

  it('gravel is karst.0 at 0.55 on a limestone.1 bed at 0.7; the crust is limestone.0 at 0.65 in a karst.2 rim at 0.3', () => {
    // Falsify: any one number of `LOW_GROUNDS`.
    const read = (id: Id): unknown[] => {
      const t = choice(maps[id as MapId] as MapJson).options.terrainTones;
      return [t.earth, t.earthStrength, t.landDust, t.landDustStrength];
    };
    expect(read('wadi_tarfan')).toEqual(['#CFCBBF', 0.55, '#E6D8BE', 0.7]);
    expect(read('milh_flats')).toEqual(['#F2E8D5', 0.65, '#8A857A', 0.3]);
  });

  it('the block\'s own numbers win, and a rock step moves the rock alone', () => {
    // Falsify: `land.soil ?? g.soil` -> `g.soil`: the first line reads 0.55.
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

describe('GH-3394: the two maps as they compose', () => {
  const at = (input: TerrainInput, x: number, y: number, c: 0 | 1): number => {
    const f = (field.get(input) ?? field.set(input, buildLandField(input).data).get(input)) as Uint8Array;
    const i = Math.floor(((x + 0.5) / input.width) * LAND_SIZE);
    const j = Math.floor(((y + 0.5) / input.height) * LAND_SIZE);
    return f[(j * LAND_SIZE + i) * 4 + c] as number;
  };
  const field = new Map<TerrainInput, Uint8Array>();
  const wadi = compose('wadi_tarfan');
  const milh = compose('milh_flats');

  it('wadi: gravel lies in the valley and on no high ground', () => {
    // Falsify: `HIGH_LEVELS` -> 9: gravel climbs the bluff at 16,22.
    let bars = 0;
    for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) {
      const e = (wadi.input.elevation as Uint8Array)[y * 48 + x] as number;
      const r = at(wadi.input, x, y, 0);
      if (r > 127) bars++;
      if (e >= 4) expect(r, `${x},${y}`).toBe(0);
    }
    expect(bars).toBeGreaterThan(100);
    expect(bars).toBeLessThan(500);
  });

  it('wadi: a bar is many small stones, and the bed and the salt hold none', () => {
    // Falsify: `barStoneCount(rnd)` -> `calmFleckCount(rnd)` in scatter.ts: a bar tile holds one or two. Drop `bare ? 0 :` there:
    // the bed fills with stones.
    const stones = (m: typeof wadi): number[] => {
      const built = buildScatterTiled(m.input, m.tones, '#3E3427', undefined, { swardMarks: false });
      return Array.from({ length: 2304 }, (_, t) => ((built.vertexStart[t + 1] as number) - (built.vertexStart[t] as number)) / 4);
    };
    const w = stones(wadi);
    let bar = 0;
    for (let t = 0; t < 2304; t++) {
      if (wadi.input.cover[t] !== 0 || wadi.input.blocked[t] !== 0 || wadi.input.boulder?.[t] || wadi.input.decor?.[t]) continue;
      if (at(wadi.input, t % 48, Math.floor(t / 48), 0) === 255) {
        bar++;
        expect(w[t] as number, `bar ${t}`).toBeGreaterThanOrEqual(10);
      } else if (at(wadi.input, t % 48, Math.floor(t / 48), 1) > 230) expect(w[t] as number, `bed ${t}`).toBeLessThan(4);
    }
    expect(bar).toBeGreaterThan(60);
    // Plain ground only: a cover tile keeps its own rubble marks, and the last row and column the map's cut edge, both today's.
    const plain = stones(milh).filter((_, t) => t % 48 < 47 && t < 47 * 48 && milh.input.cover[t] === 0 && milh.input.blocked[t] === 0 && !milh.input.boulder?.[t] && !milh.input.decor?.[t]);
    expect(plain.length).toBeGreaterThan(1000);
    expect(Math.max(...plain)).toBeLessThan(6);
  });

  it('salt: crust and damp ground both show, and the crust is not the whole map', () => {
    // Falsify: `PAN_LO` -> -1: the crust covers the map.
    let crust = 0;
    let damp = 0;
    for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) {
      if (at(milh.input, x, y, 0) > 127) crust++;
      if (at(milh.input, x, y, 1) > 127) damp++;
    }
    expect(crust / 2304).toBeGreaterThan(0.25);
    expect(crust / 2304).toBeLessThan(0.55);
    expect(damp / 2304).toBeGreaterThan(0.08);
  });

  it('the second layer never lies on the middle of a cover tile', () => {
    // Falsify: drop `* tileBilinear(openShare, ...)` in `buildLandField`: cover tiles in the bed read up to 255.
    for (const { input } of [wadi, milh]) {
      let covered = 0;
      for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) if ((input.cover[y * 48 + x] as number) > 0) {
        covered++;
        expect(at(input, x, y, 1), `${x},${y}`).toBeLessThan(80);
      }
      expect(covered).toBeGreaterThan(20);
    }
  });

  it('nothing new to hide behind: no stone and no tree is added, and an open-ground shrub is low and at the bank', () => {
    // Falsify: drop the `lowBankAt` return in `emitOpenScatter`: shrubs stand on the plain. Drop `lowGround === undefined`
    // from the stone groups' line: the boulder count grows.
    const bare = (id: Id): readonly DecorPlacement[] => {
      const parsed = parseMap({ ...(maps[id as MapId] as MapJson), land: undefined } as MapJson);
      const sim = new Sim({ seed: 1, width: 48, height: 48, capacity: 64 });
      applyTerrain(parsed, sim);
      const typeIdx = new Map<string, number>();
      for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
      for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
      const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, 48, 48);
      return composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, landTonesFor(parsed), paletteColor, paletteColor('shadow.1'), crown, false).composed.decorPlacements;
    };
    for (const [id, now] of [['wadi_tarfan', wadi], ['milh_flats', milh]] as const) {
      const before = bare(id);
      for (const family of ['boulder', 'desert_tree', 'slab', 'ditch', 'rock'] as const) {
        expect(now.decor.filter((d) => d.family === family).length, `${id} ${family}`).toBe(before.filter((d) => d.family === family).length);
      }
      // Falsify: `sandKeep: 0` -> 1: the arid theme's tan discs lie on the pale ground.
      expect(now.decor.filter((d) => d.family === 'sand').length, `${id} sand`).toBe(0);
      const open = (d: DecorPlacement): boolean => d.family === 'bush' && now.input.cover[Math.floor(d.z) * 48 + Math.floor(d.x)] === 0;
      const shrubs = now.decor.filter(open);
      if (id === 'milh_flats') expect(shrubs.length).toBe(before.filter(open).length);
      else {
        expect(shrubs.length).toBeGreaterThan(30);
        for (const s of shrubs) {
          expect(s.scale).toBeLessThan(0.78);
          expect((now.input.elevation as Uint8Array)[Math.floor(s.z) * 48 + Math.floor(s.x)], `${s.x},${s.z}`).toBeLessThanOrEqual(3);
        }
      }
    }
  });
});
