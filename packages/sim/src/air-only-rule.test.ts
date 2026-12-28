// GH-1896 (the lead's ruling of 30 Nov 2026): a side whose every living unit is an aircraft has lost after a grace of 1,200 ticks, unless it fields a
// ground unit again inside the window. The rule is a room's config (`setAirOnlyRule`), off in every other world. Oracles are literals: the grace, the ticks.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import { encodeSim, restoreSim, SnapshotRefused } from './snapshot';

const GRACE = 1200;
const GROUND: UnitTypeJson = {
  id: 'ao_ground', role: 'infantry', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 10, signature: 0.6 },
};
const AIR: UnitTypeJson = {
  id: 'ao_air', role: 'gunship', hull: { hp: 640, armor: { front: 45, side: 28, rear: 20 } }, mobility: { speed_tiles_s: 3.4, turn_rate_deg_s: 110, domain: 'air' },
  sensors: { optics: 1.6, sight_tiles: 15, signature: 1.2 },
};

/** Side 0 holds one aircraft and `ground0` ground units; side 1 holds a ground unit. The rule is on with `grace`, or off with 0. */
function world(o: { grace?: number; ground0?: number; air0?: number } = {}) {
  const sim = new Sim({ seed: 1896, width: 32, height: 12, capacity: 16 });
  const ground = sim.addUnitType(GROUND);
  const air = sim.addUnitType(AIR);
  if ((o.grace ?? GRACE) > 0) sim.setAirOnlyRule(o.grace ?? GRACE);
  for (let i = 0; i < (o.ground0 ?? 0); i++) sim.spawn(ground, 0, fx.from(2.5 + i), fx.from(2.5));
  const a0 = Array.from({ length: o.air0 ?? 1 }, (_, i) => sim.spawn(air, 0, fx.from(2.5 + i), fx.from(8.5)));
  const e1 = sim.spawn(ground, 1, fx.from(29.5), fx.from(6.5));
  return { sim, ground, air, a0, e1 };
}
const run = (sim: Sim, n: number): void => { for (let i = 0; i < n; i++) sim.tick(); };

describe('the aircraft-only clock', () => {
  it('is lost exactly at the grace: not at 1,199 ticks, at 1,200', () => {
    const { sim } = world();
    run(sim, GRACE - 1);
    expect(sim.airOnlyLost(0)).toBe(false);
    run(sim, 1);
    expect(sim.tickCount).toBe(GRACE);
    expect(sim.airOnlyLost(0)).toBe(true);
    expect(sim.airOnlyLost(1)).toBe(false);
  });

  it('a side that holds one ground unit never loses, however long the aircraft fly on', () => {
    const { sim } = world({ ground0: 1 });
    run(sim, GRACE * 3);
    expect(sim.airOnlyLost(0)).toBe(false);
  });

  it('a wounded man is a casualty, not a ground force: a stabilised one never bleeds out and must not hold the clock off (sim-guard Q3)', () => {
    const WOUNDED: UnitTypeJson = {
      id: 'ao_wounded', role: 'wounded', hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true }, mobility: { speed_tiles_s: 0.12 },
      sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
    };
    const { sim } = world();
    const wt = sim.addUnitType(WOUNDED);
    const man = sim.spawn(wt, 0, fx.from(4.5), fx.from(2.5));
    sim.state.woundState[man] = 2;                                     // STABILISED (tuning.ts): STABILISED never bleeds, so he stays alive for ever
    run(sim, GRACE - 1);
    expect(sim.state.alive[man], 'he is still on the board, and the heli alone is the force').toBe(1);
    expect(sim.airOnlyLost(0), 'one tick short').toBe(false);
    run(sim, 2);
    expect(sim.state.alive[man]).toBe(1);
    expect(sim.airOnlyLost(0)).toBe(true);
  });

  it('each half of the casualty test stands alone: a ground-role man in a wound state, and a wounded-role body with no wound state, are neither a force', () => {
    const WOUNDED: UnitTypeJson = {
      id: 'ao_wounded2', role: 'wounded', hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true }, mobility: { speed_tiles_s: 0.12 },
      sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
    };
    // half one: `woundState !== WOUND_NONE` alone. An ordinary rifleman (not a wounded-role type) carrying STABILISED holds no ground.
    const a = world();
    const rifleman = a.sim.spawn(a.ground, 0, fx.from(4.5), fx.from(2.5));
    a.sim.state.woundState[rifleman] = 2;
    run(a.sim, GRACE + 1);
    expect(a.sim.airOnlyLost(0), 'the wound state alone excludes him').toBe(true);
    // half two: `isWounded` alone. A wounded-role body whose wound state reads NONE (poked: a spawned one is DOWN) holds no ground.
    const b = world();
    const body = b.sim.spawn(b.sim.addUnitType(WOUNDED), 0, fx.from(4.5), fx.from(2.5));
    b.sim.state.woundState[body] = 0;
    run(b.sim, GRACE + 1);
    expect(b.sim.airOnlyLost(0), 'the wounded role alone excludes him').toBe(true);
    // and a plain rifleman with no wound state is a ground unit, so the clock never runs (the pair above is not vacuous)
    const c = world({ ground0: 1 });
    run(c.sim, GRACE + 1);
    expect(c.sim.airOnlyLost(0)).toBe(false);
  });

  it('a ground unit fielded inside the window ends the clock; losing it again starts a fresh one', () => {
    const w = world();
    const { sim } = w;
    run(sim, 600);
    const late = sim.spawn(w.ground, 0, fx.from(4.5), fx.from(2.5));   // a reinforcement, a purchase or a dismount: a ground unit alive again
    run(sim, 1);
    expect(sim.airOnlyLost(0)).toBe(false);
    run(sim, GRACE);                                                   // well past the first 1,200: the old clock is gone
    expect(sim.airOnlyLost(0)).toBe(false);
    sim.debugKill(late);
    run(sim, 1);
    const restart = sim.tickCount - 1;                                 // the clock restarted on the tick the last ground unit fell
    run(sim, GRACE - 2);
    expect(sim.airOnlyLost(0), 'one tick short of the new grace').toBe(false);
    run(sim, 2);
    expect(sim.tickCount - restart).toBeGreaterThanOrEqual(GRACE);
    expect(sim.airOnlyLost(0)).toBe(true);
  });

  it('a side with no unit at all is not "lost by this rule": that is a wipe, and the existing rule reads it', () => {
    const w = world();
    run(w.sim, 100);
    for (const a of w.a0) w.sim.debugKill(a);
    run(w.sim, GRACE * 2);
    expect(w.sim.airOnlyLost(0)).toBe(false);
  });

  it('is OFF unless a room switches it on: the same aircraft-only side, 5,000 ticks, is never lost, and the grace reads 0', () => {
    const { sim } = world({ grace: 0 });
    expect(sim.airOnlyRule).toBe(0);
    run(sim, 5000);
    expect(sim.airOnlyLost(0)).toBe(false);
  });

  it('refuses a bad grace, a second grace, and a switch-on after the match began', () => {
    const a = new Sim({ seed: 1, width: 8, height: 8, capacity: 4 });
    expect(() => a.setAirOnlyRule(0)).toThrow(/positive whole number/);
    expect(() => a.setAirOnlyRule(1.5)).toThrow(/positive whole number/);
    a.setAirOnlyRule(1200);
    a.setAirOnlyRule(1200);
    expect(() => a.setAirOnlyRule(600)).toThrow(/another grace/);
    const b = new Sim({ seed: 1, width: 8, height: 8, capacity: 4 });
    b.tick();
    expect(() => b.setAirOnlyRule(1200)).toThrow(/before the first tick/);
  });
});

// GH-3316: the app reads the rule on hash ticks, so a loss must still be there up to 19 ticks after the grace ran out, whatever the side fields in between.
describe('a side that has lost stays lost (GH-3316)', () => {
  const reinforce = (w: ReturnType<typeof world>): number => w.sim.spawn(w.ground, 0, fx.from(4.5), fx.from(2.5));

  it.each([GRACE, GRACE + 1])('a ground unit fielded at tick %i, after the grace, does not clear the loss', (at) => {
    const w = world();
    run(w.sim, at);
    expect(w.sim.airOnlyLost(0), 'premise: lost').toBe(true);
    reinforce(w);
    run(w.sim, 1);
    expect(w.sim.airOnlyLost(0)).toBe(true);
    run(w.sim, 19);
    expect(w.sim.airOnlyLost(0)).toBe(true);
  });

  it('a ground unit fielded on the last tick of the grace still clears the clock, and the side is not lost later', () => {
    const w = world();
    run(w.sim, GRACE - 1);
    expect(w.sim.airOnlyLost(0), 'premise: not yet lost').toBe(false);
    reinforce(w);
    run(w.sim, 1);
    expect(w.sim.airOnlyLost(0)).toBe(false);
    run(w.sim, GRACE * 2);
    expect(w.sim.airOnlyLost(0)).toBe(false);
  });

  it('the last aircraft falling after the loss does not clear it either', () => {
    const w = world();
    run(w.sim, GRACE);
    for (const a of w.a0) w.sim.debugKill(a);
    run(w.sim, 1);
    expect(w.sim.airOnlyLost(0)).toBe(true);
  });

  it('side 1’s loss stays too', () => {
    const w = world({ ground0: 1 });
    run(w.sim, 100);
    w.sim.debugKill(w.e1);
    w.sim.spawn(w.air, 1, fx.from(29.5), fx.from(8.5));
    run(w.sim, GRACE);
    expect([w.sim.airOnlyLost(0), w.sim.airOnlyLost(1)], 'premise').toEqual([false, true]);
    w.sim.spawn(w.ground, 1, fx.from(28.5), fx.from(6.5));
    run(w.sim, 20);
    expect([w.sim.airOnlyLost(0), w.sim.airOnlyLost(1)]).toEqual([false, true]);
  });

  it('the other side is read on its own clock: each latches when its own grace ends', () => {
    const w = world();
    run(w.sim, 100);
    w.sim.debugKill(w.e1);
    w.sim.spawn(w.air, 1, fx.from(29.5), fx.from(8.5));
    run(w.sim, GRACE - 100);
    expect([w.sim.airOnlyLost(0), w.sim.airOnlyLost(1)]).toEqual([true, false]);
    reinforce(w);
    w.sim.spawn(w.ground, 1, fx.from(28.5), fx.from(6.5)); // side 1 is still inside its grace: this clears its clock, and nothing of side 0's
    run(w.sim, GRACE);
    expect([w.sim.airOnlyLost(0), w.sim.airOnlyLost(1)]).toEqual([true, false]);
  });

  it('a seat rejoined from a snapshot after the loss reads it the same, and hashes the same after a reinforcement', () => {
    const a = world();
    run(a.sim, GRACE + 5);
    const b = world();
    restoreSim(b.sim, encodeSim(a.sim));
    reinforce(a);
    reinforce(b);
    run(a.sim, 15);
    run(b.sim, 15);
    expect([a.sim.airOnlyLost(0), b.sim.airOnlyLost(0)]).toEqual([true, true]);
    expect(b.sim.hash()).toBe(a.sim.hash());
  });
});

describe('the hash and the snapshot', () => {
  it('the rule folds into hash() only while on: a rule-off world and a rule-on world with the same units differ, and two rule-off worlds agree', () => {
    const off1 = world({ grace: 0 });
    const off2 = world({ grace: 0 });
    const on = world();
    run(off1.sim, 50);
    run(off2.sim, 50);
    run(on.sim, 50);
    expect(off1.sim.hash()).toBe(off2.sim.hash());
    expect(on.sim.hash()).not.toBe(off1.sim.hash());
  });

  it('the clock survives a snapshot: a world restored mid-grace is lost on the same tick as the one that never stopped', () => {
    const a = world();
    run(a.sim, 700);
    const bytes = encodeSim(a.sim);
    const b = world();
    restoreSim(b.sim, bytes);
    expect(b.sim.hash()).toBe(a.sim.hash());
    run(a.sim, GRACE - 700);
    run(b.sim, GRACE - 700);
    expect([a.sim.airOnlyLost(0), b.sim.airOnlyLost(0)]).toEqual([true, true]);
    expect(b.sim.hash()).toBe(a.sim.hash());
  });

  it('refuses a restore that would run a clock the target does not fold: a set clock into a world with the rule off', () => {
    const a = world();
    run(a.sim, 400);
    const bytes = encodeSim(a.sim);
    const off = world({ grace: 0 });
    expect(() => restoreSim(off.sim, bytes)).toThrow(SnapshotRefused);
    expect(() => restoreSim(off.sim, bytes)).toThrow(/aircraft-only clock set with the rule off/);
    const on = world();
    expect(() => restoreSim(on.sim, bytes)).not.toThrow();
  });
});
