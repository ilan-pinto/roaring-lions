import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';

// GH-2779: the field-build budget's world. It is the one world in which a group order asks for more slot fields than a tick may build,
// so the deferred slot-field queue fills, drains over ticks and is folded into hash(). Three readers:
// - `determinism.test.ts`: `FIELD_BUDGET_WORLD_PIN`, the one replay that sees the queue's block of hash();
// - `field-budget.test.ts`: the fork witness cut mid-queue, and the drain's rules;
// - the snapshot census in `tools/src/net/snapshot-witness.ts`: the one world in which the queue's columns move.
// The file name is not matched by vitest's `*.test.ts` glob on purpose, as `gate-world.test-helper.ts`: it holds no spec.
//
// The shape: a 64 x 64 field (4,096 cells, so the 262,144-cell budget is 64 fields a tick) with a wall at x = 32, rows 8 to 55, so
// the fields route round it. 150 unarmed infantry (side 0) stand in a 15 x 10 block on the west, and 10 unarmed wheeled trucks
// (ids 150 to 159) in a row behind them, so the queue holds vehicle-domain entries as well (`fpDomain` 1; with no boulders on the map
// the pool keys them as foot fields, which `fieldCached` must match). At tick 10 all 160 are sent east of the wall in one plain group
// move: about 160 slots, so the order tick builds 64 fields (and the trucks' anchor) and queues the rest (95).
// At tick 11 the drain builds 64 more before the commands run; then 30 of the walkers are sent north (itself a group order, with the
// budget already spent, so it queues its 30 again: a unit still queued keeps its place and takes the new tile) and 10 are halted (their
// entries stay queued, stale, until tick 12's drain drops them): 59 queued. Tick 12 empties the queue. At tick 300 all 160 are sent back
// west, which fills the queue a second time.

export const FIELD_BUDGET_WORLD_SEED = 0x2779;
export const FIELD_BUDGET_WORLD_TICKS = 500;
export const FIELD_BUDGET_W = 64;
export const FIELD_BUDGET_H = 64;
export const FIELD_BUDGET_UNITS = 150;
export const FIELD_BUDGET_TRUCKS = 10;
/** One more than the ids the world spawns, so a test can name an id that is never queued. */
export const FIELD_BUDGET_CAPACITY = 170;
/** The ticks the drive acts on. */
export const FIELD_BUDGET_ORDER_TICK = 10;
export const FIELD_BUDGET_REORDER_TICK = 11;
export const FIELD_BUDGET_BACK_TICK = 300;
/** The units the tick-11 orders take: 30 sent north, 10 halted. */
export const FIELD_BUDGET_REORDERED: readonly number[] = Array.from({ length: 30 }, (_, k) => 100 + k);
export const FIELD_BUDGET_HALTED: readonly number[] = Array.from({ length: 10 }, (_, k) => 140 + k);

/** The centre of tile `t`, built from integers: this file is linted as sim source, where float literals are banned. */
const tileCentre = (t: number): number => fx.add(fx.fromInt(t), fx.div(fx.fromInt(1), fx.fromInt(2)));

const WALKER: UnitTypeJson = {
  id: 'fb_walker',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 8, signature: 1 },
};

const TRUCK: UnitTypeJson = {
  id: 'fb_truck',
  role: 'transport',
  mobility: { speed_tiles_s: 2, wheeled: true },
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  sensors: { optics: 1, sight_tiles: 8, signature: 1 },
};

export interface FieldBudgetWorld {
  readonly sim: Sim;
  readonly ids: readonly number[];
  readonly drive: (t: number) => void;
}

/** The world at tick 0. */
export function fieldBudgetWorld(): FieldBudgetWorld {
  const sim = new Sim({ seed: FIELD_BUDGET_WORLD_SEED, width: FIELD_BUDGET_W, height: FIELD_BUDGET_H, capacity: FIELD_BUDGET_CAPACITY });
  for (let y = 8; y < 56; y++) sim.setBlocked(32, y, true);
  const type = sim.addUnitType(WALKER);
  const ids: number[] = [];
  for (let k = 0; k < FIELD_BUDGET_UNITS; k++) {
    ids.push(sim.spawn(type, 0, fx.fromInt(4 + (k % 15)), fx.fromInt(26 + ((k - (k % 15)) / 15))));
  }
  const truck = sim.addUnitType(TRUCK);
  for (let k = 0; k < FIELD_BUDGET_TRUCKS; k++) ids.push(sim.spawn(truck, 0, fx.fromInt(4 + k), fx.fromInt(38)));
  const drive = (t: number): void => {
    if (t === FIELD_BUDGET_ORDER_TICK) sim.queueCommand({ kind: 'move', ids, x: tileCentre(48), y: tileCentre(31) });
    if (t === FIELD_BUDGET_REORDER_TICK) {
      sim.queueCommand({ kind: 'move', ids: [...FIELD_BUDGET_REORDERED], x: tileCentre(48), y: tileCentre(4) });
      sim.queueCommand({ kind: 'halt', ids: [...FIELD_BUDGET_HALTED] });
    }
    if (t === FIELD_BUDGET_BACK_TICK) sim.queueCommand({ kind: 'move', ids, x: tileCentre(10), y: tileCentre(40) });
  };
  return { sim, ids, drive };
}
