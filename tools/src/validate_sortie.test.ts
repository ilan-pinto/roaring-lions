// GH-57 S1: the fixed-wing and sortie rules `validate:data` holds a unit file to (`tools/validate_sortie.mjs`), and the unit schema's
// new fields (`mobility.flight`, `sortie`, a weapon's `magazine`). The jet below is the draft in `docs/design/f35-strike.md` section 2.3:
// no shipped unit declares any of this yet, so these fixtures are the only content the rules see, and each rule has a file that breaks it.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AjvModule from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { sortieFailures, stagedSortieFailures } from '../validate_sortie.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f: string): object => JSON.parse(readFileSync(join(ROOT, 'data', 'schemas', f), 'utf8')) as object;
const Ajv2020 = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
const ajv = new (Ajv2020 as unknown as new (o: object) => {
  addSchema: (s: object) => unknown;
  compile: (s: object) => (d: unknown) => boolean;
})({ allErrors: true, strict: false });
ajv.addSchema(read('common.schema.json'));
const validateUnit = ajv.compile(read('unit.schema.json'));

type Json = Record<string, unknown>;
/** The design's draft F-35I (id `jet_adir`), minus the upgrade tracks and the unlock, which the schema does not need here. */
const jet = (): Json => ({
  id: 'jet_adir', name: 'F-35I Adir', faction: 'kdf', role: 'gunship', voice: 'air',
  cost: { logistics: 440, build_time_s: 55, population: 3 },
  hull: { hp: 600, armor: { front: 24, side: 18, rear: 14 }, crew: 1, suppression_resistance: 0.8 },
  mobility: { speed_tiles_s: 5.5, turn_rate_deg_s: 90, domain: 'air', flight: 'fixed_wing' },
  sensors: { optics: 1.8, sight_tiles: 16, thermal: true, signature: 0.22, firing_signature_mult: 6 },
  weapons: [{ id: 'gbu_stick', type: 'he', range_tiles: 8, effective_range_tiles: 7, accuracy: 0.9, penetration: 250, damage: 450, splash_tiles: 1.6,
    rof_per_min: 60, magazine: 2, suppression: 120, can_target: ['ground', 'structure'], collateral_risk: 0.75 }],
  sortie: { rearm_s: 40, egress_tiles: 10 },
});
const withMobility = (patch: Json): Json => ({ ...jet(), mobility: { ...(jet().mobility as Json), ...patch } });
const withoutKey = (o: Json, k: string): Json => {
  const rest = { ...o };
  delete rest[k];
  return rest;
};

describe('the unit schema accepts the draft F-35I and holds its new fields to their shapes (GH-57 S1)', () => {
  it('accepts the draft jet: flight, sortie and a weapon magazine', () => {
    expect(validateUnit(jet())).toBe(true);
  });
  it('accepts a unit with none of them (every shipped unit)', () => {
    const plain = withoutKey(withoutKey(jet(), 'sortie'), 'weapons');
    expect(validateUnit({ ...plain, mobility: { speed_tiles_s: 3, domain: 'air' }, weapons: [] })).toBe(true);
  });
  it('refuses a flight that is neither rotary nor fixed_wing', () => {
    expect(validateUnit(withMobility({ flight: 'vtol' }))).toBe(false);
    expect(validateUnit(withMobility({ flight: 'rotary' }))).toBe(true);
  });
  it('refuses a sortie with no rearm time, a zero or runaway one, a negative egress, an unknown key, or a non-object', () => {
    expect(validateUnit({ ...jet(), sortie: { egress_tiles: 10 } })).toBe(false);
    expect(validateUnit({ ...jet(), sortie: { rearm_s: 0 } })).toBe(false);
    expect(validateUnit({ ...jet(), sortie: { rearm_s: 601 } })).toBe(false);
    expect(validateUnit({ ...jet(), sortie: { rearm_s: 40, egress_tiles: -1 } })).toBe(false);
    expect(validateUnit({ ...jet(), sortie: { rearm_s: 40, rearm: true } })).toBe(false);
    expect(validateUnit({ ...jet(), sortie: 40 })).toBe(false);
    expect(validateUnit({ ...jet(), sortie: { rearm_s: 40 } })).toBe(true);
  });
  it('holds hold_last and a unit effect\'s restock_s to their shapes (GH-3282)', () => {
    const held = (hold_last: unknown): Json => ({ ...jet(), weapons: [{ ...(jet().weapons as Json[])[0], hold_last }] });
    expect(validateUnit(held(2))).toBe(true);
    expect(validateUnit(held(0))).toBe(false);
    expect(validateUnit(held(1.5))).toBe(false);
    expect(validateUnit(held('2'))).toBe(false);
    const carrier = (restock_s: unknown): Json => ({ ...jet(), aura: { area: [{ radius: 2, affects: 'foot', stationary: true, restock_s }] } });
    expect(validateUnit(carrier(15))).toBe(true);
    expect(validateUnit(carrier(0.05))).toBe(true);
    expect(validateUnit(carrier(600))).toBe(true);
    expect(validateUnit(carrier(0))).toBe(false);
    expect(validateUnit(carrier(601))).toBe(false);
    expect(validateUnit(carrier('15'))).toBe(false);
  });
  it('refuses a weapon magazine that is zero or not a whole number', () => {
    const w = (magazine: number): Json => ({ ...jet(), weapons: [{ ...(jet().weapons as Json[])[0], magazine }] });
    expect(validateUnit(w(0))).toBe(false);
    expect(validateUnit(w(1.5))).toBe(false);
    expect(validateUnit(w(1))).toBe(true);
    expect(validateUnit(w(10000))).toBe(true);
    expect(validateUnit(w(10001))).toBe(false);
  });
});

describe('sortieFailures: each rule has a file that breaks it, and the draft jet breaks none', () => {
  it('the draft F-35I passes', () => {
    expect(sortieFailures(jet(), 'jet.json')).toEqual([]);
  });
  it('R8: a magazine on a beam, on a kamikaze, or beside a reload_s (GH-3016)', () => {
    const w = (jet().weapons as Json[])[0];
    // A helicopter: a wing without a sortie breaks R9.
    const plain = { ...withoutKey(jet(), 'sortie'), mobility: { speed_tiles_s: 3, domain: 'air' } };
    expect(sortieFailures({ ...plain, weapons: [{ ...w, type: 'directed_energy' }] }, 'u.json')).toEqual([expect.stringMatching(/weapons\[0\] "gbu_stick" .*a beam fires no rounds/)]);
    expect(sortieFailures({ ...plain, abilities: ['kamikaze'] }, 'u.json')).toEqual([expect.stringMatching(/on a kamikaze/)]);
    expect(sortieFailures({ ...plain, weapons: [{ ...w, reload_s: 5 }] }, 'u.json')).toEqual([expect.stringMatching(/"reload_s" -- nothing reloads/)]);
    const gun = withoutKey(w, 'magazine');
    expect(sortieFailures({ ...plain, weapons: [gun, w] }, 'u.json')).toEqual([]);
    expect(sortieFailures({ ...plain, weapons: [gun, gun, w] }, 'u.json')).toEqual([expect.stringMatching(/weapons\[2\] .*first two weapons fire/)]);
    // The fields the rule reads are fine without a magazine.
    expect(sortieFailures({ ...plain, abilities: ['kamikaze'], weapons: [withoutKey({ ...w, reload_s: 5 }, 'magazine')] }, 'u.json')).toEqual([]);
  });
  it('R9: hold_last with no magazine, or outside it (GH-3282)', () => {
    const w = (jet().weapons as Json[])[0]; // a magazine of 2
    // A helicopter, as in R8: on the joined tree a wing without a sortie breaks GH-3261's rule.
    const plain = { ...withoutKey(jet(), 'sortie'), mobility: { speed_tiles_s: 3, domain: 'air' } };
    const held = (hold_last: number, weapon: Json = w): string[] => sortieFailures({ ...plain, weapons: [{ ...weapon, hold_last }] }, 'u.json');
    expect(held(1)).toEqual([]);
    expect(held(2)).toEqual([]);
    expect(held(3)).toEqual([expect.stringMatching(/weapons\[0\] "gbu_stick" declares "hold_last" 3 outside 1-2, its magazine/)]);
    expect(held(0)).toEqual([expect.stringMatching(/"hold_last" 0 outside 1-2/)]);
    expect(held(1.5)).toEqual([expect.stringMatching(/"hold_last" 1.5 outside 1-2/)]);
    expect(held(1, withoutKey(w, 'magazine'))).toEqual([expect.stringMatching(/"hold_last" 1 and no "magazine"/)]);
    // It is a one-weapon unit's: beside a second weapon the loader refuses it, whichever of the two declares it.
    const second = { ...w, id: 'second' };
    expect(sortieFailures({ ...plain, weapons: [{ ...w, hold_last: 1 }, second] }, 'u.json')).toEqual([expect.stringMatching(/weapons\[0\] "gbu_stick" declares "hold_last" 1 and the unit has 2 weapons/)]);
    expect(sortieFailures({ ...plain, weapons: [second, { ...w, hold_last: 1 }] }, 'u.json')).toEqual([expect.stringMatching(/weapons\[1\] "gbu_stick" declares "hold_last" 1 and the unit has 2 weapons/)]);
    expect(sortieFailures({ ...plain, weapons: [w, second] }, 'u.json')).toEqual([]);
  });
  it('R10: a restock_s effect on a unit that is not stationary (GH-3282)', () => {
    // A helicopter, as in R8: on the joined tree a wing without a sortie breaks GH-3261's rule.
    const plain = { ...withoutKey(jet(), 'sortie'), mobility: { speed_tiles_s: 3, domain: 'air' } };
    const carrier = (...area: Json[]): string[] => sortieFailures({ ...plain, aura: { area } }, 'u.json');
    expect(carrier({ radius: 2, affects: 'foot', stationary: true, restock_s: 15 })).toEqual([]);
    expect(carrier({ radius: 2, affects: 'foot', heal_per_s: 0.01 })).toEqual([]); // no restock: nothing to hold it to
    expect(carrier({ radius: 2, affects: 'foot', restock_s: 15 })).toEqual([expect.stringMatching(/aura.area\[0\] declares "restock_s" and is not "stationary": true/)]);
    expect(carrier({ radius: 2, affects: 'foot', stationary: true, restock_s: 15 }, { radius: 1, affects: 'passengers', stationary: false, restock_s: 15 })).toEqual([
      expect.stringMatching(/aura.area\[1\] declares "restock_s"/),
    ]);
  });
  it('R1: fixed_wing on a ground unit', () => {
    const f = sortieFailures(withMobility({ domain: 'ground' }), 'jet.json');
    expect(f.some((m) => /not "mobility.domain": "air"/.test(m) && /fixed_wing/.test(m))).toBe(true);
  });
  it('R2: fixed_wing with no authored turn rate, or a zero one', () => {
    const noRate = { ...jet(), mobility: { speed_tiles_s: 5.5, domain: 'air', flight: 'fixed_wing' } };
    expect(sortieFailures(noRate, 'jet.json').some((m) => /turn_rate_deg_s/.test(m))).toBe(true);
    expect(sortieFailures(withMobility({ turn_rate_deg_s: 0 }), 'jet.json').some((m) => /turn_rate_deg_s/.test(m))).toBe(true);
  });
  it('R2b: a turning circle over 12 tiles, or under four ticks of flight', () => {
    const circle = (patch: Json): boolean => sortieFailures(withMobility(patch), 'jet.json').some((m) => /turning circle/.test(m));
    expect([27, 280].map((r) => circle({ turn_rate_deg_s: r }))).toEqual([false, false]);
    expect([26, 288].map((r) => circle({ turn_rate_deg_s: r }))).toEqual([true, true]);
  });
  it('R4c: a job done standing still, or anything of a man on foot, on a wing', () => {
    const bad = (patch: Json): boolean => sortieFailures({ ...jet(), ...patch }, 'jet.json').some((m) => /standing still|not on foot|dive steers/.test(m));
    expect(bad({ abilities: ['smoke', 'mark_target'] })).toBe(false);
    for (const a of ['garrison', 'repair', 'demolish', 'rescue', 'resupply', 'kamikaze']) expect(bad({ abilities: [a] }), a).toBe(true);
    expect(bad({ hull: { ...(jet().hull as Json), can_embark: true } })).toBe(true);
    expect(bad({ hull: { ...(jet().hull as Json), wounds: {} } })).toBe(true);
    expect(bad({ rescue: {} })).toBe(true);
    expect(bad({ swarm: {} })).toBe(true);
    expect(bad({ role: 'infantry' })).toBe(true);
  });
  it('R3: a fixed-wing weapon that can target air, wherever it sits in the list', () => {
    const w = (jet().weapons as Json[])[0];
    const f = sortieFailures({ ...jet(), weapons: [w, { ...w, id: 'aam', can_target: ['air'] }] }, 'jet.json');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/weapons\[1\] "aam" can target "air"/);
  });
  it('R4: fixed_wing with seats, or that halts to fire', () => {
    expect(sortieFailures({ ...jet(), hull: { ...(jet().hull as Json), transport_slots: 4 }, sortie: undefined }, 'jet.json').some((m) => /transport_slots/.test(m))).toBe(true);
    expect(sortieFailures(withMobility({ halts_to_fire: true }), 'jet.json').some((m) => /halts_to_fire/.test(m))).toBe(true);
  });
  it('R9: fixed_wing with no sortie: it would hang in the air where its orders end (GH-3261)', () => {
    expect(sortieFailures(withoutKey(jet(), 'sortie'), 'jet.json')).toEqual([expect.stringMatching(/fixed_wing and has no "sortie" block/)]);
    // A helicopter hovers, so it may do without.
    expect(sortieFailures({ ...withoutKey(jet(), 'sortie'), mobility: { speed_tiles_s: 3, domain: 'air' } }, 'heli.json')).toEqual([]);
  });
  it('R5: a sortie on a ground unit', () => {
    const ground = { ...jet(), mobility: { speed_tiles_s: 1, domain: 'ground' } };
    expect(sortieFailures(ground, 'jet.json').some((m) => /"sortie" block and is not .*air/.test(m))).toBe(true);
  });
  it('R6: a sortie with no weapon that has a magazine', () => {
    const w = withoutKey((jet().weapons as Json[])[0], 'magazine');
    expect(sortieFailures({ ...jet(), weapons: [w] }, 'jet.json').some((m) => /nothing to rearm/.test(m))).toBe(true);
    expect(sortieFailures({ ...jet(), weapons: [] }, 'jet.json').some((m) => /nothing to rearm/.test(m))).toBe(true);
  });
  it('R7: a sortie on a carrier, a kamikaze or a swarm', () => {
    const rotary = { ...jet(), mobility: { speed_tiles_s: 3, domain: 'air' } };
    expect(sortieFailures({ ...rotary, hull: { ...(jet().hull as Json), transport_slots: 6 } }, 'heli.json').some((m) => /seat path/.test(m))).toBe(true);
    expect(sortieFailures({ ...rotary, abilities: ['kamikaze'] }, 'drone.json').some((m) => /never comes home/.test(m))).toBe(true);
    expect(sortieFailures({ ...rotary, swarm: { count: 12, member_hp: 5, spread_tiles: 2, hit_mult: 0.1 } }, 'swarm.json').some((m) => /never comes home/.test(m))).toBe(true);
  });
  it('a rotary unit with no sortie is not touched, and a rotary one WITH a sortie is allowed (a helicopter can fly sorties)', () => {
    const rotary = { ...jet(), mobility: { speed_tiles_s: 3, turn_rate_deg_s: 100, domain: 'air' } };
    expect(sortieFailures(withoutKey(rotary, 'sortie'), 'heli.json')).toEqual([]);
    expect(sortieFailures(rotary, 'heli.json')).toEqual([]);
    expect(sortieFailures(null, 'x.json')).toEqual([]);
  });
  it('every shipped unit passes, and none declares the new fields yet (this test goes red when the first one lands: add its rows then)', () => {
    let seen = 0;
    for (const dir of ['data/units/kdf', 'data/units/enemy', 'data/units']) {
      for (const f of readdirSync(join(ROOT, dir)).filter((x) => x.endsWith('.json'))) {
        const u = JSON.parse(readFileSync(join(ROOT, dir, f), 'utf8')) as Json;
        seen++;
        expect(sortieFailures(u, f), f).toEqual([]);
        expect((u.mobility as Json | undefined)?.flight, `${f} flight`).toBeUndefined();
        expect(u.sortie, `${f} sortie`).toBeUndefined();
      }
    }
    expect(seen).toBeGreaterThan(40);
  });
});

// GH-3262: a staged unit is not under data/units, so `validate:data` walks the staged directories with the same rules.
describe('the staged unit files get the sortie rules too (GH-3262)', () => {
  const STAGED = join(ROOT, 'docs', 'campaign', 'special_units');
  const JET = join('docs', 'campaign', 'special_units', 'gh57', 'jet_adir.json');
  const staged = (): Json => JSON.parse(readFileSync(join(ROOT, JET), 'utf8')) as Json;

  it('the walk reads the staged F-35I and every staged file passes', () => {
    const r = stagedSortieFailures(STAGED, ROOT);
    expect(r.files).toContain(JET);
    expect(r.failures).toEqual([]);
  });

  it('the staged F-35I is a valid unit file that declares flight and a sortie', () => {
    expect(validateUnit(staged())).toBe(true);
    expect((staged().mobility as Json).flight).toBe('fixed_wing');
    expect(staged().sortie).toEqual({ rearm_s: 40, egress_tiles: 10 });
  });

  it('a broken copy with a second weapon that can hit aircraft is refused, by the walk', () => {
    const u = staged();
    const [bomb] = u.weapons as Json[];
    const broken = { ...u, weapons: [bomb, { ...bomb, id: 'aam', can_target: ['air'] }] };
    // The schema allows two weapons: only the sortie rules can refuse it.
    expect(validateUnit(broken)).toBe(true);
    const root = mkdtempSync(join(tmpdir(), 'rl-staged-'));
    try {
      mkdirSync(join(root, 'set'));
      writeFileSync(join(root, 'set', 'jet_adir.json'), JSON.stringify(broken));
      expect(stagedSortieFailures(root, root).failures).toEqual([expect.stringMatching(/weapons\[1\] "aam" can target "air"/)]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('validate_data.mjs checks the staged directory against the schema and runs the walk', () => {
    const src = readFileSync(join(ROOT, 'tools', 'validate_data.mjs'), 'utf8');
    expect(src).toContain("const STAGED_UNITS = join(ROOT, 'docs/campaign/special_units');");
    expect(src).toContain("validateDir(STAGED_UNITS, validators.unit, 'unit.schema')");
    expect(src).toContain('failures.push(...stagedSortieFailures(STAGED_UNITS, ROOT).failures);');
  });
});
