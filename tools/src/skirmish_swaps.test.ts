// GH-3349: data/computer/swaps.json, its schema, and the rules tools/validate_skirmish_swaps.mjs holds over it. Every fixture
// is the shipped file deep-copied with ONE thing changed, and every expected id is a literal.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import AjvModule from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { skirmishSwaps, swapBaseOf } from '@lions/data';
import { isStoreSpecial, skirmishSwapFailures } from '../validate_skirmish_swaps.mjs';
import { VERSUS_KDF } from '../../packages/app/src/net/versus-force';
import { STORE_SPECIAL_IDS } from '../../packages/app/src/net/offline-specials';

const ROOT = join(__dirname, '..', '..');
const FILE = 'data/computer/swaps.json';
type Pair = { special: string; base: string };
const shipped = JSON.parse(readFileSync(join(ROOT, FILE), 'utf8')) as { pairs: Pair[] };
const clone = (): { pairs: Pair[] } => JSON.parse(JSON.stringify(shipped)) as { pairs: Pair[] };

const unitsById = new Map<string, { id: string; faction: string; unlock?: Record<string, unknown> }>();
for (const e of readdirSync(join(ROOT, 'data', 'units'), { withFileTypes: true, recursive: true })) {
  if (!e.isFile() || !e.name.endsWith('.json')) continue;
  const u = JSON.parse(readFileSync(join(e.parentPath, e.name), 'utf8')) as { id: string; faction: string };
  unitsById.set(u.id, u);
}

const Ajv = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
const ajv = new (Ajv as unknown as new (o: object) => { compile(s: object): ((d: unknown) => boolean) & { errors?: unknown[] | null } })({ allErrors: true, strict: false });
const validate = ajv.compile(JSON.parse(readFileSync(join(ROOT, 'data/schemas/skirmish_swaps.schema.json'), 'utf8')) as object);
const PLACED_KDF = VERSUS_KDF.map(([id]) => id);
const failures = (doc: unknown, placed: string[] | null = PLACED_KDF): string[] => skirmishSwapFailures({ file: FILE, doc }, unitsById, placed);

describe('the shipped swaps', () => {
  it('pass the schema and every cross-file rule', () => {
    expect(validate(shipped), JSON.stringify(validate.errors)).toBe(true);
    expect(failures(shipped)).toEqual([]);
  });

  it('are the eight pairs of the design, and the catalogue @lions/data exports', () => {
    expect(skirmishSwaps).toEqual(shipped);
    expect(shipped.pairs.map((p) => `${p.special}>${p.base}`)).toEqual([
      'mbt_lavi_camo>mbt_lavi', 'heli_peten_gunship>heli_peten', 'inf_grenadier>inf_squad', 'at_nlos_team>at_team',
      'spg_long_range>mortar_team', 'recon_zikit>jeep_shoded', 'ugv_recon_dog>recon_drone', 'demo_tzav>dozer_d9',
    ]);
    expect(swapBaseOf('spg_long_range')).toBe('mortar_team');
    expect(swapBaseOf('mbt_lavi')).toBeUndefined();
  });

  it('leave the cluster howitzer and the three medical units with no partner: they stay on the camp menu only', () => {
    const paired = new Set(shipped.pairs.map((p) => p.special));
    // The twelve Store specials less the eight with a row, as literals.
    expect(STORE_SPECIAL_IDS.filter((id) => !paired.has(id)).sort()).toEqual(['air_medevac_heli', 'inf_medic_squad', 'spg_cluster', 'veh_ambulance']);
    for (const id of ['air_medevac_heli', 'inf_medic_squad', 'spg_cluster', 'veh_ambulance']) expect(swapBaseOf(id), id).toBeUndefined();
    expect(STORE_SPECIAL_IDS.length).toBe(12);
  });
});

describe('the Store-special test of the sweep', () => {
  it('agrees with the app on every shipped unit', () => {
    const special = [...unitsById.values()].filter((u) => u.faction === 'kdf' && isStoreSpecial(u)).map((u) => u.id).sort();
    expect(special).toEqual([...STORE_SPECIAL_IDS].sort());
  });
});

describe('the cross-file rules refuse', () => {
  const one = (edit: (d: { pairs: Pair[] }) => void): string[] => {
    const d = clone();
    edit(d);
    return failures(d);
  };

  it('a special that is not a unit, not KDF, or not a Store special', () => {
    expect(one((d) => { d.pairs[0].special = 'no_such_unit'; })).toEqual([`${FILE}: special "no_such_unit" is not a unit id in data/units`]);
    expect(one((d) => { d.pairs[0].special = 'atgm_cell'; })).toEqual([`${FILE}: special "atgm_cell" is a sarim unit -- every Store special is KDF`]);
    // An earned unit with a price beside its gate is not a Store special.
    expect(one((d) => { d.pairs[0].special = 'ifv_namer'; })).toEqual([`${FILE}: special "ifv_namer" is not a Store special -- its only gate must be a price`]);
  });

  it('a base that is not a unit, is a Store special, or has no placement in the KDF force', () => {
    expect(one((d) => { d.pairs[0].base = 'no_such_unit'; })).toEqual([`${FILE}: base "no_such_unit" is not a unit id in data/units`]);
    expect(one((d) => { d.pairs[0].base = 'spg_cluster'; })).toEqual([`${FILE}: base "spg_cluster" is a Store special itself -- a base is a standard unit`]);
    expect(one((d) => { d.pairs[0].base = 'yahalom_squad'; })).toEqual([`${FILE}: base "yahalom_squad" is not in the KDF placed force (VERSUS_KDF) -- there is no slot for "mbt_lavi_camo" to stand in`]);
  });

  it('a unit named twice', () => {
    expect(one((d) => { d.pairs[1].special = 'mbt_lavi_camo'; })).toEqual([`${FILE}: "mbt_lavi_camo" is the special of two rows -- one special takes one place`]);
    expect(one((d) => { d.pairs[1].base = 'mbt_lavi'; })).toEqual([`${FILE}: "mbt_lavi" is the base of two rows -- one base gives up one place`]);
  });

  it('a document with no pairs, and a sweep handed no force', () => {
    expect(failures({})).toEqual([`${FILE}: no "pairs" array`]);
    expect(failures(shipped, null)).toEqual([`${FILE}: no placed force (VERSUS_KDF) was given -- nothing to check a base against`]);
  });

  it('by schema: an extra key, an empty table, a table of 17', () => {
    expect(validate({ pairs: [{ special: 'a', base: 'b', count: 2 }] })).toBe(false);
    expect(validate({ pairs: [] })).toBe(false);
    expect(validate({ pairs: Array.from({ length: 17 }, (_, i) => ({ special: `s${i}`, base: `b${i}` })) })).toBe(false);
    expect(validate({ pairs: [{ special: 'a', base: 'b' }], note: 'x' })).toBe(false);
  });
});
