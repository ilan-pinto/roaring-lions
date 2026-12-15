import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';

// GH-1896: the aircraft-only end rule's world. One world, three readers: `determinism.test.ts` (`AIR_ONLY_WORLD_PIN`, the one replay that sees the
// `airOnlyGrace` block of hash()), the sim package's own `air-only-rule.test.ts` and the snapshot census in `tools/src/net/snapshot-witness.ts`
// (the one world in which `airOnlySince` moves). The file name is not matched by vitest's `*.test.ts` glob on purpose, as `civ-fire-world.test-helper.ts`.
//
// The shape: a 32 x 12 field, rule on at the lead's 1,200 ticks. Side 0 holds two ground units and one aircraft, side 1 one ground unit; nobody carries a
// weapon, so nothing fights and the run is only the clock. At tick 100 side 0's ground units fall (it is aircraft-only: the clock starts); at 700 it fields
// a ground unit again (the clock stops); at 900 that unit falls (a fresh clock); and at 2,100 the grace runs out (`airOnlyLost(0)`).

export const AIR_ONLY_WORLD_SEED = 0x1896;
export const AIR_ONLY_WORLD_TICKS = 2400;
export const AIR_ONLY_GRACE = 1200;
/** The ticks the drive acts on. */
export const AIR_ONLY_FALL_TICK = 100;
export const AIR_ONLY_REFIELD_TICK = 700;
export const AIR_ONLY_REFALL_TICK = 900;

const GROUND: UnitTypeJson = {
  id: 'ao_ground', role: 'infantry', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 10, signature: 0.6 },
};
const AIR: UnitTypeJson = {
  id: 'ao_air', role: 'gunship', hull: { hp: 640, armor: { front: 45, side: 28, rear: 20 } }, mobility: { speed_tiles_s: 3.4, turn_rate_deg_s: 110, domain: 'air' },
  sensors: { optics: 1.6, sight_tiles: 15, signature: 1.2 },
};

export interface AirOnlyWorld {
  readonly sim: Sim;
  readonly ground0: readonly number[];
  readonly air0: number;
  readonly ground1: number;
  readonly drive: (t: number) => void;
}

/** The world at tick 0. */
export function airOnlyWorld(): AirOnlyWorld {
  const sim = new Sim({ seed: AIR_ONLY_WORLD_SEED, width: 32, height: 12, capacity: 16 });
  const ground = sim.addUnitType(GROUND);
  const air = sim.addUnitType(AIR);
  sim.setAirOnlyRule(AIR_ONLY_GRACE);
  const ground0 = [sim.spawn(ground, 0, fx.from(2.5), fx.from(2.5)), sim.spawn(ground, 0, fx.from(3.5), fx.from(2.5))];
  const air0 = sim.spawn(air, 0, fx.from(2.5), fx.from(8.5));
  const ground1 = sim.spawn(ground, 1, fx.from(29.5), fx.from(6.5));
  let late = -1;
  const drive = (t: number): void => {
    if (t === AIR_ONLY_FALL_TICK) for (const g of ground0) sim.debugKill(g);
    if (t === AIR_ONLY_REFIELD_TICK) late = sim.spawn(ground, 0, fx.from(4.5), fx.from(2.5));
    if (t === AIR_ONLY_REFALL_TICK && late >= 0) sim.debugKill(late);
  };
  return { sim, ground0, air0, ground1, drive };
}
