// GH-2962: a goal a little way PAST a parked hull. The B+ rule of vehicle separation (GH-421) used to end the order on
// the NEAR side, because the parked hull covers the goal. The lead's ruling (22 Dec): the vehicle drives round, never
// ghosts through the hull it is passing and never ends overlapping it. Where the parked hull leaves no room on the goal,
// it ends beside it. Overlaps from other causes (halt, firing, spawn) are not this rule's.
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
  /** A second parked hull, at this point. */
  second?: { x: number; y: number };
  /** A second, appended order: the leg to `goalX` has more to come. */
  then?: { x: number; y: number };
  goalY?: number;
  /** Where the parked hull stands (x 14 unless set). */
  parkedAt?: number;
  /** The parked hull's own goal is where it stands, as one that drove there has (a spawned one has none). */
  parkedArrived?: boolean;
}

/** A mover at x 6, a hull parked on its line at x 14, one plain move order to `goalX`, run until the order ends. */
function drive(parked: Parked, goalX: number, opts: Opts = {}) {
  const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
  const type = sim.addUnitType(TANK);
  const mover = sim.spawn(type, 0, fx.from(6), fx.from(LANE_Y), 0);
  const hull = sim.spawn(type, parked === 'enemy' ? 1 : 0, fx.from(opts.parkedAt ?? PARKED_X), fx.from(LANE_Y), opts.parkedFacing ?? 0);
  if (parked === 'destroyed') sim.debugKill(hull);
  if (parked === 'hulk') sim.state.mobilityKilled[hull] = 1;
  if (opts.parkedArrived === true) {
    const g = sim as unknown as { goalX: Int32Array; goalY: Int32Array };
    g.goalX[hull] = sim.state.posX[hull];
    g.goalY[hull] = sim.state.posY[hull];
  }
  if (opts.second !== undefined) sim.spawn(type, 0, fx.from(opts.second.x), fx.from(opts.second.y), 0);
  if (opts.walled === true) for (let x = 11; x <= 17; x++) for (const y of [LANE_Y - 1, LANE_Y + 1]) sim.setBlocked(x, y, true);
  sim.sepDiag.on = true;
  sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(goalX) as Fx, y: fx.from(opts.goalY ?? LANE_Y) });
  if (opts.then !== undefined) sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(opts.then.x), y: fx.from(opts.then.y), append: true });
  let deepest = 0;
  let forced = false;
  let ticks = 0;
  for (; ticks < 1200; ticks++) {
    if (opts.valveOpen === true && !forced && sim.state.posX[mover] / ONE >= 11.8) {
      sim.state.sepWait[mover] = 60;
      forced = true;
    }
    sim.tick();
    if (parked !== 'destroyed') deepest = Math.max(deepest, depth(sim, mover, hull));
    if (sim.state.moving[mover] === 0) break;
  }
  return {
    x: sim.state.posX[mover] / ONE,
    y: sim.state.posY[mover] / ONE,
    ordered: sim.state.moving[mover] === 1,
    contactStops: sim.sepDiag.arrive,
    parkedX: sim.state.posX[hull] / ONE,
    deepest,
    ticks,
  };
}

describe('a goal just past a parked hull (GH-2962)', () => {
  it.each(['friendly', 'enemy', 'hulk'] as const)('%s hull: the mover drives round and ends beside it, never inside', (side) => {
    const r = drive(side, 15.5);
    expect(r.ordered).toBe(false);
    expect(r.x).toBeGreaterThan(13.5);
    expect(Math.abs(r.y - LANE_Y)).toBeGreaterThanOrEqual(0.99);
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
    const r = drive('friendly', goalX, { ...opts, valveOpen: true, then: { x: 15.5, y: 26 } });
    expect(r.deepest).toBeLessThan(0.001);
    expect([r.x, r.y, r.ordered]).toEqual([15.5, 26, false]);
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
