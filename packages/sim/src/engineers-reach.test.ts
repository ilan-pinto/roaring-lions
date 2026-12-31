// GH-3494: a demolition team on foot sent to GROUND within reach of a building does not end its walk short of that reach
// because a parked vehicle covers the spot. It sets its charge only within two tiles of the building (DEMO_RANGE_SQ, to
// a tile's centre), so stopped short it stands idle for good and nothing says why. Every body and distance here is a
// test-only literal.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import type { StructureTypeJson } from './structures';

const SENSORS = { optics: 1, sight_tiles: 2, signature: 1 };
const TEAM: UnitTypeJson = {
  id: 'er_team',
  role: 'engineer',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 0.4, half_width_tiles: 0.4 } },
  sensors: SENSORS,
  abilities: ['demolish'],
  demolition_time_s: 2,
};
const RIFLES: UnitTypeJson = { ...TEAM, id: 'er_rifles', role: 'infantry', abilities: [] };
const HULL: UnitTypeJson = {
  id: 'er_hull',
  role: 'mbt',
  hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 2, turn_rate_deg_s: 90, footprint: { half_length_tiles: 1.2, half_width_tiles: 0.6 } },
  sensors: SENSORS,
};
const DOZER: UnitTypeJson = { ...HULL, id: 'er_dozer', role: 'engineer', abilities: ['demolish'], demolition_time_s: 2 };

const PLACED: UnitTypeJson = {
  ...TEAM,
  id: 'er_placed',
  demolition_method: 'placed',
  placed_charge: { fuse_s: 8, blast_tiles: 2.5, damage: 300, suppression: 120, withdraw_tiles: 4 },
};

const HOUSE: StructureTypeJson = { id: 'er_house', hp_per_tile: 100 };
const f = fx.from;
const W = 32;

interface Internals {
  sweepOrder: Uint8Array;
  routed: Uint8Array;
  demoMode: Uint8Array;
  goalX: Int32Array;
  goalY: Int32Array;
}
interface Scene {
  sim: Sim;
  team: number;
  wall: number;
}
/** A wall over tiles x 12..15 of row 10 (centres at y 10.5: reach ends at y 12.5), a hull parked east-west under the
 *  clicked spot (14, 12.25), closing most of the way to it, and a team south of the hull. The hull's near side is at
 *  y 12.85, so a team stops at y 13.25: 2.75 from the wall, out of reach. */
function scene(type: UnitTypeJson = TEAM, wall: StructureTypeJson = HOUSE, hullY = 12.25): Scene {
  const sim = new Sim({ seed: 11, width: W, height: W, capacity: 8 });
  const st = sim.addStructure(sim.addStructureType(wall), [12, 13, 14, 15].map((x) => 10 * W + x));
  const team = sim.spawn(sim.addUnitType(type), 0, f(14), f(18));
  sim.spawn(sim.addUnitType(HULL), 0, f(14), f(hullY));
  return { sim, team, wall: st };
}
const send = (s: Scene, y = 12.25, kind: 'move' | 'attackMove' = 'move'): void =>
  s.sim.queueCommand({ kind, ids: [s.team], x: f(14), y: f(y), exact: true });
const run = (s: Scene, ticks: number): void => {
  for (let n = 0; n < ticks; n++) s.sim.tick();
};
const stands = (s: Scene): boolean => s.sim.structures.alive[s.wall] === 1;
const y = (s: Scene): number => s.sim.state.posY[s.team] / 65536;

describe('a demolition team sent to ground beside a wall (GH-3494)', () => {
  it.each(['move', 'attackMove'] as const)('goes on past the vehicle parked on the spot and brings the wall down (%s)', (kind) => {
    const s = scene();
    send(s, 12.25, kind);
    run(s, 600);
    expect(stands(s)).toBe(false);
  });

  it('ends its walk once it is in reach: it does not go on to rest in the middle of the vehicle', () => {
    const s = scene();
    send(s);
    let first = 0;
    for (let n = 0; n < 600 && first === 0; n++) {
      s.sim.tick();
      if (s.sim.state.demoTarget[s.team] === s.wall) first = y(s);
    }
    // In reach from y 12.5 on; one tick's step is 0.05.
    expect(first).toBeGreaterThan(12.4);
    expect(first).toBeLessThanOrEqual(12.5);
  });

  it('stops at the vehicle where it is when the wall falls while it is on its way past', () => {
    const s = scene();
    send(s);
    run(s, 110); // at the vehicle and going round it: the wall falls at tick 110 of a walk that would take 200
    const at = [s.sim.state.posX[s.team], s.sim.state.posY[s.team]];
    expect(s.sim.state.moving[s.team]).toBe(1);
    s.sim.debugDestroyStructure(s.wall);
    run(s, 200);
    expect(s.sim.state.moving[s.team]).toBe(0);
    expect(Math.hypot(s.sim.state.posX[s.team] - at[0], s.sim.state.posY[s.team] - at[1])).toBeLessThan(0.1 * 65536);
  });

  it('goes on from the vehicle to its next order, without pushing through, when the spot is only a waypoint', () => {
    const s = scene();
    send(s);
    s.sim.queueCommand({ kind: 'move', ids: [s.team], x: f(24), y: f(18), exact: true, append: true });
    let north = 99;
    for (let n = 0; n < 900; n++) {
      s.sim.tick();
      north = Math.min(north, y(s));
    }
    expect(north).toBeGreaterThan(12.9);
    expect(s.sim.state.posX[s.team] / 65536).toBeCloseTo(24, 1);
    expect(stands(s)).toBe(true);
  });

  it('stops at the vehicle as any team does when the spot is out of reach of the wall', () => {
    const s = scene(TEAM, HOUSE, 14);
    send(s, 14);
    run(s, 600);
    expect(stands(s)).toBe(true);
    expect(s.sim.state.moving[s.team]).toBe(0);
    expect(y(s)).toBeGreaterThan(14.9); // the hull's side at 14.6 and the team's 0.4, less a step
  });

  it.each([
    ['a rifle squad, which sets no charge', RIFLES, HOUSE],
    ['a team beside a protected building', TEAM, { ...HOUSE, id: 'er_hall', roe_penalty: 30 }],
    ['a team beside its own camp', TEAM, { ...HOUSE, id: 'er_camp', produces_for: 0 }],
    ['a team beside a fence', TEAM, { ...HOUSE, id: 'er_fence', low_profile: true }],
    ['a team with placed charges, which sets one only on an order', PLACED, HOUSE],
  ] as [string, UnitTypeJson, StructureTypeJson][])('leaves %s stopped at the vehicle', (_name, type, wall) => {
    const s = scene(type, wall);
    send(s);
    run(s, 600);
    expect(stands(s)).toBe(true);
    expect(s.sim.state.moving[s.team]).toBe(0);
    expect(y(s)).toBeGreaterThan(13.15);
  });

  // The walk is a job's only when the team is on its way to charge: not on these three, whose state is set here by hand.
  it.each([
    ['searching (a spot a body covers counts as searched)', (r: Internals, i: number) => (r.sweepOrder[i] = 1)],
    ['fleeing', (r: Internals, i: number) => (r.routed[i] = 1)],
    ['held from charging after a breach', (r: Internals, i: number) => (r.demoMode[i] = 2)],
  ] as [string, (r: Internals, i: number) => void][])('leaves a team %s stopped at the vehicle', (_name, set) => {
    const s = scene();
    send(s);
    const r = s.sim as unknown as Internals;
    run(s, 20); // under way, well short of the vehicle
    let north = 99;
    for (let n = 0; n < 400; n++) {
      set(r, s.team);
      r.goalX[s.team] = f(14);
      r.goalY[s.team] = f(12.25);
      s.sim.tick();
      north = Math.min(north, y(s));
    }
    expect(north).toBeGreaterThan(13.15);
    expect(stands(s)).toBe(true);
  });

  it('leaves a dozer behind a parked vehicle: a hull drives through no one', () => {
    const s = scene(DOZER);
    send(s);
    run(s, 200);
    expect(stands(s)).toBe(true);
  });
});
