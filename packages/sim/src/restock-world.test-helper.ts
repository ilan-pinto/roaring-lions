import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson, type WeaponJson } from './sim';
import type { StructureTypeJson } from './structures';

// GH-3282 (missile resupply S2): the restock world. No other pin world registers a `restock_s` effect, so `restockLive` is off in all
// of them and none folds the restock block of hash(); this is the replay that sees it. One world, two readers: `determinism.test.ts`
// (`RESTOCK_WORLD_PIN`, and the path event by event) and the snapshot census in `tools/src/net/snapshot-witness.ts` (the one world in
// which `auraRestock` and `restockClock` move). The file name is not matched by vitest's `*.test.ts` glob on purpose, as
// `magazine-world.test-helper.ts`: it holds no spec.
//
// The shape: a 44 x 24 field. Side 0 has three missile teams and side 1 one, and nothing on side 1 can be ended by what is fired at it,
// so the run is only the stocks. The carrier hands out a round every 100 ticks (5 s), the camp and the workshop every 200 (10 s), each
// after 200 quiet ticks.
// - SAVER (4 rounds, keeps 2) stands by the carrier with a rifle squad. It fires two at the men south of it and keeps two. At tick 300
//   an enemy hull drives into its reach and takes the two it kept; the team is empty, and the carrier hands it a round after each
//   quiet spell, each fired at the hull as it arrives. At 1000 it boards the carrier, which drives 6 tiles west and stops: nothing on
//   the road, and a round every 100 ticks once it stands.
// - CAMPER (4 rounds, keeps none) stands 2.2 tiles from a camp nobody owns. It fires all four at the rifles that walk at it from tick
//   100 and are removed at 520, is hit until then, and is restocked by the camp after 200 ticks unhit.
// - WALKER (2 of 4 left, keeps 2) is sent east on an attack-move at tick 100 and stops by the men it will not spend a round on.
// - CELL, side 1 (1 of 4 left), stands by a workshop its side owns and is filled to 4.

export const RESTOCK_WORLD_SEED = 0x3282;
export const RESTOCK_WORLD_TICKS = 1600; // 80 s
export const RW_HULL_AT = 300;
export const RW_RIFLES_FROM = 100;
export const RW_RIFLES_UNTIL = 520;
export const RW_WALK_AT = 100;
export const RW_BOARD_AT = 1000;

const SOFT = { front: 10, side: 10, rear: 10 };
const SENSORS = { optics: 2, sight_tiles: 14, signature: 1 };
/** `he`: not an anti-armour class (nearest first, so only the saving rule prefers the hull), and one round a second. */
export const RW_LAUNCHER: WeaponJson = { id: 'rw_launcher', type: 'he', range_tiles: 9, accuracy: 0.9, penetration: 900, damage: 40, rof_per_min: 60, magazine: 4 };
export const RW_SAVER: WeaponJson = { ...RW_LAUNCHER, id: 'rw_saver', hold_last: 2 };

const TEAM: UnitTypeJson = {
  id: 'rw_camper', role: 'infantry', hull: { hp: 30000, armor: SOFT, can_embark: true }, mobility: { speed_tiles_s: 1 }, sensors: SENSORS, weapons: [RW_LAUNCHER],
};
const SAVER: UnitTypeJson = { ...TEAM, id: 'rw_saver_team', weapons: [RW_SAVER] };
const RIFLES: UnitTypeJson = {
  ...TEAM, id: 'rw_rifles', weapons: [{ id: 'rw_rifle', type: 'small_arms', range_tiles: 6, accuracy: 0.9, damage: 6, suppression: 0, rof_per_min: 120 }],
};
/** Unarmed, short-sighted, and too much of them for anything here to end. */
const MEN: UnitTypeJson = { ...TEAM, id: 'rw_men', weapons: [], sensors: { optics: 1, sight_tiles: 2, signature: 1 } };
/** A hull the launcher cannot hurt (three penetrations would end any hull, whatever its hp), so it stands to the end. */
const HULL: UnitTypeJson = {
  id: 'rw_hull', role: 'mbt', hull: { hp: 3000, armor: { front: 5000, side: 5000, rear: 5000 } }, mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 2, signature: 1 },
};
const CARRIER: UnitTypeJson = {
  id: 'rw_carrier', role: 'apc', hull: { hp: 3000, armor: { front: 200, side: 200, rear: 200 }, transport_slots: 4 }, mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 4, signature: 1 },
  aura: { area: [{ radius: 2, affects: 'foot', stationary: true, restock_s: 5 }, { radius: 1, affects: 'passengers', stationary: true, restock_s: 5 }] },
};
const CAMP: StructureTypeJson = {
  id: 'rw_camp', name: 'Camp', hp_per_tile: 3000, garrison_slots: 0, rubble_cover: 1, produces_for: 0,
  aura: { area: [{ radius: 4, affects: 'foot', restock_s: 10 }] },
};
const WORKSHOP: StructureTypeJson = {
  id: 'rw_workshop', name: 'Workshop', hp_per_tile: 3000, garrison_slots: 0, rubble_cover: 1, aura: { area: [{ radius: 4, affects: 'foot', restock_s: 10 }] },
};

export interface RestockWorld {
  readonly sim: Sim;
  readonly saver: number;
  readonly camper: number;
  readonly walker: number;
  readonly cell: number;
  readonly carrier: number;
  readonly rifles: number;
  readonly hull: number;
  /** Queues this tick's scripted order, if any. Call before `sim.tick()`. */
  drive(t: number): void;
}

const at = (n: number): number => fx.from(n + 0.5);

/** The world at tick 0. */
export function restockWorld(): RestockWorld {
  const W = 44;
  const sim = new Sim({ seed: RESTOCK_WORLD_SEED, width: W, height: 24, capacity: 16 });
  const saverT = sim.addUnitType(SAVER);
  const teamT = sim.addUnitType(TEAM);
  const riflesT = sim.addUnitType(RIFLES);
  const menT = sim.addUnitType(MEN);
  const hullT = sim.addUnitType(HULL);
  const carrierT = sim.addUnitType(CARRIER);
  sim.addStructure(sim.addStructureType(CAMP), [22 * W + 9]); // centre (9.5, 22.5): 2.2 tiles from CAMPER, off its line of fire
  sim.addStructure(sim.addStructureType(WORKSHOP), [22 * W + 42], { owner: 1 });

  const saver = sim.spawn(saverT, 0, at(8), at(4));
  const carrier = sim.spawn(carrierT, 0, at(9), at(4));
  sim.spawn(riflesT, 0, at(8), at(3)); // no magazine: its restock column stays zero beside the carrier
  const camper = sim.spawn(teamT, 0, at(8), at(20));
  const walker = sim.spawn(saverT, 0, at(26), at(14)); // 10.8 tiles from the hull: out of its reach
  sim.spawn(menT, 1, at(8), at(9)); // five tiles south of SAVER, eleven from CAMPER
  sim.spawn(menT, 1, at(36), at(17)); // by WALKER's road
  const hull = sim.spawn(hullT, 1, at(30), at(4));
  const rifles = sim.spawn(riflesT, 1, at(24), at(22));
  const cell = sim.spawn(saverT, 1, at(40), at(21));
  sim.state.storesLeft[walker * 2] = 2;
  sim.state.storesLeft[cell * 2] = 1;

  const drive = (t: number): void => {
    if (t === RW_WALK_AT) sim.queueCommand({ kind: 'attackMove', ids: [walker], x: at(42), y: at(14) });
    if (t === RW_RIFLES_FROM) sim.queueCommand({ kind: 'attackMove', ids: [rifles], x: at(13), y: at(20) });
    if (t === RW_HULL_AT) sim.queueCommand({ kind: 'move', ids: [hull], x: at(15), y: at(4) });
    if (t === RW_RIFLES_UNTIL) sim.debugKill(rifles);
    if (t === RW_BOARD_AT) sim.queueCommand({ kind: 'load', ids: [saver], carrier });
    if (t === RW_BOARD_AT + 40) sim.queueCommand({ kind: 'move', ids: [carrier], x: at(3), y: at(4) });
  };
  return { sim, saver, camper, walker, cell, carrier, rifles, hull, drive };
}

/** Steps the world `ticks` ticks from where it stands, driving each tick before it runs; returns every event. */
export function runRestockWorld(w: RestockWorld, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    w.drive(w.sim.tickCount);
    out.push(...w.sim.tick());
  }
  return out;
}
