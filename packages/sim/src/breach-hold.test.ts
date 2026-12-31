import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { encodeSim, internals, restoreSim } from './snapshot';
import type { StructureTypeJson } from './structures';

// GH-3435: the hold after a breach, or after a repair order, ends only when the squad has really stepped away. An order
// that sends the squad somewhere no longer ends it on the spot: it ends once no building the squad could level on its own
// is within its reach (2 tiles). Every case is played by orders and ticks only.

const SENSORS = { optics: 1, sight_tiles: 9, signature: 0.6 };
const SOFT = { hp: 6000, armor: { front: 10, side: 10, rear: 10 } };

/** The squad: a demolisher that breaches, enters buildings and repairs, with a rifle, so an attack-move with an enemy in
 *  range stops to fire. */
const SQUAD: UnitTypeJson = {
  id: 'bh_squad',
  role: 'engineer',
  hull: SOFT,
  mobility: { speed_tiles_s: 1.2 },
  sensors: SENSORS,
  abilities: ['demolish', 'breach', 'garrison', 'repair'],
  demolition_time_s: 2,
  breach_time_s: 3,
  repair: { component_s: 2, hp_per_s: 0.05, hp_cap: 0.85 },
  weapons: [{ id: 'bh_rifle', type: 'small_arms', range_tiles: 6, accuracy: 0.6, penetration: 8, damage: 2, suppression: 2, rof_per_min: 120 }],
};
/** Unarmed men: the other side's holders and the man the squad sees. Nothing here shoots back. */
const MEN: UnitTypeJson = {
  id: 'bh_men',
  role: 'infantry',
  hull: SOFT,
  mobility: { speed_tiles_s: 1.2 },
  sensors: SENSORS,
  abilities: ['garrison'],
  weapons: [],
};
/** The squad's own stuck hull, for the repair cases. */
const HULL: UnitTypeJson = {
  id: 'bh_hull',
  role: 'mbt',
  hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 1.03, half_width_tiles: 0.57, centre_along_tiles: -0.22 } },
  sensors: SENSORS,
  weapons: [],
};

const CARRIER: UnitTypeJson = {
  id: 'bh_carrier',
  role: 'apc',
  hull: { hp: 900, armor: { front: 40, side: 30, rear: 20 }, transport_slots: 4 },
  mobility: { speed_tiles_s: 1.5 },
  sensors: SENSORS,
  weapons: [],
};

const HOUSE: StructureTypeJson = { id: 'bh_house', hp_per_tile: 100, garrison_slots: 4, rubble_cover: 1, roe_penalty: 6 };
const FENCE: StructureTypeJson = { id: 'bh_fence', hp_per_tile: 50, per_tile: true, low_profile: true, rubble_cover: 0 };

const W = 40;
const H = 20;
const ORDER = 20;

interface Priv {
  demoMode: Uint8Array;
  garrisonedIn: Int32Array;
}
const priv = (sim: Sim): Priv => internals(sim) as unknown as Priv;

interface World {
  sim: Sim;
  types: Record<string, number>;
  /** The house that is breached: tiles (20..21, 9..10). */
  house: number;
  squad: number;
  events: SimEvent[];
  /** 0 none, 1 breach, 2 held, 3 held until it has stepped away. */
  mode(): number;
  run(ticks: number): void;
  until(what: string, done: () => boolean, limit?: number): void;
  standing(s: number): boolean;
  /** Distance to the nearest tile centre of house `s`, by the sim's measure of demolition reach. */
  from(s: number): number;
  /** A house `HOUSE` on the 2 x 2 tiles from (x, y). */
  addHouse(x: number, y: number): number;
  man(side: number, x: number, y: number): number;
  order(x: number, y: number, append?: boolean): void;
}

/** The demo squad's own body (data/units/kdf/demo_squad.json). */
const BODY = { half_length_tiles: 0.4, half_width_tiles: 0.4 };

function world(body?: typeof BODY): World {
  const sim = new Sim({ seed: 0x3435, width: W, height: H, capacity: 24, breach: true });
  const types: Record<string, number> = {};
  const given = (t: UnitTypeJson): UnitTypeJson => (body && t !== HULL ? { ...t, mobility: { ...t.mobility, footprint: body } } : t);
  for (const t of [SQUAD, MEN, HULL, CARRIER]) types[t.id] = sim.addUnitType(given(t));
  const houseType = sim.addStructureType(HOUSE);
  const origin = new Map<number, [number, number]>();
  const addHouse = (x: number, y: number): number => {
    const s = sim.addStructure(houseType, [y * W + x, y * W + x + 1, (y + 1) * W + x, (y + 1) * W + x + 1]);
    origin.set(s, [x, y]);
    return s;
  };
  const house = addHouse(20, 9);
  const squad = sim.spawn(types[SQUAD.id], 0, fx.from(15.5), fx.from(9.6));
  const events: SimEvent[] = [];
  const run = (ticks: number): void => {
    for (let t = 0; t < ticks; t++) events.push(...sim.tick());
  };
  return {
    sim,
    types,
    house,
    squad,
    events,
    run,
    addHouse,
    mode: () => priv(sim).demoMode[squad],
    until(what, done, limit = 900) {
      for (let t = 0; t < limit && !done(); t++) run(1);
      expect(done(), what).toBe(true);
    },
    standing: (s) => sim.structures.alive[s] === 1,
    from(s) {
      const at = origin.get(s);
      if (!at) throw new Error(`house ${s} was not added here`);
      const [x, y] = at;
      const px = fx.toNumber(sim.state.posX[squad]);
      const py = fx.toNumber(sim.state.posY[squad]);
      return Math.min(...[x + 0.5, x + 1.5].flatMap((tx) => [y + 0.5, y + 1.5].map((ty) => Math.hypot(tx - px, ty - py))));
    },
    man: (side, x, y) => sim.spawn(types[MEN.id], side, fx.from(x), fx.from(y)),
    order(x, y, append = false) {
      sim.queueCommand({ kind: 'attackMove', ids: [squad], x: fx.from(x), y: fx.from(y), ...(append ? { append: true } : {}) });
    },
  };
}

/** Men of side 1 walk into `s` and are seated. */
function hold(w: World, s: number, x: number, y: number): number {
  const id = w.man(1, x, y);
  w.sim.queueCommand({ kind: 'garrison', ids: [id], structure: s });
  w.until('the holders are inside', () => priv(w.sim).garrisonedIn[id] === s);
  return id;
}

/** The breach on the house, ordered and its clock running. */
function breaching(w: World): void {
  hold(w, w.house, 22.5, 9.5);
  w.run(ORDER);
  w.sim.queueCommand({ kind: 'demolish', ids: [w.squad], structure: w.house, mode: 'breach' });
  w.until('the squad is at the wall', () => w.from(w.house) <= 2 && w.sim.state.moving[w.squad] === 0);
  w.run(5);
  expect(w.mode()).toBe(1);
  expect(w.events.filter((e) => e.kind === 'structureBreached')).toEqual([]);
}

/** The breach done: the squad has walked into the house it breached, and is held. */
function breached(w: World): void {
  breaching(w);
  w.until('the squad is in the house', () => priv(w.sim).garrisonedIn[w.squad] === w.house);
  expect(w.mode()).toBe(2);
}

/** A man of side 1 the squad can see and shoot, just north of the house: in range from anywhere the squad stops here. */
const watcher = (w: World): number => w.man(1, 19.5, 7.5);

/** The squad has stopped, within reach of `s`, for well over its demolition time, and `s` stands. */
function stoodBy(w: World, s: number): void {
  w.run(200);
  const at = (): number[] => [w.sim.state.posX[w.squad], w.sim.state.posY[w.squad]];
  const before = at();
  w.run(20);
  expect(at(), 'the squad has stopped').toEqual(before);
  expect(w.from(s), 'within demolition reach').toBeLessThanOrEqual(2);
  expect(w.standing(s), 'the house stands').toBe(true);
}

describe('GH-3435: an attack-move from a breached house, with an enemy in sight', () => {
  // Mutation: `breachOrderEnds` writing mode 0 for a held squad, as it did before.
  it('the squad stops to fire at the house and leaves it standing', () => {
    const w = world();
    breached(w);
    watcher(w);
    w.order(5.5, 9.5);
    stoodBy(w, w.house);
    expect(w.mode()).toBe(3);
  });

  // Mutation: `advanceLeg` writing mode 0 for a held squad, as it did before.
  it('the same from a Shift attack-move taken when the charge fires', () => {
    const w = world();
    breaching(w);
    watcher(w);
    // East, along the house: a leg to the west leaves reach with its first step from the wall.
    w.order(32.5, 9.6, true);
    w.until('the charge has fired', () => w.events.some((e) => e.kind === 'structureBreached'));
    stoodBy(w, w.house);
    expect(w.mode()).toBe(3);
  });

  // Mutation: the release in `stepDemolition` removed (the squad stays in mode 3 for good).
  it('once it has walked clear the hold is over, and it levels the next house it halts beside', () => {
    const w = world();
    breached(w);
    const next = w.addHouse(5, 9);
    w.order(7.5, 9.6);
    w.until('clear of the breached house', () => w.from(w.house) > 2.5);
    expect(w.mode()).toBe(0);
    w.until('the next house comes down', () => !w.standing(next));
    expect(w.standing(w.house)).toBe(true);
  });

  // Mutation: the release testing only the buildings the automatic search would take right now (skipping one with a
  // friendly inside). The squad is released beside the house and levels it once the friendly has gone.
  it('a friendly team in the house does not end the hold of a squad standing beside it', () => {
    const w = world();
    breached(w);
    const friend = w.man(0, 17.5, 11.5);
    w.sim.queueCommand({ kind: 'garrison', ids: [friend], structure: w.house });
    w.until('the friend is inside', () => priv(w.sim).garrisonedIn[friend] === w.house);
    watcher(w);
    w.order(5.5, 9.5);
    w.run(40);
    w.sim.queueCommand({ kind: 'move', ids: [friend], x: fx.from(30.5), y: fx.from(16.5) });
    stoodBy(w, w.house);
  });

  // Mutation: the release counting every standing structure (the fence beside its whole walk keeps the squad held).
  it('a fence within reach does not keep the hold: the squad would never cut it on its own', () => {
    const w = world();
    breached(w);
    const fence = w.sim.addStructureType(FENCE);
    const posts = [];
    for (let x = 4; x <= 17; x++) posts.push(w.sim.addStructure(fence, [10 * W + x]));
    w.order(7.5, 9.6);
    w.until('clear of the house', () => w.from(w.house) > 2.5);
    const px = fx.toNumber(w.sim.state.posX[w.squad]);
    const py = fx.toNumber(w.sim.state.posY[w.squad]);
    const nearest = Math.min(...posts.map((_, k) => Math.hypot(4.5 + k - px, 10.5 - py)));
    expect(nearest, 'a post is in reach').toBeLessThanOrEqual(2);
    expect(w.mode()).toBe(0);
  });

  // Mutation: the low-profile test dropped from `autoTakes`.
  it('nor does a demolisher that halts beside a fence cut it unasked', () => {
    const w = world();
    const post = w.sim.addStructure(w.sim.addStructureType(FENCE), [9 * W + 16]);
    w.run(200);
    expect(w.standing(post)).toBe(true);
  });

  // Mutation: `breachStops` leaving mode 3 alone. The squad walks off on a fire order, clears the house, and levels the
  // one it stops beside.
  it('a halt while the squad is still at the house keeps it held, through a fire order that walks it away', () => {
    const w = world();
    breached(w);
    const seen = watcher(w);
    w.order(5.5, 9.5);
    w.run(20);
    w.sim.queueCommand({ kind: 'halt', ids: [w.squad] });
    w.run(2);
    expect(w.mode()).toBe(2);
    w.sim.debugKill(seen);
    // A man west of the squad, seen and just out of rifle range. Once it has him as its target he walks off south, and
    // the squad follows him past the house.
    const far = w.man(1, 12.5, 8.5);
    const next = w.addHouse(15, 13);
    w.until('he is identified', () => w.sim.canFocus(w.squad, far));
    w.sim.queueCommand({ kind: 'attack', ids: [w.squad], target: far });
    w.run(2);
    w.sim.queueCommand({ kind: 'move', ids: [far], x: fx.from(12.5), y: fx.from(18.5) });
    w.until('the squad has walked off', () => w.from(w.house) > 2.5);
    w.run(400);
    expect(w.from(next), 'stopped beside the next house').toBeLessThanOrEqual(2);
    expect(w.mode()).toBe(2);
    expect([w.standing(w.house), w.standing(next)]).toEqual([true, true]);
  });
});

describe('GH-3435: a second order into a house whose door refuses the squad', () => {
  // Mutation: as the first test's (mode 0 at the order).
  it('leaves that house standing, and an order to demolish it still does', () => {
    const w = world();
    const other = w.addHouse(23, 9);
    hold(w, other, 26.5, 9.5);
    breached(w);
    w.sim.queueCommand({ kind: 'garrison', ids: [w.squad], structure: other });
    stoodBy(w, other);
    expect(w.standing(w.house)).toBe(true);
    expect(w.mode()).toBe(3);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.squad], structure: other });
    w.until('the ordered demolition is done', () => !w.standing(other));
  });

  it('the same after a Shift attack-move behind the breach has been taken', () => {
    const w = world();
    const other = w.addHouse(23, 9);
    hold(w, other, 26.5, 9.5);
    breaching(w);
    w.order(21.5, 13.5, true);
    w.until('the charge has fired', () => w.events.some((e) => e.kind === 'structureBreached'));
    w.run(1);
    w.sim.queueCommand({ kind: 'garrison', ids: [w.squad], structure: other });
    stoodBy(w, other);
    expect(w.standing(w.house)).toBe(true);
  });
});

describe('GH-3435: the same after a repair order', () => {
  /** The squad repairs its own hull south of the house, held by the order (GH-3290). */
  function repairing(w: World): number {
    const hull = w.sim.spawn(w.types[HULL.id], 0, fx.from(20.5), fx.from(12.5), 0);
    w.sim.state.mobilityKilled[hull] = 1;
    w.sim.state.hp[hull] = fx.fromInt(900);
    w.run(ORDER);
    w.sim.queueCommand({ kind: 'repair', ids: [w.squad], target: hull });
    w.run(1);
    expect(w.mode()).toBe(2);
    return hull;
  }
  const mended = (w: World): boolean => w.events.some((e) => e.kind === 'repaired' && e.step === 'done');

  it('an attack-move with an enemy in sight stops beside the house and leaves it standing', () => {
    const w = world();
    repairing(w);
    w.until('the hull is mended', () => mended(w), 3000);
    expect(w.from(w.house), 'the job was beside the house').toBeLessThanOrEqual(2);
    watcher(w);
    w.order(5.5, 9.5);
    stoodBy(w, w.house);
  });

  // A Shift move takes a repairer off its job (GH-10) and is walked after the walk to the hull, beside the house.
  it('a Shift attack-move given on the walk to the hull does the same when it is taken', () => {
    const w = world();
    repairing(w);
    w.run(10);
    expect(w.sim.state.moving[w.squad], 'on its way to the hull').toBe(1);
    watcher(w);
    w.order(5.5, 9.5, true);
    w.until('the queued leg is taken', () => w.mode() !== 2);
    stoodBy(w, w.house);
  });
});

describe('GH-3435: the new mode in a snapshot', () => {
  // Mutation: the restore bound left at 2.
  it('a squad saved while it steps away is restored and runs on the same', () => {
    const src = world();
    breached(src);
    watcher(src);
    src.order(5.5, 9.5);
    src.run(10);
    const fresh = world();
    restoreSim(fresh.sim, encodeSim(src.sim, {}));
    expect(fresh.sim.hash()).toBe(src.sim.hash());
    src.run(100);
    fresh.run(100);
    expect(fresh.sim.hash()).toBe(src.sim.hash());
    expect(fresh.mode()).toBe(3);
  });
});

// PR 3450: teams on foot have bodies, so a squad stepping away can be held up beside the house by another team. It is
// still held there, and released once it has got round.
describe('GH-3435: with bodies', () => {
  it('a squad that has to walk round another team keeps the house, and is released once clear', () => {
    const w = world(BODY);
    breached(w);
    // Square in the way from the door (19.5, 8.5) to the goal.
    const exit = w.man(0, 17.5, 8.643);
    w.sim.queueCommand({ kind: 'move', ids: [w.squad], x: fx.from(5.5), y: fx.from(9.5) });
    let nearest = Infinity;
    const gap = (): number =>
      Math.hypot(fx.toNumber(w.sim.state.posX[w.squad] - w.sim.state.posX[exit]), fx.toNumber(w.sim.state.posY[w.squad] - w.sim.state.posY[exit]));
    w.until('clear of the house', () => {
      nearest = Math.min(nearest, gap());
      return w.from(w.house) > 2.5;
    }, 2000);
    // The bodies are on: it went round him, never through him (two radii of 0.4).
    expect(nearest).toBeGreaterThan(0.75);
    expect(w.mode()).toBe(0);
    expect(w.standing(w.house)).toBe(true);
    expect(w.sim.state.alive[exit]).toBe(1);
  });

  it('two held squads sent off together both leave the house standing', () => {
    const w = world(BODY);
    const second = w.sim.spawn(w.types[SQUAD.id], 0, fx.from(15.5), fx.from(11.5));
    hold(w, w.house, 22.5, 9.5);
    w.run(ORDER);
    w.sim.queueCommand({ kind: 'demolish', ids: [w.squad, second], structure: w.house, mode: 'breach' });
    w.until('both are in the house', () => [w.squad, second].every((id) => priv(w.sim).garrisonedIn[id] === w.house), 1500);
    watcher(w);
    w.sim.queueCommand({ kind: 'attackMove', ids: [w.squad, second], x: fx.from(5.5), y: fx.from(9.5) });
    w.run(300);
    expect(w.standing(w.house)).toBe(true);
    expect([priv(w.sim).demoMode[w.squad], priv(w.sim).demoMode[second]]).toEqual([3, 3]);
  });
});

describe('GH-3435: how far "stepped away" is', () => {
  // Mutation: the hold released at the demolition reach itself. This walk back to the same house leaves reach by a
  // fraction of a tile on its way round, and the squad then levels the house.
  it('a walk that swings just past its reach and comes back keeps the hold', () => {
    const w = world();
    breaching(w);
    w.sim.queueCommand({ kind: 'halt', ids: [w.squad] });
    w.run(2);
    w.sim.queueCommand({ kind: 'move', ids: [w.squad], x: fx.from(19.5), y: fx.from(12) });
    let farthest = 0;
    for (let t = 0; t < 200; t++) {
      w.run(1);
      farthest = Math.max(farthest, w.from(w.house));
    }
    expect(farthest, 'it did leave reach on the way').toBeGreaterThan(2);
    expect(w.from(w.house), 'and ended within it').toBeLessThanOrEqual(2);
    expect(w.standing(w.house)).toBe(true);
    expect(w.mode()).toBe(3);
  });

  // Mutation: the release radius widened to 3 tiles.
  it('a squad that ends nearly three tiles off has stepped away', () => {
    const w = world();
    breached(w);
    w.order(17.75, 9.5);
    w.run(200);
    expect(w.from(w.house)).toBeGreaterThan(2.5);
    expect(w.from(w.house)).toBeLessThan(3);
    expect(w.mode()).toBe(0);
  });

  // Mutation: `breachStops` putting a carried squad back to mode 2.
  it('a halt given aboard a carrier beside the house does not hold the squad after it is driven off', () => {
    const w = world();
    breaching(w);
    w.sim.queueCommand({ kind: 'halt', ids: [w.squad] });
    w.run(2);
    const carrier = w.sim.spawn(w.types[CARRIER.id], 0, fx.from(18.5), fx.from(11.5));
    w.run(2);
    w.sim.queueCommand({ kind: 'load', ids: [w.squad], carrier });
    w.until('aboard', () => w.sim.state.carriedBy[w.squad] === carrier);
    expect([w.mode(), w.from(w.house) <= 2.5]).toEqual([3, true]);
    w.sim.queueCommand({ kind: 'halt', ids: [w.squad] });
    w.run(2);
    expect(w.mode()).toBe(3);
    w.sim.queueCommand({ kind: 'move', ids: [carrier], x: fx.from(5.5), y: fx.from(15.5) });
    w.until('driven off', () => w.from(w.house) > 6);
    expect(w.mode()).toBe(0);
  });

  // Mutation: `advanceLeg` leaving a held squad in mode 2 (a patrol's legs are taken there, so the patrol releases it).
  it('a patrol given while the squad is stepping away lets it go on stepping away', () => {
    const w = world();
    breached(w);
    w.order(5.5, 9.6);
    w.until('out of the house', () => priv(w.sim).garrisonedIn[w.squad] < 0);
    expect(w.mode()).toBe(3);
    w.sim.queueCommand({ kind: 'setStance', ids: [w.squad], stance: 'patrol', waypoints: [[fx.from(7.5), fx.from(9.6)], [fx.from(6.5), fx.from(9.6)]] });
    w.until('clear of the house', () => w.from(w.house) > 6);
    expect(w.mode()).toBe(0);
  });
});
