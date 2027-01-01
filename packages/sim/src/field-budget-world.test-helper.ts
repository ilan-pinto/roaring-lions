import { fx } from './fixed';
import { hashWord } from './hash';
import { Sim, type UnitTypeJson } from './sim';

// GH-2779: the field-build budget's world. It is the one world in which a group order asks for more slot fields than a tick may build,
// so the deferred slot-field queue fills, drains over ticks and is folded into hash(). Three readers:
// - `determinism.test.ts`: `FIELD_BUDGET_WORLD_PIN`, the one replay that sees the queue's block of hash();
// - `field-budget.test.ts`: the fork witness cut mid-queue, and the drain's rules;
// - the snapshot census in `tools/src/net/snapshot-witness.ts`: the one world in which the queue's columns move.
// The file name is not matched by vitest's `*.test.ts` glob on purpose, as `gate-world.test-helper.ts`: it holds no spec.
//
// The shape: a 128 x 64 field (8,192 cells, so each side's half of the 524,288-cell budget is 32 fields a tick) with a wall at x = 32,
// rows 8 to 55, so the fields route round it. Side 0: 150 unarmed infantry in a 15 x 10 block on the west, and 10 unarmed wheeled trucks
// (ids 150 to 159) in a row behind them, so its list holds vehicle-domain entries as well (`fpDomain` 1; with no boulders on the map the
// pool keys them as foot fields, which `fieldCached` must match). Side 1: 40 unarmed infantry (ids 160 to 199) in an 8 x 5 block on the
// east. Nobody carries a weapon: the world exercises the budget and nothing else.
// At tick 10 side 0's 160 are sent east of the wall in one plain group move, and side 1's 40 west in another, issued second: each side
// builds its 32 (side 0 also its trucks' anchor) and queues the rest, side 0 127 and side 1 8. Side 1's order comes second and is not
// the one starved: the halves are its own. At tick 11 each list drains 32 before the commands run; then 30 of side 0's walkers are sent
// north (itself a group order, with side 0's half already spent, so it queues them again: a unit still queued keeps its place and takes
// the new tile) and 10 are halted (their entries stay queued, stale, until a later drain drops them). Side 0's list empties at tick 14.
// At tick 300 everyone is sent back, which fills both lists a second time.

export const FIELD_BUDGET_WORLD_SEED = 0x2779;
export const FIELD_BUDGET_WORLD_TICKS = 500;
export const FIELD_BUDGET_W = 128;
export const FIELD_BUDGET_H = 64;
export const FIELD_BUDGET_UNITS = 150;
export const FIELD_BUDGET_TRUCKS = 10;
/** Side 1's walkers, ids 160 to 199. */
export const FIELD_BUDGET_SIDE1 = 40;
/** One more than the ids the world spawns, so a test can name an id that is never queued. */
export const FIELD_BUDGET_CAPACITY = 210;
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
  /** Side 0's units, walkers then trucks. */
  readonly ids: readonly number[];
  /** Side 1's walkers. */
  readonly east: readonly number[];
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
  const east: number[] = [];
  for (let k = 0; k < FIELD_BUDGET_SIDE1; k++) east.push(sim.spawn(type, 1, fx.fromInt(50 + (k % 8)), fx.fromInt(26 + ((k - (k % 8)) / 8))));
  const drive = (t: number): void => {
    if (t === FIELD_BUDGET_ORDER_TICK) {
      sim.queueCommand({ kind: 'move', ids, x: tileCentre(48), y: tileCentre(31) });
      sim.queueCommand({ kind: 'move', ids: east, x: tileCentre(14), y: tileCentre(31) });
    }
    if (t === FIELD_BUDGET_REORDER_TICK) {
      sim.queueCommand({ kind: 'move', ids: [...FIELD_BUDGET_REORDERED], x: tileCentre(48), y: tileCentre(4) });
      sim.queueCommand({ kind: 'halt', ids: [...FIELD_BUDGET_HALTED] });
    }
    if (t === FIELD_BUDGET_BACK_TICK) {
      sim.queueCommand({ kind: 'move', ids, x: tileCentre(10), y: tileCentre(40) });
      sim.queueCommand({ kind: 'move', ids: east, x: tileCentre(54), y: tileCentre(22) });
    }
  };
  return { sim, ids, east, drive };
}

// GH-3484: `LONE_ORDER_WORLD_PIN`'s world (`determinism.test.ts`): many units, each with an order of its own in one tick, past their side's
// half of the field-build budget. The world above, its units and its wall, with boulders east of the wall, so a truck searches other ground
// than a man.
//
// - Tick 10: all 200 are sent one by one, each to a tile of its own. Each side builds 32, side 0 one more (the lone order that may pass the
//   half), and the rest are queued with no anchor and STAND until their field is built.
// - Tick 11: of those still standing, 20 are sent on together (a group order: they walk its anchor), 5 are sent on one by one, 5 are halted.
// - Tick 300: all 200 are given a patrol, in three beats: 200 legs in one tick, spread the same way, and seated by the shared search.
//
// The hash is folded on EVERY tick a unit waits, and at the end. A pin read only at the end sees an empty queue, and so nothing of its fold.

export const LONE_ORDER_WORLD_TICKS = 700;
export const LONE_ORDER_TICK = 10;
export const LONE_REORDER_TICK = 11;
export const LONE_PATROL_TICK = 300;

export function loneOrderWorld(): FieldBudgetWorld {
  const w = fieldBudgetWorld();
  const { sim, ids, east } = w;
  // On the columns the trucks' ranks fall on, with a gap every fourth row.
  for (let x = 34; x <= 46; x += 3) for (let y = 20; y < 44; y++) if (y % 4 !== 3) sim.setBoulder(x, y, true);
  const move = (who: readonly number[], x: number, y: number): void => sim.queueCommand({ kind: 'move', ids: [...who], x: tileCentre(x), y: tileCentre(y) });
  const eachTo = (who: readonly number[], col0: number, row0: number): void => who.forEach((id, k) => move([id], col0 + 2 * (k % 8), row0 + 2 * ((k - (k % 8)) / 8)));
  const beat = (who: readonly number[], x: number, y: number, x2: number, y2: number): void =>
    sim.queueCommand({ kind: 'setStance', ids: [...who], stance: 'patrol', waypoints: [[tileCentre(x), tileCentre(y)], [tileCentre(x2), tileCentre(y2)]] });
  const drive = (t: number): void => {
    if (t === LONE_ORDER_TICK) {
      eachTo(ids, 47, 4);
      eachTo(east, 2, 4);
    }
    if (t === LONE_REORDER_TICK) {
      move(ids.slice(100, 120), 70, 31);
      eachTo(ids.slice(120, 125), 80, 8);
      sim.queueCommand({ kind: 'halt', ids: ids.slice(125, 130) });
    }
    if (t === LONE_PATROL_TICK) {
      beat(ids.slice(0, 80), 20, 12, 24, 50);
      beat(ids.slice(80), 46, 31, 20, 50);
      beat(east, 40, 20, FIELD_BUDGET_W - 30, 50);
    }
  };
  return { sim, ids, east, drive };
}

export interface LoneOrderRun {
  /** Every tick's hash while a unit waited, folded in order, and the hash of the last tick. */
  readonly hash: number;
  /** [tick, units waiting] for each tick that ended with a unit waiting. */
  readonly waited: readonly (readonly [number, number])[];
  /** The most units that stood in one tick with an order and no field: entries with no anchor. */
  readonly stood: number;
}

export function runLoneOrderWorld(): LoneOrderRun {
  const w = loneOrderWorld();
  const anchor = (w.sim as unknown as { fpAnchor: Int32Array }).fpAnchor;
  const tile = (w.sim as unknown as { fpTile: Int32Array }).fpTile;
  const waited: [number, number][] = [];
  let h = 0;
  let stood = 0;
  for (let t = 0; t < LONE_ORDER_WORLD_TICKS; t++) {
    w.drive(t);
    w.sim.tick();
    if (w.sim.deferredSlotFields === 0) continue;
    waited.push([t, w.sim.deferredSlotFields]);
    h = hashWord(h, w.sim.hash());
    let n = 0;
    for (let i = 0; i < tile.length; i++) if (tile[i] >= 0 && anchor[i] < 0) n++;
    if (n > stood) stood = n;
  }
  return { hash: hashWord(h, w.sim.hash()), waited, stood };
}
