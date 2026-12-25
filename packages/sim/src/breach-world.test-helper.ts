import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';

// GH-3031 S1: the breach world. One world, three readers: `player-breach.test.ts` (the fork witness), `determinism.test.ts`
// (`BREACH_WORLD_PIN`, the one replay in which `demoMode` folds into hash()) and the snapshot census in
// `tools/src/net/snapshot-witness.ts` (the one world in which `demoMode` and `breachLive` move). The file name is not matched by
// vitest's `*.test.ts` glob on purpose, as `device-world.test-helper.ts`: it holds no spec.
//
// The shape: a 24 x 16 field built with the `breach` option. A 2 x 2 house on tiles (10..11, 6..7), and a one-tile wall on (10, 12).
// Side 1's armed cell walks into the house from its east door at tick 0. Side 0 has two teams:
//   - the breach team (`breach` and `garrison`, a 2 s clock, armed), 4 tiles west of the house. Ordered to breach it at
//     BREACH_WORLD_ORDER_TICK, it walks to the wall, sets its charge under the dead-ground rule, and fires it: the cell is put out
//     on the far side and routed, and the team walks in.
//   - the sappers (`demolish` and `breach`, the default 5 s clock, unarmed), 3 tiles west of the wall. Ordered to breach the wall
//     at the same tick, they bring its tile down (a wall, fence or barrier falls as a demolition's does), and then stand beside
//     the rubble held off automatic demolition.
// The cell's rifle is weak on purpose (it must not stop the team on the walk in): what the world pins is the order, the clock,
// the dead ground, the men put out and the walk-in, not a fight.

export const BREACH_WORLD_SEED = 0x3031;
export const BREACH_WORLD_TICKS = 400;
/** The tick both of side 0's teams are ordered to breach. */
export const BREACH_WORLD_ORDER_TICK = 20;

const RIFLE = { id: 'bw_rifle', type: 'small_arms', range_tiles: 8, accuracy: 0.6, penetration: 8, damage: 4, suppression: 4, rof_per_min: 120 };

export const BW_CELL: UnitTypeJson = {
  id: 'bw_cell',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  abilities: ['garrison'],
  weapons: [RIFLE],
};

/** The breach team: no `demolish`, so the order reaches it through `breach` alone. */
export const BW_TEAM: UnitTypeJson = {
  ...BW_CELL,
  id: 'bw_team',
  abilities: ['breach', 'garrison'],
  breach_time_s: 2,
};

/** The sappers: a demolisher that also breaches, on the default clock. */
export const BW_SAPPERS: UnitTypeJson = {
  id: 'bw_sappers',
  role: 'engineer',
  hull: { hp: 380, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.5 },
  abilities: ['demolish', 'breach'],
  demolition_time_s: 2,
  weapons: [],
};

export const BW_HOUSE: StructureTypeJson = { id: 'bw_house', hp_per_tile: 100, garrison_slots: 4, rubble_cover: 1, roe_penalty: 6 };
export const BW_WALL: StructureTypeJson = { id: 'bw_wall', hp_per_tile: 100, per_tile: true, rubble_cover: 1 };

export interface BreachWorld {
  readonly sim: Sim;
  readonly house: number;
  readonly wall: number;
  /** Side 1's cell, inside the house from the first ticks. */
  readonly cell: number;
  /** Side 0's breach team and sappers. */
  readonly team: number;
  readonly sappers: number;
  readonly drive: (t: number) => void;
}

/** The world at tick 0. */
export function breachWorld(): BreachWorld {
  const sim = new Sim({ seed: BREACH_WORLD_SEED, width: 24, height: 16, capacity: 16, breach: true });
  const cellType = sim.addUnitType(BW_CELL);
  const teamType = sim.addUnitType(BW_TEAM);
  const sapperType = sim.addUnitType(BW_SAPPERS);
  const houseType = sim.addStructureType(BW_HOUSE);
  const wallType = sim.addStructureType(BW_WALL);
  const w = sim.width;
  const house = sim.addStructure(houseType, [6 * w + 10, 6 * w + 11, 7 * w + 10, 7 * w + 11]);
  const wall = sim.addStructure(wallType, [12 * w + 10]);
  const cell = sim.spawn(cellType, 1, fx.from(12.5), fx.from(6.5));
  const team = sim.spawn(teamType, 0, fx.from(5.5), fx.from(6.6));
  const sappers = sim.spawn(sapperType, 0, fx.from(6.5), fx.from(12.5));
  const drive = (t: number): void => {
    if (t === 0) sim.queueCommand({ kind: 'garrison', ids: [cell], structure: house });
    if (t !== BREACH_WORLD_ORDER_TICK) return;
    sim.queueCommand({ kind: 'demolish', ids: [team], structure: house, mode: 'breach' });
    sim.queueCommand({ kind: 'demolish', ids: [sappers], structure: wall, mode: 'breach' });
  };
  return { sim, house, wall, cell, team, sappers, drive };
}

/** Steps the world `ticks` ticks from where it stands, driving each tick before it runs. */
export function runBreachWorld(w: BreachWorld, ticks: number): void {
  for (let i = 0; i < ticks; i++) {
    w.drive(w.sim.tickCount);
    w.sim.tick();
  }
}
