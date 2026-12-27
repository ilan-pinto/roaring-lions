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
import { LAND_THEMES, LAND_VALUES, parseMap, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { LAND_THEMES as GATE_LAND_THEMES, landFailures } from '../validate_land.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const schema = JSON.parse(readFileSync(join(ROOT, 'data', 'schemas', 'map.schema.json'), 'utf8')) as {
  properties: { land: { properties: Record<string, { enum: string[] }> } };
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
const ALL = { cliffs: 'blocks', plants: 'clumps', ground: 'calm', trees: 'terebinth' };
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
    const inSchema = Object.fromEntries(Object.entries(schema.properties.land.properties).map(([part, s]) => [part, s.enum]));
    expect(inSchema).toEqual(LAND_VALUES);
  });
});

describe('the data gate on a land block', () => {
  it('passes a map without one, whatever its theme, and a highland map with a cliff and every part', () => {
    expect(landFailures(RIDGE, 'ridge.json')).toEqual([]);
    expect(landFailures({ ...RIDGE, terrain: 'arid' }, 'ridge.json')).toEqual([]);
    expect(landFailures({ ...RIDGE, land: ALL }, 'ridge.json')).toEqual([]);
  });

  it('refuses a block on any theme but the highland, the absent theme (arid) included', () => {
    for (const terrain of ['arid', 'green', 'wetland']) {
      const out = landFailures({ ...RIDGE, terrain, land: { plants: 'clumps' } }, 'ridge.json');
      expect(out, terrain).toHaveLength(1);
      expect(out[0]).toContain(`this map's terrain is "${terrain}"`);
    }
    expect(landFailures({ ...without('terrain'), land: { plants: 'clumps' } }, 'ridge.json')[0]).toContain('terrain is "arid"');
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
    expect(landFailures({ ...flat, land: { plants: 'clumps', ground: 'calm' } }, 'flat.json')).toEqual([]);
    expect(landFailures({ ...level, land: { plants: 'clumps', ground: 'calm' } }, 'level.json')).toEqual([]);
  });

  it('keeps the same theme list as @lions/data', () => {
    expect(GATE_LAND_THEMES).toEqual([...LAND_THEMES]);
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
