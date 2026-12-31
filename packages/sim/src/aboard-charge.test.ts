import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { internals } from './snapshot';
import type { StructureTypeJson } from './structures';
import { AIR_AIRBORNE } from './tuning';

// GH-3435: a team riding in a carrier works no charge. The automatic demolition and a charge order it already holds wait
// until it is on the ground; a `demolish`, breach or tunnel charge order given to a team aboard is refused, as a move,
// `garrison`, `defuse`, `construct` and `repair` are. A team in a building is not aboard, and is as it was.

const SENSORS = { optics: 1, sight_tiles: 9, signature: 0.6 };
const SOFT = { hp: 6000, armor: { front: 10, side: 10, rear: 10 } };

const SQUAD: UnitTypeJson = {
  id: 'ab_squad',
  role: 'engineer',
  hull: SOFT,
  mobility: { speed_tiles_s: 1.2 },
  sensors: SENSORS,
  abilities: ['demolish', 'breach', 'garrison'],
  demolition_time_s: 2,
  breach_time_s: 3,
  weapons: [],
};
const TUNNELLERS: UnitTypeJson = {
  id: 'ab_tunnellers',
  role: 'engineer',
  hull: SOFT,
  mobility: { speed_tiles_s: 1.2 },
  sensors: SENSORS,
  abilities: ['tunnel_charge', 'mark_tunnel'],
  weapons: [],
};
const MEN: UnitTypeJson = {
  id: 'ab_men',
  role: 'infantry',
  hull: SOFT,
  mobility: { speed_tiles_s: 1.2 },
  sensors: SENSORS,
  abilities: ['garrison'],
  weapons: [],
};
const CARRIER: UnitTypeJson = {
  id: 'ab_carrier',
  role: 'apc',
  hull: { hp: 900, armor: { front: 40, side: 30, rear: 20 }, transport_slots: 4 },
  mobility: { speed_tiles_s: 1.5 },
  sensors: SENSORS,
  weapons: [],
};
const HELO: UnitTypeJson = {
  id: 'ab_helo',
  role: 'transport',
  hull: { hp: 900, armor: { front: 4, side: 4, rear: 4 }, transport_slots: 6 },
  mobility: { speed_tiles_s: 4, domain: 'air' },
  sensors: SENSORS,
  weapons: [],
};

/** A house the automatic demolition takes. */
const HOUSE: StructureTypeJson = { id: 'ab_house', hp_per_tile: 100, garrison_slots: 4, rubble_cover: 1, roe_penalty: 6 };
/** One it never takes unasked, so whatever falls here fell by an order. */
const HALL: StructureTypeJson = { id: 'ab_hall', hp_per_tile: 100, garrison_slots: 4, rubble_cover: 1, roe_penalty: 30 };

const W = 40;
const H = 20;

interface Priv {
  demoMode: Uint8Array;
  demolishOrder: Int32Array;
  chargeOrder: Int32Array;
  garrisonedIn: Int32Array;
}
const priv = (sim: Sim): Priv => internals(sim) as unknown as Priv;

function world() {
  const sim = new Sim({ seed: 0x3435, width: W, height: H, capacity: 16, breach: true });
  const types = new Map([SQUAD, TUNNELLERS, MEN, CARRIER, HELO].map((t) => [t.id, sim.addUnitType(t)]));
  const houseType = sim.addStructureType(HOUSE);
  const hallType = sim.addStructureType(HALL);
  const events: SimEvent[] = [];
  const run = (ticks: number): void => {
    for (let t = 0; t < ticks; t++) events.push(...sim.tick());
  };
  const until = (what: string, done: () => boolean, limit = 900): void => {
    for (let t = 0; t < limit && !done(); t++) run(1);
    expect(done(), what).toBe(true);
  };
  const spawn = (t: UnitTypeJson, x: number, y: number, side = 0): number =>
    sim.spawn(types.get(t.id) ?? -1, side, fx.from(x), fx.from(y));
  /** A 2 x 2 building on the tiles from (x, y). */
  const build = (type: number, x: number, y: number): number =>
    sim.addStructure(type, [y * W + x, y * W + x + 1, (y + 1) * W + x, (y + 1) * W + x + 1]);
  const aboard = (id: number): boolean => sim.state.carriedBy[id] >= 0;
  /** Walk `team` into `carrier`. */
  const load = (team: number, carrier: number): void => {
    sim.queueCommand({ kind: 'load', ids: [team], carrier });
    until('the team is aboard', () => aboard(team));
    run(2);
  };
  const unload = (team: number, carrier: number): void => {
    sim.queueCommand({ kind: 'unload', ids: [carrier] });
    until('the team is on the ground', () => !aboard(team));
  };
  const standing = (s: number): boolean => sim.structures.alive[s] === 1;
  const demolish = (ids: number[], structure: number, breach = false): void => {
    sim.queueCommand({ kind: 'demolish', ids, structure, ...(breach ? { mode: 'breach' as const } : {}) });
  };
  return { sim, events, run, until, spawn, house: (x: number, y: number) => build(houseType, x, y), hall: (x: number, y: number) => build(hallType, x, y), aboard, load, unload, standing, demolish };
}

/** A squad aboard a carrier parked beside the building `at` puts on tiles (20..21, 9..10). */
function ridingBeside(kind: 'house' | 'hall') {
  const w = world();
  const squad = w.spawn(SQUAD, 15.5, 9.5);
  const carrier = w.spawn(CARRIER, 19.5, 9.5);
  w.load(squad, carrier);
  // Built once it is aboard, so the walk to the carrier is not beside it.
  const s = w[kind](20, 9);
  return { ...w, squad, carrier, s };
}

describe('GH-3435: the automatic demolition waits until a team is off its carrier', () => {
  // Mutation: the carried test dropped from `stepDemolition`.
  it('a demolisher aboard a parked carrier leaves the house standing, and takes it once on the ground', () => {
    const w = ridingBeside('house');
    w.run(200);
    expect([w.aboard(w.squad), w.standing(w.s)]).toEqual([true, true]);
    w.unload(w.squad, w.carrier);
    w.until('the house comes down', () => !w.standing(w.s), 200);
  });

  // Mutation: the same. A helicopter carries the team over the house it would not be allowed to stand on.
  it('the same from a helicopter hovering beside the house', () => {
    const w = world();
    const squad = w.spawn(SQUAD, 6.5, 9.5);
    const helo = w.spawn(HELO, 8.5, 9.5);
    w.load(squad, helo);
    const s = w.house(20, 9);
    w.sim.queueCommand({ kind: 'move', ids: [helo], x: fx.from(19.5), y: fx.from(9.5) });
    w.until('it is over the spot', () => Math.abs(fx.toNumber(w.sim.state.posX[helo]) - 19.5) < 0.6);
    w.run(200);
    expect([w.aboard(squad), w.sim.state.airState[helo], w.standing(s)]).toEqual([true, AIR_AIRBORNE, true]);
  });
});

describe('GH-3435: a charge order to a team aboard is refused', () => {
  // Mutation: the carried test dropped from the `demolish` order.
  it('a demolish order: nothing is kept, so nothing falls after the team dismounts either', () => {
    const w = ridingBeside('hall');
    w.demolish([w.squad], w.s);
    w.run(200);
    expect([priv(w.sim).demolishOrder[w.squad], w.aboard(w.squad), w.standing(w.s)]).toEqual([-1, true, true]);
    w.unload(w.squad, w.carrier);
    w.run(200);
    expect(w.standing(w.s)).toBe(true);
    // The same order on the ground is taken.
    w.demolish([w.squad], w.s);
    w.until('the hall comes down', () => !w.standing(w.s), 300);
  });

  // Mutation: the same test dropped for a breach only.
  it('a breach order: the team does not work it from inside the carrier', () => {
    const w = world();
    const squad = w.spawn(SQUAD, 15.5, 9.5);
    const carrier = w.spawn(CARRIER, 19.5, 9.5);
    w.load(squad, carrier);
    const hall = w.hall(20, 9);
    const holder = w.spawn(MEN, 23.5, 9.5, 1);
    w.sim.queueCommand({ kind: 'garrison', ids: [holder], structure: hall });
    w.until('the holder is inside', () => priv(w.sim).garrisonedIn[holder] === hall);
    w.demolish([squad], hall, true);
    w.run(300);
    expect([priv(w.sim).demoMode[squad], priv(w.sim).demolishOrder[squad], w.aboard(squad)]).toEqual([0, -1, true]);
    expect(w.events.filter((e) => e.kind === 'structureBreached')).toEqual([]);
  });

  // Mutation: the refusal dropping the whole order (`return` for `continue`).
  it('the rest of the selection still takes the order', () => {
    const w = ridingBeside('hall');
    const afoot = w.spawn(SQUAD, 21.5, 12.5);
    w.run(2);
    w.demolish([w.squad, afoot], w.s);
    w.run(1);
    expect([priv(w.sim).demolishOrder[w.squad], priv(w.sim).demolishOrder[afoot]]).toEqual([-1, w.s]);
    w.until('the hall comes down', () => !w.standing(w.s), 300);
  });
});

describe('GH-3435: a team in a building is not a team aboard', () => {
  /** A squad seated in a house at (30..31, 9..10), with a hall at (20..21, 9..10). */
  function seated() {
    const w = world();
    const hall = w.hall(20, 9);
    const home = w.house(30, 9);
    const squad = w.spawn(SQUAD, 28.5, 9.5);
    w.sim.queueCommand({ kind: 'garrison', ids: [squad], structure: home });
    w.until('the squad is inside', () => priv(w.sim).garrisonedIn[squad] === home);
    return { ...w, hall, home, squad };
  }

  // Mutation: the refusal also naming a garrisoned team.
  it('it leaves the building to demolish', () => {
    const w = seated();
    w.demolish([w.squad], w.hall);
    w.until('the hall comes down', () => !w.standing(w.hall), 600);
    expect(priv(w.sim).garrisonedIn[w.squad]).toBe(-1);
  });

  // Mutation: the same.
  it('and leaves it to breach', () => {
    const w = seated();
    const holder = w.spawn(MEN, 18.5, 9.5, 1);
    w.sim.queueCommand({ kind: 'garrison', ids: [holder], structure: w.hall });
    w.until('the holder is inside', () => priv(w.sim).garrisonedIn[holder] === w.hall);
    w.demolish([w.squad], w.hall, true);
    w.until('the breach fires', () => w.events.some((e) => e.kind === 'structureBreached'), 600);
  });
});

describe('GH-3435: an order a team aboard already holds waits for the ground', () => {
  // No order can put these on a team aboard now; a save made before this change can.
  // Mutation: the carried test dropped from `stepDemolition`.
  it('a demolition order', () => {
    const w = ridingBeside('hall');
    priv(w.sim).demolishOrder[w.squad] = w.s;
    w.run(200);
    expect(w.standing(w.s)).toBe(true);
    w.unload(w.squad, w.carrier);
    w.until('the hall comes down', () => !w.standing(w.s), 200);
  });
});

describe('GH-3435: a tunnel charge is a charge too', () => {
  /** The team aboard a carrier parked beside a route its side has identified. */
  function riding() {
    const w = world();
    const route = w.sim.addTunnel({ id: 'ab_tn', points: [[20, 9], [28, 9]] as const, dig_tiles_per_s: 1 });
    const team = w.spawn(TUNNELLERS, 15.5, 9.5);
    const carrier = w.spawn(CARRIER, 19.5, 9.5);
    w.load(team, carrier);
    w.sim.identifyTunnelTo(0, route);
    const alive = (): boolean => w.sim.tnAlive[route] === 1;
    return { ...w, route, team, carrier, alive };
  }

  // Mutation: the carried test dropped from the `chargeTunnel` order.
  it('the order is refused', () => {
    const w = riding();
    w.sim.queueCommand({ kind: 'chargeTunnel', ids: [w.team], tunnel: w.route });
    w.run(400);
    expect([priv(w.sim).chargeOrder[w.team], w.aboard(w.team), w.alive()]).toEqual([-1, true, true]);
  });

  // Mutation: the carried test dropped from `stepTunnelCharge`.
  it('an order already held waits for the ground', () => {
    const w = riding();
    priv(w.sim).chargeOrder[w.team] = w.route;
    w.run(400);
    expect(w.alive()).toBe(true);
    w.unload(w.team, w.carrier);
    w.until('the route comes down', () => !w.alive(), 400);
  });
});
