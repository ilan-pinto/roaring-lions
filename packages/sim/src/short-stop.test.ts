// GH-3451: a stopped body keeps the place it was bound for, and `sepAtContact` reads one bound for the same tile and nearer
// to it as the head of a queue there: the next unit sent to that tile ends its order behind it. GH-3293 answered that for a
// halt and GH-3341 for a knocked-out hull. These are the other stops on the way: a unit that fires on an order from where it
// stands, one whose fire order is over, and the jobs that stop a team in reach of its work.
// The sim imports no data, so every type is a TEST-ONLY literal.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import { FIELD_FIX_TICKS } from './tuning';

const f = fx.from;
const n = fx.toNumber;
const GUN = { id: 'gun', type: 'small_arms', range_tiles: 12, effective_range_tiles: 12, accuracy: 0.6, penetration: 8, damage: 1, suppression: 0, rof_per_min: 60 };
const TEAM: UnitTypeJson = {
  id: 'ss_team',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.6, footprint: { half_length_tiles: 0.45, half_width_tiles: 0.45 } },
  sensors: { optics: 1, sight_tiles: 14, signature: 1 },
  abilities: ['demolish', 'tunnel_charge'],
  weapons: [GUN],
} as unknown as UnitTypeJson;
const TANK: UnitTypeJson = {
  ...TEAM,
  id: 'ss_tank',
  role: 'mbt',
  hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 2, turn_rate_deg_s: 90, footprint: { half_length_tiles: 1, half_width_tiles: 0.5 } },
} as unknown as UnitTypeJson;
const FOE: UnitTypeJson = {
  id: 'ss_foe',
  role: 'infantry',
  hull: { hp: 30000, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 0 },
  sensors: { optics: 0, sight_tiles: 0, signature: 1 },
} as unknown as UnitTypeJson;

/** The unit's ordered target, or -1. */
const focusOf = (sim: Sim, id: number): number => (sim as unknown as { focusTarget: Int32Array }).focusTarget[id];
interface World {
  sim: Sim;
  /** The first unit, standing at (8.5, 12.5), its order not yet given. */
  first: number;
}
const goalOf = (sim: Sim, id: number): [number, number] => {
  const g = sim as unknown as { goalX: Int32Array; goalY: Int32Array };
  return [n(g.goalX[id]), n(g.goalY[id])];
};
const run = (sim: Sim, ticks: number): void => {
  for (let t = 0; t < ticks; t++) sim.tick();
};
/** Sends the first unit off, and stops it on the way. Returns the place it was sent to. */
type Stop = (w: World) => [number, number];

/** An enemy at (32.5, 12.5), an order to fire on it, and the unit standing in reach. */
const fires = ({ sim, first }: World): number => {
  const foe = sim.spawn(sim.addUnitType(FOE), 1, f(32.5), f(12.5));
  // A spotter off the line, so the enemy is identified from the start.
  sim.spawn(sim.addUnitType({ ...FOE, id: 'ss_eye', sensors: { optics: 3, sight_tiles: 14, signature: 0.01 } } as unknown as UnitTypeJson), 0, f(32.5), f(21.5));
  run(sim, 60);
  sim.queueCommand({ kind: 'attack', ids: [first], target: foe });
  run(sim, 400);
  return foe;
};
const AT_FOE: [number, number] = [32.5, 12.5];
/** A hull halfway to (32.5, 12.5), its running gear just knocked out, as a hit leaves it. */
const stuck = ({ sim, first }: World): void => {
  sim.queueCommand({ kind: 'move', ids: [first], x: f(32.5), y: f(12.5), exact: true });
  run(sim, 100);
  sim.state.mobilityKilled[first] = 1;
  sim.state.moving[first] = 0;
  (sim as unknown as { fieldRef: Int32Array }).fieldRef[first] = -1;
};
const STOPS: Record<string, Stop> = {
  'firing on an order': (w) => {
    const foe = fires(w);
    expect(focusOf(w.sim, w.first)).toBe(foe);
    return AT_FOE;
  },
  'its target dead': (w) => {
    w.sim.debugKill(fires(w));
    run(w.sim, 2);
    expect(focusOf(w.sim, w.first)).toBe(-1);
    return AT_FOE;
  },
  'its fire order replaced by one that moves nobody': (w) => {
    fires(w);
    w.sim.queueCommand({ kind: 'smoke', ids: [w.first], x: f(20.5), y: f(3.5) });
    run(w.sim, 2);
    expect(focusOf(w.sim, w.first)).toBe(-1);
    return AT_FOE;
  },
  'at the house it demolishes': ({ sim, first }) => {
    const tiles: number[] = [];
    for (let y = 9; y < 16; y++) for (let x = 29; x < 36; x++) tiles.push(y * sim.width + x);
    const house = sim.addStructure(sim.addStructureType({ id: 'h', name: 'h', hp_per_tile: 1, garrison_slots: 0, rubble_cover: 0 }), tiles);
    sim.queueCommand({ kind: 'demolish', ids: [first], structure: house });
    sim.tick();
    const goal = goalOf(sim, first);
    run(sim, 1200);
    expect((sim as unknown as { stAlive: Uint8Array }).stAlive[house]).toBe(0); // the job is done and the place is open ground
    return goal;
  },
  'at the tunnel it charges': ({ sim, first }) => {
    const route = sim.addTunnel({ id: 't', points: [[32, 12], [44, 12]], dig_tiles_per_s: 1, pre_dug: true, side: 1 });
    sim.identifyTunnelTo(0, route);
    sim.queueCommand({ kind: 'chargeTunnel', ids: [first], tunnel: route });
    sim.tick();
    const goal = goalOf(sim, first);
    run(sim, 1200);
    return goal;
  },
  'stuck on the way, and put right by its crew': (w) => {
    stuck(w);
    run(w.sim, FIELD_FIX_TICKS + 5);
    expect(w.sim.state.mobilityKilled[w.first]).toBe(0);
    return AT_FOE;
  },
  'stuck on the way, and put right by a workshop': (w) => {
    stuck(w);
    const shop = w.sim.addStructureType({ id: 'shop', hp_per_tile: 300, aura: { area: [{ radius: 6, affects: 'vehicle', repair_per_s: 0.01, repair_components_s: 5 }] } });
    w.sim.addStructure(shop, [16 * w.sim.width + (w.sim.state.posX[w.first] >> 16)], { owner: 0 });
    run(w.sim, 200);
    expect(w.sim.state.mobilityKilled[w.first]).toBe(0);
    return AT_FOE;
  },
};

/** Near the place, or truly blocked there: nose to nose with the enemy who stands on it (a tank's half length and his), or a
 *  tank held off a tile the first one's hull lies across. Before the rule the nearest of these was 3.0 tiles short. */
const NEAR = 2;

describe('a unit sent to the tile another was stopped short of goes on to it', () => {
  const TYPES = { squad: TEAM, tank: TANK };
  const CASES = Object.keys(STOPS).flatMap((stop) =>
    (['squad', 'tank'] as const).flatMap((a) =>
      (['squad', 'tank'] as const).filter(() => !(stop.startsWith('stuck') && a === 'squad')).map((b) => [stop, a, b] as const)
    )
  );
  it.each(CASES)('%s: a %s, then a %s', (stop, a, b) => {
    const sim = new Sim({ seed: 3, width: 48, height: 26, capacity: 16, humanHeld: [true, false] });
    const ta = sim.addUnitType(TYPES[a]);
    const tb = a === b ? ta : sim.addUnitType(TYPES[b]);
    const first = sim.spawn(ta, 0, f(8.5), f(12.5), 0);
    const [gx, gy] = STOPS[stop]({ sim, first });
    const at = [sim.state.posX[first], sim.state.posY[first]];
    expect(sim.state.moving[first]).toBe(0);
    expect(Math.hypot(n(at[0]) - gx, n(at[1]) - gy)).toBeGreaterThan(1.9); // it stands short of the place
    const order = focusOf(sim, first);
    const next = sim.spawn(tb, 0, f(4.5), f(12.5), 0);
    sim.queueCommand({ kind: 'move', ids: [next], x: f(gx), y: f(gy), exact: true });
    run(sim, 1100);
    const left = Math.hypot(n(sim.state.posX[next]) - gx, n(sim.state.posY[next]) - gy);
    expect(sim.state.moving[next]).toBe(0);
    expect(left).toBeLessThanOrEqual(NEAR);
    // The first one is not disturbed: it stands where it stood, on the order it had.
    expect([sim.state.moving[first], sim.state.posX[first], sim.state.posY[first], focusOf(sim, first)]).toEqual([0, ...at, order]);
  });
});

// The firing unit's own order, as before: it stands and fires while the target is in reach, goes after it when it leaves,
// and takes no part in anybody's queue on the way.
describe('the unit that fires keeps its own order', () => {
  it.each([['squad', TEAM], ['tank', TANK]] as const)('a %s goes after the enemy when he leaves, with another unit gone past it', (_n, type) => {
    const sim = new Sim({ seed: 3, width: 64, height: 26, capacity: 16, humanHeld: [true, false] });
    const t = sim.addUnitType(type);
    const first = sim.spawn(t, 0, f(8.5), f(12.5), 0);
    const foe = sim.spawn(sim.addUnitType({ ...FOE, id: 'ss_runner', mobility: { speed_tiles_s: 1 } } as unknown as UnitTypeJson), 1, f(32.5), f(12.5));
    sim.spawn(sim.addUnitType({ ...FOE, id: 'ss_eye', sensors: { optics: 3, sight_tiles: 30, signature: 0.01 } } as unknown as UnitTypeJson), 0, f(40.5), f(21.5));
    run(sim, 60);
    sim.queueCommand({ kind: 'attack', ids: [first], target: foe });
    run(sim, 400);
    const stood = n(sim.state.posX[first]);
    expect([sim.state.moving[first], focusOf(sim, first)]).toEqual([0, foe]);
    const next = sim.spawn(t, 0, f(4.5), f(12.5), 0);
    sim.queueCommand({ kind: 'move', ids: [next], x: f(32.5), y: f(12.5), exact: true });
    run(sim, 500);
    expect(Math.abs(n(sim.state.posX[next]) - 32.5)).toBeLessThanOrEqual(NEAR + 0.5);
    expect(n(sim.state.posX[first])).toBe(stood);
    sim.queueCommand({ kind: 'move', ids: [foe], x: f(50.5), y: f(12.5), exact: true });
    run(sim, 700);
    expect(focusOf(sim, first)).toBe(foe);
    expect(n(sim.state.posX[foe])).toBeCloseTo(50.5, 1);
    expect(n(sim.state.posX[first])).toBeGreaterThan(50.5 - 13);
  });
});

// Close in, where the firing hull lies across or beside the place itself (an enemy met round a corner). There the second one
// goes round it or stops against it, and `sepGoesRound` asks the same question `sepAtContact` does. The oracle is the same
// tank halted on the same spot: a halt has dropped its goal since GH-3293, so nothing about it is a queue.
describe('past a tank that fires from close in, the next one ends where it ends past the same tank halted', () => {
  const REACH = [1.2, 1.4, 1.6, 1.8, 2, 2.2, 2.4];
  const past = (reach: number, halted: boolean, type: UnitTypeJson): number[] => {
    const sim = new Sim({ seed: 3, width: 48, height: 26, capacity: 16, humanHeld: [true, false] });
    const near = { ...TANK, id: 'ss_near', weapons: [{ ...GUN, range_tiles: reach, effective_range_tiles: reach }] } as unknown as UnitTypeJson;
    const first = sim.spawn(sim.addUnitType(near), 0, f(8.5), f(12.5), 0);
    const foe = fires({ sim, first });
    expect(focusOf(sim, first)).toBe(foe);
    expect(sim.state.moving[first]).toBe(0);
    if (halted) sim.queueCommand({ kind: 'halt', ids: [first] });
    sim.tick();
    const next = sim.spawn(sim.addUnitType(type), 0, f(4.5), f(12.5), 0);
    sim.queueCommand({ kind: 'move', ids: [next], x: f(32.5), y: f(12.5), exact: true });
    run(sim, 1100);
    return [sim.state.posX[next], sim.state.posY[next], sim.state.moving[next], n(sim.state.posX[first])];
  };
  it.each(REACH.flatMap((r) => [[r, 'tank', TANK], [r, 'squad', TEAM]] as const))('from %f tiles, then a %s', (reach, _n, type) => {
    expect(past(reach, false, type)).toEqual(past(reach, true, type));
  });
  it('the table is not one answer seven times: a tank stops against it, or goes on to the place', () => {
    const left = REACH.map((r) => 32.5 - n(past(r, false, TANK)[0]));
    expect(Math.max(...left)).toBeGreaterThan(2);
    expect(Math.min(...left)).toBeLessThan(0.5);
  });
});
