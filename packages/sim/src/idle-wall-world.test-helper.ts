import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';

// GH-2008 (the sim-guard review of PR 1937, GH-1907): the idle-wall world. No other pin world stands an UNORDERED unit beside a wall,
// so before this one a regression that let an idle, goal-less unit cut a wall again (the GH-1907 bug) moved no determinism pin; only the
// playtest ladder saw it. One world, one reader: `determinism.test.ts` (`IDLE_WALL_WORLD_PIN`). The file name is not matched by vitest's
// `*.test.ts` glob on purpose, as `air-only-world.test-helper.ts`.
//
// The shape: a 32 x 16 field sealed by a fence column at x = 16 (breach.test.ts's `sealed()`, the same numbers), three side-1 RPG teams
// and nobody to fight:
// - IDLE stands one tile from the fence at row 12 and is never ordered;
// - ARRIVED is given a plain `move` to the tile against the fence at row 10, arrives, and has no goal left;
// - BREACHER, the control, is sent by attack-move THROUGH the fence at row 3, to a goal beyond it. It must cut the fence, so the world can
//   cut a wall and the quiet half is not quiet for want of a breach-capable weapon in reach.
// The fence tiles rows 8 to 15 are the quiet span: neither IDLE nor ARRIVED may hit one; BREACHER's hole is at row 3, far from it.

export const IDLE_WALL_WORLD_SEED = 0x2008;
export const IDLE_WALL_WORLD_TICKS = 1800; // 90 s
export const IDLE_WALL_FENCE_X = 16;
/** The fence rows neither quiet unit may touch (inclusive). */
export const IDLE_WALL_QUIET_ROWS: readonly [number, number] = [8, 15];
export const IDLE_WALL_BREACH_ROW = 3;

const FENCE = { id: 'iw_fence', name: 'Compound Wall', hp_per_tile: 200, garrison_slots: 0, rubble_cover: 1, low_profile: true, standing_cover: 2 };
const RPG: UnitTypeJson = {
  id: 'iw_rpg',
  role: 'infantry',
  hull: { hp: 300, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.4 },
  sensors: { optics: 1, sight_tiles: 10, signature: 0.7 },
  weapons: [
    { id: 'rpg7', type: 'rpg', range_tiles: 5, effective_range_tiles: 4, accuracy: 0.5, penetration: 500, damage: 300, suppression: 40, rof_per_min: 4, can_target: ['ground', 'structure'] },
  ],
};

export interface IdleWallWorld {
  readonly sim: Sim;
  /** One structure per fence tile, indexed by row. */
  readonly fence: readonly number[];
  readonly idle: number;
  readonly arrived: number;
  readonly breacher: number;
}

/** The world at tick 0, its two orders queued. */
export function idleWallWorld(): IdleWallWorld {
  const sim = new Sim({ seed: IDLE_WALL_WORLD_SEED, width: 32, height: 16, capacity: 16 });
  const type = sim.addStructureType(FENCE);
  const fence: number[] = [];
  for (let y = 0; y < sim.height; y++) fence.push(sim.addStructure(type, [y * sim.width + IDLE_WALL_FENCE_X]));
  const rpg = sim.addUnitType(RPG);
  const idle = sim.spawn(rpg, 1, fx.from(15.5), fx.from(12.5));
  const arrived = sim.spawn(rpg, 1, fx.from(10.5), fx.from(10.5));
  const breacher = sim.spawn(rpg, 1, fx.from(13.5), fx.from(IDLE_WALL_BREACH_ROW + 0.5));
  sim.queueCommand({ kind: 'move', ids: [arrived], x: fx.from(15.5), y: fx.from(10.5) });
  sim.queueCommand({ kind: 'attackMove', ids: [breacher], x: fx.from(28.5), y: fx.from(IDLE_WALL_BREACH_ROW + 0.5) });
  return { sim, fence, idle, arrived, breacher };
}

export interface IdleWallRun {
  readonly hash: number;
  /** Fire events whose shooter is IDLE or ARRIVED and whose target is a structure. */
  readonly quietShotsAtWalls: number;
  /** Fence tiles in the quiet span below full hp at the end. */
  readonly quietTilesDamaged: number;
  /** Structure hits anywhere, and whether BREACHER's fence tile went down. */
  readonly structureHits: number;
  readonly breachRowDown: boolean;
  /** Where ARRIVED ended up (x, in tiles): proof it actually reached the fence. */
  readonly arrivedX: number;
}

/** The whole replay, read out. */
export function idleWallWorldRun(): IdleWallRun {
  const w = idleWallWorld();
  const events: SimEvent[] = [];
  for (let t = 0; t < IDLE_WALL_WORLD_TICKS; t++) events.push(...w.sim.tick());
  const quiet = new Set([w.idle, w.arrived]);
  const quietShotsAtWalls = events.filter((e) => e.kind === 'fire' && quiet.has(e.shooter) && e.structure !== undefined).length;
  let quietTilesDamaged = 0;
  for (let y = IDLE_WALL_QUIET_ROWS[0]; y <= IDLE_WALL_QUIET_ROWS[1]; y++) {
    const s = w.fence[y];
    if (w.sim.structures.alive[s] === 0 || w.sim.structures.hp[s] < w.sim.structures.maxHp[s]) quietTilesDamaged++;
  }
  return {
    hash: w.sim.hash(),
    quietShotsAtWalls,
    quietTilesDamaged,
    structureHits: events.filter((e) => e.kind === 'structureHit').length,
    breachRowDown: w.sim.structures.alive[w.fence[IDLE_WALL_BREACH_ROW]] === 0,
    arrivedX: fx.toNumber(w.sim.state.posX[w.arrived]),
  };
}
