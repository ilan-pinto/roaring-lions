// F4 (GH-183) Task 7: the production cross-checks, on literal fixtures (each rule seen red) and on the shipped tree.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { MAX_PRODUCTION_LINES as SIM_MAX } from '@lions/sim';
import { ENEMY_CAMP_MISSIONS, MAX_PRODUCTION_LINES, productionFailures, productionRuleFailures } from '../validate_production.mjs';

const catalogue = {
  types: {
    camp: { symbol: 'c', produces_for: 0 },
    house: { symbol: 'h' },
    fence: { symbol: 'f', per_tile: true },
  },
};
const mapWith = (rows: string[] = ['....', '....']) => ({ rows, markers: { rally_a: [1, 1] }, zones: {} });
const enemyUnits = new Map<string, unknown>([
  ['sarim_rifles', { id: 'sarim_rifles', cost: { logistics: 340 } }],
  ['spy', { id: 'spy', cost: { logistics: 100, intel: 5 } }],
]);
const camp1 = { type: 'camp', at: [0, 0], side: 1 };
const run = (m: Record<string, unknown>, map = mapWith()) =>
  productionRuleFailures({ id: 'fx_m', map: { file: 'm' }, ...m }, map, catalogue, enemyUnits, 'fx.json');

describe('productionFailures on fixtures', () => {
  it('passes a mission with neither field', () => {
    expect(run({})).toEqual([]);
    expect(run({ structures: [{ type: 'camp', at: [0, 0] }] })).toEqual([]);
  });
  it('passes a side-1 camp with a clean menu and a declared rally', () => {
    expect(run({ structures: [camp1], enemy: { production: { menu: ['sarim_rifles'], rally: 'rally_a' } } })).toEqual([]);
  });
  it('refuses a menu unit that is not an enemy unit, by name', () => {
    const out = run({ structures: [camp1], enemy: { production: { menu: ['inf_squad'] } } });
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('"inf_squad"');
    expect(out[0]).toContain('data/units/enemy/');
  });
  it('refuses a menu unit that costs intel', () => {
    const out = run({ structures: [camp1], enemy: { production: { menu: ['spy'] } } });
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('intel');
  });
  it('refuses a rally the map does not declare', () => {
    const out = run({ structures: [camp1], enemy: { production: { menu: ['sarim_rifles'], rally: 'nowhere' } } });
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('"nowhere"');
  });
  it('refuses a menu with no side-1 camp in structures, by name', () => {
    for (const structures of [undefined, [], [{ type: 'camp', at: [0, 0] }], [{ type: 'house', at: [0, 0] }]]) {
      const out = run({ ...(structures !== undefined ? { structures } : {}), enemy: { production: { menu: ['sarim_rifles'] } } });
      expect(out, JSON.stringify(structures)).toHaveLength(1);
      expect(out[0]).toContain('no side-1 production structure');
    }
  });
  it('counts a non-camp type given side 1 as a side-1 camp', () => {
    expect(run({ structures: [{ type: 'house', at: [0, 0], side: 1 }], enemy: { production: { menu: ['sarim_rifles'] } } })).toEqual([]);
  });
  it('refuses more than 4 production structures for one side, grid and structures alike', () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ type: 'camp', at: [i * 3, 0] }));
    const a = run({ structures: five });
    expect(a).toHaveLength(1);
    expect(a[0]).toContain('5 production structures for side 0');
    expect(run({ structures: five.slice(0, 4) })).toEqual([]);
    // Grid: three separate `c` blocks plus two structures make five for side 0.
    const grid = mapWith(['cc.cc.cc', 'cc.cc.cc']);
    const b = run({ structures: five.slice(0, 2) }, grid);
    expect(b).toHaveLength(1);
    expect(b[0]).toContain('5 production structures for side 0');
    expect(run({ structures: five.slice(0, 1) }, grid)).toEqual([]);
    // One connected block is one structure.
    expect(run({}, mapWith(['cccccc', 'cccccc']))).toEqual([]);
    // Side 1 counts its own bound.
    const six = Array.from({ length: 5 }, (_, i) => ({ type: 'camp', at: [i * 3, 0], side: 1 }));
    expect(run({ structures: six })[0]).toContain('side 1');
  });
  it('counts the production works a mission lists toward the side-0 bound (GH-277 forward camp)', () => {
    const cat2 = { types: { ...catalogue.types, fwd: { symbol: 'K', owner: 0, buildable: {}, production: {} } } };
    const runW = (m: Record<string, unknown>, map = mapWith()) =>
      productionRuleFailures({ id: 'fx_m', map: { file: 'm' }, ...m }, map, cat2, enemyUnits, 'fx.json');
    const camps = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'camp', at: [i * 3, 0] }));
    // 3 camps + 1 work = 4: at the bound
    expect(runW({ structures: camps(3), field_works: { fwd: 1 } })).toEqual([]);
    // RED FIXTURE production_works_over_the_cap: 4 camps + 1 listed work = 5
    const over = runW({ structures: camps(4), field_works: { fwd: 1 } });
    expect(over).toHaveLength(1);
    expect(over[0]).toContain('5 production structures for side 0 (1 of them production works in field_works)');
    // a work the mission lists twice counts twice
    expect(runW({ structures: camps(3), field_works: { fwd: 2 } })).toHaveLength(1);
    // a non-production work does not count
    expect(runW({ structures: camps(4), field_works: { house: 2 } })).toEqual([]);
    // a side with no camp has its player_start line: 1 + 4 works = 5
    const noCamp = { ...mapWith(), player_start: [1, 1] };
    expect(runW({ field_works: { fwd: 4 } }, noCamp)).toHaveLength(1);
    expect(runW({ field_works: { fwd: 3 } }, noCamp)).toEqual([]);
  });
  it('refuses enemy.production on any mission outside the S3 allow-list, naming D7 and R-F4-5', () => {
    const m = { id: 'fx_m', map: { file: 'm' }, structures: [camp1], enemy: { production: { menu: ['sarim_rifles'], rally: 'rally_a' } } };
    expect(productionRuleFailures(m, mapWith(), catalogue, enemyUnits, 'fx.json')).toEqual([]);
    const out = productionFailures(m, mapWith(), catalogue, enemyUnits, 'fx.json');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('D7');
    expect(out[0]).toContain('R-F4-5');
    expect(out[0]).toContain('ENEMY_CAMP_MISSIONS');
    expect(productionFailures({ id: 'fx_m', map: { file: 'm' } }, mapWith(), catalogue, enemyUnits, 'fx.json')).toEqual([]);
  });
  it('accepts enemy.production on an allow-listed S3 mission (GH-1387, the lead lifted D7 for these on 2 Dec 2026)', () => {
    // mutation: productionFailures ignores the allow-list -> the allow-listed fixture is refused as before
    const m = { id: 'tel_marum_3_clearance', map: { file: 'm' }, structures: [camp1], enemy: { production: { menu: ['sarim_rifles'], rally: 'rally_a' } } };
    expect(productionFailures(m, mapWith(), catalogue, enemyUnits, 'fx.json')).toEqual([]);
    // ... and every other rule still applies to it: an intel unit on the menu is refused by name
    const bad = productionFailures({ ...m, enemy: { production: { menu: ['spy'] } } }, mapWith(), catalogue, enemyUnits, 'fx.json');
    expect(bad).toHaveLength(1);
    expect(bad[0]).toContain('intel');
  });
  it('the allow-list is exactly the ruled S3 missions that ship a camp, and each carries enemy.production', () => {
    // literal oracle: the lead's ruling of 2 Dec 2026 names tel_marum_3, qarn_hadid_3 and umm_zeitoun_3; this PR lands the first
    expect([...ENEMY_CAMP_MISSIONS].sort()).toEqual(['tel_marum_3_clearance']);
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'missions');
    for (const id of ENEMY_CAMP_MISSIONS) {
      const m = JSON.parse(readFileSync(join(root, `${id}.json`), 'utf8')) as { enemy?: { production?: unknown } };
      expect(m.enemy?.production, `${id} is allow-listed but carries no enemy.production`).toBeDefined();
    }
  });
  it('pins the bound to the sim\'s', () => {
    expect(MAX_PRODUCTION_LINES).toBe(SIM_MAX);
  });
});

describe('every shipped mission passes the production cross-checks', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
  const maps = new Map<string, unknown>();
  for (const f of readdirSync(join(root, 'maps'))) {
    if (!f.endsWith('.json')) continue;
    const m = JSON.parse(readFileSync(join(root, 'maps', f), 'utf8'));
    maps.set(m.id, m);
  }
  const cat = JSON.parse(readFileSync(join(root, 'structures.json'), 'utf8'));
  const enemy = new Map<string, unknown>();
  for (const f of readdirSync(join(root, 'units', 'enemy'))) {
    if (!f.endsWith('.json')) continue;
    const u = JSON.parse(readFileSync(join(root, 'units', 'enemy', f), 'utf8'));
    enemy.set(u.id, u);
  }
  const files = readdirSync(join(root, 'missions')).filter((f) => f.endsWith('.json'));
  it('finds the missions, maps and enemy units (the loop below is not vacuous)', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(maps.size).toBeGreaterThan(5);
    expect(enemy.size).toBeGreaterThan(5);
  });
  for (const f of files) {
    it(f, () => {
      const m = JSON.parse(readFileSync(join(root, 'missions', f), 'utf8'));
      expect(productionFailures(m, maps.get(m.map.file), cat, enemy, f)).toEqual([]);
    });
  }
});

describe('the mission schema types structures[].side and enemy.production', () => {
  const schema = JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'schemas', 'mission.schema.json'), 'utf8'),
  );
  const Ctor = ((Ajv2020 as unknown as { default?: typeof Ajv2020 }).default ?? Ajv2020) as typeof Ajv2020;
  const validate = new Ctor({ allErrors: true, strict: false }).compile(schema);
  const errs = (m: Record<string, unknown>, prefix: string) => {
    validate({ id: 'm', ...m });
    return (validate.errors ?? []).filter((e) => e.instancePath.startsWith(prefix));
  };
  it('side accepts 0 and 1 and refuses 2', () => {
    expect(errs({ structures: [{ type: 'camp', at: [0, 0], side: 1 }] }, '/structures')).toEqual([]);
    expect(errs({ structures: [{ type: 'camp', at: [0, 0], side: 2 }] }, '/structures').length).toBeGreaterThan(0);
  });
  it('production needs a menu, bounds logistics_start and refuses `tag`', () => {
    const ok = { menu: ['sarim_rifles'], logistics_start: 894784, logistics_rate_per_min: 30, rally: 'r', group: 'g' };
    expect(errs({ enemy: { production: ok } }, '/enemy')).toEqual([]);
    expect(errs({ enemy: { production: {} } }, '/enemy').length).toBeGreaterThan(0);
    expect(errs({ enemy: { production: { menu: [] } } }, '/enemy').length).toBeGreaterThan(0);
    expect(errs({ enemy: { production: { ...ok, logistics_start: 894785 } } }, '/enemy').length).toBeGreaterThan(0);
    expect(errs({ enemy: { production: { ...ok, tag: 'x' } } }, '/enemy').length).toBeGreaterThan(0);
  });
});
