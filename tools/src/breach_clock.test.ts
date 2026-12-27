/**
 * GH-3031: the breach clock is a value in the DATA, per unit. The lead's ruling of 23 Dec 2026: 7 seconds for the demo
 * squad (Combat Engineers); the Breach Team stays at the default, 5.
 *
 * This reads the shipped unit files, so the oracles are literals: 7 s is 140 ticks and 5 s is 100, at 20 ticks a second.
 * The played half holds the difference a player would feel: the same squad, the same world and seed, sets its breach
 * exactly 40 ticks later than a twin whose file says 5.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { structures, units } from '@lions/data';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const fileOf = (rel: string): Record<string, unknown> => JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) as Record<string, unknown>;

const W = 24;

/** A breach-open world with one house, held by a cell with no weapons (a house with no enemy inside has nothing to
 *  breach, and an armed cell would pin the team and restart its clock). `type` is ordered to breach it from four tiles
 *  west. The tick the breach is set on, counted from the order, or -1 when it never is. */
function breachSetTick(type: UnitTypeJson): number {
  const sim = new Sim({ seed: 7, width: W, height: W, capacity: 8, breach: true });
  const house = sim.addStructureType(structures.house as Parameters<typeof sim.addStructureType>[0]);
  const team = sim.addUnitType(type);
  const cell = sim.addUnitType({ ...units.sarim_rifles, weapons: [] });
  const target = sim.addStructure(house, [10 * W + 10, 10 * W + 11, 11 * W + 10, 11 * W + 11]);
  const inside = sim.spawn(cell, 1, fx.from(12.5), fx.from(10.5));
  sim.queueCommand({ kind: 'garrison', ids: [inside], structure: target });
  for (let k = 0; k < 200 && sim.state.garrisonedIn[inside] !== target; k++) sim.tick();
  if (sim.state.garrisonedIn[inside] !== target) throw new Error('the cell never got inside');
  const t = sim.spawn(team, 0, fx.from(6.5), fx.from(10.5));
  sim.queueCommand({ kind: 'demolish', ids: [t], structure: target, mode: 'breach' });
  for (let k = 0; k < 600; k++) {
    for (const e of sim.tick()) if (e.kind === 'structureBreached' && e.structure === target && e.by === t) return k;
  }
  return -1;
}

describe('the breach clock, per unit, in the data (GH-3031; the lead, 23 Dec 2026)', () => {
  it("the demo squad's file says 7 seconds, and the Breach Team's says nothing, which is 5", () => {
    expect(fileOf('data/units/kdf/demo_squad.json').breach_time_s).toBe(7);
    expect('breach_time_s' in fileOf('data/units/kdf/breach_team.json')).toBe(false);
    // The same two files as the game loads them.
    expect((units.demo_squad as UnitTypeJson).breach_time_s).toBe(7);
    expect((units.breach_team as UnitTypeJson).breach_time_s).toBeUndefined();
  });

  it('the sim reads them as 140 ticks and 100 ticks', () => {
    const sim = new Sim({ seed: 1, width: W, height: W, capacity: 4, breach: true });
    const demo = sim.addUnitType(units.demo_squad);
    const tzinah = sim.addUnitType(units.breach_team);
    expect(sim.unitTypes[demo].breachTicks).toBe(140);
    expect(sim.unitTypes[tzinah].breachTicks).toBe(100);
  });

  it('played: the shipped demo squad sets its breach 40 ticks after a twin whose file says 5', () => {
    const shipped = breachSetTick(units.demo_squad);
    const atFive = breachSetTick({ ...units.demo_squad, breach_time_s: 5 });
    const unset = breachSetTick({ ...units.demo_squad, breach_time_s: undefined });
    expect(atFive).toBeGreaterThan(100); // it walked to the wall, then held the whole 100-tick clock
    expect(unset).toBe(atFive); // no field is the default, 5
    expect(shipped - atFive).toBe(40);
  });
});
