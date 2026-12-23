// GH-2962: a vehicle is held off a parked vehicle that covers its goal. A build leg (a D9 walking to the tile beside
// its site) ends at its work and must not be ended by that hold: held 1.5 tiles or more short, it stood with its order
// kept and the site was never built. It still goes round a parked vehicle where it can. Where it cannot (the parked
// vehicle is not passed on the way to the goal, or the pass's count is full) the hold gives way to what the sim did
// before it: the contact stop, or the valve.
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
 *  (-1: never, in 700 ticks), where the D9 stood at the end and how far inside a stuck Lavi it stood there.
 *  `otherFirst`: a second D9, far off at (30.5, 5.5), is first ordered to raise a work of its own on tile (33, 5), so
 *  the work watched here is the second site in the table, not the first. */
function build(parked: readonly Body[], d9At: Body, walls: readonly Tile[], watch?: (tick: number, sim: Sim, d9: number) => void, otherFirst = false) {
  const sim = new Sim({ seed: 9, width: 40, height: 32, capacity: 16 });
  const lavi = sim.addUnitType(LAVI);
  const dozer = sim.addUnitType(DOZER);
  const work = sim.addStructureType(WORK);
  for (const [x, y] of walls) sim.setBlocked(x, y, true);
  const others = parkedLavis(sim, lavi, parked);
  const d9 = sim.spawn(dozer, 0, d9At[0] as Fx, d9At[1] as Fx, d9At[2] as Fx);
  if (otherFirst) {
    const other = sim.spawn(dozer, 0, (30.5 * ONE) as Fx, (5.5 * ONE) as Fx, 0 as Fx);
    sim.queueCommand({ kind: 'construct', ids: [other], structType: work, x: 33, y: 5 });
  }
  sim.queueCommand({ kind: 'construct', ids: [d9], structType: work, x: 18, y: 16 });
  const mine = otherFirst ? 1 : 0;
  let done = -1;
  for (let t = 0; t < 700 && done < 0; t++) {
    for (const e of sim.tick()) if (e.kind === 'structureComplete' && e.site === mine) done = t;
    watch?.(t, sim, d9);
  }
  const inside = Math.max(...others.map((j) => depth(sim, d9, j)));
  return { done, x: sim.state.posX[d9] / ONE, y: sim.state.posY[d9] / ONE, inside };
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
    expect(r.inside).toBeLessThan(0); // and it stands clear of both Lavis there
  });

  // Three stuck Lavis and six rocks. Before the hold-off: tick 472. The hold-off alone: never, the D9 at (16.14, 16.96).
  it('rocks and three stuck Lavis: finished at tick 472, as it was before the hold-off', () => {
    const r = build(
      [[992643, 1050432, 27569], [1335525, 921345, 25947], [1163711, 1215455, 8011]],
      [514294, 1283181, 0],
      [[13, 21], [21, 20], [21, 14], [17, 22], [12, 20], [17, 12]]
    );
    expect(r.done).toBe(472);
    expect(r.inside).toBeLessThan(0);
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
    expect(r.inside).toBeLessThan(0);
  });

  // The way round tried and failed. Held off a stuck Lavi at (16.66, 14.61) that covers the approach point, the D9 goes
  // round on a pass, and the pass's count is full (80) at tick 269 with the D9 still at (15.20, 15.31), 2.6 tiles short.
  //   before the hold-off: finished at tick 496.
  //   the hold-off alone: the pass ends the leg there, and the work is never raised.
  //   with this rule: on the full count the hold gives way and the pass is dropped with it, so the count is paid off
  //     again on the free ticks that follow (73 at tick 303, seven free ticks on) and the D9 is an ordinary mover once
  //     more; its leg ends at contact at (17.05, 15.51), in reach of the site, and the work is finished at tick 511.
  // The price, the same as before the hold-off: it builds from 0.92 tile inside that Lavi. A build leg is not one the
  // pass-through rule clears (cleared out of reach of its site, it would not build).
  it('a pass that runs out of count gives way too, and is dropped: finished at tick 511', () => {
    const state: number[][] = [];
    const r = build(
      [[1092141, 957263, 5469], [1091575, 1059732, 56097]],
      [384793, 628177, 0],
      [[20, 22], [17, 22], [16, 16], [23, 12], [20, 17], [22, 20]],
      (t, sim, d9) => {
        if (t === 269 || t === 303) state.push([t, sim.state.sepWait[d9], sim.state.sepLast[d9]]);
      }
    );
    expect(state).toEqual([[269, 80, 1], [303, 73, 0]]);
    expect(r.done).toBe(511);
    expect(r.inside).toBeGreaterThan(0.9);
    expect(r.inside).toBeLessThan(0.95);
  });

  // The first world again, with its work the second site in the table (a D9 far off was given a work of its own
  // first). The rule reads "has a site", not a site's number.
  it('the same for a work that is not the first site: finished at tick 465', () => {
    const r = build([[1087440, 1002368, 1200], [1027145, 1192872, 51894]], [362332, 1171176, 0], [], undefined, true);
    expect(r.done).toBe(465);
    expect(r.inside).toBeLessThan(0);
  });

  // Sim-guard's world (the read of 23 Dec). Three stuck Lavis stand between the D9 and its tile. The pass's count fills,
  // the hold gives way, the D9 drives into the Lavi in its way -- and the contact stop would then end its leg there,
  // 1.19 tiles inside it at (15.41, 16.27) and out of reach of the site: deep in a hull AND nothing built, which is worse
  // than either sim before (both stop clear, at (13.96, 16.03) and (14.21, 16.27), and never build).
  // So the contact stop does not end a builder's leg halfway through a hull on a full count, as it does not end a
  // guarded mover's: it goes on, in reach of its site, and the work is finished at tick 477.
  // The price, pinned as it is: it builds from 1.14 tiles inside the Lavi. Nothing clears a builder out of a hull.
  it('driven in on a full count, its leg is not ended halfway through the hull: finished at tick 477', () => {
    const r = build([[1200614, 1117995, 38371], [1054515, 1078768, 9919], [1063120, 1147762, 9219]], [429215, 751291, 0], []);
    expect(r.done).toBe(477);
    expect(r.inside).toBeGreaterThan(1.1);
    expect(r.inside).toBeLessThan(1.2);
    // And the same for a work that is not the first site.
    const second = build([[1200614, 1117995, 38371], [1054515, 1078768, 9919], [1063120, 1147762, 9219]], [429215, 751291, 0], [], undefined, true);
    expect(second.done).toBe(477);
  });
});
