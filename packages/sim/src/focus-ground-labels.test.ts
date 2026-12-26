import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';

// GH-2978, read on the joined epoch-11 tree. A chase to a target with no route holds on the nearest ground the
// chaser can reach, and that ground is read off labels the sim rebuilds only when a mask has moved
// (`recomputeFields` marks them stale). focus.test.ts and separation.test.ts move the masks by hand (`setBlocked`,
// `setBoulder`), which recomputes in full. A STRUCTURE that is raised, removed or destroyed takes the repair path
// instead (`recomputeFields('closed' | 'opened')`), and nothing held that path to the labels: with the labels
// marked stale on a full recompute only, every test GH-2978 brought stayed green. On the joined tree that path
// is play: engineers raise and cut barriers (GH-73), and a wall comes down under fire.
//
// The world: a wall down column 20 of a 40 x 24 map, a wheeled buggy (gun reach 2) west of it at row 12 and a
// man east of it at (30.5, 12.5), identified to the buggy's side every tick, with an `attack` order on him. The
// wall is built twice: of a barrier that stops wheels only (`barrierWheel`, the vehicle mask) and of one that
// stops everything (`blocked`).

const GUN = { id: 'g', type: 'hmg', range_tiles: 2, effective_range_tiles: 1.5, accuracy: 0.5, penetration: 5, damage: 1, suppression: 1, rof_per_min: 60 };
const BUGGY: UnitTypeJson = {
  id: 'buggy',
  role: 'apc',
  hull: { hp: 800, armor: { front: 30, side: 30, rear: 30 } },
  mobility: { speed_tiles_s: 2, wheeled: true },
  sensors: { optics: 1, sight_tiles: 20, signature: 0.8 },
  weapons: [GUN as never],
};
const POST: UnitTypeJson = {
  id: 'post',
  role: 'infantry',
  hull: { hp: 9000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0 },
  sensors: { optics: 1, sight_tiles: 1, signature: 0.6 },
  weapons: [],
};
const W = 40;
const H = 24;
const WALL_X = 20;
const ROW = 12;

type Blocks = 'wheeled' | 'all';

function wallType(blocks: Blocks): StructureTypeJson {
  return {
    id: `wall_${blocks}`,
    hp_per_tile: 300,
    rubble_cover: 1,
    per_tile: true,
    low_profile: true,
    standing_cover: 2,
    barrier: blocks === 'wheeled' ? { blocks, foot_cost: 20 } : { blocks },
  } as StructureTypeJson;
}

/** The wall, whole (`gapOpen` false) or with the tile on the buggy's row left out. */
function world(blocks: Blocks, gapOpen: boolean) {
  const sim = new Sim({ seed: 3, width: W, height: H, capacity: 16 });
  const type = sim.addStructureType(wallType(blocks));
  let segment = -1;
  for (let y = 0; y < H; y++) {
    if (y === ROW && gapOpen) continue;
    const s = sim.addStructure(type, [y * W + WALL_X]);
    if (y === ROW) segment = s;
  }
  const buggy = sim.spawn(sim.addUnitType(BUGGY), 0, fx.from(8.5), fx.from(ROW + 0.5));
  const man = sim.spawn(sim.addUnitType(POST), 1, fx.from(30.5), fx.from(ROW + 0.5));
  sim.identifyTo(0, man);
  sim.queueCommand({ kind: 'attack', ids: [buggy], target: man });
  const run = (ticks: number): void => {
    for (let t = 0; t < ticks; t++) {
      sim.identifyTo(0, man);
      sim.tick();
    }
  };
  const x = (): number => fx.toNumber(sim.state.posX[buggy]);
  return { sim, type, segment, buggy, man, run, x };
}

describe('focus: a structure that opens or closes the way moves the chase with it (GH-2978 on the joined tree)', () => {
  for (const blocks of ['wheeled', 'all'] as const) {
    it(`a wall that stops ${blocks === 'all' ? 'everything' : 'wheels'}: the buggy holds at it, and drives in when the segment is removed`, () => {
      const w = world(blocks, false);
      w.run(400);
      // The centre of the last tile it can reach, on its own row.
      expect(w.x()).toBe(WALL_X - 0.5);
      expect(w.sim.state.moving[w.buggy]).toBe(0);
      w.sim.removeStructure(w.segment);
      w.run(400);
      // Through the gap, and stopped in reach of the man (2 tiles).
      expect(w.x()).toBeGreaterThan(27);
      expect(w.sim.state.focusTarget[w.buggy]).toBe(w.man);
    });

    it(`a wall that stops ${blocks === 'all' ? 'everything' : 'wheels'}: the buggy holds at it, and drives in when the segment is destroyed`, () => {
      const w = world(blocks, false);
      w.run(400);
      expect(w.x()).toBe(WALL_X - 0.5);
      w.sim.debugDestroyStructure(w.segment);
      w.run(400);
      expect(w.x()).toBeGreaterThan(27);
    });

    it(`a wall that stops ${blocks === 'all' ? 'everything' : 'wheels'}: a gap closed while the chase is under way stops the buggy at the wall, at rest`, () => {
      const w = world(blocks, true);
      w.run(40);
      // Under way, and still short of the wall.
      expect(w.x()).toBeGreaterThan(8.5);
      expect(w.x()).toBeLessThan(WALL_X - 2);
      w.sim.addStructure(w.type, [ROW * W + WALL_X]);
      w.run(600);
      expect(w.x()).toBe(WALL_X - 0.5);
      expect(w.sim.state.moving[w.buggy]).toBe(0);
    });
  }
});
