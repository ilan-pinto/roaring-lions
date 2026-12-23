// GH-2962: a goal a little way PAST a parked hull. The B+ rule of vehicle separation (GH-421) used to end the order on
// the NEAR side, because the parked hull covers the goal. The lead's ruling (22 Dec): the vehicle drives round, never
// ghosts through the hull it is passing and never ends overlapping it. Where the parked hull leaves no room on the goal,
// it ends beside it. Overlaps from other causes (halt, firing, spawn) are not this rule's.
// Since 23 Dec, where going round fails on a leg the pass-through rule (GH-2990) guards, it drives through and does not
// stop inside: see the fallback's tests below.
//
// Fixtures are unarmed, so nothing fires. Both hulls are 2 x 1 tiles (half length 1.0, half width 0.5): two of them
// nose to tail touch with their centres 2.0 tiles apart. The parked one stands at x 14, so a mover's hull at a goal
// under x 16 overlaps it, and one at 16.25 or further does not.
import { describe, expect, it } from 'vitest';
import { fx, ONE, type Fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import { capsuleOverlap, hullCapsule } from './separation';

const TANK: UnitTypeJson = {
  id: 'contact_tank',
  role: 'mbt',
  hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 3, turn_rate_deg_s: 90, footprint: { half_length_tiles: 1.0, half_width_tiles: 0.5 } },
  sensors: { optics: 1, sight_tiles: 2, signature: 1 },
};

const PARKED_X = 14;
const LANE_Y = 16;

/** `hulk`: mobility-killed, alive and unable to move. `destroyed`: gone from the sim, whatever the screen draws. */
type Parked = 'friendly' | 'enemy' | 'hulk' | 'destroyed';

/** How far the two hulls are inside each other, in tiles (0 or less: apart or touching). */
function depth(sim: Sim, i: number, j: number): number {
  const cap = new Int32Array(10);
  [i, j].forEach((k, n) => {
    const t = sim.unitTypes[sim.state.typeIdx[k]];
    hullCapsule(sim.state.posX[k], sim.state.posY[k], sim.state.facing[k], t.sepHalfLen, t.sepHalfWid, t.sepCentre, cap, n * 5);
  });
  return capsuleOverlap(cap, 0, 5, new Int32Array(4)) / ONE;
}

interface Opts {
  parkedFacing?: number;
  /** Rock along both sides of the lane beside the parked hull, so there is no way round. */
  walled?: boolean;
  /** The mover's ghost valve is forced open as it reaches the parked hull. */
  valveOpen?: boolean;
  /** The mover's start row and the parked hull's row (the lane unless set). */
  startY?: number;
  parkedY?: number;
  /** A second parked hull, at this point. */
  second?: { x: number; y: number };
  /** A second, appended order: the leg to `goalX` has more to come. */
  then?: { x: number; y: number };
  goalY?: number;
  /** Where the parked hull stands (x 14 unless set). */
  parkedAt?: number;
  /** The parked hull's own goal is where it stands, as one that drove there has (a spawned one has none). */
  parkedArrived?: boolean;
  /** The mover's leg is a sweep's, one the fallback never drives through: the hold itself, for as long as it lasts.
   *  On an ordinary leg a vehicle that cannot go round now drives through (the fallback's tests below). */
  held?: boolean;
}

function markSweeping(sim: Sim, i: number): void {
  (sim as unknown as { sweepOrder: Uint8Array }).sweepOrder[i] = 1;
}

/** A mover at x 6, a hull parked on its line at x 14, one plain move order to `goalX`, run until the order ends. */
function drive(parked: Parked, goalX: number, opts: Opts = {}) {
  const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
  const type = sim.addUnitType(TANK);
  const mover = sim.spawn(type, 0, fx.from(6), fx.from(opts.startY ?? LANE_Y), 0);
  const hull = sim.spawn(type, parked === 'enemy' ? 1 : 0, fx.from(opts.parkedAt ?? PARKED_X), fx.from(opts.parkedY ?? LANE_Y), opts.parkedFacing ?? 0);
  if (parked === 'destroyed') sim.debugKill(hull);
  if (parked === 'hulk') sim.state.mobilityKilled[hull] = 1;
  if (opts.parkedArrived === true) {
    const g = sim as unknown as { goalX: Int32Array; goalY: Int32Array };
    g.goalX[hull] = sim.state.posX[hull];
    g.goalY[hull] = sim.state.posY[hull];
  }
  const second = opts.second === undefined ? -1 : sim.spawn(type, 0, fx.from(opts.second.x), fx.from(opts.second.y), 0);
  if (opts.walled === true) for (let x = 11; x <= 17; x++) for (const y of [LANE_Y - 1, LANE_Y + 1]) sim.setBlocked(x, y, true);
  sim.sepDiag.on = true;
  sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(goalX) as Fx, y: fx.from(opts.goalY ?? LANE_Y) });
  if (opts.then !== undefined) sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(opts.then.x), y: fx.from(opts.then.y), append: true });
  let deepest = 0;
  let forced = false;
  let deepestSecond = 0;
  let nearestGoal = Infinity;
  let ticks = 0;
  for (; ticks < 1200; ticks++) {
    if (opts.valveOpen === true && !forced && sim.state.posX[mover] / ONE >= 11.8) {
      sim.state.sepWait[mover] = 60;
      forced = true;
    }
    sim.tick();
    // Set after the order is applied, which clears the flag.
    if (opts.held === true && ticks === 0) markSweeping(sim, mover);
    if (parked !== 'destroyed') deepest = Math.max(deepest, depth(sim, mover, hull));
    nearestGoal = Math.min(nearestGoal, Math.hypot(sim.state.posX[mover] / ONE - goalX, sim.state.posY[mover] / ONE - (opts.goalY ?? LANE_Y)));
    if (second >= 0) deepestSecond = Math.max(deepestSecond, depth(sim, mover, second));
    if (sim.state.moving[mover] === 0) break;
  }
  return {
    x: sim.state.posX[mover] / ONE,
    y: sim.state.posY[mover] / ONE,
    ordered: sim.state.moving[mover] === 1,
    contactStops: sim.sepDiag.arrive,
    parkedX: sim.state.posX[hull] / ONE,
    deepest,
    deepestSecond,
    nearestGoal,
    ticks,
  };
}

describe('a goal just past a parked hull (GH-2962)', () => {
  it.each(['friendly', 'enemy', 'hulk'] as const)('%s hull: the mover drives round to the ordered point, never inside', (side) => {
    const r = drive(side, 15.5);
    expect(r.ordered).toBe(false);
    expect(Math.hypot(r.x - 15.5, r.y - LANE_Y)).toBeLessThan(0.25);
    expect(r.deepest).toBeLessThan(0.001);
    expect(r.parkedX).toBe(PARKED_X);
  });

  it.each([15.0, 15.5, 15.9])('goal %s, the parked hull across the lane or along it: never inside it', (goalX) => {
    for (const parkedFacing of [0, 16384]) {
      const r = drive('friendly', goalX, { parkedFacing });
      expect(r.ordered).toBe(false);
      expect(r.x).toBeGreaterThan(PARKED_X - 0.5);
      expect(r.deepest).toBeLessThan(0.001);
    }
  });

  it('the valve already open as it arrives: still round, not through', () => {
    const r = drive('friendly', 15.5, { valveOpen: true });
    expect(r.x).toBeGreaterThan(13.5);
    expect(r.deepest).toBeLessThan(0.001);
  });

  // The three ways the first version drove through it (sim-guard read, 22 Dec).
  it.each([
    ['a second order queued behind', 15.5, {}],
    ['a second hull parked beside the lane', 15.5, { second: { x: 13.2, y: 15.05 } }],
    ['a goal off the end quarter, covered at some facings only', 15.2, { goalY: 16.8 }],
  ] as const)('the valve open, %s: never deeper into the parked hull', (_, goalX, opts) => {
    const r = drive('friendly', goalX, { ...opts, held: true, valveOpen: true, then: { x: 15.5, y: 26 } });
    expect(r.deepest).toBeLessThan(0.001);
    expect(r.deepestSecond).toBeLessThan(0.001);
    expect([r.x, r.y, r.ordered]).toEqual([15.5, 26, false]);
  });

  it('driving round one parked hull, it is never pushed into another the straight order never reached', () => {
    // The second sim-guard read: the goal is covered by the first hull only, and the way round it ends at the second's nose.
    const r = drive('friendly', 15.6, { held: true, startY: 15.9, goalY: 15.98, parkedY: 16.3, second: { x: 16, y: 14.45 } });
    expect(r.ordered).toBe(false);
    expect(r.deepest).toBeLessThan(0.001);
    expect(r.deepestSecond).toBeLessThan(0.001);
  });

  it('a waypoint under a parked hull is still driven through, whatever else is parked by it (GH-1360)', () => {
    // The second hull covers the waypoint from outside; being inside the first, it stays the taken-spot case.
    const r = drive('enemy', PARKED_X, { second: { x: 14, y: 14.7 }, then: { x: 22, y: LANE_Y }, valveOpen: true });
    expect(r.nearestGoal).toBeLessThan(0.5);
    expect([r.x, r.y, r.ordered]).toEqual([22, LANE_Y, false]);
  });

  it('a vehicle jammed in the lane well short of the covering hull is passed through as before', () => {
    // Walled in at x 13, the parked hull at x 20: the hold starts beside that hull, not on the way to it.
    const r = drive('friendly', 21.4, { parkedAt: 20, second: { x: 13, y: LANE_Y }, walled: true });
    expect(r.x).toBeGreaterThan(17);
    expect(r.deepest).toBeLessThan(0.001);
  });

  it('having started round, it is not let into a parked hull far from the one that covers its goal', () => {
    // The third sim-guard read: a wall sends the way round north, well past the covering hull, into a second one in a
    // one-tile corridor.
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const type = sim.addUnitType(TANK);
    for (let y = 6; y <= 31; y++) sim.setBlocked(15, y, true);
    for (let y = 6; y <= 11; y++) sim.setBlocked(13, y, true);
    const north = 0xc000;
    const near = sim.spawn(type, 0, fx.from(14.9), fx.from(16), north);
    const far = sim.spawn(type, 0, fx.from(14.5), fx.from(9), north);
    const mover = sim.spawn(type, 0, fx.from(14.1), fx.from(22), north);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(16.2), y: fx.from(15.9) });
    let deepest = 0;
    for (let t = 0; t < 1200; t++) {
      sim.tick();
      if (t === 0) markSweeping(sim, mover);
      deepest = Math.max(deepest, depth(sim, mover, near), depth(sim, mover, far));
      if (sim.state.moving[mover] === 0) break;
    }
    expect(deepest).toBeLessThan(0.001);
    expect(sim.state.moving[mover]).toBe(0);
  });

  it('a goal just short of the parked hull ends at contact at once, as before: there is nothing to go round', () => {
    const r = drive('friendly', 12.5);
    expect(r.ordered).toBe(false);
    expect(r.ticks).toBeLessThan(60);
    expect(r.deepest).toBeLessThan(0.001);
  });

  it('a queued next leg starts with the count a pass ran up cleared', () => {
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const mover = sim.spawn(sim.addUnitType(TANK), 0, fx.from(6), fx.from(LANE_Y), 0);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(8), y: fx.from(LANE_Y) });
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(20), y: fx.from(LANE_Y), append: true });
    sim.tick();
    sim.state.sepWait[mover] = 70;
    sim.state.sepLast[mover] = 32; // the pass mark of goal tile (8, 16)
    const queued = sim as unknown as { wpCount: ArrayLike<number> };
    for (let t = 0; t < 200 && queued.wpCount[mover] > 0; t++) sim.tick();
    expect([queued.wpCount[mover], sim.state.moving[mover]]).toEqual([0, 1]);
    expect(sim.state.sepWait[mover]).toBe(0);
  });

  // Two goals can share a mark (13 tiles east and 9 south, among others), so these three writers of a new goal drop
  // the pass themselves. Called directly: each is one private method.
  it.each(['advanceLeg', 'startRout'] as const)('%s drops a pass and its count at once, whatever the mark', (writer) => {
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const mover = sim.spawn(sim.addUnitType(TANK), 0, fx.from(6), fx.from(LANE_Y), 0);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(8), y: fx.from(LANE_Y) });
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(20), y: fx.from(LANE_Y), append: true });
    sim.tick();
    sim.state.sepWait[mover] = 70;
    sim.state.sepLast[mover] = 200;
    (sim as unknown as Record<typeof writer, (i: number) => void>)[writer](mover);
    expect([sim.state.sepWait[mover], sim.state.sepLast[mover]]).toEqual([0, 0]);
  });

  it('a goal written by anything else (a rout, a building site, a released checkpoint) drops the pass', () => {
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const mover = sim.spawn(sim.addUnitType(TANK), 0, fx.from(6), fx.from(LANE_Y), 0);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(8), y: fx.from(LANE_Y) });
    sim.tick();
    sim.state.sepWait[mover] = 70;
    sim.state.sepLast[mover] = 32; // the pass mark of goal tile (8, 16)
    sim.tick();
    expect([sim.state.sepWait[mover], sim.state.sepLast[mover]]).toEqual([70, 32]);
    (sim as unknown as { goalX: Int32Array }).goalX[mover] = fx.from(20);
    sim.tick();
    expect([sim.state.sepWait[mover], sim.state.sepLast[mover]]).toEqual([0, 0]);
  });

  it('the count a long pass ran up does not outlive the order', () => {
    // Only going round takes the count past the valve; left there, the next blocked tick ghosts with no wait at all.
    const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
    const mover = sim.spawn(sim.addUnitType(TANK), 0, fx.from(6), fx.from(LANE_Y), 0);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(8), y: fx.from(LANE_Y) });
    sim.tick();
    sim.state.sepWait[mover] = 70;
    sim.state.sepLast[mover] = 32; // the pass mark of goal tile (8, 16)
    for (let t = 0; t < 200 && sim.state.moving[mover] === 1; t++) sim.tick();
    expect(sim.state.sepWait[mover]).toBe(0);
  });

  it('queued behind a hull on the same goal tile, it waits its turn there and does not go round', () => {
    // Both goals are tile 15, and the parked hull is nearer it. The goal point is outside the hull, past it. (An
    // enemy's hull: a goal on a friendly's own tile is moved off it before the mover sets off.)
    const r = drive('enemy', 15.9, { parkedAt: 15.1, goalY: 16.8, parkedArrived: true });
    expect(r.ordered).toBe(false);
    expect(r.x).toBeLessThan(14);
  });

  it('no way round: the order still ends, on the near side and clear of it, within ten seconds', () => {
    const r = drive('friendly', 15.5, { walled: true });
    expect(r.ordered).toBe(false);
    expect(r.x).toBeLessThanOrEqual(12.01);
    expect(r.deepest).toBeLessThan(0.001);
    expect(r.ticks).toBeLessThan(200);
  });

  it('a goal inside the parked hull is the old stop on the near side', () => {
    // An enemy's hull: a goal on a friendly's own tile is moved to a free one before the mover sets off.
    const r = drive('enemy', 14.6);
    expect(r.x).toBeLessThanOrEqual(12.0);
    expect(r.ordered).toBe(false);
  });

  it('a destroyed hull has no body: the same order arrives', () => {
    const r = drive('destroyed', 15.5);
    expect([r.x, r.y, r.ordered, r.contactStops]).toEqual([15.5, LANE_Y, false, 0]);
  });

  it.each(['friendly', 'enemy', 'hulk'] as const)('%s hull, goal clear of it (16.25): the mover gets past and arrives', (side) => {
    const r = drive(side, 16.25);
    expect([r.x, r.y, r.ordered, r.contactStops]).toEqual([16.25, LANE_Y, false, 0]);
    expect(r.parkedX).toBe(PARKED_X);
  });
});

// GH-2962, the manager's two changes on top of the pass-through rule (GH-2990): a vehicle already inside a parked one
// is not held off it, and one whose way round fails drives through as it did before.
const HEAVY: UnitTypeJson = {
  id: 'contact_heavy',
  role: 'mbt',
  hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 2, turn_rate_deg_s: 45, footprint: { half_length_tiles: 1.2, half_width_tiles: 0.6 } },
  sensors: { optics: 1, sight_tiles: 2, signature: 1 },
};

function runOrder(sim: Sim, mover: number, gx: Fx, gy: Fx, watch: number[] = [], sweeping = false) {
  const deepest = watch.map(() => 0);
  sim.queueCommand({ kind: 'move', ids: [mover], x: gx, y: gy });
  let ticks = 0;
  do {
    sim.tick();
    if (sweeping && ticks === 0) markSweeping(sim, mover);
    ticks++;
    watch.forEach((j, k) => (deepest[k] = Math.max(deepest[k], depth(sim, mover, j))));
  } while (sim.state.moving[mover] === 1 && ticks < 1200);
  const short = Math.hypot(sim.state.posX[mover] - gx, sim.state.posY[mover] - gy) / ONE;
  return { short, ticks, deepest };
}

describe('a vehicle already inside a parked one can leave it (GH-2962)', () => {
  // Builder-f's two worlds, raw Q16.16: the parked hull is a TANK at 20.5,20.5. Before the drive-round both arrive.
  // On a swept leg only the release of the hull it is inside can get it out: there is no driving through.
  it.each([
    ['its own size', false, TANK, 50454, 1365847, 1359705, 17311, 1254355, 1352436],
    ['a heavier one', false, HEAVY, 42729, 1406368, 1291442, 35774, 1263141, 1415323],
    ['its own size, on a swept leg', true, TANK, 50454, 1365847, 1359705, 17311, 1254355, 1352436],
    ['a heavier one, on a swept leg', true, HEAVY, 42729, 1406368, 1291442, 35774, 1263141, 1415323],
  ] as const)('%s: it gets out and reaches the point', (_name, sweeping, type, parkedFacing, x, y, facing, gx, gy) => {
    const sim = new Sim({ seed: 5, width: 48, height: 40, capacity: 8 });
    const parkedType = sim.addUnitType(TANK);
    const moverType = type === TANK ? parkedType : sim.addUnitType(type);
    const parked = sim.spawn(parkedType, 0, 1343488 as Fx, 1343488 as Fx, parkedFacing);
    const mover = sim.spawn(moverType, 0, x as Fx, y as Fx, facing);
    expect(depth(sim, mover, parked)).toBeGreaterThan(0);
    const r = runOrder(sim, mover, gx as Fx, gy as Fx, [], sweeping);
    expect(r.short).toBeLessThan(0.3);
    // Under `SEP_INSIDE_MIN` (0.1 tile) is a graze, which no stop is refused for.
    expect(depth(sim, mover, parked)).toBeLessThan(0.1);
  });
});

/** A rock lane along y 16 from x 11 to 19, a TANK parked at x 14, a mover west of it; no way round. */
function lane(opts: { moverX?: number; second?: number } = {}) {
  const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
  const type = sim.addUnitType(TANK);
  const mover = sim.spawn(type, 0, fx.from(opts.moverX ?? 6), fx.from(LANE_Y), 0);
  const parked = sim.spawn(type, 0, fx.from(PARKED_X), fx.from(LANE_Y), 0);
  const second = opts.second === undefined ? -1 : sim.spawn(type, 0, fx.from(opts.second), fx.from(LANE_Y), 0);
  for (let x = 11; x <= 19; x++) for (const y of [LANE_Y - 1, LANE_Y + 1]) sim.setBlocked(x, y, true);
  return { sim, mover, parked, second };
}

describe('when the way round fails it drives through, and does not stop inside (GH-2962)', () => {
  // Just past the parked hull and a little to one side: near enough to count as covered (within 1.5 of its axis),
  // yet a hull standing there at the mover's facing is clear of it, so the order does not end at contact.
  it('a walled lane: the goal is reached, clear of the parked hull', () => {
    const { sim, mover, parked } = lane();
    const r = runOrder(sim, mover, fx.from(15.65), fx.from(16.9), [parked]);
    expect(r.short).toBeLessThan(0.3);
    expect(r.deepest[0]).toBeGreaterThan(0.5);
    expect(depth(sim, mover, parked)).toBeLessThan(0.1);
  });

  it('a leg the pass-through rule does not guard stays out, and ends short', () => {
    const { sim, mover, parked } = lane();
    const r = runOrder(sim, mover, fx.from(15.65), fx.from(16.9), [parked], true);
    expect(r.short).toBeGreaterThan(1);
    expect(r.deepest[0]).toBeLessThan(0.001);
  });

  it('inside one parked hull, it still is not let into another', () => {
    // Starts a quarter tile inside the first; the second stands at x 17 and covers the goal, which is the walled
    // lane's own spot three tiles on: a hull there is clear of it, so nothing but the hold keeps the mover out.
    const { sim, mover, parked, second } = lane({ moverX: 12.25, second: 17 });
    expect(depth(sim, mover, parked)).toBeGreaterThan(0.1);
    const r = runOrder(sim, mover, fx.from(18.65), fx.from(16.9), [second], true);
    expect(sim.state.posX[mover] / ONE).toBeGreaterThan(14.5);
    expect(r.deepest[0]).toBeLessThan(0.001);
  });
});
