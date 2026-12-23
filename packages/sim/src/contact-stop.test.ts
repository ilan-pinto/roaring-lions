// GH-2962: TODAY'S BEHAVIOUR, pinned so a change to it is deliberate. This is not a statement that it is right.
//
// The B+ half of vehicle separation (GH-421) ends a blocked leg where the hull stands when a stationary hull would
// overlap it AT ITS GOAL. It asks nothing about where the mover stands, so a goal a little way PAST a parked hull
// ends the order on the NEAR side: the vehicle stops short and the order is gone.
//
// Fixtures are unarmed, so nothing fires. Both hulls are 2 x 1 tiles (half length 1.0, half width 0.5): two of them
// nose to tail touch with their centres 2.0 tiles apart. The parked one stands at x 14, so a mover's hull at a goal
// under x 16 overlaps it, and one at 16.25 or further does not.
import { describe, expect, it } from 'vitest';
import { fx, ONE, type Fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';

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

/** A mover at x 6, a hull parked on its line at x 14, one plain move order to `goalX`, run until the order ends. */
function drive(parked: Parked, goalX: number) {
  const sim = new Sim({ seed: 1, width: 48, height: 32, capacity: 8 });
  const type = sim.addUnitType(TANK);
  const mover = sim.spawn(type, 0, fx.from(6), fx.from(LANE_Y), 0);
  const hull = sim.spawn(type, parked === 'enemy' ? 1 : 0, fx.from(PARKED_X), fx.from(LANE_Y), 0);
  if (parked === 'destroyed') sim.debugKill(hull);
  if (parked === 'hulk') sim.state.mobilityKilled[hull] = 1;
  sim.sepDiag.on = true;
  sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(goalX) as Fx, y: fx.from(LANE_Y) });
  for (let t = 0; t < 1200; t++) {
    sim.tick();
    if (sim.state.moving[mover] === 0) break;
  }
  return {
    x: sim.state.posX[mover] / ONE,
    y: sim.state.posY[mover] / ONE,
    ordered: sim.state.moving[mover] === 1,
    contactStops: sim.sepDiag.arrive,
    parkedX: sim.state.posX[hull] / ONE,
  };
}

describe('a goal just past a parked hull (GH-2962, as it behaves today)', () => {
  it.each(['friendly', 'enemy', 'hulk'] as const)('%s hull: the order ends on the near side, 3.5 tiles short', (side) => {
    const r = drive(side, 15.5);
    // Contact is at 14 - 2.0 = 12.0; the mover stops on its last free tick before it (steps are 0.15 tile).
    expect(r.x).toBeGreaterThan(11.8);
    expect(r.x).toBeLessThanOrEqual(12.0);
    expect(r.y).toBe(LANE_Y);
    expect(r.ordered).toBe(false);
    expect(r.contactStops).toBe(1);
    expect(r.parkedX).toBe(PARKED_X);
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
