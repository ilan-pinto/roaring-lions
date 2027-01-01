// GH-2946 (part of GH-707): men a round wounds survive that same round (the lead, 22 Dec: the device rule of GH-2935 applies to every
// round). A direct hit, a kamikaze's strike and a salvo of bomblets can each drop men as wounded bodies (`fallMan`), spawned at the
// target's feet with ids from `count` up; the splash that followed used to read `count` after them and kill them on the tick they
// fell. Every world here is hand-built and every expectation is a literal read off a run and checked against the rule it pins; each
// names the one-line mutation that turns it red. The golden replay of the same paths is `SPLASH_WOUNDED_PIN`.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { WOUND_DOWN } from './tuning';

const at = (n: number): number => fx.from(n);

/** A four-man squad (400 hp, a sure wound roll, a long bleed): every man a round drops lies down wounded. No weapons: it only stands there. */
const SQUAD: UnitTypeJson = {
  id: 'sr_squad',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 600, type: 'sr_wounded' } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};
const WOUNDED: UnitTypeJson = {
  id: 'sr_wounded',
  role: 'wounded',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 },
  sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
};
/** A civilian: one man who, on a won roll, goes DOWN IN PLACE (same id, 1 hp) instead of dying. Sure roll here. */
const CIVILIAN: UnitTypeJson = {
  id: 'sr_civilian',
  role: 'infantry',
  hull: { hp: 60, armor: { front: 0, side: 0, rear: 0 }, figures: 1, wounds: { wound_chance: 1, bleed_s: 600, type: 'sr_wounded', in_place: true } },
  mobility: { speed_tiles_s: 0.8 },
  sensors: { optics: 0.5, sight_tiles: 4, signature: 0.7 },
  weapons: [],
};
/** A man nothing here can kill (no wounds, 30,000 hp): he keeps a gun firing after the squad it came for is gone. */
const ANCHOR: UnitTypeJson = {
  id: 'sr_anchor',
  role: 'infantry',
  hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};
/** One rocket every 15 s: 180 damage, a 1.8-tile splash. */
const RPG: UnitTypeJson = {
  id: 'sr_rpg',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.5 },
  sensors: { optics: 1, sight_tiles: 24, signature: 0.6 },
  weapons: [{ id: 'sr_rocket', type: 'rpg', range_tiles: 18, effective_range_tiles: 14, accuracy: 1, penetration: 30, damage: 180, splash_tiles: 1.8, suppression: 10, rof_per_min: 4 }],
};
/** One salvo every 30 s: twelve 90-damage bomblets of a 1-tile splash scattered over 1.2 tiles. */
const CLUSTER: UnitTypeJson = {
  id: 'sr_cluster',
  role: 'at_team',
  hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.6 },
  sensors: { optics: 1, sight_tiles: 30, signature: 0.5 },
  weapons: [
    {
      id: 'sr_dpicm', type: 'mortar', range_tiles: 24, effective_range_tiles: 24, accuracy: 1, penetration: 20, damage: 120,
      splash_tiles: 1.2, suppression: 160, rof_per_min: 2, min_range_tiles: 6, collateral_risk: 0.95,
      submunitions: { count: 12, scatter_tiles: 1.2, damage: 90, splash_tiles: 1, suppression: 60 },
    },
  ],
};
/** A loitering munition: 520 damage to its target, a 1.3-tile splash around it, then it is spent. */
const DRONE: UnitTypeJson = {
  id: 'sr_drone',
  role: 'drone',
  hull: { hp: 70, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 3.1, domain: 'air' },
  sensors: { optics: 1.3, sight_tiles: 13, signature: 0.25 },
  abilities: ['kamikaze'],
  weapons: [
    {
      id: 'sr_warhead', type: 'heat', range_tiles: 1.2, effective_range_tiles: 1.2, accuracy: 0.9, penetration: 380, damage: 520,
      splash_tiles: 1.3, suppression: 70, rof_per_min: 60, can_target: ['ground', 'structure'], collateral_risk: 0.4,
    },
  ],
};

interface Run {
  readonly sim: Sim;
  readonly events: SimEvent[];
}
function step(r: Run, n: number): void {
  for (let i = 0; i < n; i++) for (const e of r.sim.tick()) r.events.push(e);
}
const of = <K extends SimEvent['kind']>(evs: readonly SimEvent[], k: K): Extract<SimEvent, { kind: K }>[] =>
  evs.filter((e): e is Extract<SimEvent, { kind: K }> => e.kind === k);
/** Steps until a man goes down wounded (at most `max` ticks); the tick he did. */
function untilDown(r: Run, max = 1500): number {
  for (let i = 0; i < max; i++) {
    step(r, 1);
    const d = of(r.events, 'woundedDown');
    if (d.length > 0) return d[0].tick;
  }
  throw new Error('nobody went down');
}

const ids = (evs: readonly { entity: number }[]): number[] => evs.map((e) => e.entity);

const APC: UnitTypeJson = {
  id: 'sr_apc',
  role: 'apc',
  hull: { hp: 300, armor: { front: 4, side: 4, rear: 4 }, transport_slots: 6 },
  mobility: { speed_tiles_s: 1.5 },
  sensors: { optics: 1, sight_tiles: 8, signature: 1 },
  weapons: [],
};

/** A four-man squad of side 0 at (20.5, 8.5), the rocket team of side 1 ten tiles east. Ids: squad 0, rocket team 1; the first body is id 2. */
function rocketWorld(opts: { earlierBody?: boolean } = {}): Run & { squad: number } {
  const sim = new Sim({ seed: 0x2946, width: 40, height: 16, capacity: 64 });
  const sq = sim.addUnitType(SQUAD);
  const wounded = sim.addUnitType(WOUNDED);
  const rpg = sim.addUnitType(RPG);
  const squad = sim.spawn(sq, 0, at(20.5), at(8.5));
  // A man already lying wounded beside the squad before any round lands: spawned AFTER the squad, so his id is above its own.
  if (opts.earlierBody) sim.spawn(wounded, 0, at(20.5), at(8.5));
  sim.spawn(rpg, 1, at(30.5), at(8.5));
  return { sim, events: [], squad };
}

describe('a direct hit: the men it wounds survive its own splash (GH-2946)', () => {
  // GH-3507: the rocket flies 8 tiles a second, not 6, so ten tiles take 24 ticks and not 33: every landing here is nine ticks earlier than it was.
  it('the first rocket drops a man at tick 232 and he is alive and down after it', () => {
    const r = rocketWorld();
    expect(untilDown(r)).toBe(232);
    const down = of(r.events, 'woundedDown').filter((e) => e.tick === 232);
    // 180 damage off 400 hp crosses one share of the squad's four: one man lies down, the first body, id 2.
    expect(ids(down)).toEqual([2]);
    // Mutation: `splashAt(..)` loses its `before` (the count read after the direct damage): he is destroyed by 'splash' on tick 232.
    expect(of(r.events, 'destroyed').filter((e) => e.tick === 232)).toEqual([]);
    expect([r.sim.state.alive[2], r.sim.state.woundState[2]]).toEqual([1, WOUND_DOWN]);
  });

  it('a later round still kills him: the second rocket at tick 532 destroys the body and drops two more, who live', () => {
    const r = rocketWorld();
    step(r, 542); // events carry the tick they were raised on, counted from 0
    expect(of(r.events, 'woundedDown').map((e) => [e.tick, e.entity])).toEqual([[232, 2], [532, 3], [532, 4]]);
    // The rule spares a man from the round that dropped him, not from the next: body 2 dies to the second rocket's splash.
    expect(of(r.events, 'destroyed').map((e) => [e.tick, e.entity, e.cause, e.weaponId])).toEqual([[532, 2, 'splash', 'sr_rocket']]);
    expect([3, 4].map((id) => [r.sim.state.alive[id], r.sim.state.woundState[id]])).toEqual([[1, WOUND_DOWN], [1, WOUND_DOWN]]);
  });

  it('a man lying wounded before the round is hit by it, whatever his id', () => {
    const r = rocketWorld({ earlierBody: true });
    // The earlier body is id 1, above the squad's 0 and below the rocket team's 2: a bound cut at the target (`target + 1`) would miss him.
    step(r, 242);
    expect(of(r.events, 'woundedDown').map((e) => [e.tick, e.entity])).toEqual([[232, 3]]);
    // Mutation: bound the splash at `target + 1`: he is spared and this goes red. Bound at nothing: id 3 dies here too (the test above).
    expect(of(r.events, 'destroyed').map((e) => [e.tick, e.entity, e.cause])).toEqual([[232, 1, 'splash']]);
    expect([r.sim.state.alive[3], r.sim.state.woundState[3]]).toEqual([1, WOUND_DOWN]);
  });
});

describe('a kamikaze: the men its strike wounds survive its splash (GH-2946)', () => {
  it('the squad dies to the direct hit, its four men lie down wounded on tick 215, and none is destroyed that tick', () => {
    const sim = new Sim({ seed: 0x2946, width: 40, height: 16, capacity: 64 });
    const sq = sim.addUnitType(SQUAD);
    sim.addUnitType(WOUNDED);
    const dr = sim.addUnitType(DRONE);
    sim.spawn(sq, 0, at(20.5), at(8.5));
    sim.spawn(dr, 1, at(30.5), at(8.5));
    const r: Run = { sim, events: [] };
    step(r, 300);
    // Ids: squad 0, drone 1, bodies 2 to 5.
    expect(of(r.events, 'woundedDown').map((e) => [e.tick, e.entity])).toEqual([[215, 2], [215, 3], [215, 4], [215, 5]]);
    // 520 against 400 hp: the squad is destroyed outright (direct), the drone is spent. Mutation: `splashDirect` loses its `before` in
    // `stepKamikaze`: all four bodies are destroyed by 'splash' on tick 215 and this list grows by four.
    expect(of(r.events, 'destroyed').map((e) => [e.tick, e.entity, e.cause])).toEqual([[215, 0, 'direct'], [215, 1, 'spent']]);
    expect([2, 3, 4, 5].map((id) => [r.sim.state.alive[id], r.sim.state.woundState[id]])).toEqual([[1, WOUND_DOWN], [1, WOUND_DOWN], [1, WOUND_DOWN], [1, WOUND_DOWN]]);
  });

  it('a carrier it destroys sets its riders down: the man the bail-out wounds lives, the two the splash wounds live', () => {
    const sim = new Sim({ seed: 0x2946, width: 40, height: 16, capacity: 64 });
    const sq = sim.addUnitType(SQUAD);
    sim.addUnitType(WOUNDED);
    const apc = sim.addUnitType(APC);
    const dr = sim.addUnitType(DRONE);
    const car = sim.spawn(apc, 0, at(20.5), at(8.5));
    const squad = sim.spawn(sq, 0, at(20.5), at(8.5));
    expect(sim.embarkAtSpawn(car, squad)).toBe(true);
    sim.spawn(dr, 1, at(30.5), at(8.5));
    const r: Run = { sim, events: [] };
    step(r, 300);
    // Ids: carrier 0, squad 1, drone 2, bodies 3 to 5. The hull dies to the direct hit and its rider bails out injured: body 3, dropped by
    // the bail-out itself (by -1); the squad, now out and in the splash, loses two more to it (by the drone, id 2).
    expect(of(r.events, 'woundedDown').map((e) => [e.tick, e.entity, e.by])).toEqual([[151, 3, -1], [151, 4, 2], [151, 5, 2]]);
    // Mutation: the same as above. Body 3 is destroyed on tick 151 and this list grows by it.
    expect(of(r.events, 'destroyed').map((e) => [e.tick, e.entity, e.cause])).toEqual([[151, 0, 'direct'], [151, 2, 'spent']]);
    expect([3, 4, 5].map((id) => r.sim.state.alive[id])).toEqual([1, 1, 1]);
  });
});

describe('a salvo of bomblets is one round: the men it wounds survive the rest of it (GH-2946)', () => {
  function clusterWorld(anchor = false): Run {
    const sim = new Sim({ seed: 0x2946, width: 40, height: 16, capacity: 64 });
    const sq = sim.addUnitType(SQUAD);
    sim.addUnitType(WOUNDED);
    const cl = sim.addUnitType(CLUSTER);
    const an = sim.addUnitType(ANCHOR);
    sim.spawn(sq, 0, at(20.5), at(8.5));
    sim.spawn(cl, 1, at(34.5), at(8.5));
    if (anchor) sim.spawn(an, 0, at(21.5), at(8.5));
    return { sim, events: [] };
  }

  it('the first salvo drops all four men on tick 464 and none of its twelve bomblets destroys one', () => {
    const r = clusterWorld();
    step(r, 465);
    // Ids: squad 0, cluster gun 1, bodies 2 to 5.
    expect(of(r.events, 'woundedDown').map((e) => [e.tick, e.entity])).toEqual([[464, 2], [464, 3], [464, 4], [464, 5]]);
    // The squad's own last man goes to a bomblet (splash). Mutations: (a) `burstSubmunitions` passes no `before`, or (b) reads `count`
    // INSIDE the bomblet loop (each bomblet its own round): bodies fall to a later bomblet of the same salvo and this list grows.
    expect(of(r.events, 'destroyed').map((e) => [e.tick, e.entity, e.cause, e.weaponId])).toEqual([[464, 0, 'splash', 'sr_dpicm']]);
    expect([2, 3, 4, 5].map((id) => [r.sim.state.alive[id], r.sim.state.woundState[id]])).toEqual([[1, WOUND_DOWN], [1, WOUND_DOWN], [1, WOUND_DOWN], [1, WOUND_DOWN]]);
  });

  it('a later salvo still kills them: with a man left standing for the gun to fire at, the second salvo, 600 ticks on, destroys all four bodies', () => {
    const r = clusterWorld(true);
    step(r, 1700);
    // Ids: squad 0, cluster gun 1, the anchor 2, bodies 3 to 6. The first salvo lands at tick 1023, the second 30 s (600 ticks) later.
    expect(of(r.events, 'woundedDown').map((e) => [e.tick, e.entity])).toEqual([[1023, 3], [1023, 4], [1023, 5], [1023, 6]]);
    expect(of(r.events, 'destroyed').filter((e) => e.entity >= 3).map((e) => [e.tick, e.entity, e.cause, e.weaponId])).toEqual([
      [1623, 3, 'splash', 'sr_dpicm'],
      [1623, 4, 'splash', 'sr_dpicm'],
      [1623, 5, 'splash', 'sr_dpicm'],
      [1623, 6, 'splash', 'sr_dpicm'],
    ]);
  });
});

describe('a salvo of bomblets: a man it puts down IN PLACE keeps his id, and survives the rest of it (GH-2946)', () => {
  function crowdWorld(): Run {
    const sim = new Sim({ seed: 0x2946, width: 40, height: 16, capacity: 64 });
    const civ = sim.addUnitType(CIVILIAN);
    sim.addUnitType(WOUNDED);
    const cl = sim.addUnitType(CLUSTER);
    const an = sim.addUnitType(ANCHOR);
    // Ids: the anchor 0 (the gun's target, so it keeps firing), the gun 1, the crowd 2 to 9 (eight men, a tile and a half across).
    sim.spawn(an, 0, at(20.5), at(8.5));
    sim.spawn(cl, 1, at(34.5), at(8.5));
    for (let k = 0; k < 8; k++) sim.spawn(civ, 0, at(20 + (k % 4) * 0.5), at(8 + Math.floor(k / 4) * 0.5));
    return { sim, events: [] };
  }

  it('the first salvo puts six men down at tick 367 and none of its twelve bomblets destroys one; the next salvo, at 972, does', () => {
    const r = crowdWorld();
    step(r, 1000);
    expect(of(r.events, 'woundedDown').filter((e) => e.tick === 367).map((e) => e.entity)).toEqual([5, 4, 8, 9, 7, 3]);
    // Mutation: `burstSubmunitions` passes no `spared`: a later bomblet of the same salvo reaches a man already down (his id is below
    // `before`, so the bound cannot see him) and he is destroyed on tick 367.
    expect(of(r.events, 'destroyed').filter((e) => e.tick === 367)).toEqual([]);
    // A later salvo still kills them: the four of the six it reaches, and it puts two more men (2 and 6) down.
    expect(of(r.events, 'destroyed').map((e) => [e.tick, e.entity, e.cause])).toEqual([[972, 3, 'splash'], [972, 7, 'splash'], [972, 4, 'splash'], [972, 8, 'splash']]);
    expect(of(r.events, 'woundedDown').filter((e) => e.tick === 972).map((e) => e.entity)).toEqual([2, 6]);
  });
});
