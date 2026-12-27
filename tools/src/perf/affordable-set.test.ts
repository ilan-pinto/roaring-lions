import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MissionJson, UnlockGate } from '@lions/sim';
import { affordableSet, type AffordableInput, type UnitRow } from './affordable-set';

const REPO = join(__dirname, '..', '..', '..');

const unit = (id: string, logistics: number, buildS = 10, role = 'infantry'): UnitRow => ({
  id,
  faction: 'kdf',
  role,
  cost: { logistics, build_time_s: buildS },
});

const mission = (resources: Record<string, unknown>, rest: Record<string, unknown> = {}): MissionJson =>
  ({ id: 'm', resources, ...rest }) as unknown as MissionJson;

const open = (): UnlockGate | undefined => undefined;

/** `weights` names each unit's picture MiB; a unit not named weighs nothing. */
const run = (over: Partial<AffordableInput> & Pick<AffordableInput, 'units'>, weights: Record<string, number>) =>
  affordableSet({
    mission: mission({ logistics_start: 100, logistics_rate_per_min: 60 }),
    gateOf: open,
    mib: (id) => weights[id] ?? 0,
    horizonS: 120,
    ...over,
  });

const ids = (r: ReturnType<typeof affordableSet>): string[] => r.orders.map((o) => o.id);

describe('GH-3223 affordableSet: money arrives over time and a unit takes time to build', () => {
  const units = [unit('a', 100), unit('b', 100), unit('c', 200)];
  const weights = { a: 10, b: 11, c: 25 };

  it('takes the heaviest set the mission can pay for and field by the horizon', () => {
    // 100 to start and 1 a second: 200 is paid at 100 s and rolls out at 110 s.
    const r = run({ units }, weights);
    expect(ids(r)).toEqual(['c']);
    expect(r.budget).toBe(220);
    expect(r.spent).toBe(200);
    expect(r.finishS).toBe(110);
    expect(r.ordersMiB).toBe(25);
  });

  it('leaves out a unit the purse reaches but the camp cannot finish in time', () => {
    // At 105 s the purse has 205, enough for c by money alone, but c would roll out at 110 s.
    const r = run({ units, horizonS: 105 }, weights);
    expect(ids(r)).toEqual(['b']);
  });

  it('spends only the start purse where a mission pays no income', () => {
    const m = mission({ logistics_start: 100 });
    expect(ids(run({ units, mission: m, horizonS: 9999 }, weights))).toEqual(['b']);
  });

  it('adds what every income zone pays to the base rate', () => {
    const m = mission({
      logistics_start: 0,
      logistics_rate_per_min: 30,
      income_zones: [{ zone: 'x', rate_per_min: 20 }, { zone: 'y', rate_per_min: 10 }],
    });
    // 1 a second in all: c is paid at 200 s.
    expect(run({ units, mission: m, horizonS: 210 }, weights).budget).toBe(210);
    expect(ids(run({ units, mission: m, horizonS: 210 }, weights))).toEqual(['c']);
  });
});

describe('GH-3223 affordableSet: one camp builds one unit at a time', () => {
  const units = [unit('a', 1), unit('b', 1), unit('c', 1)];
  const weights = { a: 1, b: 1, c: 1 };
  const rich = mission({ logistics_start: 1000, logistics_rate_per_min: 60 });

  it('fits two 10 s builds into 25 s on one line, and three with unlimited lines', () => {
    expect(run({ units, mission: rich, horizonS: 25 }, weights).orders).toHaveLength(2);
    expect(run({ units, mission: rich, horizonS: 25, lines: 'unlimited' }, weights).orders).toHaveLength(3);
  });

  // Ids and listing order both put the wrong one first.
  it.each(['one', 'unlimited'] as const)('queues in the order that finishes, lines: %s', (lines) => {
    // Nothing to start, 1 a second. `z` (cost 10, 50 s) then `a` (cost 40, 5 s) fits 70 s; `a` first puts `z` at 100 s.
    const r = run(
      {
        units: [unit('a', 40, 5), unit('z', 10, 50)],
        mission: mission({ logistics_start: 0, logistics_rate_per_min: 60 }),
        horizonS: 70,
        lines,
      },
      { a: 5, z: 5 }
    );
    expect(ids(r)).toEqual(['z', 'a']);
    expect(r.finishS).toBe(lines === 'one' ? 65 : 60);
  });
});

describe('GH-3223 affordableSet: what the mission loads anyway is not counted again', () => {
  it('orders neither a loaned placement nor a reinforcement by trigger', () => {
    const m = mission(
      { logistics_start: 1000, logistics_rate_per_min: 60 },
      {
        starting_force: [{ unit: 'lent', count: 1 }],
        triggers: [{ on: { kind: 'time' }, do: { kind: 'reinforce', units: [{ unit: 'late', count: 1 }] } }],
      }
    );
    const r = run(
      {
        units: [unit('lent', 100), unit('late', 100), unit('other', 100)],
        mission: m,
        // `lent` is closed to a fresh account, which is what makes it a loan.
        gateOf: (id, bought) => (id === 'lent' ? { price: 1, bought: bought.has(id) } : undefined),
      },
      { lent: 50, late: 50, other: 1 }
    );
    expect(ids(r)).toEqual(['other']);
    expect(r.netMiB).toBe(1);
  });

  it('counts the casualty type a fielded unit brings with it as loaded', () => {
    const squad: UnitRow = { ...unit('squad', 10), hull: { wounds: { type: 'spare' } } };
    const m = mission({ logistics_start: 100, logistics_rate_per_min: 60 }, { starting_force: [{ unit: 'squad', count: 1 }] });
    expect(ids(run({ units: [squad, unit('spare', 10)], mission: m }, { spare: 5 }))).toEqual([]);
  });

  it('fields a bought upgrade in place of its base, and can then order the base', () => {
    const m = mission(
      { logistics_start: 1000, logistics_rate_per_min: 60 },
      { starting_force: [{ unit: 'jeep', upgrades_to: 'car', count: 1 }] }
    );
    const units = [unit('jeep', 100), unit('car', 100)];
    const gateOf = (id: string, bought: ReadonlySet<string>): UnlockGate | undefined =>
      id === 'car' ? { price: 1, bought: bought.has(id) } : undefined;
    const r = run({ units, mission: m, gateOf }, { jeep: 7, car: 30 });
    expect(r.swappedIn).toEqual(['car']);
    expect(r.swappedOut).toEqual(['jeep']);
    expect(ids(r)).toEqual(['jeep']);
    expect(r.netMiB).toBe(30);
  });

  it('says which orders a fresh account could not have placed', () => {
    const gateOf = (id: string, bought: ReadonlySet<string>): UnlockGate | undefined =>
      id === 'b' ? { price: 1, bought: bought.has(id) } : undefined;
    const r = run(
      { units: [unit('a', 10), unit('b', 10)], gateOf },
      { a: 1, b: 1 }
    );
    expect(r.orders.map((o) => [o.id, o.needsBuying])).toEqual([['a', false], ['b', true]]);
  });
});

describe('GH-3223 affordableSet: who can be ordered at all', () => {
  it('never orders an enemy, a casualty, a free entry or a unit no purchase opens', () => {
    const units: UnitRow[] = [
      { ...unit('foe', 10), faction: 'sarim' },
      unit('hurt', 10, 10, 'wounded'),
      unit('free', 0),
      unit('barred', 10),
      unit('ok', 10),
    ];
    const gateOf = (id: string): UnlockGate | undefined => (id === 'barred' ? { starsMin: 99 } : undefined);
    const r = run({ units, gateOf }, { foe: 9, hurt: 9, free: 9, barred: 9, ok: 1 });
    expect(ids(r)).toEqual(['ok']);
  });

  it('refuses a population cap and an intel price instead of ignoring them', () => {
    const capped = mission({ logistics_start: 100, logistics_rate_per_min: 60, pop_cap: 5 });
    expect(() => run({ units: [unit('a', 1)], mission: capped }, { a: 1 })).toThrow(/pop_cap/);
    const intel: UnitRow = { ...unit('a', 1), cost: { logistics: 1, intel: 3 } };
    expect(() => run({ units: [intel] }, { a: 1 })).toThrow(/intel/);
  });
});

describe('GH-3223 affordableSet over the shipped data', () => {
  const json = <T>(...p: string[]): T => JSON.parse(readFileSync(join(REPO, ...p), 'utf8')) as T;
  const units = readdirSync(join(REPO, 'data', 'units', 'kdf')).map((f) => json<UnitRow>('data', 'units', 'kdf', f));
  const missions = readdirSync(join(REPO, 'data', 'missions'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => json<MissionJson>('data', 'missions', f))
    .filter((m) => (m as { resources?: unknown }).resources !== undefined);

  it('reads every resources mission, so a population cap or an intel price added to data fails here', () => {
    expect(missions.length).toBeGreaterThan(30);
    expect(units.length).toBeGreaterThan(30);
    for (const m of missions) {
      expect(() => affordableSet({ mission: m, units, gateOf: open, mib: () => 1, horizonS: 420 })).not.toThrow();
    }
    expect(units.filter((u) => u.cost.intel !== undefined)).toEqual([]);
  });

  it('has no camp that limits what it builds: the set assumes any line takes any unit', () => {
    const s = json<{ types: Record<string, { production?: { roles?: unknown } }> }>('data', 'structures.json');
    expect(Object.entries(s.types).filter(([, t]) => t.production?.roles !== undefined).map(([id]) => id)).toEqual([]);
  });
});
