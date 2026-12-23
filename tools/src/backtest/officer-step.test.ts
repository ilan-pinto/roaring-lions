/** GH-2849 (officers S12): the gate that an officer buys at most one ratio step, seen green, seen red, and paired seed for seed. */
import { units } from '@lions/data';
import { describe, expect, it } from 'vitest';
import { officer, townRun, veteran, type TownArm } from './officer-probes';
import { officerCell, officerStepPasses, officerStepReading } from './officer-step';
import { urbanAssault } from './targets';

const NONE: TownArm = { name: 'no officer', who: null };
const MAYA: TownArm = { name: 'Maya', who: officer('officer_infantry'), plan: 'follow' };

describe('an officer buys at most one ratio step (GH-2849)', () => {
  it('goes red for an officer worth five more rifle squads: the smoked 1:1 row carries', () => {
    // At 60 seeds: 0 won with none extra, 47 with five.
    const maya = officer('officer_infantry');
    const even = [officerCell(maya, 1, true, 12), officerCell(maya, 1, true, 12, 5)];
    expect(even[0].wins).toBe(0);
    expect(even.map((c) => officerStepPasses({ seeds: 12, even: [c], double: [] }))).toEqual([true, false]);
  }, 60_000);
  it('each clause is needed: a quarter is the ceiling on all four 1:1 rows, and a row she gave no assault in proves nothing', () => {
    const ok = { wins: 15, assaults: 60 };
    const with4 = (i: number, c: { wins: number; assaults: number }): boolean => officerStepPasses({ seeds: 60, even: [0, 1, 2, 3].map((k) => (k === i ? c : ok)), double: [ok, ok] });
    expect(with4(0, ok)).toBe(true);
    for (const i of [0, 1, 2, 3]) {
      expect(with4(i, { wins: 16, assaults: 60 }), `row ${i}, 16 of 60`).toBe(false);
      expect(with4(i, { wins: 0, assaults: 0 }), `row ${i}, no assault`).toBe(false);
    }
  });
  it('reads these six rows, and no others', () => {
    const seen: unknown[] = [];
    const r = officerStepReading(60, (who, ratio, smoke, seeds, extra) => {
      seen.push([who.id, who.aura?.area?.[0].radius, who.orders?.rally?.charges, ratio, smoke, seeds, extra]);
      return { wins: seen.length, assaults: 1 };
    });
    // Bought: a radius of 5 and two rallies. Full service: 6 and three.
    expect(seen).toEqual([
      ['officer_infantry', 5, 2, 1, false, 60, undefined],
      ['officer_infantry', 6, 3, 1, false, 60, undefined],
      ['officer_infantry', 5, 2, 1, true, 60, undefined],
      ['officer_infantry', 6, 3, 1, true, 60, undefined],
      ['officer_infantry', 5, 2, 2, false, 60, undefined],
      ['officer_infantry', 5, 2, 2, true, 60, undefined],
    ]);
    expect([r.even.map((c) => c.wins), r.double.map((c) => c.wins)]).toEqual([[1, 2, 3, 4], [5, 6]]);
    expect(officerStepPasses({ seeds: 60, even: [], double: [] })).toBe(false);
  });
  it('a row is fought on the smoke gate\'s seeds: one seed at a time, 61000 up and 62000 up', () => {
    const wonAt = (seeds: number): number => officerCell(MAYA.who as NonNullable<TownArm['who']>, 2, false, seeds).wins;
    const mine = [1, 2, 3, 4, 5, 6].map((n) => wonAt(n));
    let sum = 0;
    expect(mine).toEqual([0, 1, 2, 3, 4, 5].map((s) => (sum += townRun(MAYA, 12, 62000 + s, false).won ? 1 : 0)));
    expect(new Set(mine).size, 'some won, some lost').toBeGreaterThan(1);
    expect(mine[5]).toBeLessThan(6);
  }, 60_000);
  it('the arm without an officer is the smoke gate\'s own fight, seed for seed', () => {
    const wins: boolean[] = [];
    for (let s = 0; s < 10; s++) {
      const mine = townRun(NONE, 12, 62000 + s, false);
      expect(mine.raw, `2:1 seed ${s}`).toBe(urbanAssault(12, 62000 + s).won);
      wins.push(mine.raw);
    }
    // Not vacuous: 2:1 wins some and loses some, so an arm on other seeds would differ.
    expect(new Set(wins).size).toBe(2);
  }, 60_000);
  it('she is spawned last: every squad keeps the id it has without her', () => {
    const a = townRun(NONE, 6, 61000, false);
    const b = townRun(MAYA, 6, 61000, false);
    expect(b.squads).toEqual(a.squads);
    expect(b.officerId).toBeGreaterThan(Math.max(...b.squads));
  });
  it('the Maya with full service is the one the unit file grants', () => {
    const maya = officer('officer_infantry');
    const v = veteran(maya);
    expect(units.officer_infantry.service).toEqual([
      { missions: 3, patch: { 'aura.area[0].radius': 1 } },
      { missions: 6, patch: { 'orders.rally.charges': 1 } },
    ]);
    expect([v.aura?.area?.[0].radius, v.orders?.rally?.charges]).toEqual([(maya.aura?.area?.[0].radius ?? NaN) + 1, (maya.orders?.rally?.charges ?? NaN) + 1]);
  });
});
