// GH-2962: a vehicle is held off a parked vehicle that covers its goal. Two kinds of leg end at their work and must
// not be ended by that hold, because the order then never does its work:
//   - a build leg (a D9 walking to the tile beside its site): held 1.5 tiles or more short, it stood with its order
//     kept and the site was never built;
//   - a sweep leg (an attack-move that asked to sweep, walking to the last place an enemy was seen): held more than
//     the 1.5 tiles it searches from, it was sent to the same spot again, for good.
// Such a leg still goes round a parked vehicle where it can. Where it cannot (the parked vehicle is not passed on
// the way to the goal, or the pass's count is full) the hold gives way to what the sim did before it: the contact
// stop, or the valve.
//
// Every world here is a literal: positions are raw Q16.16, as a fuzz of 600 printed them. The numbers of the sim
// before the hold-off (GH-421's separation alone) and of the hold-off without this rule are beside each assertion.
import { describe, expect, it } from 'vitest';
import { ONE, type Fx } from './fixed';
import { capsuleOverlap, hullCapsule } from './separation';
import { Sim, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';

const SENSORS = { optics: 1, sight_tiles: 2, signature: 1 };
/** The Lavi's footprint (GH-421). */
const LAVI: UnitTypeJson = {
  id: 'w_lavi', role: 'mbt', hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 1.03, half_width_tiles: 0.57, centre_along_tiles: -0.22 } },
  sensors: SENSORS,
};
/** The D9's footprint and its authored `wheeled`: a builder that is a hull to the separation rules. */
const DOZER: UnitTypeJson = {
  id: 'w_dozer', role: 'engineer', hull: { hp: 2000, armor: { front: 100, side: 100, rear: 100 } },
  mobility: { speed_tiles_s: 1, wheeled: true, footprint: { half_length_tiles: 1.14, half_width_tiles: 0.73 } },
  sensors: SENSORS, abilities: ['construct'], construct_rate: 1,
};
const FOE: UnitTypeJson = {
  id: 'w_foe', role: 'infantry', hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } }, mobility: { speed_tiles_s: 1 }, sensors: SENSORS,
};
/** A 1 x 1 work that takes 10 s to raise. */
const WORK: StructureTypeJson = {
  id: 'w_work', hp_per_tile: 100, garrison_slots: 0, rubble_cover: 1, buildable: { footprint: [1, 1], build_time_s: 10, cost: { logistics: 1 } },
};

type Body = readonly [x: number, y: number, facing: number];
type Tile = readonly [number, number];

/** How far the bodies of i and j overlap, in tiles; negative is the gap between them. */
function depth(sim: Sim, i: number, j: number): number {
  const cap = new Int32Array(10);
  [i, j].forEach((k, n) => {
    const t = sim.unitTypes[sim.state.typeIdx[k]];
    hullCapsule(sim.state.posX[k], sim.state.posY[k], sim.state.facing[k], t.sepHalfLen, t.sepHalfWid, t.sepCentre, cap, n * 5);
  });
  return capsuleOverlap(cap, 0, 5, new Int32Array(4)) / ONE;
}

function parkedLavis(sim: Sim, lavi: number, parked: readonly Body[]): number[] {
  return parked.map(([x, y, f]) => {
    const id = sim.spawn(lavi, 0, x as Fx, y as Fx, f as Fx);
    sim.state.mobilityKilled[id] = 1;
    return id;
  });
}

/** Stuck Lavis, walls, and a D9 ordered to raise a 1 x 1 work on tile (18, 16). Returns the tick it was finished
 *  (-1: never, in 700 ticks) and where the D9 stood at the end. */
function build(parked: readonly Body[], d9At: Body, walls: readonly Tile[]) {
  const sim = new Sim({ seed: 9, width: 40, height: 32, capacity: 16 });
  const lavi = sim.addUnitType(LAVI);
  const dozer = sim.addUnitType(DOZER);
  const work = sim.addStructureType(WORK);
  for (const [x, y] of walls) sim.setBlocked(x, y, true);
  parkedLavis(sim, lavi, parked);
  const d9 = sim.spawn(dozer, 0, d9At[0] as Fx, d9At[1] as Fx, d9At[2] as Fx);
  sim.queueCommand({ kind: 'construct', ids: [d9], structType: work, x: 18, y: 16 });
  let done = -1;
  for (let t = 0; t < 700 && done < 0; t++) for (const e of sim.tick()) if (e.kind === 'structureComplete') done = t;
  return { done, x: sim.state.posX[d9] / ONE, y: sim.state.posY[d9] / ONE };
}

describe('a D9 sent to build is not stopped short of its site by the hold-off (GH-2962)', () => {
  // The site's approach tile is (17, 16), its centre (17.5, 16.5). A stuck Lavi at (16.59, 15.29) covers that point for
  // a D9's hull; a second, at (15.67, 18.20), stands in the D9's way from the west.
  //   before the hold-off: the D9 waits out the valve against the second Lavi, drives on and builds: finished at tick 465.
  //   the hold-off alone: held off the first Lavi from tick 201, its leg is ended at tick 217 at (15.10, 16.70), 2.4 tiles
  //     from the tile: it keeps its order and the work is never raised.
  it('open ground, two stuck Lavis: the work is finished at tick 465, as it was before the hold-off', () => {
    const r = build([[1087440, 1002368, 1200], [1027145, 1192872, 51894]], [362332, 1171176, 0], []);
    expect(r.done).toBe(465);
    expect([r.x, r.y]).toEqual([17.5, 16.5]);
  });

  // Three stuck Lavis and six rocks. Before the hold-off: tick 472. The hold-off alone: never, the D9 at (16.14, 16.96).
  it('rocks and three stuck Lavis: finished at tick 472, as it was before the hold-off', () => {
    const r = build(
      [[992643, 1050432, 27569], [1335525, 921345, 25947], [1163711, 1215455, 8011]],
      [514294, 1283181, 0],
      [[13, 21], [21, 20], [21, 14], [17, 22], [12, 20], [17, 12]]
    );
    expect(r.done).toBe(472);
  });

  // What the hold-off gained stays. Before it the contact stop ended this D9's leg at (16.08, 14.07), against a Lavi
  // that covers the approach point, and the work was never raised; held off that Lavi it goes round, and builds.
  it('a D9 that builds only because it goes round still does: finished at tick 492', () => {
    const r = build(
      [[1181174, 1016191, 7775], [1000789, 1159906, 40509], [1078350, 1253890, 11061]],
      [445216, 690207, 0],
      [[20, 19], [14, 16], [19, 11], [19, 16], [15, 15], [14, 16]]
    );
    expect(r.done).toBe(492);
  });
});

/** Stuck Lavis and a Lavi on a sweeping attack-move, with one thing to search: the place side 0 last saw an enemy
 *  (written by hand; the enemy itself stands far off, out of sight). Returns the tick the place was searched (-1:
 *  never, in 800 ticks), how deep the sweeper ever stood in a parked Lavi, and whether it is under way at the end. */
function sweep(spot: readonly [number, number], parked: readonly Body[], from: Body) {
  const sim = new Sim({ seed: 9, width: 40, height: 32, capacity: 16 });
  const lavi = sim.addUnitType(LAVI);
  const foeType = sim.addUnitType(FOE);
  const others = parkedLavis(sim, lavi, parked);
  const sweeper = sim.spawn(lavi, 0, from[0] as Fx, from[1] as Fx, from[2] as Fx);
  const foe = sim.spawn(foeType, 1, (37.5 * ONE) as Fx, (2.5 * ONE) as Fx, 0 as Fx);
  const seen = sim as unknown as { lastSeenValid: Uint8Array; lastSeenX: Int32Array; lastSeenY: Int32Array };
  seen.lastSeenValid[foe] = 1; // side 0's row
  seen.lastSeenX[foe] = spot[0];
  seen.lastSeenY[foe] = spot[1];
  // One tile east, then the sweep: from there the sim sends it to the place.
  sim.queueCommand({ kind: 'attackMove', ids: [sweeper], x: (from[0] + ONE) as Fx, y: from[1] as Fx, sweep: true });
  let searched = -1;
  let deepest = -Infinity;
  for (let t = 0; t < 800; t++) {
    sim.tick();
    if (searched < 0 && seen.lastSeenValid[foe] === 0) searched = t;
    for (const j of others) deepest = Math.max(deepest, depth(sim, sweeper, j));
  }
  return { searched, deepest, moving: sim.state.moving[sweeper] };
}

describe('a sweeper is not held off the place it was sent to search (GH-2962)', () => {
  // The place is (17.43, 17.37). Three stuck Lavis stand round it; the one at (16.06, 16.16) covers it for a hull.
  //   before the hold-off: the sweeper reaches the place and searches it at tick 260.
  //   the hold-off alone: held off 3 tiles short, its leg ended, sent again, 36 times in 1,600 ticks; never searched.
  it('three stuck Lavis round the place: searched at tick 262, and the sweep is over', () => {
    const r = sweep([1142608, 1138476], [[1052607, 1059334, 62148], [1083916, 1004775, 26286], [1011564, 1201345, 329]], [419783, 1195380, 0]);
    expect(r.searched).toBe(262);
    expect(r.moving).toBe(0);
  });

  // Two stuck Lavis. Before the hold-off: searched at tick 282. The hold-off alone: never, sent again 67 times.
  it('two stuck Lavis: searched at tick 282, as before the hold-off', () => {
    const r = sweep([1117657, 1111926], [[988468, 1011280, 44006], [1111102, 1202264, 37704]], [456139, 704660, 0]);
    expect(r.searched).toBe(282);
  });

  // What the hold-off gained stays: before it the contact stop ended this sweeper's leg 1.8 tiles from the place, for
  // good. Going round, it gets within reach and searches (tick 309 with the hold-off alone, 338 with this rule).
  it('a sweeper that searches only because it goes round still does, never more than 0.1 tile inside a parked Lavi', () => {
    const r = sweep([1294453, 1156534], [[1210935, 1215909, 7802], [1400409, 1102286, 20440]], [509441, 640484, 0]);
    expect(r.searched).toBe(338);
    expect(r.deepest).toBeLessThan(0.1);
  });
});
