import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';

// GH-73 B5: the wire world. Its reader is the snapshot census in `tools/src/net/snapshot-witness.ts`: the one world in which a
// costed barrier is staked, so the one in which `footCost` and `footCostLive` move (no shipped map authors a costed barrier and
// no versus menu offers a run, so no match or golden world raises one). The file name is not matched by vitest's `*.test.ts`
// glob on purpose, as `runs-world.test-helper.ts`: it holds no spec.
//
// The shape: a 16 x 5 field with nothing on it. An engineer is ordered at tick 2 to lay a test wire run (wheels only, foot cost
// 30) down the whole column x = 8, a tile at a time (0 to 4). At WIRE_WORLD_CROSS_TICK, with (8, 4) still open, a squad is sent
// from the west side to the east: it heads for the gap, the last tile is staked across it at tick 424 (a cost rising under a
// followed field), and it wades the wire at a quarter of its pace, inside the tile from 478 to 559. A side-1 sapper, unarmed,
// is ordered at WIRE_WORLD_CUT_TICK to blow the tile at (8, 4): it falls at 799, so that tile's cost is cleared while the rest
// stand, and the squad, sent back after it, walks round through the gap.

export const WIRE_WORLD_SEED = 0x73b5;
export const WIRE_WORLD_TICKS = 1100;
export const WIRE_W = 16;
export const WIRE_H = 5;
export const WIRE_X = 8;
export const WIRE_COST = 30;
/** The tile the sapper blows. */
export const WIRE_CUT_Y = 4;
export const WIRE_WORLD_CROSS_TICK = 360;
export const WIRE_WORLD_CUT_TICK = 620;
export const WIRE_WORLD_BACK_TICK = 820;

/** build_time_s 2: 41 ticks of work a tile for one builder. */
const WIRE: StructureTypeJson = {
  id: 'ww_wire', name: 'Wire', hp_per_tile: 60, rubble_cover: 0, per_tile: true, low_profile: true, owner: 0,
  barrier: { blocks: 'wheeled', foot_cost: WIRE_COST },
  buildable: { cost: { logistics: 20 }, build_time_s: 2, footprint: [1, 1], run: true },
};

const unit = (id: string, role: string, abilities: string[]): UnitTypeJson => ({
  id, role,
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 6, signature: 0.6 },
  weapons: [],
  abilities,
});

export interface WireWorld {
  readonly sim: Sim;
  readonly wire: number;
  readonly squad: number;
  readonly drive: (t: number) => void;
}

/** The world at tick 0. */
export function wireWorld(): WireWorld {
  const sim = new Sim({ seed: WIRE_WORLD_SEED, width: WIRE_W, height: WIRE_H, capacity: 8 });
  const wire = sim.addStructureType(WIRE);
  const engType = sim.addUnitType(unit('ww_engineer', 'engineer', ['construct']));
  const squadType = sim.addUnitType(unit('ww_squad', 'infantry', []));
  const sapType = sim.addUnitType(unit('ww_sapper', 'infantry', ['demolish']));
  const engineer = sim.spawn(engType, 0, fx.from(6.5), fx.from(2.5));
  const squad = sim.spawn(squadType, 0, fx.from(3.5), fx.from(1.5));
  const sapper = sim.spawn(sapType, 1, fx.from(14.5), fx.from(4.5));
  const drive = (t: number): void => {
    if (t === 2) sim.queueCommand({ kind: 'construct', ids: [engineer], structType: wire, x: WIRE_X, y: 0, dir: 1, len: WIRE_H });
    if (t === WIRE_WORLD_CROSS_TICK) sim.queueCommand({ kind: 'move', ids: [squad], x: fx.from(12.5), y: fx.from(1.5) });
    if (t === WIRE_WORLD_CUT_TICK) sim.queueCommand({ kind: 'demolish', ids: [sapper], structure: sim.structureAt(WIRE_X, WIRE_CUT_Y) });
    if (t === WIRE_WORLD_BACK_TICK) sim.queueCommand({ kind: 'move', ids: [squad], x: fx.from(3.5), y: fx.from(1.5) });
  };
  return { sim, wire, squad, drive };
}
