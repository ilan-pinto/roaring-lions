// The converge scene's order (GH-1360 S0): who it names, and how.
import { describe, expect, it, vi } from 'vitest';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { units } from '@lions/data';
import { readFileSync } from 'node:fs';
import { DISTRIBUTION_FILL, OFFICER_ARMOUR_JSON, TARGET_SCAN, flaggedCount, orderConverge, parseArgs } from './sim-scaling';

describe('orderConverge', () => {
  it('names every living ground unit once, exact, counted by class; an aircraft is not ordered', () => {
    // mutation: the isAir skip dropped (the drone is named and counted a vehicle); `exact: true` dropped
    const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 16 });
    const typeOf = new Map<string, number>();
    for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as unknown as UnitTypeJson));
    const squad = typeOf.get('inf_squad') as number;
    const ids = [0, 1, 2].map((k) => sim.spawn(squad, 0, fx.from(3.5 + k), fx.from(3.5), 0));
    ids.push(sim.spawn(typeOf.get('mbt_lavi') as number, 0, fx.from(3.5), fx.from(8.5), 0));
    sim.spawn(typeOf.get('recon_drone') as number, 0, fx.from(3.5), fx.from(12.5), 0);
    const spy = vi.spyOn(sim, 'queueCommand');
    expect(orderConverge(sim)).toEqual({ foot: 3, vehicle: 1 });
    expect(spy).toHaveBeenCalledTimes(1);
    const cmd = spy.mock.calls[0][0];
    expect(cmd).toMatchObject({ kind: 'move', ids, exact: true });
  });
});

describe('--select-target (GH-2276)', () => {
  it('is off unless asked for, and on when asked for', () => {
    // mutation: the flag read as always on (or never)
    expect(parseArgs(['--checkpoints=300,400']).selectTarget).toBe(false);
    expect(parseArgs(['--checkpoints=300,400', '--select-target']).selectTarget).toBe(true);
  });
  it('names a method the Sim really has, so the wrapper times the scan and does not throw', () => {
    // mutation: a misspelt or renamed method (instrument() throws on a missing name at run time; this catches it in CI)
    expect(TARGET_SCAN).toBe('selectTarget');
    expect(typeof (Sim.prototype as unknown as Record<string, unknown>)[TARGET_SCAN]).toBe('function');
  });
});

describe('--officers (GH-298 S4)', () => {
  it('is off unless asked for, and on when asked for', () => {
    // mutation: the flag read as always on (or never)
    expect(parseArgs(['--checkpoints=300,600']).officers).toBe(false);
    expect(parseArgs(['--checkpoints=300,600', '--officers']).officers).toBe(true);
  });
  it('names a method the Sim really has, so the wrapper times the fill and does not throw', () => {
    // mutation: a misspelt or renamed method
    expect(DISTRIBUTION_FILL).toBe('fillFirstEngager');
    expect(typeof (Sim.prototype as unknown as Record<string, unknown>)[DISTRIBUTION_FILL]).toBe('function');
  });
  it("the staged Ronen loads, turns officerLive on and flags a tank within his 6 tiles, not one past them", () => {
    // mutation: flaggedCount counting every living unit, or none; the staged path pointing at a missing file
    const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 16 });
    const lavi = sim.addUnitType(units.mbt_lavi as unknown as UnitTypeJson);
    const ronen = sim.addUnitType(JSON.parse(readFileSync(OFFICER_ARMOUR_JSON, 'utf8')) as UnitTypeJson);
    sim.spawn(ronen, 0, fx.from(4.5), fx.from(4.5), 0);
    sim.spawn(lavi, 0, fx.from(7.5), fx.from(4.5), 0); // 3 tiles off: flagged
    sim.spawn(lavi, 0, fx.from(14.5), fx.from(4.5), 0); // 10 tiles off: not
    sim.tick();
    expect(sim.officersLive).toBe(true);
    expect(flaggedCount(sim)).toBe(1);
  });
});
