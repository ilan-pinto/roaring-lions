import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, unitTypeFromJson, type SimEvent, type UnitTypeJson } from './sim';
import { TURRET_FIRE_TOL } from './tuning';

// GH-1889 T3, "B+C held" (the lead's ruling, 14 Dec; spec docs/superpowers/specs/2026-12-01-turret-traverse-design.md, section 10.9).
// A turreted vehicle owns a `turretFacing`. Its traverse is RELATIVE to the hull: this tick's combat hull turn carries the ring and the
// turret adds up to its own `turret_traverse_deg_s` either way, and the stabiliser can always hold the world azimuth (the free hold).
// A direct weapon leaves only once the turret is within TURRET_FIRE_TOL (3 degrees) of the bearing to the weapon's own target.
//
// The suite started as PR 2035's (GH-2029, the absolute slew of the spec's section 2.4), whose tests and literal oracles are kept where
// the rule did not change and re-derived, by hand, below where it did.
//
// Every number is a LITERAL written out here, never read back from the code under test (a check that imports its own expected value
// cannot fail). The fixed-point arithmetic, done once:
// - a turn is 65,536 steps; 3 degrees is 546 (546.13 truncated); a quarter turn is 16,384;
// - the hull at 36 deg/s: fx.from(36) / 360 = 6,553 (6,553.6 truncated), times DT 3,277 = 327 a tick (327.67 truncated);
// - the turret at 30 deg/s: 5,461 (5,461.33) times 3,277 = 273 a tick (273.07); at 90 deg/s: 16,384 times 3,277 = 819 (819.25).
// A STANDING tank turning its hull onto a target 90 degrees off steps its turret by 327 + 273 = 600 a tick (hull plus traverse), and
// is inside the tolerance after ceil((16,384 - 546) / 600) = 27 ticks; with a 90 deg/s turret, 327 + 819 = 1,146 a tick, 14 ticks.

const TURN = 65536;
/** Degrees to Q16.16 turns, truncated. */
const deg = (d: number): number => Math.trunc((d / 360) * TURN);

const POST: UnitTypeJson = {
  id: 't_post',
  role: 'infantry',
  hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0 },
  sensors: { optics: 1, sight_tiles: 1, signature: 1.2 },
  weapons: [],
};

const GUN = { id: 'gun', type: 'apfsds', range_tiles: 12, effective_range_tiles: 9.6, accuracy: 0.85, penetration: 1300, damage: 1, rof_per_min: 60, can_target: ['ground'] };
const COAX = { id: 'coax', type: 'hmg', range_tiles: 8, accuracy: 0.5, penetration: 22, damage: 1, rof_per_min: 120, can_target: ['ground', 'air'] };

/** A tank with a 30 deg/s turret, or (traverse 0) the very same tank with none. */
function tank(traverse: number, weapons: UnitTypeJson['weapons'] = [GUN], speed = 1.0): UnitTypeJson {
  return {
    id: traverse > 0 ? 't_tank' : 't_tank_fixed',
    role: 'mbt',
    hull: { hp: 30000, armor: { front: 700, side: 300, rear: 150 } },
    mobility: { speed_tiles_s: speed, turn_rate_deg_s: 36, ...(traverse > 0 ? { turret_traverse_deg_s: traverse } : {}) },
    sensors: { optics: 1, sight_tiles: 14, signature: 1 },
    weapons,
  };
}

interface World { sim: Sim; me: number; foe: number }

/** The tank at (20.5, 20.5) facing east (0), the post `dx`, `dy` tiles away, identified to side 0. */
function world(type: UnitTypeJson, dx: number, dy: number, extra: UnitTypeJson[] = []): World {
  const sim = new Sim({ seed: 0x2029, width: 64, height: 48, capacity: 16 });
  for (const t of extra) sim.addUnitType(t);
  const me = sim.spawn(sim.addUnitType(type), 0, fx.from(20.5), fx.from(20.5));
  const foe = sim.spawn(sim.addUnitType(POST), 1, fx.from(20.5 + dx), fx.from(20.5 + dy));
  sim.identifyTo(0, foe);
  return { sim, me, foe };
}

/** Tick until `me` fires, returning the 1-based tick it first did, or -1 if it never did inside `max`. */
function firstFire(w: World, max: number): number {
  for (let t = 1; t <= max; t++) {
    const events = w.sim.tick();
    w.sim.identifyTo(0, w.foe);
    if (events.some((e) => e.kind === 'fire' && e.shooter === w.me)) return t;
  }
  return -1;
}

const bearingTo = (sim: Sim, from: number, to: number): number =>
  fx.atan2(fx.sub(sim.state.posY[to], sim.state.posY[from]), fx.sub(sim.state.posX[to], sim.state.posX[from]));

describe('the rate: turretPerTick', () => {
  it('is turret_traverse_deg_s as turns per tick, exactly the way turnPerTick is', () => {
    expect(unitTypeFromJson(tank(30)).turretPerTick).toBe(273);
    expect(unitTypeFromJson(tank(90)).turretPerTick).toBe(819);
    // The same hull with no field has none, and so is never gated.
    expect(unitTypeFromJson(tank(0)).turretPerTick).toBe(0);
    // and the hull rate this file's arithmetic rests on
    expect(unitTypeFromJson(tank(30)).turnPerTick).toBe(327);
  });

  it('a positive rate too slow to read as one fixed-point step is one step, never zero', () => {
    // A zero rate would read as "no turret" and silently ungate the unit.
    expect(unitTypeFromJson(tank(0.01)).turretPerTick).toBe(1);
  });
});

describe('the column: turretFacing', () => {
  it('is seeded with the hull facing at spawn, so a fresh unit is not mid-swing', () => {
    const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 4 });
    const ty = sim.addUnitType(tank(30));
    const id = sim.spawn(ty, 0, fx.from(8.5), fx.from(8.5), deg(90));
    expect(sim.state.turretFacing[id]).toBe(deg(90));
    expect(sim.state.facing[id]).toBe(deg(90));
  });
});

describe('the swing: hull plus traverse, shortest arc, first shot', () => {
  it('a standing tank turning onto a target 90 degrees off steps its turret 600 a tick: its hull 327 plus its own 273', () => {
    const w = world(tank(30), 0, -10); // the post is due north (negative y), a quarter turn off the gun
    const start = w.sim.state.turretFacing[w.me];
    const hull0 = w.sim.state.facing[w.me];
    const seen: number[] = [];
    const hull: number[] = [];
    for (let t = 0; t < 10; t++) {
      w.sim.tick();
      w.sim.identifyTo(0, w.foe);
      seen.push(Math.abs(fx.angleDiff(w.sim.state.turretFacing[w.me], start)));
      hull.push(Math.abs(fx.angleDiff(w.sim.state.facing[w.me], hull0)));
    }
    expect(hull).toEqual([327, 654, 981, 1308, 1635, 1962, 2289, 2616, 2943, 3270]);
    expect(seen).toEqual([600, 1200, 1800, 2400, 3000, 3600, 4200, 4800, 5400, 6000]);
  });

  it('takes the short way round: a target just behind the left shoulder swings the gun anticlockwise', () => {
    const w = world(tank(30), -10, -3); // north-west of the tank: left of dead ahead by about 163 degrees
    const before = w.sim.state.turretFacing[w.me];
    w.sim.tick();
    const moved = fx.angleDiff(w.sim.state.turretFacing[w.me], before);
    expect(Math.abs(moved)).toBe(600);
    const want = fx.angleDiff(bearingTo(w.sim, w.me, w.foe), before);
    expect(Math.sign(moved)).toBe(Math.sign(want));
  });

  it('holds the first shot until the gun is inside 3 degrees: 27 ticks for a quarter turn, with the reload untouched while it waits', () => {
    // 60 rounds a minute is a 20-tick reload: a gate that spent or reset the cooldown on every held tick would push this first shot out by a reload (to 47).
    const w = world(tank(30), 0, -10);
    const tick = firstFire(w, 200);
    expect(tick).toBe(27);
    // and at the moment it left the gun really was inside the tolerance
    expect(Math.abs(fx.angleDiff(bearingTo(w.sim, w.me, w.foe), w.sim.state.turretFacing[w.me]))).toBeLessThanOrEqual(TURRET_FIRE_TOL);
  });

  it('the same hull with no turret field fires at once: the gate is the field, not the weapon', () => {
    const w = world(tank(0), 0, -10);
    const tick = firstFire(w, 200);
    expect(tick).toBeGreaterThan(0);
    expect(tick).toBeLessThan(10);
    // and it never owned a swing: its turretFacing column is not moved by combat
    expect(w.sim.state.turretFacing[w.me]).toBe(0);
  });

  it('a faster turret fires sooner: 90 deg/s on the same hull is 1,146 a tick, 14 ticks', () => {
    const w = world(tank(90), 0, -10);
    expect(firstFire(w, 200)).toBe(14);
  });
});

describe('the free hold (F3): a hull faster than its turret never drags the gun off its target', () => {
  it('a turret already on the target holds it, to the step, while the hull swings 90 degrees under it', () => {
    const w = world(tank(30), 0, -10);
    w.sim.state.turretFacing[w.me] = deg(270); // laid on the post (due north) already; the hull still faces east
    const fired: number[] = [];
    for (let t = 1; t <= 60; t++) {
      const events = w.sim.tick();
      w.sim.identifyTo(0, w.foe);
      // The hull turns 327 a tick toward the post. Plain B+C clamps the step to [h - cap, h + cap] = [-600, -54] and drags the gun 54
      // a tick past the post; the free hold's [min(0, h - cap), max(0, h + cap)] = [-600, 0] lets it stay.
      expect(w.sim.state.turretFacing[w.me]).toBe(deg(270));
      if (events.some((e) => e.kind === 'fire' && e.shooter === w.me)) fired.push(t);
    }
    // and the hull did swing round onto the post meanwhile (16,384 / 327 = 50.1: 51 ticks)
    expect(w.sim.state.facing[w.me]).toBe(deg(270));
    // the gun was on from the first tick, so it fired then and on every reload (20 ticks)
    expect(fired).toEqual([1, 21, 41]);
  });
});

describe('a hull turn made later in the tick (F5): the turret holds its world azimuth for free', () => {
  it('a marching tank turning onto its line of march does not carry its turret: the gun stays on the post while the hull turns 90 degrees', () => {
    // On the move a turreted hull is not turned by its aim (`aimHullAt`: not body-aimed), so the combat turn `h` is 0 and the hull's
    // turn is `stepMovement`'s, after combat, which the slew does not credit.
    const w = world(tank(30), 0, -4); // the post 4 tiles north
    w.sim.state.turretFacing[w.me] = deg(270); // laid on it
    w.sim.queueCommand({ kind: 'move', ids: [w.me], x: fx.from(20.5), y: fx.from(26.5) }); // march due south, away from it
    let hullTurned = 0;
    let maxStep = 0;
    for (let t = 0; t < 80; t++) {
      const hull = w.sim.state.facing[w.me];
      const tur = w.sim.state.turretFacing[w.me];
      w.sim.tick();
      w.sim.identifyTo(0, w.foe);
      hullTurned += Math.abs(fx.angleDiff(w.sim.state.facing[w.me], hull));
      maxStep = Math.max(maxStep, Math.abs(fx.angleDiff(w.sim.state.turretFacing[w.me], tur)));
      // the gun stays on the post's bearing throughout (it moves only as the bearing does, inside its own rate)
      expect(Math.abs(fx.angleDiff(bearingTo(w.sim, w.me, w.foe), w.sim.state.turretFacing[w.me]))).toBeLessThanOrEqual(TURRET_FIRE_TOL);
    }
    expect(hullTurned).toBeGreaterThanOrEqual(16000); // the hull came round onto south
    expect(maxStep).toBeLessThanOrEqual(273); // never more than its own traverse: the hull's turn was not added
  });

  it('no turreted vehicle is body-aimed: a body-aimed hull turn is rewound by stepMovement, which the slew would not see', () => {
    expect(unitTypeFromJson(tank(30)).bodyAimed).toBe(false);
  });
});

describe('every direct weapon is gated on the turret, each on its own target (D7)', () => {
  it('a coax fires no earlier than the gun: both wait on the same swing', () => {
    const w = world(tank(30, [GUN, COAX]), 0, -7); // inside the coax's 8 tiles
    const fired: Record<string, number> = {};
    for (let t = 1; t <= 70; t++) {
      const events = w.sim.tick();
      w.sim.identifyTo(0, w.foe);
      for (const e of events) if (e.kind === 'fire' && e.shooter === w.me && fired[e.weaponId] === undefined) fired[e.weaponId] = t;
    }
    expect(fired.gun).toBe(27);
    expect(fired.coax).toBeGreaterThanOrEqual(27);
  });
});

describe('who claims the slew: slot 0 structure or breach outranks slot 1 ground (section 10.9.1)', () => {
  // The sealed fence of `idle-wall-world.test-helper.ts`: a column of wall at x = 16. The tank (side 1: a side a person holds never
  // breaches) is sent through it by attack-move, so its gun (slot 0, structures only) gets a breach target due east; a rifleman stands
  // in the open 7.5 tiles due south, in its coax's reach (8) but outside the coax's effective range (4, so he does not halt the
  // advance). The gun must take the turret east, and the coax must not pull it south.
  const FENCE = { id: 'tt_fence', name: 'Compound Wall', hp_per_tile: 200, garrison_slots: 0, rubble_cover: 1, low_profile: true, standing_cover: 2 };
  const BREACH_GUN = { id: 'gun', type: 'rpg', range_tiles: 5, effective_range_tiles: 4, accuracy: 0.5, penetration: 500, damage: 300, rof_per_min: 4, can_target: ['structure'] };
  const SHORT_COAX = { ...COAX, effective_range_tiles: 4 };
  function breachWorld(traverse: number): { sim: Sim; me: number; man: number; events: SimEvent[] } {
    const sim = new Sim({ seed: 0x1889, width: 32, height: 16, capacity: 8 });
    const ft = sim.addStructureType(FENCE);
    for (let y = 0; y < sim.height; y++) sim.addStructure(ft, [y * sim.width + 16]);
    const me = sim.spawn(sim.addUnitType(tank(traverse, [BREACH_GUN, SHORT_COAX])), 1, fx.from(13.5), fx.from(3.5));
    const man = sim.spawn(sim.addUnitType(POST), 0, fx.from(13.5), fx.from(11));
    sim.queueCommand({ kind: 'attackMove', ids: [me], x: fx.from(28.5), y: fx.from(3.5) });
    const events: SimEvent[] = [];
    for (let t = 0; t < 400; t++) {
      events.push(...sim.tick());
      sim.identifyTo(1, man);
    }
    return { sim, me, man, events };
  }

  it('the gun shells the wall and the turret stays east; the coax never fires at the man to the south', () => {
    const w = breachWorld(30);
    const atWall = w.events.filter((e) => e.kind === 'fire' && e.shooter === w.me && e.structure !== undefined).length;
    const atMan = w.events.filter((e) => e.kind === 'fire' && e.shooter === w.me && e.target === w.man).length;
    expect(atWall).toBeGreaterThan(0);
    expect(atMan).toBe(0);
  });

  it('control: the same tank with no turret DOES fire its coax at the man, so the man is in its reach', () => {
    const w = breachWorld(0);
    expect(w.events.filter((e) => e.kind === 'fire' && e.shooter === w.me && e.target === w.man).length).toBeGreaterThan(0);
  });

  // The deferral gives up slot 1's slew claim and shot at a structure, never what the structure does to MOVEMENT (sim-guard's review of
  // PR 2245): slot 1's structure check still sets `anyTarget` and `engagedClose`, as on dev. A rifleman is garrisoned in a 2 x 2 house
  // at x 20-21 on the tank's road; another stands in the open 7 tiles south of the road, in the coax's reach (8) and outside its
  // effective range (4), so he never halts the advance himself. The gun reaches 1.5 tiles. A tank with no turret halts where its coax's
  // effective range meets the house; the turreted one, whose coax is deferred onto the man in the open, must halt on the same tick.
  const HOUSE = { id: 'tt_house', hp_per_tile: 260, garrison_slots: 2 };
  const SHORT_GUN = { ...BREACH_GUN, range_tiles: 2, effective_range_tiles: 1.5 };
  const LODGER: UnitTypeJson = { ...POST, id: 't_lodger', mobility: { speed_tiles_s: 1.6 }, abilities: ['garrison'] };
  function haltTick(traverse: number): number {
    const sim = new Sim({ seed: 0x1889, width: 32, height: 16, capacity: 8 });
    const ht = sim.addStructureType(HOUSE);
    const house = sim.addStructure(ht, [2 * 32 + 20, 2 * 32 + 21, 3 * 32 + 20, 3 * 32 + 21]);
    const lodger = sim.spawn(sim.addUnitType(LODGER), 0, fx.from(22.5), fx.from(2.5));
    sim.queueCommand({ kind: 'garrison', ids: [lodger], structure: house });
    for (let k = 0; k < 200 && sim.state.garrisonedIn[lodger] !== house; k++) sim.tick();
    expect(sim.state.garrisonedIn[lodger]).toBe(house);
    const man = sim.spawn(sim.addUnitType(POST), 0, fx.from(16.5), fx.from(10.5));
    const me = sim.spawn(sim.addUnitType(tank(traverse, [SHORT_GUN, SHORT_COAX])), 1, fx.from(5.5), fx.from(3.5));
    sim.queueCommand({ kind: 'attackMove', ids: [me], x: fx.from(28.5), y: fx.from(3.5) });
    for (let t = 0; t < 400; t++) {
      sim.identifyTo(1, man);
      sim.identifyTo(1, lodger);
      const was = sim.state.posX[me];
      sim.tick();
      if (t > 20 && sim.state.posX[me] === was) return t;
    }
    return -1;
  }

  it('a deferred coax still halts the advance where its reach meets an occupied house, on the tick a tank with no turret does', () => {
    const plain = haltTick(0);
    expect(plain).toBeGreaterThan(0);
    expect(haltTick(30)).toBe(plain);
  });
});

describe('who is not gated (D1, D8, F6)', () => {
  it('an indirect weapon fires without the turret facing the target', () => {
    const mortar = { id: 'tube', type: 'mortar', range_tiles: 20, effective_range_tiles: 16, accuracy: 0.6, penetration: 30, damage: 1, rof_per_min: 20, can_target: ['ground'], splash_tiles: 1 };
    const w = world(tank(30, [mortar as never]), 0, -10);
    const tick = firstFire(w, 200);
    expect(tick).toBeGreaterThan(0);
    expect(tick).toBeLessThan(27);
  });

  // The Remetz (F7): its beam is `can_target: ['air']` only, and an air target neither claims the slew nor is gated, so a rate on it
  // changes nothing it does. Today it has none (the two Lavis are the only types with one); this pins that adding one would be a no-op.
  const BEAM = { id: 'beam', type: 'directed_energy', range_tiles: 9, accuracy: 1, penetration: 5, damage: 80, rof_per_min: 40, can_target: ['air'], collateral_risk: 0, beam: { dwell_s: 1.5, heat_s: 12, cooldown_s: 6 } };
  const remetz = (traverse: number): UnitTypeJson => ({
    id: 'tt_remetz',
    role: 'aa',
    hull: { hp: 1100, armor: { front: 40, side: 25, rear: 20 } },
    mobility: { speed_tiles_s: 1.6, turn_rate_deg_s: 95, ...(traverse > 0 ? { turret_traverse_deg_s: traverse } : {}) },
    sensors: { optics: 1.4, sight_tiles: 12, signature: 0.9 },
    weapons: [BEAM],
  });
  const DRONE: UnitTypeJson = {
    id: 'tt_drone',
    role: 'drone',
    hull: { hp: 5000, armor: { front: 0, side: 0, rear: 0 } },
    mobility: { speed_tiles_s: 1.0, domain: 'air' },
    sensors: { optics: 1, sight_tiles: 6, signature: 1.0 },
  };
  function beamRun(traverse: number): { events: string[]; turret: number; facing: number } {
    const sim = new Sim({ seed: 7, width: 32, height: 32, capacity: 8 });
    const me = sim.spawn(sim.addUnitType(remetz(traverse)), 0, fx.from(8.5), fx.from(16.5));
    const drone = sim.spawn(sim.addUnitType(DRONE), 1, fx.from(14.5), fx.from(10.5)); // north-east, 45 degrees off the hull
    sim.queueCommand({ kind: 'move', ids: [drone], x: fx.from(14.5), y: fx.from(22.5) });
    const events: string[] = [];
    for (let t = 0; t < 400; t++) for (const e of sim.tick()) if (e.kind === 'beam' || e.kind === 'fire' || e.kind === 'impact') events.push(JSON.stringify(e));
    return { events, turret: sim.state.turretFacing[me], facing: sim.state.facing[me] };
  }

  it('an air target never claims the slew (F6): a coax firing at a drone leaves the turret stowed on the hull', () => {
    // The gun (slot 0, ground only) has nothing; the coax (slot 1, ground and air) has a drone 5 tiles north. The coax fires at it
    // ungated (D8), and the turret, claimed by nobody, stays on the hull's heading instead of swinging north after the drone.
    const sim = new Sim({ seed: 0x1889, width: 32, height: 32, capacity: 8 });
    const me = sim.spawn(sim.addUnitType(tank(30, [GUN, COAX])), 0, fx.from(16.5), fx.from(16.5));
    const drone = sim.spawn(sim.addUnitType(DRONE), 1, fx.from(16.5), fx.from(11.5));
    let coax = 0;
    for (let t = 0; t < 60; t++) {
      for (const e of sim.tick()) if (e.kind === 'fire' && e.shooter === me && e.weaponId === 'coax' && e.target === drone) coax++;
      sim.identifyTo(0, drone);
      expect(sim.state.turretFacing[me]).toBe(sim.state.facing[me]);
    }
    expect(coax).toBeGreaterThan(0);
  });

  it('the Remetz with a rate plays exactly as without one: the same beam strikes on the same ticks', () => {
    const plain = beamRun(0);
    const rated = beamRun(30);
    expect(plain.events.filter((e) => e.includes('"struck"')).length).toBeGreaterThan(0);
    expect(rated.events).toEqual(plain.events);
  });
});

describe('a target that flips (F7): the gate does not starve', () => {
  // `selectTarget` has no stickiness: the nearest wins each tick. Two posts a quarter turn apart (north and east) swap which is nearer
  // every `period` ticks, 1 being the worst case (a flip every tick). The design asked whether the turret, chasing two bearings, ever
  // gets inside 3 degrees of the current one; if it starved, a hold-the-last-target rule was to be measured. It does not starve: over a
  // minute (a Lavi's 9 rounds a minute) the turreted tank fires within two shots of the same tank with no turret, at every period.
  const SLOW_GUN = { ...GUN, rof_per_min: 9 };
  function flipShots(traverse: number, period: number): { shots: number; flips: number } {
    const sim = new Sim({ seed: 0x1889, width: 48, height: 48, capacity: 8 });
    const me = sim.spawn(sim.addUnitType(tank(traverse, [SLOW_GUN])), 0, fx.from(24.5), fx.from(24.5));
    const pt = sim.addUnitType(POST);
    const a = sim.spawn(pt, 1, fx.from(24.5), fx.from(18.5)); // north, 6 tiles
    const b = sim.spawn(pt, 1, fx.from(31.5), fx.from(24.5)); // east, 7 tiles
    let shots = 0;
    let flips = 0;
    let last = -1;
    for (let t = 0; t < 1200; t++) {
      if (t % period === 0) {
        const aNear = (t / period) % 2 === 0; // the posts are stationary; the test moves them (a constructed case, not play)
        sim.state.posY[a] = fx.from(aNear ? 18.5 : 17.5);
        sim.state.posX[b] = fx.from(aNear ? 31.5 : 30.0);
      }
      const events = sim.tick();
      sim.identifyTo(0, a);
      sim.identifyTo(0, b);
      shots += events.filter((e) => e.kind === 'fire' && e.shooter === me).length;
      const c = sim.state.curTarget[me];
      if (c >= 0 && last >= 0 && c !== last) flips++;
      if (c >= 0) last = c;
    }
    return { shots, flips };
  }

  for (const period of [1, 20, 80]) {
    it(`a flip every ${period} tick(s): the turret still fires, within two shots of no turret`, () => {
      const fixed = flipShots(0, period);
      const turret = flipShots(30, period);
      expect(turret.flips).toBe(fixed.flips);
      expect(turret.flips).toBeGreaterThanOrEqual(Math.floor(1200 / period) - 2); // the target really did flip that often
      expect(fixed.shots).toBeGreaterThanOrEqual(9);
      expect(turret.shots).toBeGreaterThanOrEqual(fixed.shots - 2);
    });
  }
});

describe('a firepower kill (F7): the turret freezes where it stands', () => {
  it('a gun knocked out mid-swing stops the turret; nothing stows it', () => {
    const w = world(tank(30), 0, -10);
    for (let t = 0; t < 5; t++) { w.sim.tick(); w.sim.identifyTo(0, w.foe); }
    const at = w.sim.state.turretFacing[w.me];
    expect(Math.abs(fx.angleDiff(at, 0))).toBe(3000); // five ticks of 600
    w.sim.debugDisableFirepower(w.me);
    for (let t = 0; t < 40; t++) { w.sim.tick(); w.sim.identifyTo(0, w.foe); }
    expect(w.sim.state.turretFacing[w.me]).toBe(at);
  });
});

describe('the stow (D6): with no target the gun comes home to the hull', () => {
  it('swings back to the hull facing at its own rate once the target is gone', () => {
    const w = world(tank(30), 0, -10);
    for (let t = 0; t < 60; t++) { w.sim.tick(); w.sim.identifyTo(0, w.foe); }
    // due north is 270 degrees (negative y): the gun has come round onto it
    expect(Math.abs(fx.angleDiff(w.sim.state.turretFacing[w.me], deg(270)))).toBeLessThanOrEqual(TURRET_FIRE_TOL);
    // The hull turned onto its target too, so it stands at 270 degrees: put it somewhere else first.
    w.sim.state.turretFacing[w.me] = deg(270);
    w.sim.state.facing[w.me] = 0;
    w.sim.debugKill(w.foe);
    const before = w.sim.state.turretFacing[w.me];
    w.sim.tick();
    // One tick of stow: no target, so no combat hull turn; the gun moved by exactly its own rate toward the hull, and no further.
    expect(Math.abs(fx.angleDiff(w.sim.state.turretFacing[w.me], before))).toBe(273);
    const hull = w.sim.state.facing[w.me];
    expect(Math.abs(fx.angleDiff(w.sim.state.turretFacing[w.me], hull))).toBeLessThan(Math.abs(fx.angleDiff(before, hull)));
    for (let t = 0; t < 70; t++) w.sim.tick();
    expect(w.sim.state.turretFacing[w.me]).toBe(w.sim.state.facing[w.me]);
  });
});

describe('the hash fold is behind the latch', () => {
  it('a world with no turreted type does not hash the column; one with a turreted type does', () => {
    const plain = new Sim({ seed: 3, width: 16, height: 16, capacity: 4 });
    const pid = plain.spawn(plain.addUnitType(tank(0)), 0, fx.from(8.5), fx.from(8.5));
    const h0 = plain.hash();
    plain.state.turretFacing[pid] = deg(45);
    expect(plain.hash()).toBe(h0);

    const live = new Sim({ seed: 3, width: 16, height: 16, capacity: 4 });
    const lid = live.spawn(live.addUnitType(tank(30)), 0, fx.from(8.5), fx.from(8.5));
    const l0 = live.hash();
    live.state.turretFacing[lid] = deg(45);
    expect(live.hash()).not.toBe(l0);
  });
});
