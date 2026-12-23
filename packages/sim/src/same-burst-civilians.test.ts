// GH-2975 (part of GH-2946, GH-707): a civilian a blast puts down IN PLACE survives the rest of that same blast. A civilian goes down
// under his own id at 1 hp, so the id bound GH-2946 uses for the men a round drops as new bodies cannot see him: a later bomblet, the
// splash after a direct effect, or the rest of a strike's own loop used to reach him and destroy a man who was already down. The salvo
// of bomblets was closed in GH-2946 itself with a scratch list; this slice makes it ONE mechanism for every splash path (`downedSince`
// reads the tick's `woundedDown` events from where the round began) and adds the second case from the sim-guard read of GH-2935: a
// civilian the BAIL-OUT of a destroyed carrier puts down. Every world is hand-built and every expectation a literal read off a run and checked against the rule
// it pins; each names the one-line mutation that turns it red. The golden replay of the same paths is `SPLASH_WOUNDED_PIN`.
import { describe, expect, it } from 'vitest';
import { DW_DEVICE, DW_SQUAD } from './device-world.test-helper';
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { WOUND_DOWN } from './tuning';

const at = (n: number): number => fx.from(n);

/** A civilian: one man who, on a won roll, goes DOWN IN PLACE (same id, 1 hp) instead of dying. Sure roll here. */
const CIVILIAN: UnitTypeJson = {
  id: 'sb_civilian',
  role: 'infantry',
  hull: { hp: 60, armor: { front: 0, side: 0, rear: 0 }, figures: 1, wounds: { wound_chance: 1, bleed_s: 600, type: 'sb_wounded', in_place: true } },
  mobility: { speed_tiles_s: 0.8 },
  sensors: { optics: 0.5, sight_tiles: 4, signature: 0.7 },
  weapons: [],
};
const WOUNDED: UnitTypeJson = {
  id: 'sb_wounded',
  role: 'wounded',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 },
  sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
};
/** A soft-skinned carrier: a device or a warhead destroys it outright, so its riders bail out. */
const TRUCK: UnitTypeJson = {
  id: 'sb_truck',
  role: 'apc',
  hull: { hp: 80, armor: { front: 4, side: 4, rear: 4 }, transport_slots: 6 },
  mobility: { speed_tiles_s: 1.5 },
  sensors: { optics: 1, sight_tiles: 8, signature: 1 },
  weapons: [],
};
const DRONE: UnitTypeJson = {
  id: 'sb_drone',
  role: 'drone',
  hull: { hp: 70, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 3.1, domain: 'air' },
  sensors: { optics: 1.3, sight_tiles: 13, signature: 0.25 },
  abilities: ['kamikaze'],
  weapons: [
    {
      id: 'sb_warhead', type: 'heat', range_tiles: 1.2, effective_range_tiles: 1.2, accuracy: 0.9, penetration: 380, damage: 520,
      splash_tiles: 1.3, suppression: 70, rof_per_min: 60, can_target: ['ground', 'structure'], collateral_risk: 0.4,
    },
  ],
};
/** A gun that fires one HE round at a time: 520 damage and a 1.6-tile splash, accuracy 1 (a hit), so a soft hull dies to the direct hit. */
const HOWITZER: UnitTypeJson = {
  id: 'sb_howitzer',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.5 },
  sensors: { optics: 1, sight_tiles: 24, signature: 0.6 },
  weapons: [{ id: 'sb_he', type: 'rpg', range_tiles: 18, effective_range_tiles: 14, accuracy: 1, penetration: 30, damage: 520, splash_tiles: 1.6, suppression: 10, rof_per_min: 4 }],
};
/** A gun that never hits: every round is a near miss, 520 damage over a 3-tile splash, so it reaches a man standing beside its target. */
const WILD: UnitTypeJson = {
  id: 'sb_wild',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.5 },
  sensors: { optics: 1, sight_tiles: 24, signature: 0.6 },
  weapons: [{ id: 'sb_wildshell', type: 'rpg', range_tiles: 18, effective_range_tiles: 14, accuracy: 0, penetration: 30, damage: 520, splash_tiles: 3, suppression: 10, rof_per_min: 4 }],
};
/** One salvo every 30 s: twelve 90-damage bomblets of a 1-tile splash scattered over 1.2 tiles. */
const CLUSTER: UnitTypeJson = {
  id: 'sb_cluster',
  role: 'at_team',
  hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.6 },
  sensors: { optics: 1, sight_tiles: 30, signature: 0.5 },
  weapons: [
    {
      id: 'sb_dpicm', type: 'mortar', range_tiles: 24, effective_range_tiles: 24, accuracy: 1, penetration: 20, damage: 120,
      splash_tiles: 1.2, suppression: 160, rof_per_min: 2, min_range_tiles: 6, collateral_risk: 0.95,
      submunitions: { count: 12, scatter_tiles: 1.2, damage: 90, splash_tiles: 1, suppression: 60 },
    },
  ],
};
/** A man nothing here can kill: the target a gun keeps firing at. */
const ANCHOR: UnitTypeJson = {
  id: 'sb_anchor',
  role: 'infantry',
  hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};
const CALLER: UnitTypeJson = { id: 'sb_caller', role: 'infantry', hull: { hp: 400, armor: { front: 0, side: 0, rear: 0 } }, mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 4, signature: 0.5 } };

interface Run {
  readonly sim: Sim;
  readonly events: SimEvent[];
}
function step(r: Run, n: number, drive: (t: number) => void = () => {}): void {
  for (let i = 0; i < n; i++) {
    drive(r.sim.tickCount);
    for (const e of r.sim.tick()) r.events.push(e);
  }
}
const of = <K extends SimEvent['kind']>(evs: readonly SimEvent[], k: K): Extract<SimEvent, { kind: K }>[] =>
  evs.filter((e): e is Extract<SimEvent, { kind: K }> => e.kind === k);

/** A truck (id 0) carrying one civilian (id 1) already hurt to 10 hp: the bail-out's 40% of 60 hp is lethal to him, so it puts him
 *  down in place. `extra` spawns first-ordered extras after them. */
function loadedTruck(sim: Sim, side: number, x: number, y: number): { truck: number; civ: number } {
  const tr = sim.addUnitType(TRUCK);
  const cv = sim.addUnitType(CIVILIAN);
  const truck = sim.spawn(tr, side, at(x), at(y));
  const civ = sim.spawn(cv, side, at(x), at(y));
  expect(sim.embarkAtSpawn(truck, civ)).toBe(true);
  sim.state.hp[civ] = fx.from(10); // a test setup: no shipped path hurts a rider before the bail-out
  return { truck, civ };
}

describe('a device that destroys a carrier: the civilian its bail-out puts down survives the blast (GH-2975)', () => {
  /** Side 1's device on tile (8, 3); side 0's truck, with the civilian aboard, starts at (6.5, 3.5) and is ordered east at tick 1. */
  function field(): Run & { truck: number; civ: number } {
    const sim = new Sim({ seed: 0x2975, width: 24, height: 12, capacity: 32 });
    sim.addUnitType(WOUNDED);
    sim.addDeviceType(DW_DEVICE);
    sim.addDevice('dw_charge', 8, 3, 1);
    const { truck, civ } = loadedTruck(sim, 0, 5.5, 3.5);
    const r: Run = { sim, events: [] };
    step(r, 1);
    sim.queueCommand({ kind: 'move', ids: [truck], x: at(14.5), y: at(3.5) });
    return { ...r, truck, civ };
  }

  it('the truck goes off the device, the civilian lies down at 1 hp on that tick and is alive after it', () => {
    const r = field();
    for (let i = 0; i < 400 && of(r.events, 'deviceDetonated').length === 0; i++) step(r, 1);
    const det = of(r.events, 'deviceDetonated')[0];
    expect(det.trigger).toBe(r.truck);
    // Ids: truck 0, civilian 1. The truck is destroyed by the device (direct), the bail-out downs the civilian (by -1).
    expect(of(r.events, 'woundedDown').filter((e) => e.tick === det.tick).map((e) => [e.entity, e.by])).toEqual([[1, -1]]);
    // Mutation: `downInPlace` does not record the man while a round is open (or `detonateDevice` opens no round): the splash that
    // follows the direct effect reaches him (his id, 1, is below `before`) and he is destroyed on this tick, by 'splash'.
    expect(of(r.events, 'destroyed').filter((e) => e.entity === r.civ)).toEqual([]);
    expect([r.sim.state.alive[r.civ], r.sim.state.woundState[r.civ], r.sim.state.hp[r.civ]]).toEqual([1, WOUND_DOWN, 65536]);
  });
});

describe('a kamikaze that destroys a carrier: the civilian its bail-out puts down survives the blast (GH-2975)', () => {
  function world(): Run & { truck: number; civ: number } {
    const sim = new Sim({ seed: 0x2975, width: 40, height: 16, capacity: 32 });
    sim.addUnitType(WOUNDED);
    const dr = sim.addUnitType(DRONE);
    const { truck, civ } = loadedTruck(sim, 0, 20.5, 8.5);
    sim.spawn(dr, 1, at(30.5), at(8.5));
    return { sim, events: [], truck, civ };
  }

  it('the hull dies to the direct hit, the rider lies down on that tick and the drone\'s splash leaves him', () => {
    const r = world();
    step(r, 300);
    const down = of(r.events, 'woundedDown');
    expect(down.map((e) => [e.entity, e.by])).toEqual([[1, -1]]);
    const tick = down[0].tick;
    // Mutation: `stepKamikaze` opens no round (or `downInPlace` records nothing): he is destroyed on `tick` by 'splash'.
    expect(of(r.events, 'destroyed').filter((e) => e.entity === r.civ)).toEqual([]);
    expect(of(r.events, 'destroyed').filter((e) => e.tick === tick).map((e) => [e.entity, e.cause])).toEqual([[0, 'direct'], [2, 'spent']]);
    expect([r.sim.state.alive[r.civ], r.sim.state.woundState[r.civ]]).toEqual([1, WOUND_DOWN]);
  });

  it('a later blast still kills him: a second drone, with the first long spent', () => {
    const r = world();
    step(r, 300);
    // A man nothing here can kill, where the truck stood: the second drone's target, so its splash lands on the civilian beside him.
    r.sim.spawn(r.sim.addUnitType({ ...DW_SQUAD, id: 'sb_anchor', hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 } } }), 0, at(20.5), at(8.5));
    r.sim.spawn(r.sim.state.typeIdx[2], 1, at(30.5), at(8.5));
    step(r, 300);
    expect(of(r.events, 'destroyed').filter((e) => e.entity === r.civ).map((e) => e.cause)).toEqual(['splash']);
  });
});

describe('a shell that destroys a soft carrier: the civilian its bail-out puts down survives the splash of the same shell (GH-2975)', () => {
  function world(): Run & { truck: number; civ: number } {
    const sim = new Sim({ seed: 0x2975, width: 40, height: 16, capacity: 32 });
    sim.addUnitType(WOUNDED);
    const { truck, civ } = loadedTruck(sim, 0, 20.5, 8.5);
    sim.spawn(sim.addUnitType(HOWITZER), 1, at(30.5), at(8.5));
    return { sim, events: [], truck, civ };
  }

  it('the direct hit destroys the truck, the rider lies down on that tick and is not destroyed by the splash', () => {
    const r = world();
    for (let i = 0; i < 600 && of(r.events, 'woundedDown').length === 0; i++) step(r, 1);
    const down = of(r.events, 'woundedDown');
    expect(down.map((e) => [e.entity, e.by])).toEqual([[1, -1]]);
    const tick = down[0].tick;
    step(r, 1);
    // Mutation: `resolveHit` reads no `evFrom` before its direct damage (or `splashAt` has no skip): he is destroyed on `tick`, by 'splash'.
    expect(of(r.events, 'destroyed').filter((e) => e.tick === tick).map((e) => [e.entity, e.cause])).toEqual([[0, 'direct']]);
    expect([r.sim.state.alive[r.civ], r.sim.state.woundState[r.civ]]).toEqual([1, WOUND_DOWN]);
  });
});

describe('a bare splash that destroys a soft carrier: the civilian its bail-out puts down survives the same pass (GH-2975)', () => {
  it('debugSplash (the path a placed charge shares): the truck is destroyed, the rider lies down and stays', () => {
    const sim = new Sim({ seed: 0x2975, width: 24, height: 12, capacity: 16 });
    sim.addUnitType(WOUNDED);
    const { truck, civ } = loadedTruck(sim, 0, 8.5, 6.5);
    const squad = sim.spawn(sim.addUnitType(DW_SQUAD), 1, at(2.5), at(6.5));
    sim.debugSplash(at(8.5), at(6.5), at(2), fx.from(520), 0, squad, -1);
    // Mutation: `splashDirect`'s default `evFrom` is -1 (no skip) instead of where the pass begins: the pass goes on from the truck (id 0)
    // to the civilian (id 1) and destroys him.
    expect([sim.state.alive[truck], sim.state.alive[civ], sim.state.woundState[civ]]).toEqual([0, 1, WOUND_DOWN]);
  });
});

describe('a called strike: a civilian its own loop puts down in place is not hit again by it (GH-2975)', () => {
  /** The truck (id 0) is hit first in id order, its civilian (id 1) after it: the bail-out downs him mid-loop and the loop then reaches him. */
  function world(): Run & { truck: number; civ: number; caller: number } {
    const sim = new Sim({ seed: 0x2975, width: 48, height: 32, capacity: 16 });
    sim.addUnitType(WOUNDED);
    const { truck, civ } = loadedTruck(sim, 1, 24.5, 16.5);
    const caller = sim.spawn(sim.addUnitType(CALLER), 0, at(5.5), at(5.5));
    return { sim, events: [], truck, civ, caller };
  }

  it('the strike destroys the truck, the civilian lies down in the same loop and is alive after the strike', () => {
    const r = world();
    r.sim.queueCommand({ kind: 'callStrike', caller: r.caller, x: at(24.5), y: at(16.5) });
    step(r, 400);
    expect(of(r.events, 'strike')).toHaveLength(1);
    expect(of(r.events, 'woundedDown').map((e) => [e.entity, e.by])).toEqual([[1, -1]]);
    // Mutation: `stepStrikes` opens no round: the loop goes on from the truck (id 0) to the civilian (id 1) and destroys him, by 'strike'.
    expect(of(r.events, 'destroyed').filter((e) => e.entity === r.civ)).toEqual([]);
    expect([r.sim.state.alive[r.civ], r.sim.state.woundState[r.civ]]).toEqual([1, WOUND_DOWN]);
  });

  it('a second strike on the same spot still kills him', () => {
    const r = world();
    r.sim.queueCommand({ kind: 'callStrike', caller: r.caller, x: at(24.5), y: at(16.5) });
    step(r, 400);
    r.sim.queueCommand({ kind: 'callStrike', caller: r.caller, x: at(24.5), y: at(16.5) });
    step(r, 400);
    expect(of(r.events, 'destroyed').filter((e) => e.entity === r.civ).map((e) => e.cause)).toEqual(['strike']);
  });
});

describe('a second round on the same tick is a later round (GH-2975)', () => {
  it('two strikes called together: the first puts the civilian down in place, the second still destroys him', () => {
    const sim = new Sim({ seed: 0x2975, width: 48, height: 32, capacity: 16 });
    sim.addUnitType(WOUNDED);
    // Ids: the civilian 0 (hurt to 10 hp, so the first strike's falloff is lethal to him), the caller 1.
    const civ = sim.spawn(sim.addUnitType(CIVILIAN), 1, at(24.5), at(16.5));
    sim.state.hp[civ] = fx.from(10);
    const caller = sim.spawn(sim.addUnitType(CALLER), 0, at(5.5), at(5.5));
    sim.queueCommand({ kind: 'callStrike', caller, x: at(24.5), y: at(16.5) });
    sim.queueCommand({ kind: 'callStrike', caller, x: at(24.5), y: at(16.5) });
    const r: Run = { sim, events: [] };
    step(r, 400);
    expect(of(r.events, 'strike').map((e) => e.tick)).toHaveLength(2);
    expect(of(r.events, 'strike')[0].tick).toBe(of(r.events, 'strike')[1].tick);
    expect(of(r.events, 'woundedDown').map((e) => e.entity)).toEqual([civ]);
    // Mutation: `downedSince` reads from 0 (the tick's first event) instead of the round's own start: the second strike spares him too.
    expect(of(r.events, 'destroyed').filter((e) => e.entity === civ).map((e) => [e.tick, e.cause])).toEqual([[of(r.events, 'strike')[0].tick, 'strike']]);
  });
});

describe('a second round on the same tick still kills, whichever path it is (GH-2975)', () => {
  /** A man at 10 hp beside a 30,000 hp anchor: the first blast's falloff puts him down in place; only a LATER round destroys him. */
  function crowd(sim: Sim, x: number, y: number, dx = 0, dy = 0): { civ: number; anchor: number } {
    sim.addUnitType(WOUNDED);
    const anchor = sim.spawn(sim.addUnitType(ANCHOR), 0, at(x), at(y));
    const civ = sim.spawn(sim.addUnitType(CIVILIAN), 0, at(x + dx), at(y + dy));
    sim.state.hp[civ] = fx.from(10);
    return { civ, anchor };
  }
  /** The one tick on which `civ` goes down and is destroyed, or null. */
  function downAndOut(events: readonly SimEvent[], civ: number): { down: number[]; dead: [number, string | undefined][] } {
    return {
      down: of(events, 'woundedDown').filter((e) => e.entity === civ).map((e) => e.tick),
      dead: of(events, 'destroyed').filter((e) => e.entity === civ).map((e) => [e.tick, e.cause]),
    };
  }

  it('two kamikaze drones on one target: the first puts him down, the second destroys him on the same tick', () => {
    const sim = new Sim({ seed: 0x2975, width: 40, height: 16, capacity: 32 });
    const { civ } = crowd(sim, 20.5, 8.5);
    const dr = sim.addUnitType(DRONE);
    sim.spawn(dr, 1, at(30.5), at(8.5));
    sim.spawn(dr, 1, at(30.5), at(8.5));
    const r: Run = { sim, events: [] };
    step(r, 300);
    const { down, dead } = downAndOut(r.events, civ);
    expect(down).toHaveLength(1);
    // Mutation: `stepKamikaze` reads `evFrom = 0` (the tick's first event) rather than the round's own start: the second drone spares him.
    expect(dead).toEqual([[down[0], 'splash']]);
  });

  it('two devices set off by one walker: the first puts him down, the second destroys him on the same tick', () => {
    const sim = new Sim({ seed: 0x2975, width: 24, height: 12, capacity: 32 });
    sim.addDeviceType(DW_DEVICE);
    sim.addDevice('dw_charge', 8, 3, 1);
    sim.addDevice('dw_charge', 8, 3, 1);
    // The walker starts west of the device; the civilian stands 1.4 tiles south of it (inside its 1.6 splash, outside its 0.75 trigger).
    const { civ, anchor } = crowd(sim, 6.5, 3.5, 2, 1.4);
    sim.queueCommand({ kind: 'move', ids: [anchor], x: at(14.5), y: at(3.5) });
    const r: Run = { sim, events: [] };
    step(r, 400);
    expect(of(r.events, 'deviceDetonated')).toHaveLength(2);
    const { down, dead } = downAndOut(r.events, civ);
    expect(down).toHaveLength(1);
    // Mutation: `detonateDevice` reads `evFrom = 0` rather than the round's own start: the second device spares him.
    expect(dead).toEqual([[down[0], 'splash']]);
  });

  it('two shells on one target: the first puts him down, the second destroys him on the same tick', () => {
    const sim = new Sim({ seed: 0x2975, width: 40, height: 16, capacity: 32 });
    const { civ } = crowd(sim, 20.5, 8.5, -1.2, 0); // behind the anchor the shells aim at, inside their splash
    const hw = sim.addUnitType(HOWITZER);
    sim.spawn(hw, 1, at(30.5), at(8.5));
    sim.spawn(hw, 1, at(30.5), at(8.5));
    const r: Run = { sim, events: [] };
    step(r, 600);
    const { down, dead } = downAndOut(r.events, civ);
    expect(down).toHaveLength(1);
    // Mutation: `resolveHit` reads `evFrom = 0` rather than the round's own start: the second shell spares him.
    expect(dead).toEqual([[down[0], 'splash']]);
  });

  it('two near misses on one target: the first puts him down, the second destroys him on the same tick', () => {
    const sim = new Sim({ seed: 0x2975, width: 40, height: 16, capacity: 32 });
    const { civ } = crowd(sim, 20.5, 8.5, -0.5, 0);
    const wild = sim.addUnitType(WILD);
    sim.spawn(wild, 1, at(30.5), at(8.5));
    sim.spawn(wild, 1, at(30.5), at(8.5));
    const r: Run = { sim, events: [] };
    for (let i = 0; i < 600 && of(r.events, 'nearMiss').length === 0; i++) step(r, 1);
    step(r, 1);
    expect(of(r.events, 'nearMiss')).toHaveLength(2);
    expect(of(r.events, 'nearMiss')[0].tick).toBe(of(r.events, 'nearMiss')[1].tick);
    const { down, dead } = downAndOut(r.events, civ);
    expect(down).toHaveLength(1);
    // Mutation: `splashAt`'s default `evFrom` is 0 (the tick's first event) instead of where this pass begins: the second near miss spares him.
    expect(dead).toEqual([[down[0], 'splash']]);
  });

  it('two bomblet salvos on one crowd: the first puts him down in place, the second destroys him on the same tick', () => {
    const sim = new Sim({ seed: 0x2975, width: 40, height: 16, capacity: 32 });
    const { civ, anchor } = crowd(sim, 20.5, 8.5);
    const cl = sim.addUnitType(CLUSTER);
    sim.spawn(cl, 1, at(34.5), at(8.5));
    sim.spawn(cl, 1, at(34.5), at(8.5));
    sim.identifyTo(1, anchor);
    const r: Run = { sim, events: [] };
    step(r, 1500);
    const { down, dead } = downAndOut(r.events, civ);
    expect(down.length).toBeGreaterThan(0);
    // Mutation: `burstSubmunitions` reads `evFrom = 0` rather than the salvo's own start: the second salvo spares him.
    expect(dead.length).toBeGreaterThan(0);
    expect(dead[0][0]).toBe(down[0]);
  });
});

// A man on foot, with no carrier to destroy, is visited once by a bare splash; a second one is a second round and kills him:
describe('a man on foot is visited once by a bare splash, and a second one is a second round (GH-2975)', () => {
  it('debugSplash twice is two rounds', () => {
    const sim = new Sim({ seed: 0x2975, width: 24, height: 12, capacity: 16 });
    sim.addUnitType(WOUNDED);
    const civ = sim.spawn(sim.addUnitType(CIVILIAN), 0, at(8.5), at(6.5));
    const squad = sim.spawn(sim.addUnitType(DW_SQUAD), 1, at(2.5), at(6.5));
    sim.debugSplash(at(8.5), at(6.5), at(2), fx.from(70), 0, squad, -1);
    expect([sim.state.alive[civ], sim.state.woundState[civ]]).toEqual([1, WOUND_DOWN]);
    sim.debugSplash(at(8.5), at(6.5), at(2), fx.from(70), 0, squad, -1);
    expect(sim.state.alive[civ]).toBe(0);
  });
});
