/** GH-2849 (officers S12): the gate that an officer buys at most one ratio step, seen green, seen red, and paired seed for seed. */
import { units } from '@lions/data';
import { describe, expect, it } from 'vitest';
import { officer, townRun, veteran, type TownArm } from './officer-probes';
import { officerCell, officerStepPasses } from './officer-step';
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
  it('each clause is needed: a quarter is the ceiling on all four 1:1 rows, and a row she gave no order in proves nothing', () => {
    const ok = { wins: 15, orders: 60 };
    const with4 = (i: number, c: { wins: number; orders: number }): boolean => officerStepPasses({ seeds: 60, even: [0, 1, 2, 3].map((k) => (k === i ? c : ok)), double: [ok, ok] });
    expect(with4(0, ok)).toBe(true);
    for (const i of [0, 1, 2, 3]) {
      expect(with4(i, { wins: 16, orders: 60 }), `row ${i}, 16 of 60`).toBe(false);
      expect(with4(i, { wins: 0, orders: 0 }), `row ${i}, no orders`).toBe(false);
    }
  });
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
