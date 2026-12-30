import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';

// GH-73 B1: the runs world. Its reader is the snapshot census in `tools/src/net/snapshot-witness.ts`: until B3 makes a
// shipped type buildable as a run, it is the one world in which a run is laid (`siteDir`, `siteCursor`, `runLive` move)
// and in which an anchor cannot be snapped on a mask (`sealAnchorSkipped` moves). The file name is not matched by
// vitest's `*.test.ts` glob on purpose, as `gate-world.test-helper.ts`: it holds no spec.
//
// The shape: a 12 x 6 boulder field (open on foot, a wall to wheels) with one open column at x = 6. An engineer standing
// in the boulders is ordered at tick 2 to lay a test Jersey run (wheels only) south down the whole column, (6, 0) to
// (6, 5): dir 1, len 6, so the cursor walks 0 to 5. No anchor is registered at set-up, so nothing seals and the run
// closes the last tile wheels could use. At RUNS_WORLD_ANCHOR_TICK, after the run is done, an anchor is added at (2, 2)
// (as `MissionRuntime.appendLine` adds a production line's exit mid-match): it snaps on foot, finds no open tile on the
// vehicle mask anywhere on the map, and is counted skipped.

export const RUNS_WORLD_SEED = 0x73b1;
export const RUNS_WORLD_TICKS = 520;
export const RUNS_W = 12;
export const RUNS_H = 6;
export const RUNS_X = 6;
/** The tick the drive adds the mid-match anchor on. */
export const RUNS_WORLD_ANCHOR_TICK = 420;

/** A test Jersey line: wheels only, one tile at a time. build_time_s 2: 41 ticks of work a tile for one builder. */
const RUN_JERSEY: StructureTypeJson = {
  id: 'rw_jersey', name: 'Jersey', hp_per_tile: 300, rubble_cover: 1, per_tile: true, low_profile: true, owner: 0,
  barrier: { blocks: 'wheeled' },
  buildable: { cost: { logistics: 20 }, build_time_s: 2, footprint: [1, 1], run: true },
};

const RUN_ENGINEER: UnitTypeJson = {
  id: 'rw_engineer', role: 'engineer',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 6, signature: 0.6 },
  weapons: [],
  abilities: ['construct'],
};

export interface RunsWorld {
  readonly sim: Sim;
  readonly jersey: number;
  readonly engineer: number;
  readonly drive: (t: number) => void;
}

/** The world at tick 0. */
export function runsWorld(): RunsWorld {
  const sim = new Sim({ seed: RUNS_WORLD_SEED, width: RUNS_W, height: RUNS_H, capacity: 8 });
  const jersey = sim.addStructureType(RUN_JERSEY);
  const engType = sim.addUnitType(RUN_ENGINEER);
  for (let y = 0; y < RUNS_H; y++) for (let x = 0; x < RUNS_W; x++) if (x !== RUNS_X) sim.setBoulder(x, y, true);
  const engineer = sim.spawn(engType, 0, fx.from(4.5), fx.from(2.5));
  const drive = (t: number): void => {
    if (t === 2) sim.queueCommand({ kind: 'construct', ids: [engineer], structType: jersey, x: RUNS_X, y: 0, dir: 1, len: RUNS_H });
    if (t === RUNS_WORLD_ANCHOR_TICK) sim.addSealAnchor(2, 2);
  };
  return { sim, jersey, engineer, drive };
}
