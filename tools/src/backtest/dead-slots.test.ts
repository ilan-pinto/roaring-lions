// The two helpers the dead-unit reading rests on (GH-3267), on a world with known deaths: twelve units, three killed.
// The count must say so, and padding the world with extra dead rows must change nothing about the living.
import { describe, expect, it } from 'vitest';
import { Sim, fx } from '@lions/sim';
import { SW_CELL, SW_GUNNER } from '../../../packages/sim/src/runtime-surrender-world.test-helper';
import { census, padDead, unitsOf } from './dead-slots';

function world(): Sim {
  const sim = new Sim({ seed: 0x3267, width: 32, height: 32, capacity: 64 });
  const gun = sim.addUnitType(SW_GUNNER);
  const cell = sim.addUnitType(SW_CELL);
  for (let i = 0; i < 6; i++) {
    sim.spawn(gun, 0, fx.from(10), fx.from(4 + 4 * i));
    sim.spawn(cell, 1, fx.from(15), fx.from(4 + 4 * i));
  }
  for (const id of [1, 5, 8]) sim.debugKill(id);
  return sim;
}

const run = (sim: Sim, ticks: number): void => {
  for (let t = 0; t < ticks; t++) sim.tick();
};

describe('the dead-unit reading (GH-3267)', () => {
  it('counts twelve spawned and nine alive after three are killed', () => {
    expect(census(world())).toEqual({ spawned: 12, alive: 9 });
  });

  it('adds dead rows the sim counts and nobody sees, and takes them off again without a trace', () => {
    const control = world();
    const padded = world();
    const unpad = padDead(padded, 40);
    expect(census(padded)).toEqual({ spawned: 52, alive: 9 });
    run(control, 400);
    run(padded, 400);
    expect(census(padded)).toEqual({ spawned: 52, alive: census(control).alive });
    unpad();
    expect(census(padded)).toEqual(census(control));
    expect(padded.hash()).toBe(control.hash());
    // The fight has to have moved the world, or the two hashes would match for nothing.
    expect(control.hash()).not.toBe(world().hash());
  });

  it('reads the same units when one is spawned behind the padding, at a later row', () => {
    // A man wounded mid-run becomes a new entity at the end of the list, so padding moves his row and nothing else.
    const late = (pad: number, x: number): { units: string; hash: number } => {
      const sim = world();
      const unpad = padDead(sim, pad);
      run(sim, 100);
      sim.spawn(0, 0, fx.from(x), fx.from(28));
      run(sim, 100);
      const units = unitsOf(sim, 12, pad);
      unpad();
      return { units, hash: sim.hash() };
    };
    expect(late(40, 3).units).toBe(late(0, 3).units);
    // He is in the reading: a different spot for him reads differently.
    expect(late(40, 4).units).not.toBe(late(0, 3).units);
    // And so is every unit from before: thirteen rows.
    expect(late(40, 3).units.split(';')).toHaveLength(13);
  });

  it('refuses more rows than the sim can hold', () => {
    expect(() => padDead(world(), 53)).toThrow(/capacity/);
  });
});
