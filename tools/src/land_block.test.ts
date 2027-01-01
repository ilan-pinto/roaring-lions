// A map's `land` block (GH-3187) at the data gate: the schema's shape, the gate's own rules, and the two tables each
// keeps a copy of.
//
// The block says how a map's land is drawn and nothing else. Three things read it and each could drift from the
// others: `map.schema.json` (which parts and values exist), `parseMap` in @lions/data (the same table, for the app),
// and tools/validate_land.mjs (which themes may carry one, and what `cliffs` needs from the map). tools/ is the only
// place that may look at all three.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AjvModule from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { LAND_GROUND_BY_THEME, LAND_NUMBERS, LAND_THEMES, LAND_VALUES, applyTerrain, parseMap, structures as structureCatalogue, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { LAND_GROUND_BY_THEME as GATE_LAND_GROUND_BY_THEME, LAND_MIX_GROUNDS, LAND_MIX_KEYS, LAND_THEMES as GATE_LAND_THEMES, landFailures } from '../validate_land.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const schema = JSON.parse(readFileSync(join(ROOT, 'data', 'schemas', 'map.schema.json'), 'utf8')) as {
  properties: { land: { properties: Record<string, { enum?: string[]; type: string; minimum?: number; exclusiveMinimum?: number; maximum?: number }> } };
};
const Ajv2020 = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
type Validator = ((d: unknown) => boolean) & { errors?: { instancePath: string }[] | null };
const validateMap = new (Ajv2020 as unknown as new (o: object) => { compile: (s: object) => Validator })({
  allErrors: true,
  strict: false,
}).compile(schema);
/** Where the schema faults a map: the paths of its errors, without repeats. Empty for a map it accepts. */
const faults = (map: unknown): string[] => (validateMap(map) ? [] : [...new Set((validateMap.errors ?? []).map((e) => e.instancePath))]);

/** The smallest map the schema takes (8 x 8), on the highland, with one cliff: `^` tiles two levels above the open ground. */
const RIDGE = {
  id: 'ridge',
  name: 'Ridge',
  width: 8,
  height: 8,
  terrain: 'highland',
  rows: ['....^^^^', '....^^^^', '....^^^^', '........', '........', '........', '........', '........'],
  elevation: ['00002222', '00002222', '00002222', '00000000', '00000000', '00000000', '00000000', '00000000'],
};
const ALL = { cliffs: 'blocks', plants: 'clumps', ground: 'calm', trees: 'olive' };
/** `RIDGE` with one key left out altogether (not set to undefined). */
const without = (key: keyof typeof RIDGE): object => Object.fromEntries(Object.entries(RIDGE).filter(([k]) => k !== key));

describe('the land block in map.schema.json', () => {
  it('accepts a map without one, and a block naming any of its parts', () => {
    expect(faults(RIDGE)).toEqual([]);
    expect(faults({ ...RIDGE, land: ALL })).toEqual([]);
    for (const [part, values] of Object.entries(LAND_VALUES)) {
      for (const value of values) expect(faults({ ...RIDGE, land: { [part]: value } }), `${part}: ${value}`).toEqual([]);
    }
  });

  it('refuses an empty block, an unknown part and an unknown value', () => {
    // Each is faulted AT the block and nowhere else: the same map without the block is accepted (the check above).
    expect(faults({ ...RIDGE, land: {} })).toEqual(['/land']);
    expect(faults({ ...RIDGE, land: { ...ALL, water: 'ponds' } })).toEqual(['/land']);
    expect(faults({ ...RIDGE, land: { trees: 'cedar' } })).toEqual(['/land/trees']);
    expect(faults({ ...RIDGE, land: { cliffs: 'steps' } })).toEqual(['/land/cliffs']);
    expect(faults({ ...RIDGE, land: { plants: true } })).toEqual(['/land/plants']);
    expect(faults({ ...RIDGE, land: { ground: 'calmer' } })).toEqual(['/land/ground']);
    expect(faults({ ...RIDGE, land: 'blocks' })).toEqual(['/land']);
  });

  it('names the same parts and values as parseMap does', () => {
    const inSchema = Object.fromEntries(Object.entries(schema.properties.land.properties).filter(([, s]) => s.type === 'string').map(([part, s]) => [part, s.enum]));
    expect(inSchema).toEqual(LAND_VALUES);
  });

  it('GH-3390: takes the coast ground\'s three numbers inside their bounds and refuses them outside, and its bounds are parseMap\'s', () => {
    // Falsify: `"maximum": 1` -> `"maximum": 2` on soil in map.schema.json: the first refusal reads [] and the table differs.
    const coast = { ...RIDGE, terrain: 'arid', land: { cliffs: 'blocks', plants: 'clumps', ground: 'coast' } };
    const withNumbers = (more: Record<string, unknown>): unknown => ({ ...coast, land: { ...coast.land, ...more } });
    expect(faults(withNumbers({ soil: 0.01, dust: 1, rock_step: 2 }))).toEqual([]);
    // GH-3325: a block that names a soil has one, so 0 is refused; no dust is a choice.
    expect(faults(withNumbers({ soil: 0 }))).toEqual(['/land/soil']);
    expect(faults(withNumbers({ dust: 0 }))).toEqual([]);
    expect(faults(withNumbers({ soil: 0.55, dust: 0.85, rock_step: 0 }))).toEqual([]);
    expect(faults(withNumbers({ soil: 1.01 }))).toEqual(['/land/soil']);
    expect(faults(withNumbers({ dust: -0.01 }))).toEqual(['/land/dust']);
    expect(faults(withNumbers({ rock_step: 3 }))).toEqual(['/land/rock_step']);
    expect(faults(withNumbers({ rock_step: 0.5 }))).toEqual(['/land/rock_step']);
    expect(faults(withNumbers({ soil: '0.5' }))).toEqual(['/land/soil']);
    const inSchema = Object.fromEntries(
      Object.entries(schema.properties.land.properties)
        .filter(([, s]) => s.type !== 'string')
        .map(([part, s]) => [part, { min: s.exclusiveMinimum ?? s.minimum, over: s.exclusiveMinimum !== undefined, max: s.maximum, whole: s.type === 'integer' }])
    );
    expect(inSchema).toEqual(Object.fromEntries(Object.entries(LAND_NUMBERS).map(([part, n]) => [part, { min: n.min, over: n.over, max: n.max, whole: n.whole }])));
    // Literals: the three, and their bounds.
    expect(inSchema).toEqual({ soil: { min: 0, over: true, max: 1, whole: false }, dust: { min: 0, over: false, max: 1, whole: false }, rock_step: { min: 0, over: false, max: 2, whole: true } });
  });
});

describe('the data gate on a land block', () => {
  it('passes a map without one, whatever its theme, and a highland map with a cliff and every part', () => {
    expect(landFailures(RIDGE, 'ridge.json')).toEqual([]);
    expect(landFailures({ ...RIDGE, terrain: 'arid' }, 'ridge.json')).toEqual([]);
    expect(landFailures({ ...RIDGE, land: ALL }, 'ridge.json')).toEqual([]);
  });

  it('refuses a block on any theme but the highland, arid and green', () => {
    for (const terrain of ['wetland']) {
      const out = landFailures({ ...RIDGE, terrain, land: { plants: 'clumps' } }, 'ridge.json');
      expect(out, terrain).toHaveLength(1);
      expect(out[0]).toContain(`this map's terrain is "${terrain}"`);
    }
  });

  it('GH-3325: each theme has its own ground, and an arid block must name it and may not name a tree', () => {
    // Falsify, one line each in validate_land.mjs: drop the `!grounds.includes(land.ground)` test (the two "not this theme's" lines
    // read []); drop the `land.ground === undefined` test (the "must name" lines read []); drop the `land.trees` test.
    const arid = { ...RIDGE, terrain: 'arid' };
    expect(landFailures({ ...arid, land: { cliffs: 'blocks', plants: 'clumps', ground: 'coast' } }, 'a.json')).toEqual([]);
    expect(landFailures({ ...arid, land: { ground: 'coast' } }, 'a.json')).toEqual([]);
    expect(landFailures({ ...arid, land: { plants: 'clumps', ground: 'calm' } }, 'a.json')).toEqual([
      'a.json: land.ground "calm" is not this theme\'s: a "arid" map\'s ground is "coast", "gravel" or "salt"',
    ]);
    expect(landFailures({ ...RIDGE, land: { plants: 'clumps', ground: 'coast' } }, 'h.json')).toEqual([
      'h.json: land.ground "coast" is not this theme\'s: a "highland" map\'s ground is "calm"',
    ]);
    // The cut cliffs and the clumps are drawn in the ground's tones, so on arid neither may come without it.
    for (const land of [{ plants: 'clumps' }, { cliffs: 'blocks' }]) {
      expect(landFailures({ ...arid, land }, 'a.json'), JSON.stringify(land)).toEqual(['a.json: a land block on a "arid" map must name ground: "coast", "gravel" or "salt"']);
    }
    // The absent theme is arid.
    expect(landFailures({ ...without('terrain'), land: { plants: 'clumps' } }, 'a.json')).toEqual(['a.json: a land block on a "arid" map must name ground: "coast", "gravel" or "salt"']);
    expect(landFailures({ ...without('terrain'), land: { plants: 'clumps', ground: 'coast' } }, 'a.json')).toEqual([]);
    // No olive on the plain: an arid map keeps its own tree. The highland may still name any part alone.
    expect(landFailures({ ...arid, land: { ground: 'coast', trees: 'olive' } }, 'a.json')).toEqual([
      'a.json: land.trees is not legal on a "arid" map: it keeps its own tree',
    ]);
    for (const land of [{ plants: 'clumps' }, { trees: 'olive' }, { ground: 'calm' }]) expect(landFailures({ ...RIDGE, land }, 'h.json'), JSON.stringify(land)).toEqual([]);
  });

  it('GH-3389: level rock stands only where the cliffs are cut', () => {
    // Falsify: drop the `land.level_rock` test from validate_land.mjs: the second line reads [].
    expect(landFailures({ ...RIDGE, land: { cliffs: 'blocks', level_rock: 'stands' } }, 'h.json')).toEqual([]);
    expect(landFailures({ ...RIDGE, land: { level_rock: 'stands' } }, 'h.json')).toEqual(["h.json: land.level_rock draws the map's level rock as cut cliffs, but land.cliffs is not set, so nothing is cut"]);
  });

  it('GH-3392: a green map\'s ground is the pasture, which it must name, and no other theme may', () => {
    // Falsify: drop `green` from `LAND_GROUND_BY_THEME`: the first line reads the theme's refusal.
    const green = { ...RIDGE, terrain: 'green' };
    expect(landFailures({ ...green, land: { ground: 'pasture' } }, 'g.json')).toEqual([]);
    expect(landFailures({ ...green, land: { plants: 'clumps' } }, 'g.json')).toEqual(['g.json: a land block on a "green" map must name ground: "pasture"']);
    expect(landFailures({ ...green, land: { ground: 'coast' } }, 'g.json')).toEqual(['g.json: land.ground "coast" is not this theme\'s: a "green" map\'s ground is "pasture"']);
    expect(landFailures({ ...green, land: { ground: 'pasture', soil: 0.4 } }, 'g.json')).toHaveLength(1);
    expect(landFailures({ ...RIDGE, land: { ground: 'pasture' } }, 'h.json')).toHaveLength(1);
  });

  it('GH-3390, GH-3394: the three numbers of the mix are read by the arid grounds, so a highland block may not name one', () => {
    // Falsify: drop the `LAND_MIX_KEYS` loop from validate_land.mjs: the three highland lines read [].
    const arid = { ...RIDGE, terrain: 'arid' };
    expect(landFailures({ ...arid, land: { cliffs: 'blocks', plants: 'clumps', ground: 'coast', soil: 0.4, dust: 0.6, rock_step: 1 } }, 'a.json')).toEqual([]);
    for (const ground of ['gravel', 'salt']) expect(landFailures({ ...arid, land: { ground, soil: 0.4, dust: 0.6, rock_step: 1 } }, 'a.json'), ground).toEqual([]);
    for (const key of ['soil', 'dust', 'rock_step']) {
      expect(landFailures({ ...RIDGE, land: { ground: 'calm', [key]: 1 } }, 'h.json'), key).toEqual([
        `h.json: land.${key} is read by ground: "coast", "gravel" or "salt" alone, but this block's ground is "calm"`,
      ]);
    }
    expect(landFailures({ ...RIDGE, land: { plants: 'clumps', soil: 0.4 } }, 'h.json')).toEqual([
      'h.json: land.soil is read by ground: "coast", "gravel" or "salt" alone, but this block\'s ground is not named',
    ]);
    // The same keys as @lions/data, and the ground is one the schema knows.
    expect(LAND_MIX_KEYS).toEqual(Object.keys(LAND_NUMBERS));
    expect(LAND_MIX_KEYS).toEqual(['soil', 'dust', 'rock_step']);
    expect(LAND_MIX_GROUNDS).toEqual(['coast', 'gravel', 'salt']);
    for (const ground of LAND_MIX_GROUNDS) expect(LAND_VALUES.ground).toContain(ground);
  });

  it('refuses cliffs on a map with no ridge tile or no elevation grid, and asks neither of the other two parts', () => {
    const flat = { ...RIDGE, rows: RIDGE.rows.map((row) => row.replaceAll('^', '.')) };
    expect(landFailures({ ...flat, land: { cliffs: 'blocks' } }, 'flat.json')).toEqual([
      'flat.json: land.cliffs is set but the map has no "^" tile, so there is no cliff to cut',
    ]);
    const level = without('elevation');
    expect(landFailures({ ...level, land: { cliffs: 'blocks' } }, 'level.json')).toEqual([
      'level.json: land.cliffs is set but the map has no elevation grid, so no "^" tile stands above its neighbours',
    ]);
    // `outline` curves the cut cliffs, so without `cliffs` it would do nothing.
    expect(landFailures({ ...RIDGE, land: { outline: 'strong' } }, 'ridge.json')).toEqual(["ridge.json: land.outline curves the cut cliffs' outline, but land.cliffs is not set, so nothing is cut"]);
    expect(landFailures({ ...RIDGE, land: { cliffs: 'blocks', outline: 'gentle' } }, 'ridge.json')).toEqual([]);
    expect(landFailures({ ...flat, land: { plants: 'clumps', ground: 'calm' } }, 'flat.json')).toEqual([]);
    expect(landFailures({ ...level, land: { plants: 'clumps', ground: 'calm' } }, 'level.json')).toEqual([]);
  });

  it('keeps the same theme list, and the same grounds for each theme, as @lions/data', () => {
    expect(GATE_LAND_THEMES).toEqual([...LAND_THEMES]);
    expect(GATE_LAND_GROUND_BY_THEME).toEqual({ ...LAND_GROUND_BY_THEME });
    // Literals: the two themes and their grounds, and every ground is a value the schema and parseMap know.
    expect(GATE_LAND_GROUND_BY_THEME).toEqual({ highland: ['calm'], arid: ['coast', 'gravel', 'salt'], green: ['pasture'] });
    expect(Object.values(GATE_LAND_GROUND_BY_THEME).flat().sort()).toEqual([...LAND_VALUES.ground].sort());
  });

  it('is called by the gate on every map file', () => {
    const src = readFileSync(join(ROOT, 'tools', 'validate_data.mjs'), 'utf8');
    expect(src).toContain("import { landFailures } from './validate_land.mjs';");
    expect(src.split('failures.push(...landFailures(m, rel(file)));')).toHaveLength(2);
  });

  it('passes every shipped map, and would pass each highland map with a cliff if it took every part', () => {
    const ready: string[] = [];
    for (const [id, m] of Object.entries(maps)) {
      const json = m as MapJson;
      expect(landFailures(json, id), id).toEqual([]);
      if (landFailures({ ...json, land: ALL }, id).length === 0) {
        ready.push(id);
        expect(parseMap({ ...json, land: ALL }).land, id).toEqual(ALL);
      }
    }
    // The twelve highland maps all carry `^` tiles and an elevation grid; Tel Marum's four are the first in line.
    expect(ready).toEqual(expect.arrayContaining(['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3']));
    expect(ready).toHaveLength(12);
  });
});

/**
 * The land block is DRAWN and never played (the sim-epoch pin leaves it out on that ground, `sim_epoch.test.ts`). Nothing
 * else would go red if `applyTerrain`, or the way a map's buildings are stood, began to read it: the parse test compares
 * the grids with the block taken away. So: the same world built from the file and from the file with every part of the
 * block, through `applyTerrain` and the structure loop, is the same sim to the hash, at once and after two seconds.
 */
describe('a land block never reaches the sim', () => {
  const world = (json: MapJson): Sim => {
    const parsed = parseMap(json);
    const sim = new Sim({ seed: 3187, width: parsed.width, height: parsed.height, capacity: 64 });
    applyTerrain(parsed, sim);
    const typeIdx = new Map<string, number>();
    for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
    for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
    return sim;
  };
  // GH-3325: the four Beit Sahwan maps with the block their files carry, against the same files with the block left out.
  // "No tile, cover or path changes" is this: the four grids and the hash, at once and after two seconds.
  it.each(['beit_sahwan_outskirts', 'beit_sahwan_2', 'beit_sahwan_3', 'beit_sahwan_4'] as const)('%s with its coast block is the same sim as without one', (id) => {
    const file = maps[id as MapId] as MapJson;
    expect(file.land?.ground).toBe('coast');
    expect(file.land?.plants).toBe('clumps');
    expect('trees' in (file.land ?? {})).toBe(false);
    expect(landFailures(file, id)).toEqual([]);
    const bare = { ...file };
    delete bare.land;
    expect(parseMap(bare).land).toBeNull();
    const plain = world(bare);
    const drawn = world(file);
    for (const grid of ['blocked', 'boulder', 'cover', 'elevation'] as const) expect(Array.from(drawn[grid]), grid).toEqual(Array.from(plain[grid]));
    expect(drawn.hash()).toBe(plain.hash());
    for (let k = 0; k < 40; k++) {
      plain.tick();
      drawn.tick();
    }
    expect(drawn.hash()).toBe(plain.hash());
  });

  // GH-3394: the same for the wadi and the salt flat, which are online maps. Falsify: raise one tile's elevation in `world`
  // when the file has a land block: the elevation grids differ.
  it.each([['wadi_tarfan', 'gravel'], ['milh_flats', 'salt']] as const)('%s with its %s block is the same sim as without one', (id, ground) => {
    const file = maps[id as MapId] as MapJson;
    expect(file.land).toEqual({ plants: 'clumps', ground });
    expect(landFailures(file, id)).toEqual([]);
    const bare = { ...file };
    delete bare.land;
    const plain = world(bare);
    const drawn = world(file);
    for (const grid of ['blocked', 'boulder', 'cover', 'elevation'] as const) expect(Array.from(drawn[grid]), grid).toEqual(Array.from(plain[grid]));
    expect(drawn.hash()).toBe(plain.hash());
    for (let k = 0; k < 40; k++) {
      plain.tick();
      drawn.tick();
    }
    expect(drawn.hash()).toBe(plain.hash());
  });

  it.each(['tel_marum', 'tel_marum_1', 'tel_marum_2', 'tel_marum_3'] as const)('%s with every part of the block is the same sim as without one', (id) => {
    const file = maps[id as MapId] as MapJson;
    const plain = world(file);
    const drawn = world({ ...file, land: ALL } as MapJson);
    expect(parseMap({ ...file, land: ALL } as MapJson).land).toEqual(ALL);
    for (const grid of ['blocked', 'boulder', 'cover', 'elevation'] as const) expect(Array.from(drawn[grid]), grid).toEqual(Array.from(plain[grid]));
    expect(drawn.hash()).toBe(plain.hash());
    for (let k = 0; k < 40; k++) {
      plain.tick();
      drawn.tick();
    }
    expect(drawn.hash()).toBe(plain.hash());
    // The worlds have something in them to differ by.
    expect(plain.blocked.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0)).toBeGreaterThan(50);
    expect(plain.elevation.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0)).toBeGreaterThan(50);
  });
});
