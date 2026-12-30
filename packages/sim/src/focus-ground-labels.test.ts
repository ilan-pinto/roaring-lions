import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import { forkWitness } from './snapshot-witness';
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

// The foot labels and the vehicle labels are two sets with a flag each. Behind a wall that stops wheels only they
// differ: a man on foot has a route to the target and the buggy has none. The rifleman is spawned first, so on every
// tick his chase reads (and after a mask change rebuilds) the foot set before the buggy reads the vehicle set: a
// foot rebuild that marked the vehicle set fresh as well would hand the buggy labels nobody built.
describe('focus: a man on foot and a vehicle read their own ground (GH-2978 on the joined tree)', () => {
  it('sent at one target across a wall that stops wheels, the rifleman crosses and the buggy holds at the wall', () => {
    const sim = new Sim({ seed: 3, width: W, height: H, capacity: 16 });
    const type = sim.addStructureType(wallType('wheeled'));
    for (let y = 0; y < H; y++) sim.addStructure(type, [y * W + WALL_X]);
    const RIFLES: UnitTypeJson = { ...POST, id: 'rifles', mobility: { speed_tiles_s: 1.5 }, sensors: { optics: 1, sight_tiles: 20, signature: 0.6 }, weapons: [GUN as never] };
    const rifles = sim.spawn(sim.addUnitType(RIFLES), 0, fx.from(12.5), fx.from(ROW - 1.5));
    const buggy = sim.spawn(sim.addUnitType(BUGGY), 0, fx.from(8.5), fx.from(ROW + 0.5));
    const man = sim.spawn(sim.addUnitType(POST), 1, fx.from(30.5), fx.from(ROW + 0.5));
    expect(rifles).toBeLessThan(buggy);
    sim.identifyTo(0, man);
    sim.queueCommand({ kind: 'attack', ids: [rifles, buggy], target: man });
    for (let t = 0; t < 600; t++) {
      sim.identifyTo(0, man);
      sim.tick();
    }
    expect(fx.toNumber(sim.state.posX[rifles])).toBeGreaterThan(WALL_X + 1);
    expect(fx.toNumber(sim.state.posX[buggy])).toBe(WALL_X - 0.5);
    expect(sim.state.moving[buggy]).toBe(0);
  });
});

// The two label sets are rebuilt on first use after a mask moves, and a flag each says whether a set is fresh. A
// restored world gets its flags cleared (`restoreFieldPool`), so a real restore reads no stale label. The fork
// witness asks for more: it restores B from A's snapshot at tick T and then fills every `scratch` row with rubbish,
// to prove nothing reads one before writing it. With the flags as booleans the rubbish was `true`: B took rubbish
// labels for fresh ones, saw no difference between its own ground and the target's, drove at the wall and left A
// on the first tick after the cut. A flag is now fresh at one exact number only, so rubbish reads as stale and B
// rebuilds. No shipped witness world held a chase with no route, which is how this went unseen.
describe('focus: the ground labels under the fork witness (GH-2978 on the joined tree)', () => {
  for (const blocks of ['wheeled', 'all'] as const) {
    for (const poison of [false, true]) {
      it(`a wall that stops ${blocks === 'all' ? 'everything' : 'wheels'}, a chase with no route, cut at tick 60${poison ? ', scratch rows poisoned' : ''}: the restored world plays on as the first`, () => {
        const verdict = forkWitness({
          build: () => {
            const w = world(blocks, false);
            return { sim: w.sim, man: w.man, buggy: w.buggy };
          },
          drive: (w) => w.sim.identifyTo(0, w.man),
          T: 60,
          horizon: 300,
          hashEvery: 1,
          poison,
        });
        expect(verdict.hashDivergedAt).toBeNull();
        expect(verdict.encodingEqualAtEnd).toBe(true);
        // The chase the cut went through is the one this file is about: B holds at the wall, its order live.
        expect(fx.toNumber(verdict.b.sim.state.posX[verdict.b.buggy])).toBe(WALL_X - 0.5);
        expect(verdict.b.sim.state.focusTarget[verdict.b.buggy]).toBe(verdict.b.man);
      });
    }
  }
});
