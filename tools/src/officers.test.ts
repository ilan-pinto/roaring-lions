// Field commanders, "Officers" on screen (GH-298; build plan GH-2796): the four officer types in data/units/kdf.
//
// They landed in plan slice S9b, hidden: no screen lists them while `OFFICERS_OPEN` is false, no versus room registers them and
// no shipped mission has an officer slot. `validate:data` runs the officer rules (tools/validate_officers.mjs) over them too.
//
// The literals below are the oracle: the lead's accepted numbers (G-NUM, docs/campaign/heroes/numbers.md, N-1 to
// N-12, and names.md), written here by hand, never read from the JSON they judge.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AjvModule from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
// @ts-expect-error -- a plain .mjs module with no type declarations
import { assaultOrderOwnerFailures, officerIdsOf, officerNamedFailures, officerSlotFailures, officerUnitFailures } from '../validate_officers.mjs';

type Rules = {
  officerUnitFailures: (u: unknown, file: string) => string[];
  officerNamedFailures: (doc: unknown, ids: ReadonlySet<string> | readonly string[], file: string) => string[];
  officerSlotFailures: (mission: unknown, map: unknown, structureSyms: ReadonlySet<string>, file: string) => string[];
  officerIdsOf: (docs: readonly unknown[]) => Set<string>;
  assaultOrderOwnerFailures: (files: readonly { file: string; doc: unknown }[]) => string[];
};
const rules = { officerUnitFailures, officerNamedFailures, officerSlotFailures, officerIdsOf, assaultOrderOwnerFailures } as Rules;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const KDF = join(ROOT, 'data', 'units', 'kdf');

const Ajv2020 = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
const ajv = new (Ajv2020 as unknown as new (o: object) => {
  addSchema: (s: object) => unknown;
  compile: (s: object) => ((d: unknown) => boolean) & { errors?: unknown };
})({ allErrors: true, strict: false });
ajv.addSchema(JSON.parse(readFileSync(join(ROOT, 'data', 'schemas', 'common.schema.json'), 'utf8')) as object);
const validate = ajv.compile(JSON.parse(readFileSync(join(ROOT, 'data', 'schemas', 'unit.schema.json'), 'utf8')) as object);

type Officer = Record<string, unknown> & {
  id: string;
  name: string;
  faction: string;
  officer: { branch: string };
  cost: { logistics: number };
  unlock: Record<string, unknown>;
  abilities: string[];
  orders: Record<string, Record<string, unknown>>;
  aura: { area?: Record<string, unknown>[]; hostile_area?: Record<string, unknown>[]; observer?: Record<string, unknown> };
  service?: { missions: number; patch: Record<string, number> }[];
};

const kdf = readdirSync(KDF).filter((f) => f.endsWith('.json')).sort().map((file) => ({ file, json: JSON.parse(readFileSync(join(KDF, file), 'utf8')) as Officer }));
const officers = kdf.filter((u) => u.json.officer !== undefined);
const byId = new Map(officers.map((s) => [s.json.id, s.json]));
const get = (id: string): Officer => {
  const o = byId.get(id);
  if (!o) throw new Error(`${id} is no officer in data/units/kdf`);
  return o;
};
const clone = (o: Officer): Officer => JSON.parse(JSON.stringify(o)) as Officer;

const IDS = ['officer_armour', 'officer_engineer', 'officer_fires', 'officer_infantry'] as const;
describe('the officer types (GH-298)', () => {
  it('ships exactly the four officers, each in a file named for its id and registered in units', () => {
    expect(officers.map((s) => s.json.id).sort()).toEqual([...IDS]);
    for (const { file, json } of officers) {
      expect(file).toBe(`${json.id}.json`);
      expect((units as Record<string, unknown>)[json.id], json.id).toEqual(json);
    }
  });

  it('the three foot teams are two men who can be wounded, as every other squad is (D2); the tank is not', () => {
    const wounds = { wound_chance: 0.6, bleed_s: 60, type: 'wounded_kdf' };
    for (const id of ['officer_infantry', 'officer_fires', 'officer_engineer']) expect(get(id).hull, id).toMatchObject({ figures: 2, wounds });
    expect(get('officer_armour').hull).not.toHaveProperty('wounds');
  });

  for (const { file, json } of officers) {
    describe(file, () => {
      it('validates against unit.schema.json', () => {
        expect(validate(json), JSON.stringify(validate.errors)).toBe(true);
      });
      it('passes every officer rule (tools/validate_officers.mjs)', () => {
        expect(rules.officerUnitFailures(json, file)).toEqual([]);
      });
    });
  }

  it('GH-298 S5: one type carries an assault order; a second is refused, naming both files', () => {
    expect(rules.assaultOrderOwnerFailures(officers.map((s) => ({ file: s.file, doc: s.json })))).toEqual([]);
    const maya = officers.find((s) => (s.json as { orders?: { assault_order?: unknown } }).orders?.assault_order !== undefined);
    expect(maya).toBeDefined();
    const twice = [...officers.map((s) => ({ file: s.file, doc: s.json })), { file: 'copy.json', doc: { ...(maya?.json as object), id: 'officer_copy' } }];
    const f = rules.assaultOrderOwnerFailures(twice);
    expect(f.length).toBe(1);
    expect(f[0]).toContain(maya?.file ?? '?');
    expect(f[0]).toContain('copy.json');
  });

  it('officerIdsOf reads the four, and nobody else, in the KDF roster', () => {
    expect([...rules.officerIdsOf(kdf.map((s) => s.json))].sort()).toEqual([...IDS]);
  });

  it('fits every officer on the cost curve inside the band, beside every staged special-units set (N-8)', () => {
    const special = join(ROOT, 'docs', 'campaign', 'special_units');
    const dirs = readdirSync(special).filter((d) => statSync(join(special, d)).isDirectory()).sort();
    const r = spawnSync(
      'python3',
      [
        'tools/validate_balance.py',
        '--units',
        'data/units',
        ...dirs.flatMap((d) => ['--also', `docs/campaign/special_units/${d}`]),
        '--report',
      ],
      { cwd: ROOT, encoding: 'utf8' },
    );
    const dev = new Map<string, number>();
    for (const m of r.stdout.matchAll(/^(\S+)\s+[\d.]+\s+\d+\s+\d+\s+([+-][\d.]+)%$/gm)) dev.set(m[1] as string, Number(m[2]) / 100);
    expect(dev.size, r.stdout + r.stderr).toBeGreaterThan(0);
    for (const id of IDS) {
      const d = dev.get(id);
      expect(d, `${id} is not on the fitted curve`).toBeDefined();
      expect(Math.abs(d as number), `${id} is ${((d as number) * 100).toFixed(1)}% off the curve`).toBeLessThanOrEqual(0.18);
    }
  });
});

describe('the cost curve does not bend for an officer (GH-298, S9b)', () => {
  // His `cost.logistics` was chosen to sit ON the curve and nobody pays it. Counted into the fit, the four moved every other
  // unit's reading and put two doctrine picks (kdf_airmobile, kdf_armour) outside their band.
  it('fits the curve on every priced unit but the officers, and still judges the officers', () => {
    const r = spawnSync('python3', ['tools/validate_balance.py', '--units', 'data/units'], { cwd: ROOT, encoding: 'utf8' });
    const all = (readdirSync(join(ROOT, 'data', 'units'), { recursive: true }) as string[])
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(ROOT, 'data', 'units', f), 'utf8')) as { faction: string; role: string })
      .filter((u) => u.faction !== 'civilian' && u.role !== 'wounded').length;
    expect(all).toBeGreaterThan(40);
    expect(/\(n=(\d+)\)/.exec(r.stdout)?.[1], r.stdout + r.stderr).toBe(String(all - 4));
    expect(r.stdout).toContain(`balance gate passed: ${all} units`);
  });
});

describe('the officers carry the accepted numbers (G-NUM and names.md, literal)', () => {
  it('names as ruled (names.md; N-11 replaced "Yoav" with Sagi)', () => {
    expect(Object.fromEntries(IDS.map((id) => [id, get(id).name]))).toEqual({
      officer_armour: 'Ronen Heled',
      officer_engineer: 'Dalia Charsit',
      officer_fires: 'Sagi Sharav',
      officer_infantry: 'Maya Pereg',
    });
  });

  it('branches, and cost.logistics that fits the hull to the curve and is never charged (N-8)', () => {
    expect(IDS.map((id) => [get(id).officer.branch, get(id).cost.logistics])).toEqual([
      ['armour', 906],
      ['engineer', 205],
      ['fires', 210],
      ['infantry', 200],
    ]);
  });

  it('earned gates and prices (N-3, N-4)', () => {
    expect(Object.fromEntries(IDS.map((id) => [id, get(id).unlock]))).toEqual({
      officer_armour: { roe_rating_min: 85, after_mission: 'tel_marum_1_recon', price: 2400 },
      officer_engineer: { stars_min: 30, price: 1800 },
      officer_fires: { stars_min: 20, price: 1500 },
      officer_infantry: { after_mission: 'beit_sahwan_4_subterranean', price: 1200 },
    });
  });

  it("Maya: Presence r5 x1.5 / x1.5, Rally r4 2 charges 30 s, Assault r6 20 s pin 0.85 x0.8 (N-5)", () => {
    const m = get('officer_infantry');
    expect(m.aura.area).toEqual([{ radius: 5, affects: 'foot', supp_recovery_mult: 1.5, rout_delay_mult: 1.5 }]);
    expect(m.orders).toEqual({
      rally: { charges: 2, cooldown_s: 30, radius: 4, self_signature_mult: 2.0, self_signature_s: 10 },
      assault_order: { charges: 1, radius: 6, duration_s: 20, pin_at: 0.85, supp_taken_mult: 0.8, after_s: 20, after_recovery_mult: 0.5 },
    });
  });

  it('Sagi: observed scatter x0.5, 60 s cooldown, one free call, no service step (N-6, N-10)', () => {
    const s = get('officer_fires');
    expect(s.aura).toEqual({ observer: { indirect_scatter_mult: 0.5 } });
    expect(s.orders).toEqual({ call_strike: { cooldown_s: 60, free_calls: 1, scatter_mult: 0.5 } });
    expect(s.service).toBeUndefined();
  });

  it("Ronen: mbt_lavi's hull and guns, aura r6 on vehicles with fire distribution and crew drill (N-2)", () => {
    const r = get('officer_armour');
    const lavi = units.mbt_lavi as unknown as Record<string, unknown>;
    expect(r.hull).toEqual(lavi.hull);
    expect(r.weapons).toEqual(lavi.weapons);
    expect(r.aura.area).toEqual([{ radius: 6, affects: 'vehicle', fire_distribution: true, supp_recovery_mult: 1.5 }]);
    expect(r.orders).toEqual({ smoke_and_bound: { radius: 6, spacing_tiles: 6, max_screens: 4 } });
  });

  it('Dalia: work x10/7 and build x4/3 as exact ratios, prove-the-route r3 x2.0, dig-in capped at cover 1 (N-1, N-7, N-12)', () => {
    const d = get('officer_engineer');
    expect(d.aura.area).toEqual([{ radius: 4, affects: 'foot', work_rate_mult: [10, 7], build_rate_mult: [4, 3] }]);
    expect(d.aura.hostile_area).toEqual([{ radius: 3, stance: 'ambush', signature_mult: 2.0 }]);
    expect(d.orders.dig_in).toEqual({ charges: 2, radius: 3, settle_s: 20, cover_step: 1, cover_cap: 1 });
  });

  it('the ratio is why the work rate stores 93622: the truncated integer division G-NUM N-12 wants, not 93623', () => {
    // ONE = 65536. A ratio [n, d] in Q16.16 is trunc(n * ONE / d), integer arithmetic (the sim's fx.div truncates).
    const q = (n: number, d: number): number => Math.trunc((n * 65536) / d);
    expect(q(10, 7)).toBe(93622);
    expect(q(4, 3)).toBe(87381);
    // The float the design first wrote, 1.43 (or 1/0.7 rounded), lands on 93623 or above: the one-tick miss N-12 names.
    expect(Math.round(65536 / 0.7)).toBe(93623);
  });

  it('service steps (§6): Maya radius +1 at 3 and rally +1 at 6, Ronen radius +1 at 3, Dalia radius +1 at 3 and dig-in +1 at 6', () => {
    expect(Object.fromEntries(IDS.map((id) => [id, get(id).service ?? null]))).toEqual({
      officer_armour: [{ missions: 3, patch: { 'aura.area[0].radius': 1 } }],
      officer_engineer: [
        { missions: 3, patch: { 'aura.area[0].radius': 1 } },
        { missions: 6, patch: { 'orders.dig_in.charges': 1 } },
      ],
      officer_fires: null,
      officer_infantry: [
        { missions: 3, patch: { 'aura.area[0].radius': 1 } },
        { missions: 6, patch: { 'orders.rally.charges': 1 } },
      ],
    });
  });
});

// Each rule, shown refusing an officer bent one way. Without these a rule that returned [] for everything would
// pass every "passes every officer rule" case above.
describe('the officer rules refuse what they must (tools/validate_officers.mjs)', () => {
  const maya = get('officer_infantry');

  it('rule 1: no price, or no earned field, is refused', () => {
    const noPrice = clone(maya);
    delete noPrice.unlock.price;
    expect(rules.officerUnitFailures(noPrice, 'x').join('\n')).toMatch(/rule 1/);
    const boughtOnly = clone(maya);
    boughtOnly.unlock = { price: 1200 };
    expect(rules.officerUnitFailures(boughtOnly, 'x').join('\n')).toMatch(/rule 1/);
  });

  it('rule 2: a Sarim officer is refused', () => {
    const sarim = clone(maya);
    sarim.faction = 'sarim';
    expect(rules.officerUnitFailures(sarim, 'x').join('\n')).toMatch(/rule 2/);
  });

  it('rule 3: an officer id named anywhere in a mission is refused; other units are not', () => {
    const mission = { starting_force: [{ unit: 'inf_squad', at: 'a' }], enemy: { waves: [{ units: [{ unit: 'officer_infantry' }] }] } };
    expect(rules.officerNamedFailures(mission, new Set(IDS), 'm.json')).toEqual([
      'm.json: names the officer "officer_infantry" at enemy.waves[0].units[0].unit -- an officer comes only through a mission\'s officer slot (rule 3)',
    ]);
    expect(rules.officerNamedFailures({ starting_force: [{ unit: 'inf_squad' }] }, new Set(IDS), 'm.json')).toEqual([]);
  });

  it('rule 4: a breach or a recon mission with an officer slot is refused; the other phases, and an empty slot, are not', () => {
    const slot = (phase: string, officer_slots?: number): string[] => rules.officerSlotFailures({ phase, officer_slots, starting_force: [{ at: [0, 0] }] }, { rows: ['.'] }, new Set(), 'm.json');
    for (const phase of ['breach', 'recon']) {
      expect(slot(phase, 1), phase).toEqual([`m.json: officer_slots 1 in a ${phase} mission -- a breach or a recon has no officer slot (rule 4)`]);
      expect([...slot(phase, 0), ...slot(phase)], phase).toEqual([]);
    }
    for (const phase of ['foothold', 'buildup', 'clearance', 'subterranean']) expect(slot(phase, 1), phase).toEqual([]);
  });

  it('rule 5: an `officer_at` that is no marker of the map, or on a mission with no slot, is refused', () => {
    const at = (officer_at: string, officer_slots?: number): string[] =>
      rules.officerSlotFailures({ phase: 'foothold', officer_slots, officer_at, map: { file: 'a_map' } }, { rows: ['.'], markers: { command_post: [0, 0] } }, new Set(), 'm.json');
    expect(at('command_post', 1)).toEqual([]);
    expect(at('comand_post', 1)).toEqual(['m.json: officer_at "comand_post" is not a marker on "a_map" (rule 5)']);
    expect(at('command_post')).toEqual(['m.json: officer_at with no officer slot (officer_slots is 0): nobody would start there (rule 5)']);
  });

  it('rule 5: he starts on ground a hull can stand on, whether a marker or the first placement says where', () => {
    const map = { rows: ['.1^bd~#.'], markers: Object.fromEntries([...'01234567'].map((x) => [`m${x}`, [Number(x), 0]])) };
    const shut = (mission: object): boolean => rules.officerSlotFailures({ phase: 'foothold', officer_slots: 1, ...mission }, map, new Set(['#']), 'm.json').join('\n').includes('ground a hull cannot stand on');
    const want = [false, false, true, true, true, true, true, false];
    expect(want.map((_, x) => shut({ officer_at: `m${x}` }))).toEqual(want);
    expect(want.map((_, x) => shut({ starting_force: [{ marker: `m${x}` }] }))).toEqual(want);
    expect(want.map((_, x) => shut({ starting_force: [{ at: [x + 0.5, 0.5] }] }))).toEqual(want);
    expect(shut({ officer_at: 'm0', structures: [{ at: [0, 0] }] })).toBe(true);
    expect(shut({ officer_at: 'm1', structures: [{ at: [0, 0] }] }), 'no size is 2 x 2, as the runtime raises it').toBe(true);
    expect(shut({ officer_at: 'm1', structures: [{ at: [0, 0], size: [1, 1] }] })).toBe(false);
    expect(rules.officerSlotFailures({ phase: 'foothold', officer_slots: 1 }, map, new Set(), 'm.json')).toEqual([
      'm.json: an officer slot with no officer_at and no starting force: he has nowhere to start (rule 5)',
    ]);
    expect(rules.officerSlotFailures({ phase: 'foothold', starting_force: [{ at: [2, 0] }] }, map, new Set(), 'm.json'), 'no slot, no rule').toEqual([]);
  });

  it('the mission schema takes 0 or 1 officer slots and no other number', () => {
    const props = (JSON.parse(readFileSync(join(ROOT, 'data', 'schemas', 'mission.schema.json'), 'utf8')) as { properties: Record<string, object> }).properties;
    const slots = ajv.compile(props.officer_slots);
    expect([0, 1, 2, -1, 0.5, '1'].map((n) => slots(n))).toEqual([true, true, false, false, false, false]);
  });

  it('an orders key outside abilities, and an order ability with no orders entry, are refused', () => {
    const extra = clone(maya);
    extra.abilities = extra.abilities.filter((a) => a !== 'rally');
    expect(rules.officerUnitFailures(extra, 'x').join('\n')).toMatch(/orders\.rally.*not in its abilities/);
    const missing = clone(maya);
    delete missing.orders.rally;
    expect(rules.officerUnitFailures(missing, 'x').join('\n')).toMatch(/`rally` in abilities with no `orders\.rally`/);
  });

  it('service that does not strictly increase, or patches a path the unit lacks, is refused', () => {
    const flat = clone(maya);
    (flat.service ?? [])[1] = { missions: 3, patch: { 'orders.rally.charges': 1 } };
    expect(rules.officerUnitFailures(flat, 'x').join('\n')).toMatch(/does not exceed/);
    const stray = clone(maya);
    (stray.service ?? [])[1] = { missions: 6, patch: { 'orders.dig_in.charges': 1 } };
    expect(rules.officerUnitFailures(stray, 'x').join('\n')).toMatch(/orders\.dig_in\.charges/);
  });

  it('a ratio outside 1.0-1.5 is refused', () => {
    const d = clone(get('officer_engineer'));
    (d.aura.area ?? [])[0] = { ...(d.aura.area ?? [])[0], work_rate_mult: [2, 1] };
    expect(rules.officerUnitFailures(d, 'x').join('\n')).toMatch(/outside 1\.0-1\.5/);
  });

  it('a non-officer may carry no orders, service, officer aura field or officer ability, and keeps its aura area', () => {
    const medic = JSON.parse(JSON.stringify(units.inf_medic_squad)) as Record<string, unknown> & { aura: { area: Record<string, unknown>[] }; abilities: string[] };
    expect(rules.officerUnitFailures(medic, 'x')).toEqual([]); // a shipped aura unit passes as it is
    const bent = JSON.parse(JSON.stringify(medic)) as typeof medic;
    bent.orders = { rally: {} };
    bent.abilities = [...bent.abilities, 'dig_in'];
    (bent.aura.area[0] as Record<string, unknown>).supp_recovery_mult = 1.5;
    const out = rules.officerUnitFailures(bent, 'x').join('\n');
    expect(out).toMatch(/carries `orders` but no `officer` block/);
    expect(out).toMatch(/lists the officer order `dig_in`/);
    expect(out).toMatch(/aura\.area\[0\]\.supp_recovery_mult is an officer field/);
    const observerOnly = JSON.parse(JSON.stringify(medic)) as Record<string, unknown>;
    observerOnly.aura = { observer: { indirect_scatter_mult: 0.5 } };
    expect(rules.officerUnitFailures(observerOnly, 'x').join('\n')).toMatch(/no `area`/);
  });
});
