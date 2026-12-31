// GH-3300: `Sim.breachOrderOf`, the one read that tells an interrupted breach from an ended one. The clock reads 0 for both.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { breachWorld, type BreachWorld } from './breach-world.test-helper';
import { ROUT_AFTER_TICKS } from './tuning';

/** The shared breach world with the team at the wall and its charge half set. */
function atWall(): BreachWorld & { t: number } {
  const w = breachWorld();
  let t = 0;
  for (; t < 400 && !(w.sim.demolitionProgress(w.team) > 0.3); t++) {
    w.drive(t);
    w.sim.tick();
  }
  expect(w.sim.demolitionProgress(w.team)).toBeGreaterThan(0.3);
  return { ...w, t };
}

/** Holds the team's suppression between the pin line and the cap for `ticks`. */
function pin(w: BreachWorld, ticks: number): void {
  for (let k = 0; k < ticks; k++) {
    w.sim.state.suppression[w.team] = fx.from(0.8);
    w.sim.tick();
  }
}

describe('breachOrderOf', () => {
  it('is -1 before the order, and the building from the tick it is taken, on the walk and at the clock', () => {
    const w = breachWorld();
    expect(w.sim.breachOrderOf(w.team)).toBe(-1);
    for (let t = 0; t <= 20; t++) {
      w.drive(t);
      w.sim.tick();
    }
    expect(w.sim.demolitionProgress(w.team)).toBe(0);
    expect(w.sim.breachOrderOf(w.team)).toBe(w.house);
    expect(w.sim.breachOrderOf(w.cell)).toBe(-1);
    const at = atWall();
    expect(at.sim.breachOrderOf(at.team)).toBe(at.house);
    expect(at.sim.breachOrderOf(at.sappers)).toBe(at.wall);
  });

  it('still names the building while a pin stops the clock', () => {
    const w = atWall();
    pin(w, 5);
    expect(w.sim.demolitionProgress(w.team)).toBe(0);
    expect(w.sim.breachOrderOf(w.team)).toBe(w.house);
  });

  it('is -1 once the pin has become a rout', () => {
    const w = atWall();
    pin(w, ROUT_AFTER_TICKS + 5);
    expect(w.sim.state.routed[w.team]).toBe(1);
    expect(w.sim.breachOrderOf(w.team)).toBe(-1);
  });

  it('is -1 after a halt, a move order, an order to fire, and a plain demolition order in its place', () => {
    for (const command of ['halt', 'move', 'attack'] as const) {
      const w = atWall();
      if (command === 'halt') w.sim.queueCommand({ kind: 'halt', ids: [w.team] });
      if (command === 'move') w.sim.queueCommand({ kind: 'move', ids: [w.team], x: fx.from(3), y: fx.from(3) });
      if (command === 'attack') {
        // A man in the open whom the side has identified: a fire order the sim takes (it refuses one it cannot see).
        const open = w.sim.spawn(w.sim.state.typeIdx[w.cell], 1, fx.from(8.5), fx.from(9.5));
        for (let k = 0; k < 40 && !w.sim.canFocus(w.team, open); k++) w.sim.tick();
        expect(w.sim.canFocus(w.team, open)).toBe(true);
        expect(w.sim.breachOrderOf(w.team)).toBe(w.house);
        w.sim.queueCommand({ kind: 'attack', ids: [w.team], target: open });
      }
      w.sim.tick();
      expect(w.sim.breachOrderOf(w.team), command).toBe(-1);
    }
    const w = atWall();
    w.sim.queueCommand({ kind: 'demolish', ids: [w.sappers], structure: w.house });
    w.sim.tick();
    expect(w.sim.breachOrderOf(w.sappers)).toBe(-1);
  });

  it('is -1 once the charge has fired', () => {
    const w = atWall();
    for (let k = 0; k < 100; k++) w.sim.tick();
    expect(w.sim.structures.occupants[w.house]).toBeLessThanOrEqual(1);
    expect(w.sim.state.garrisonedIn[w.cell]).toBe(-1);
    expect(w.sim.breachOrderOf(w.team)).toBe(-1);
  });

  it('is -1 for a team that has been killed, and for no such unit', () => {
    const w = atWall();
    w.sim.debugKill(w.team);
    expect(w.sim.breachOrderOf(w.team)).toBe(-1);
    expect(w.sim.breachOrderOf(999)).toBe(-1);
  });

  it('is -1 when the building falls while the team is pinned, though the sim has not cleared the order yet', () => {
    const w = atWall();
    pin(w, 1);
    w.sim.debugDestroyStructure(w.house);
    w.sim.state.suppression[w.team] = fx.from(0.8);
    w.sim.tick();
    expect(w.sim.state.pinned[w.team]).toBe(1);
    expect(w.sim.breachOrderOf(w.team)).toBe(-1);
  });

  it('does not move the hash', () => {
    const w = atWall();
    const before = w.sim.hash();
    for (let id = 0; id < w.sim.entityCount; id++) w.sim.breachOrderOf(id);
    expect(w.sim.hash()).toBe(before);
  });
});
