import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { Sim, unitTypeFromJson, type UnitTypeJson } from './sim';
import { TURRET_FIRE_TOL } from './tuning';

// GH-2029 (T1 + T2 of GH-1889, option C): a turreted vehicle owns a `turretFacing` that slews toward the
// target at its own `turret_traverse_deg_s`, and a direct weapon leaves only once that gun is within
// TURRET_FIRE_TOL (3 degrees) of the bearing to the weapon's own target. Spec:
// docs/superpowers/specs/2026-12-01-turret-traverse-design.md, rulings D1 to D14.
//
// Every number below is a LITERAL written out here, never read back from the code under test (a check that
// imports its own expected value cannot fail). 30 deg/s at 20 Hz is 1.5 deg a tick, 273 of the 65,536 steps in a turn
// (273.07, rounded by the fixed-point maths); a target 90 degrees (16,384 steps) off the gun must come inside the 546-step
// tolerance, which takes ceil((16,384 - 546) / 273) = 59 ticks of swing before the first shot may leave.

const TURN = 65536;
/** Degrees to Q16.16 turns, truncated: the same reading the schema's `turret_traverse_deg_s` gets. */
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
function tank(traverse: number, weapons: UnitTypeJson['weapons'] = [GUN]): UnitTypeJson {
  return {
    id: traverse > 0 ? 't_tank' : 't_tank_fixed',
    role: 'mbt',
    hull: { hp: 30000, armor: { front: 700, side: 300, rear: 150 } },
    mobility: { speed_tiles_s: 1.0, turn_rate_deg_s: 36, ...(traverse > 0 ? { turret_traverse_deg_s: traverse } : {}) },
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

describe('the rate: turretPerTick', () => {
  it('is turret_traverse_deg_s as turns per tick, exactly the way turnPerTick is', () => {
    // 30 deg/s -> 1.5 deg a tick -> 1.5/360 of 65536 = 273.07 -> 273; 90 deg/s is three times that.
    expect(unitTypeFromJson(tank(30)).turretPerTick).toBe(273);
    expect(unitTypeFromJson(tank(90)).turretPerTick).toBe(819);
    // The same hull with no field has none, and so is never gated.
    expect(unitTypeFromJson(tank(0)).turretPerTick).toBe(0);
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

describe('the swing: slew rate, shortest arc, first shot', () => {
  it('turns by exactly turretPerTick a tick toward a target 90 degrees off, and no faster', () => {
    const w = world(tank(30), 0, -10); // the post is due north (negative y), a quarter turn off the gun
    const start = w.sim.state.turretFacing[w.me];
    const seen: number[] = [];
    for (let t = 0; t < 10; t++) {
      w.sim.tick();
      w.sim.identifyTo(0, w.foe);
      seen.push(Math.abs(fx.angleDiff(w.sim.state.turretFacing[w.me], start)));
    }
    // 273 a tick, from the first tick on: the cap, not a spring.
    expect(seen).toEqual([273, 546, 819, 1092, 1365, 1638, 1911, 2184, 2457, 2730]);
  });

  it('takes the short way round: a target just behind the left shoulder swings the gun anticlockwise', () => {
    const w = world(tank(30), -10, -3); // north-west of the tank: left of dead ahead by about 163 degrees
    const before = w.sim.state.turretFacing[w.me];
    w.sim.tick();
    const moved = fx.angleDiff(w.sim.state.turretFacing[w.me], before);
    expect(Math.abs(moved)).toBe(273);
    // the bearing to a north-west post is negative y: atan2 puts it past +/-0.5 turns, so the short arc is the one that reaches it soonest
    const bearing = fx.atan2(fx.sub(w.sim.state.posY[w.foe], w.sim.state.posY[w.me]), fx.sub(w.sim.state.posX[w.foe], w.sim.state.posX[w.me]));
    const want = fx.angleDiff(bearing, before);
    expect(Math.sign(moved)).toBe(Math.sign(want));
  });

  it('holds the first shot until the gun is inside 3 degrees: 59 ticks for a quarter turn at 30 deg/s, with the reload untouched while it waits', () => {
    // 60 rounds a minute is a 20-tick reload: a gate that spent or reset the cooldown on every held tick would push this first shot out by a reload (to 79).
    const w = world(tank(30), 0, -10);
    const tick = firstFire(w, 200);
    expect(tick).toBe(59);
    // and at the moment it left the gun really was inside the tolerance
    const bearing = fx.atan2(fx.sub(w.sim.state.posY[w.foe], w.sim.state.posY[w.me]), fx.sub(w.sim.state.posX[w.foe], w.sim.state.posX[w.me]));
    expect(Math.abs(fx.angleDiff(bearing, w.sim.state.turretFacing[w.me]))).toBeLessThanOrEqual(TURRET_FIRE_TOL);
  });

  it('the same hull with no turret field fires at once: the gate is the field, not the weapon', () => {
    const w = world(tank(0), 0, -10);
    const tick = firstFire(w, 200);
    expect(tick).toBeGreaterThan(0);
    expect(tick).toBeLessThan(10);
    // and it never owned a swing: its turretFacing column is not moved by combat
    expect(w.sim.state.turretFacing[w.me]).toBe(0);
  });

  it('a faster turret fires sooner: 90 deg/s is the same swing in 20 ticks', () => {
    // ceil((16,384 - 546) / 819) = 20 ticks.
    const w = world(tank(90), 0, -10);
    expect(firstFire(w, 200)).toBe(20);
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
    expect(fired.gun).toBe(59);
    expect(fired.coax).toBeGreaterThanOrEqual(59);
  });
});

describe('who is not gated (D1, D8)', () => {
  it('an indirect weapon fires without the turret facing the target', () => {
    const mortar = { id: 'tube', type: 'mortar', range_tiles: 20, effective_range_tiles: 16, accuracy: 0.6, penetration: 30, damage: 1, rof_per_min: 20, can_target: ['ground'], splash_tiles: 1 };
    const w = world(tank(30, [mortar as never]), 0, -10);
    const tick = firstFire(w, 200);
    expect(tick).toBeGreaterThan(0);
    expect(tick).toBeLessThan(59);
  });
});

describe('the stow (D6): with no target the gun comes home to the hull', () => {
  it('swings back to the hull facing at the same rate once the target is gone', () => {
    const w = world(tank(30), 0, -10);
    for (let t = 0; t < 60; t++) { w.sim.tick(); w.sim.identifyTo(0, w.foe); }
    // due north is 270 degrees (negative y): the gun has come round onto it
    expect(Math.abs(fx.angleDiff(w.sim.state.turretFacing[w.me], deg(270)))).toBeLessThanOrEqual(TURRET_FIRE_TOL + 273);
    // The hull turned onto its target on its own (36 deg/s, faster than the gun), so it stands at 270 degrees too: stow it somewhere else first.
    w.sim.state.turretFacing[w.me] = deg(270);
    w.sim.state.facing[w.me] = 0;
    w.sim.debugKill(w.foe);
    const before = w.sim.state.turretFacing[w.me];
    w.sim.tick();
    // One tick of stow: the gun moved by exactly one step of its own rate, toward the hull's facing, and no further.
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
