import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { BRACE_KNEELING, BRACE_NONE, Sim, TICKS_PER_SECOND, type SimEvent, type UnitTypeJson } from './sim';
import { encodeSim, restoreSim } from './snapshot';
import { FOCUS_LOST_TICKS, FOCUS_REACH_SLACK, IDENTIFIED_AT, KNEEL_DROP_TICKS, LOST_AT } from './tuning';

// Targeted fire (GH-420), Task 1: the `attack` command and the two columns it
// writes, `focusTarget` and `focusLost`. Nothing READS the focus yet; these
// tests pin that it is set, refused, released and hashed. Every fixture is
// inline, with `role: 'infantry'` where a unit should brace (a type with no
// role derives as wheeled), and contact is seeded through `identifyTo`, the
// sim's own reveal path, never by writing `contact`.

const GUN = {
  type: 'small_arms',
  range_tiles: 8,
  effective_range_tiles: 6,
  accuracy: 0.6,
  penetration: 8,
  damage: 1,
  suppression: 0,
  rof_per_min: 300,
};

const RIFLES: UnitTypeJson = {
  id: 'f_rifles',
  role: 'infantry',
  hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  abilities: ['garrison'],
  weapons: [{ id: 'rifle', ...GUN }],
};

/** Two slots: an air-only gun first, a ground gun second. */
const TWO_SLOT: UnitTypeJson = {
  id: 'f_two_slot',
  role: 'mbt',
  hull: { hp: 30000, armor: { front: 700, side: 300, rear: 150 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1, sight_tiles: 8, signature: 1 },
  weapons: [
    { id: 'aa', ...GUN, can_target: ['air'] },
    { id: 'gun', ...GUN },
  ],
};

/** Only ever aimed at the sky. */
const AA_ONLY: UnitTypeJson = {
  ...TWO_SLOT,
  id: 'f_aa_only',
  weapons: [{ id: 'aa', ...GUN, can_target: ['air'] }],
};

/** A loitering munition (`attack_drone`'s shape): it flies itself at its
 *  side's contacts (`stepKamikaze`), so it takes no fire order (R-25). */
const MUNITION: UnitTypeJson = {
  id: 'f_munition',
  role: 'drone',
  hull: { hp: 90, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 2.8, domain: 'air' },
  sensors: { optics: 1, sight_tiles: 13, signature: 0.3 },
  abilities: ['kamikaze'],
  weapons: [
    {
      id: 'warhead',
      type: 'heat',
      range_tiles: 1.2,
      effective_range_tiles: 1.2,
      accuracy: 0.9,
      penetration: 480,
      damage: 520,
      splash_tiles: 1.2,
      suppression: 70,
      rof_per_min: 6,
      can_target: ['ground', 'structure'],
    },
  ],
};

/** Something to shoot at: unarmed, near-indestructible, can hide in a house. */
const POST: UnitTypeJson = {
  id: 'f_post',
  role: 'infantry',
  hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1, sight_tiles: 1, signature: 1 },
  abilities: ['garrison'],
};

const CARRIER: UnitTypeJson = {
  id: 'f_carrier',
  role: 'apc',
  hull: { hp: 30000, armor: { front: 20, side: 15, rear: 10 }, transport_slots: 2 },
  mobility: { speed_tiles_s: 2 },
  sensors: { optics: 1, sight_tiles: 1, signature: 1 },
};

const HOUSE = { id: 'f_house', name: 'House', hp_per_tile: 100000, garrison_slots: 2, rubble_cover: 2 };

interface World {
  sim: Sim;
  rifles: number;
  post: number;
  /** Own rifleman, west. */
  me: number;
  /** Enemy post, six tiles east, identified to side 0. */
  foe: number;
}

function world(): World {
  const sim = new Sim({ seed: 0x420, width: 64, height: 32, capacity: 32 });
  const rifles = sim.addUnitType(RIFLES);
  const post = sim.addUnitType(POST);
  const me = sim.spawn(rifles, 0, fx.from(10.5), fx.from(16.5));
  const foe = sim.spawn(post, 1, fx.from(16.5), fx.from(16.5));
  sim.identifyTo(0, foe);
  return { sim, rifles, post, me, foe };
}

/** Read a private column; the tests need two the state view does not expose. */
function column(sim: Sim, name: string): Uint8Array {
  const v: unknown = Reflect.get(sim, name);
  if (!(v instanceof Uint8Array)) throw new Error(`no column ${name}`);
  return v;
}

function run(sim: Sim, ticks: number): void {
  for (let i = 0; i < ticks; i++) sim.tick();
}

describe('attack: the focus is set', () => {
  it('attack sets the focus and clears attackMove and sweepOrder', () => {
    const { sim, me, foe } = world();
    sim.queueCommand({ kind: 'attackMove', ids: [me], x: fx.from(30.5), y: fx.from(16.5), sweep: true });
    sim.tick();
    expect(column(sim, 'attackMove')[me]).toBe(1);
    expect(column(sim, 'sweepOrder')[me]).toBe(1);
    expect(sim.state.moving[me]).toBe(1);

    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(foe);
    expect(sim.state.focusLost[me]).toBe(0);
    expect(column(sim, 'attackMove')[me]).toBe(0);
    expect(column(sim, 'sweepOrder')[me]).toBe(0);
    // Not a halt in disguise (the focus is set), but the old leg is dropped;
    // the focus is six tiles off, inside the rifle's effective range, so
    // stepFocus (Task 2) leaves it standing.
    expect(sim.state.moving[me]).toBe(0);
  });

  it('the columns start at -1 and 0', () => {
    const { sim, me, foe } = world();
    expect(sim.state.focusTarget[me]).toBe(-1);
    expect(sim.state.focusTarget[foe]).toBe(-1);
    expect(sim.state.focusLost[me]).toBe(0);
  });

  it('attack resets the lost counter', () => {
    const { sim, me, foe } = world();
    sim.state.focusLost[me] = 40;
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.focusLost[me]).toBe(0);
  });

  it('a vehicle with an air-only first slot may still focus a ground target', () => {
    const { sim, foe } = world();
    const tank = sim.spawn(sim.addUnitType(TWO_SLOT), 0, fx.from(10.5), fx.from(18.5));
    expect(sim.canFocus(tank, foe)).toBe(true);
    sim.queueCommand({ kind: 'attack', ids: [tank], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[tank]).toBe(foe);
  });

  it('a garrisoned shooter keeps its building when ordered to attack', () => {
    const { sim, me, foe } = world();
    const w = sim.width;
    const house = sim.addStructure(sim.addStructureType(HOUSE), [16 * w + 11, 16 * w + 12, 17 * w + 11, 17 * w + 12]);
    sim.queueCommand({ kind: 'garrison', ids: [me], structure: house });
    run(sim, 10 * TICKS_PER_SECOND);
    expect(sim.state.garrisonedIn[me]).toBe(house);

    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(foe);
    expect(sim.state.garrisonedIn[me]).toBe(house);
  });
});

describe('attack: refusals (T-D2)', () => {
  it('attack on a suspected enemy is refused', () => {
    const { sim, me, foe } = world();
    // Out of everyone's sight, so the contact only decays.
    sim.teleport(foe, fx.from(55.5), fx.from(16.5));
    sim.identifyTo(0, foe);
    let ticks = 0;
    while (sim.contactConfidence(0, foe) >= IDENTIFIED_AT && ticks++ < 2000) sim.tick();
    expect(sim.contactConfidence(0, foe)).toBeLessThan(IDENTIFIED_AT);
    // The band that matters: the latched STATE still says identified while the
    // confidence selectTarget tests has already dropped.
    expect(sim.contactLevel(0, foe)).toBe(2);
    expect(sim.contactConfidence(0, foe)).toBeGreaterThanOrEqual(LOST_AT);

    expect(sim.canFocus(me, foe)).toBe(false);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(-1);
  });

  it('attack on an enemy never seen is refused', () => {
    const { sim, me, post } = world();
    const stranger = sim.spawn(post, 1, fx.from(20.5), fx.from(16.5));
    expect(sim.canFocus(me, stranger)).toBe(false);
    sim.queueCommand({ kind: 'attack', ids: [me], target: stranger });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(-1);
  });

  it("a refused attack leaves the unit's order untouched", () => {
    const { sim, me, post } = world();
    const stranger = sim.spawn(post, 1, fx.from(20.5), fx.from(16.5));
    sim.queueCommand({ kind: 'attackMove', ids: [me], x: fx.from(40.5), y: fx.from(16.5) });
    sim.tick();
    expect(column(sim, 'attackMove')[me]).toBe(1);
    expect(sim.state.moving[me]).toBe(1);
    sim.state.focusLost[me] = 7;

    sim.queueCommand({ kind: 'attack', ids: [me], target: stranger });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(-1);
    expect(column(sim, 'attackMove')[me]).toBe(1);
    expect(sim.state.moving[me]).toBe(1);
    expect(sim.state.focusLost[me]).toBe(7);
  });

  it("a refused attack keeps the unit's previous focus (M-6: a refused id changes nothing)", () => {
    const { sim, me, foe, post } = world();
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(foe);
    // A second order naming a stranger the side has never seen: refused.
    const stranger = sim.spawn(post, 1, fx.from(20.5), fx.from(18.5));
    expect(sim.canFocus(me, stranger)).toBe(false);
    sim.queueCommand({ kind: 'attack', ids: [me], target: stranger });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(foe);
  });

  it('a kamikaze shooter is refused (R-25): stepKamikaze steers it, not a focus', () => {
    const { sim, foe } = world();
    const drone = sim.spawn(sim.addUnitType(MUNITION), 0, fx.from(10.5), fx.from(24.5));
    // The control: the same airframe and warhead without the ability may focus,
    // so the kamikaze clause is the only thing that refuses.
    const plain = sim.spawn(sim.addUnitType({ ...MUNITION, id: 'f_drone_plain', abilities: [] }), 0, fx.from(10.5), fx.from(8.5));
    expect(sim.canFocus(plain, foe)).toBe(true);
    expect(sim.canFocus(drone, foe)).toBe(false);
    sim.queueCommand({ kind: 'attack', ids: [drone, plain], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[drone]).toBe(-1);
    expect(sim.state.focusTarget[plain]).toBe(foe);
  });

  it('attack on a civilian, a friendly, a garrisoned or a carried unit is refused', () => {
    const { sim, me, rifles, post, foe } = world();
    const civ = sim.spawn(post, 2, fx.from(14.5), fx.from(14.5));
    const friend = sim.spawn(rifles, 0, fx.from(10.5), fx.from(14.5));
    const w = sim.width;
    const house = sim.addStructure(sim.addStructureType(HOUSE), [20 * w + 20, 20 * w + 21, 21 * w + 20, 21 * w + 21]);
    const inside = sim.spawn(post, 1, fx.from(19.5), fx.from(20.5));
    const car = sim.spawn(sim.addUnitType(CARRIER), 1, fx.from(30.5), fx.from(8.5));
    const rider = sim.spawn(post, 1, fx.from(29.5), fx.from(8.5));
    sim.queueCommand({ kind: 'garrison', ids: [inside], structure: house });
    sim.queueCommand({ kind: 'load', ids: [rider], carrier: car });
    run(sim, 20 * TICKS_PER_SECOND);
    expect(sim.state.garrisonedIn[inside]).toBe(house);
    expect(sim.state.carriedBy[rider]).toBe(car);
    // Every one of them is identified, so only the rule can be what refuses.
    for (const t of [civ, friend, inside, rider, foe]) sim.identifyTo(0, t);

    // The positive control: the same shooter, a plain identified enemy.
    expect(sim.canFocus(me, foe)).toBe(true);
    for (const target of [civ, friend, inside, rider]) {
      expect(sim.canFocus(me, target)).toBe(false);
      sim.queueCommand({ kind: 'attack', ids: [me], target });
      sim.tick();
      expect(sim.state.focusTarget[me]).toBe(-1);
    }
  });

  it('attack on a dead enemy is refused', () => {
    const { sim, me, foe } = world();
    sim.debugKill(foe);
    expect(sim.canFocus(me, foe)).toBe(false);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(-1);
  });

  it('a shooter that could never aim at the target is refused', () => {
    const { sim, foe } = world();
    const aa = sim.spawn(sim.addUnitType(AA_ONLY), 0, fx.from(10.5), fx.from(18.5));
    expect(sim.canFocus(aa, foe)).toBe(false);
    sim.queueCommand({ kind: 'attack', ids: [aa], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[aa]).toBe(-1);
  });

  it('an unarmed, dead, carried or routed shooter is refused', () => {
    const { sim, rifles, post, foe } = world();
    const unarmed = sim.spawn(post, 0, fx.from(10.5), fx.from(12.5));
    expect(sim.canFocus(unarmed, foe)).toBe(false);

    const dead = sim.spawn(rifles, 0, fx.from(10.5), fx.from(13.5));
    sim.debugKill(dead);
    expect(sim.canFocus(dead, foe)).toBe(false);

    const car = sim.spawn(sim.addUnitType(CARRIER), 0, fx.from(12.5), fx.from(24.5));
    const rider = sim.spawn(rifles, 0, fx.from(11.5), fx.from(24.5));
    sim.queueCommand({ kind: 'load', ids: [rider], carrier: car });
    run(sim, 20 * TICKS_PER_SECOND);
    expect(sim.state.carriedBy[rider]).toBe(car);
    sim.identifyTo(0, foe);
    expect(sim.canFocus(rider, foe)).toBe(false);

    const shaky = sim.spawn(rifles, 0, fx.from(10.5), fx.from(28.5));
    let routed = false;
    for (let t = 0; t < 400 && !routed; t++) {
      sim.debugSuppress(shaky, fx.from(2));
      for (const e of sim.tick()) if (e.kind === 'routed' && e.entity === shaky) routed = true;
    }
    expect(routed).toBe(true);
    sim.identifyTo(0, foe);
    expect(sim.canFocus(shaky, foe)).toBe(false);
  });

  it('a mixed order focuses the units that may and skips the one that may not', () => {
    const { sim, me, foe, post } = world();
    const unarmed = sim.spawn(post, 0, fx.from(10.5), fx.from(12.5));
    sim.queueCommand({ kind: 'attack', ids: [unarmed, me], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(foe);
    expect(sim.state.focusTarget[unarmed]).toBe(-1);
  });
});

describe('the focus is released', () => {
  const orders: [string, (w: World) => Parameters<Sim['queueCommand']>[0]][] = [
    ['move', (w) => ({ kind: 'move', ids: [w.me], x: fx.from(4.5), y: fx.from(16.5) })],
    ['appended move', (w) => ({ kind: 'move', ids: [w.me], x: fx.from(4.5), y: fx.from(16.5), append: true })],
    ['attackMove', (w) => ({ kind: 'attackMove', ids: [w.me], x: fx.from(4.5), y: fx.from(16.5) })],
    ['halt', (w) => ({ kind: 'halt', ids: [w.me] })],
  ];
  for (const [name, make] of orders) {
    it(`any other order releases the focus: ${name}`, () => {
      const w = world();
      w.sim.queueCommand({ kind: 'attack', ids: [w.me], target: w.foe });
      w.sim.tick();
      expect(w.sim.state.focusTarget[w.me]).toBe(w.foe);
      w.sim.state.focusLost[w.me] = 12;

      w.sim.queueCommand(make(w));
      w.sim.tick();
      expect(w.sim.state.focusTarget[w.me]).toBe(-1);
      expect(w.sim.state.focusLost[w.me]).toBe(0);
    });
  }

  it('an order for someone else leaves the focus alone', () => {
    const w = world();
    const other = w.sim.spawn(w.rifles, 0, fx.from(10.5), fx.from(14.5));
    w.sim.queueCommand({ kind: 'attack', ids: [w.me], target: w.foe });
    w.sim.tick();
    w.sim.queueCommand({ kind: 'halt', ids: [other] });
    w.sim.tick();
    expect(w.sim.state.focusTarget[w.me]).toBe(w.foe);
  });

  it('a second attack replaces the first', () => {
    const w = world();
    const foe2 = w.sim.spawn(w.post, 1, fx.from(16.5), fx.from(18.5));
    w.sim.identifyTo(0, foe2);
    w.sim.queueCommand({ kind: 'attack', ids: [w.me], target: w.foe });
    w.sim.tick();
    w.sim.queueCommand({ kind: 'attack', ids: [w.me], target: foe2 });
    w.sim.tick();
    expect(w.sim.state.focusTarget[w.me]).toBe(foe2);
  });

  it('a rout releases the focus', () => {
    const { sim, me, foe } = world();
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(foe);
    sim.state.focusLost[me] = 9;
    let routed = false;
    for (let t = 0; t < 400 && !routed; t++) {
      sim.debugSuppress(me, fx.from(2));
      for (const e of sim.tick()) if (e.kind === 'routed' && e.entity === me) routed = true;
    }
    expect(routed).toBe(true);
    expect(sim.state.focusTarget[me]).toBe(-1);
    expect(sim.state.focusLost[me]).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 2: the behaviour. selectTarget prefers the focus (R-2), stepFocus walks
// the unit into reach (R-3), loses it (R-4) and hands it back (T-D3, T-D4).

/** Read a private Int32Array column (lastSeenX/Y, fieldRef). */
function int32(sim: Sim, name: string): Int32Array {
  const v: unknown = Reflect.get(sim, name);
  if (!(v instanceof Int32Array)) throw new Error(`no column ${name}`);
  return v;
}

function runCollect(sim: Sim, ticks: number, each?: () => void): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    each?.();
    for (const e of sim.tick()) out.push(e);
  }
  return out;
}

function firesBy(events: SimEvent[], shooter: number): Extract<SimEvent, { kind: 'fire' }>[] {
  const out: Extract<SimEvent, { kind: 'fire' }>[] = [];
  for (const e of events) if (e.kind === 'fire' && e.shooter === shooter) out.push(e);
  return out;
}

function tiles(sim: Sim, a: number, b: number): number {
  const dx = fx.toNumber(sim.state.posX[a]) - fx.toNumber(sim.state.posX[b]);
  const dy = fx.toNumber(sim.state.posY[a]) - fx.toNumber(sim.state.posY[b]);
  return Math.sqrt(dx * dx + dy * dy);
}

/** Armoured, unarmed-looking APC, armed so it is not "soft" by any rule, and too tough to die in a
 *  test. GH-560: a penetration costs a third of the bar whatever the hp, so "too tough" is now the
 *  plate: 1500 mm against the tank gun's 1300 is P(pen) about 0.10 (sigma 156), enough to be a
 *  firing solution (PEN_HURTS_MIN 0.05) and not enough to kill it in 5 s. The side and rear stay
 *  apc_eitan's 140 and 90, so the tank's 22 mm machine gun still cannot touch it. */
const APC: UnitTypeJson = {
  id: 'f_apc',
  role: 'apc',
  hull: { hp: 30000, armor: { front: 1500, side: 140, rear: 90 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1, sight_tiles: 1, signature: 1 },
  weapons: [{ id: 'apc_mg', ...GUN, can_target: ['air'] }],
};

const TANK_MG = { id: 'tank_mg', type: 'hmg', range_tiles: 8, effective_range_tiles: 7, accuracy: 0.5, penetration: 22, damage: 1, rof_per_min: 120 };

/** A tank: an anti-armour gun in slot 0, a machine gun in slot 1 whose
 *  penetration (22) cannot touch the APC's 90 mm rear, let alone its front. */
const TANK: UnitTypeJson = {
  id: 'f_tank',
  role: 'mbt',
  hull: { hp: 30000, armor: { front: 700, side: 300, rear: 150 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1, sight_tiles: 10, signature: 1 },
  weapons: [
    { id: 'tank_gun', type: 'apfsds', range_tiles: 10, effective_range_tiles: 9, accuracy: 0.85, penetration: 1300, damage: 1, rof_per_min: 60 },
    TANK_MG,
  ],
};

/** mbt_lavi's plate, unarmed: what a rifle cannot hurt from the front. */
const HEAVY: UnitTypeJson = {
  id: 'f_heavy',
  role: 'mbt',
  hull: { hp: 30000, armor: { front: 700, side: 300, rear: 150 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1, sight_tiles: 1, signature: 1 },
};

const MORTAR: UnitTypeJson = {
  id: 'f_mortar',
  role: 'artillery',
  hull: { hp: 30000, armor: { front: 5, side: 5, rear: 5 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [
    { id: 'mortar_82', type: 'mortar', range_tiles: 30, min_range_tiles: 4, effective_range_tiles: 24, accuracy: 0.4, penetration: 20, damage: 1, splash_tiles: 1, suppression: 0, rof_per_min: 30, can_target: ['ground'] },
  ],
};

/** A short slot 0 and a long slot 1 that hurts: R-3's two-slot case. */
const LONG_ARM: UnitTypeJson = {
  id: 'f_long_arm',
  role: 'mbt',
  hull: { hp: 30000, armor: { front: 700, side: 300, rear: 150 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1, sight_tiles: 14, signature: 1 },
  weapons: [
    { id: 'short', ...GUN, range_tiles: 4, effective_range_tiles: 3 },
    { id: 'long', ...GUN, range_tiles: 12, effective_range_tiles: 10 },
  ],
};

describe('focus: whom the unit shoots (R-2)', () => {
  function layout(order: boolean): { fires: Extract<SimEvent, { kind: 'fire' }>[]; near: number; far: number } {
    const { sim, me, post } = world();
    const near = sim.spawn(post, 1, fx.from(13.5), fx.from(16.5));
    const far = sim.spawn(post, 1, fx.from(15.5), fx.from(16.5));
    sim.identifyTo(0, near);
    sim.identifyTo(0, far);
    if (order) sim.queueCommand({ kind: 'attack', ids: [me], target: far });
    return { fires: firesBy(runCollect(sim, 3 * TICKS_PER_SECOND), me), near, far };
  }

  it('a focused unit shoots its focus, not the nearer enemy', () => {
    const control = layout(false);
    expect(control.fires.length).toBeGreaterThan(0);
    expect(control.fires.every((e) => e.target === control.near)).toBe(true);

    const ordered = layout(true);
    expect(ordered.fires.length).toBeGreaterThan(0);
    expect(ordered.fires.every((e) => e.target === ordered.far)).toBe(true);
  });

  it('slot 1 keeps its own target when it cannot hurt the focus (T-D5)', () => {
    const sim = new Sim({ seed: 0x421, width: 64, height: 32, capacity: 16 });
    const tank = sim.spawn(sim.addUnitType(TANK), 0, fx.from(10.5), fx.from(16.5), 0);
    // The APC turns its front to the tank; the rifle post is nearer.
    const apc = sim.spawn(sim.addUnitType(APC), 1, fx.from(16.5), fx.from(16.5), 32768);
    const inf = sim.spawn(sim.addUnitType(POST), 1, fx.from(14.5), fx.from(16.5));
    sim.identifyTo(0, apc);
    sim.identifyTo(0, inf);
    // The premise, not the result: the machine gun alone genuinely cannot
    // hurt the APC from here, and the gun can.
    const mgOnly = sim.addUnitType({ ...TANK, id: 'f_mg_only', weapons: [TANK_MG] });
    const probe = sim.spawn(mgOnly, 0, fx.from(10.5), fx.from(16.5), 0);
    expect(sim.focusHurts(probe, apc)).toBe(false);
    sim.debugKill(probe);
    sim.queueCommand({ kind: 'attack', ids: [tank], target: apc });
    const fires = firesBy(runCollect(sim, 5 * TICKS_PER_SECOND), tank);
    const gun = fires.filter((e) => e.weaponId === 'tank_gun');
    const mg = fires.filter((e) => e.weaponId === 'tank_mg');
    expect(gun.length).toBeGreaterThan(0);
    expect(mg.length).toBeGreaterThan(0);
    expect(gun.every((e) => e.target === apc)).toBe(true);
    expect(mg.every((e) => e.target === inf)).toBe(true);
    expect(sim.state.focusTarget[tank]).toBe(apc);
  });

  it('a focus the slot cannot hurt is not preferred, and the order survives', () => {
    const { sim, me, foe } = world();
    sim.teleport(foe, fx.from(60.5), fx.from(2.5)); // out of the picture
    // A rifle (pen 8) against a tank's front: not a firing solution. A soft
    // post FURTHER away is what the scan picks, as it would with no order.
    const heavy = sim.spawn(sim.addUnitType(HEAVY), 1, fx.from(15.5), fx.from(16.5), 32768);
    const soft = sim.spawn(sim.addUnitType(POST), 1, fx.from(10.5), fx.from(22.5));
    sim.identifyTo(0, heavy);
    sim.identifyTo(0, soft);
    sim.queueCommand({ kind: 'attack', ids: [me], target: heavy });
    const fires = firesBy(
      runCollect(sim, 3 * TICKS_PER_SECOND, () => sim.identifyTo(0, heavy)),
      me,
    );
    expect(fires.length).toBeGreaterThan(0);
    expect(fires.every((e) => e.target === soft)).toBe(true);
    expect(sim.state.focusTarget[me]).toBe(heavy);
  });

  it('an indirect weapon fires on its focus without a sight line', () => {
    function mortarRun(order: boolean): { fires: Extract<SimEvent, { kind: 'fire' }>[]; open: number; hidden: number } {
      const sim = new Sim({ seed: 0x422, width: 64, height: 32, capacity: 16 });
      const post = sim.addUnitType(POST);
      const mortar = sim.spawn(sim.addUnitType(MORTAR), 0, fx.from(10.5), fx.from(16.5));
      // A wall between the mortar and the focus; a nearer enemy in the open.
      for (let y = 8; y <= 24; y++) sim.setBlocked(14, y, true);
      const hidden = sim.spawn(post, 1, fx.from(20.5), fx.from(16.5));
      const open = sim.spawn(post, 1, fx.from(10.5), fx.from(22.5));
      sim.identifyTo(0, open);
      sim.identifyTo(0, hidden);
      if (order) sim.queueCommand({ kind: 'attack', ids: [mortar], target: hidden });
      // Someone else keeps eyes on the hidden one (a spotter's reveal).
      const events = runCollect(sim, 6 * TICKS_PER_SECOND, () => sim.identifyTo(0, hidden));
      return { fires: firesBy(events, mortar), open, hidden };
    }
    const control = mortarRun(false);
    expect(control.fires.length).toBeGreaterThan(0);
    expect(control.fires.every((e) => e.target === control.open)).toBe(true);

    const ordered = mortarRun(true);
    expect(ordered.fires.length).toBeGreaterThan(0);
    expect(ordered.fires.every((e) => e.target === ordered.hidden)).toBe(true);
  });
});

describe('focus: closing and reach (R-3)', () => {
  it('a focused unit out of range closes, then stops and kneels', () => {
    const { sim, me, post } = world();
    const far = sim.spawn(post, 1, fx.from(24.5), fx.from(16.5));
    sim.queueCommand({ kind: 'attack', ids: [me], target: far });
    let stopped = -1;
    for (let t = 0; t < 30 * TICKS_PER_SECOND && stopped < 0; t++) {
      sim.identifyTo(0, far);
      sim.tick();
      if (t === 0) expect(sim.state.moving[me]).toBe(1);
      if (t > 0 && sim.state.moving[me] === 0) stopped = t;
    }
    expect(stopped).toBeGreaterThan(0);
    // Inside slot 0's EFFECTIVE range (6), not its maximum (8), and it did
    // not walk on to the target's feet.
    const d = tiles(sim, me, far);
    expect(d).toBeLessThanOrEqual(6);
    expect(d).toBeGreaterThan(5.5);
    expect(sim.state.focusTarget[me]).toBe(far);
    expect(sim.state.brace[me]).toBe(BRACE_NONE);
    const events = runCollect(sim, KNEEL_DROP_TICKS, () => sim.identifyTo(0, far));
    expect(sim.state.brace[me]).toBe(BRACE_KNEELING);
    expect(sim.state.moving[me]).toBe(0);
    const more = runCollect(sim, TICKS_PER_SECOND, () => sim.identifyTo(0, far));
    const fires = firesBy([...events, ...more], me);
    expect(fires.length).toBeGreaterThan(0);
    expect(fires.every((e) => e.target === far)).toBe(true);
  });

  it('in reach uses any slot that can hurt: the long slot 1 sets the stop', () => {
    const sim = new Sim({ seed: 0x423, width: 64, height: 32, capacity: 16 });
    const me = sim.spawn(sim.addUnitType(LONG_ARM), 0, fx.from(4.5), fx.from(16.5));
    const foe = sim.spawn(sim.addUnitType(POST), 1, fx.from(24.5), fx.from(16.5));
    sim.identifyTo(0, foe);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    let t = 0;
    sim.tick();
    expect(sim.state.moving[me]).toBe(1);
    while (sim.state.moving[me] === 1 && t++ < 40 * TICKS_PER_SECOND) {
      sim.identifyTo(0, foe);
      sim.tick();
    }
    const d = tiles(sim, me, foe);
    // Slot 1's effective range is 10; slot 0's is 3.
    expect(d).toBeLessThanOrEqual(10);
    expect(d).toBeGreaterThan(9.5);
    runCollect(sim, 2 * TICKS_PER_SECOND, () => sim.identifyTo(0, foe));
    expect(tiles(sim, me, foe)).toBeGreaterThan(9.5);
  });

  it('a chase refreshes the field by tile, not by tick (T-D6)', () => {
    const { sim, me, foe } = world();
    sim.teleport(foe, fx.from(24.5), fx.from(16.5));
    sim.identifyTo(0, foe);
    // The target walks six tiles east, away from the chaser.
    sim.queueCommand({ kind: 'move', ids: [foe], x: fx.from(30.5), y: fx.from(16.5), exact: true });
    sim.tick();
    const base = sim.flowFieldCount;
    let calls = 0;
    const orig: unknown = Reflect.get(sim, 'fieldFor');
    if (typeof orig !== 'function') throw new Error('no fieldFor');
    Reflect.set(sim, 'fieldFor', (...args: unknown[]): unknown => {
      calls++;
      return Reflect.apply(orig, sim, args);
    });
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    let ticks = 0;
    while (sim.state.moving[foe] === 1 && ticks++ < 20 * TICKS_PER_SECOND) {
      sim.identifyTo(0, foe);
      sim.tick();
      expect(sim.state.moving[me]).toBe(1);
    }
    expect(fx.toNumber(sim.state.posX[foe])).toBeCloseTo(30.5, 3);
    expect(ticks).toBeGreaterThan(5 * TICKS_PER_SECOND);
    // One ask when the order starts, one per tile the target entered.
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(7);
    expect(sim.flowFieldCount - base).toBeLessThanOrEqual(7);
  });
});

describe('focus: the order ends (T-D3, T-D4)', () => {
  it('a dead focus hands the unit back as an arrived attack-mover', () => {
    const { sim, me, foe } = world();
    // The world's own post would sit inside effective range and keep the unit
    // `engaging`, which skips the sweep whatever sweepOrder says.
    sim.debugKill(foe);
    const weak = sim.spawn(sim.addUnitType({ ...POST, id: 'f_weak', hull: { hp: 1, armor: { front: 10, side: 10, rear: 10 } } }), 1, fx.from(14.5), fx.from(16.5));
    // A second enemy, identified, far beyond reach: what a sweep would chase.
    const distant = sim.spawn(sim.addUnitType(POST), 1, fx.from(50.5), fx.from(16.5));
    sim.identifyTo(0, weak);
    sim.identifyTo(0, distant);
    sim.queueCommand({ kind: 'attack', ids: [me], target: weak });
    let killed = false;
    for (let t = 0; t < 20 * TICKS_PER_SECOND && !killed; t++) {
      for (const e of sim.tick()) if (e.kind === 'destroyed' && e.entity === weak) killed = true;
    }
    expect(killed).toBe(true);
    expect(sim.state.focusTarget[me]).toBe(-1);
    expect(sim.state.focusLost[me]).toBe(0);
    expect(column(sim, 'attackMove')[me]).toBe(1);
    expect(column(sim, 'sweepOrder')[me]).toBe(0);
    expect(sim.state.moving[me]).toBe(0);
    expect(int32(sim, 'fieldRef')[me]).toBe(-1);
    const x = sim.state.posX[me];
    const y = sim.state.posY[me];
    runCollect(sim, 10 * TICKS_PER_SECOND, () => sim.identifyTo(0, distant));
    expect(sim.state.posX[me]).toBe(x);
    expect(sim.state.posY[me]).toBe(y);
  });

  it('a focus that garrisons ends the order', () => {
    const { sim, me, foe } = world();
    const w = sim.width;
    sim.teleport(foe, fx.from(30.5), fx.from(16.5));
    sim.identifyTo(0, foe);
    const house = sim.addStructure(sim.addStructureType(HOUSE), [16 * w + 32, 16 * w + 33, 17 * w + 32, 17 * w + 33]);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(foe);
    sim.queueCommand({ kind: 'garrison', ids: [foe], structure: house });
    let t = 0;
    while (sim.state.garrisonedIn[foe] < 0 && t++ < 10 * TICKS_PER_SECOND) {
      sim.identifyTo(0, foe);
      sim.tick();
      if (sim.state.garrisonedIn[foe] < 0) expect(sim.state.focusTarget[me]).toBe(foe);
    }
    expect(sim.state.garrisonedIn[foe]).toBe(house);
    // stepGarrison runs after stepFocus: the order ends on the next tick.
    expect(sim.state.focusTarget[me]).toBe(foe);
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(-1);
    expect(column(sim, 'attackMove')[me]).toBe(1);
    expect(sim.state.moving[me]).toBe(0);
  });

  it('a lost focus walks to its last-seen position, then ends', () => {
    const { sim, me, foe } = world();
    // The target starts in sight (8) but out of reach (6), so the unit is
    // walking when it loses it, and its side last saw it here.
    sim.teleport(foe, fx.from(17.5), fx.from(16.5));
    sim.identifyTo(0, foe);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.moving[me]).toBe(1);
    // Gone, far out of anyone's sight: the contact only decays from here.
    sim.teleport(foe, fx.from(60.5), fx.from(2.5));
    let firstLost = -1;
    let ended = -1;
    let reachedLastSeen = false;
    let waited = 0;
    for (let t = 0; t < 30 * TICKS_PER_SECOND && ended < 0; t++) {
      sim.tick();
      if (firstLost < 0 && sim.state.focusLost[me] > 0) firstLost = t;
      if (firstLost >= 0 && sim.state.focusTarget[me] === foe) {
        const k = foe; // side 0's slot
        const lx = int32(sim, 'lastSeenX')[k] >> 16;
        const ly = int32(sim, 'lastSeenY')[k] >> 16;
        const there = sim.state.posX[me] >> 16 === lx && sim.state.posY[me] >> 16 === ly;
        // Once there it WAITS: no leg re-issued tick after tick, which would
        // drop and raise a halt-to-fire man on the spot.
        if (reachedLastSeen && there) {
          expect(sim.state.moving[me]).toBe(0);
          waited++;
        }
        if (there) reachedLastSeen = true;
      }
      if (sim.state.focusTarget[me] === -1) ended = t;
    }
    expect(firstLost).toBeGreaterThan(0);
    expect(reachedLastSeen).toBe(true);
    expect(waited).toBeGreaterThan(10);
    expect(sim.state.brace[me]).toBe(BRACE_KNEELING);
    // The 100th consecutive lost tick ends it, and not a tick before.
    expect(ended - firstLost + 1).toBe(FOCUS_LOST_TICKS);
    expect(column(sim, 'attackMove')[me]).toBe(1);
    expect(sim.state.moving[me]).toBe(0);
  });

  it('a lost focus with nowhere to look ends at once', () => {
    const { sim, me, foe } = world();
    sim.teleport(foe, fx.from(60.5), fx.from(2.5));
    sim.identifyTo(0, foe);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(foe);
    column(sim, 'lastSeenValid')[foe] = 0;
    let t = 0;
    for (;;) {
      sim.tick();
      if (sim.contactConfidence(0, foe) < IDENTIFIED_AT || t++ > 200) break;
      expect(sim.state.focusTarget[me]).toBe(foe);
    }
    // The very tick the confidence dropped, with no position to walk to.
    expect(sim.contactConfidence(0, foe)).toBeLessThan(IDENTIFIED_AT);
    expect(sim.state.focusTarget[me]).toBe(-1);
  });

  it('a re-identified focus keeps the order', () => {
    const { sim, me, foe } = world();
    sim.teleport(foe, fx.from(20.5), fx.from(16.5));
    sim.identifyTo(0, foe);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    sim.teleport(foe, fx.from(60.5), fx.from(2.5));
    let t = 0;
    while (sim.state.focusLost[me] < FOCUS_LOST_TICKS - 20 && t++ < 400) sim.tick();
    expect(sim.state.focusLost[me]).toBe(FOCUS_LOST_TICKS - 20);
    // A spotter finds it again inside the window.
    sim.identifyTo(0, foe);
    sim.tick();
    expect(sim.state.focusLost[me]).toBe(0);
    // Past the point where an uninterrupted count would have ended it.
    runCollect(sim, 40);
    expect(sim.state.focusTarget[me]).toBe(foe);
    expect(sim.state.focusLost[me]).toBe(0);
  });
});

describe('focus: a dead shooter', () => {
  it("a shooter's death clears its own order", () => {
    const { sim, me, foe } = world();
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(foe);
    sim.state.focusLost[me] = 3;
    sim.debugKill(me);
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(-1);
    expect(sim.state.focusLost[me]).toBe(0);
  });
});

describe('focus: units that do not walk (R-5, R-6)', () => {
  it('a garrisoned focused unit stays in its building, and fires from it once in reach', () => {
    const { sim, me, foe } = world();
    const w = sim.width;
    const house = sim.addStructure(sim.addStructureType(HOUSE), [16 * w + 11, 16 * w + 12, 17 * w + 11, 17 * w + 12]);
    sim.queueCommand({ kind: 'garrison', ids: [me], structure: house });
    runCollect(sim, 10 * TICKS_PER_SECOND);
    expect(sim.state.garrisonedIn[me]).toBe(house);
    sim.teleport(foe, fx.from(30.5), fx.from(16.5));
    sim.identifyTo(0, foe);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    const away = runCollect(sim, 10 * TICKS_PER_SECOND, () => sim.identifyTo(0, foe));
    expect(sim.state.garrisonedIn[me]).toBe(house);
    expect(sim.state.moving[me]).toBe(0);
    expect(sim.state.focusTarget[me]).toBe(foe);
    expect(firesBy(away, me).length).toBe(0);

    sim.teleport(foe, fx.from(16.5), fx.from(16.5));
    const near = runCollect(sim, 3 * TICKS_PER_SECOND, () => sim.identifyTo(0, foe));
    expect(sim.state.garrisonedIn[me]).toBe(house);
    const fires = firesBy(near, me);
    expect(fires.length).toBeGreaterThan(0);
    expect(fires.every((e) => e.target === foe)).toBe(true);
  });

  it('a mobility-killed focused unit keeps the order and never walks', () => {
    const { sim, me, foe } = world();
    sim.teleport(foe, fx.from(30.5), fx.from(16.5));
    sim.identifyTo(0, foe);
    column(sim, 'mobilityKilled')[me] = 1;
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    const x = sim.state.posX[me];
    runCollect(sim, 3 * TICKS_PER_SECOND, () => {
      sim.identifyTo(0, foe);
      expect(sim.state.moving[me]).toBe(0);
    });
    expect(sim.state.posX[me]).toBe(x);
    expect(sim.state.focusTarget[me]).toBe(foe);
  });

  it('a firepower-killed focused unit keeps the order harmlessly', () => {
    const { sim, me, foe } = world();
    sim.teleport(foe, fx.from(30.5), fx.from(16.5));
    sim.identifyTo(0, foe);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    sim.debugDisableFirepower(me);
    // It had started walking; it is stopped where its guns went, not
    // carried on to the target's tile.
    expect(sim.state.moving[me]).toBe(1);
    const goal = int32(sim, 'goalX')[me];
    const events = runCollect(sim, 30 * TICKS_PER_SECOND, () => sim.identifyTo(0, foe));
    expect(firesBy(events, me).length).toBe(0);
    expect(sim.state.focusTarget[me]).toBe(foe);
    expect(int32(sim, 'goalX')[me]).toBe(goal);
    expect(sim.state.moving[me]).toBe(0);
    expect(fx.toNumber(sim.state.posX[me])).toBeLessThan(12);
  });
});

describe('focusHurts (R-8)', () => {
  it('true for a soft target, false for a heavy front against a rifle', () => {
    const { sim, me, foe } = world();
    expect(sim.focusHurts(me, foe)).toBe(true);
    const heavy = sim.spawn(sim.addUnitType(HEAVY), 1, fx.from(15.5), fx.from(16.5), 32768);
    expect(sim.focusHurts(me, heavy)).toBe(false);
    // The same plate's rear, to a gun that can: true -- so the false above is
    // the armour, not the query.
    const tank = sim.spawn(sim.addUnitType(TANK), 0, fx.from(10.5), fx.from(18.5), 0);
    expect(sim.focusHurts(tank, heavy)).toBe(true);
  });

  it('only a slot that can aim at the domain counts, and bad ids are false', () => {
    const { sim, foe } = world();
    const aa = sim.spawn(sim.addUnitType(AA_ONLY), 0, fx.from(10.5), fx.from(18.5));
    expect(sim.focusHurts(aa, foe)).toBe(false);
    expect(sim.focusHurts(-1, foe)).toBe(false);
    expect(sim.focusHurts(aa, 999)).toBe(false);
  });

  it('asking between ticks changes nothing the next tick computes', () => {
    const a = world();
    const b = world();
    const heavyA = a.sim.spawn(a.sim.addUnitType(TANK), 1, fx.from(15.5), fx.from(18.5), 16384);
    const heavyB = b.sim.spawn(b.sim.addUnitType(TANK), 1, fx.from(15.5), fx.from(18.5), 16384);
    a.sim.identifyTo(0, heavyA);
    b.sim.identifyTo(0, heavyB);
    a.sim.identifyTo(1, a.me);
    b.sim.identifyTo(1, b.me);
    for (let t = 0; t < 4 * TICKS_PER_SECOND; t++) {
      // Only `a` is asked, from a bearing that resolves a different arc.
      a.sim.focusHurts(heavyA, a.me);
      a.sim.focusHurts(a.me, heavyA);
      a.sim.tick();
      b.sim.tick();
      expect(a.sim.hash()).toBe(b.sim.hash());
    }
  });
});

// ---------------------------------------------------------------------------
// Task 2 fix round 1: I1 (a released focus takes its leg), R-3b (no parking
// on a fixable blocker), R-14 (the chase follows the side's memory, never the
// hidden truth), and the snapped goal.

const SMOKER: UnitTypeJson = { ...RIFLES, id: 'f_smoker', abilities: ['garrison', 'smoke'] };

/** mbt_lavi-like: a ground-only gun in slot 0, a coax that reaches the sky. */
const LAVI_LIKE: UnitTypeJson = {
  id: 'f_lavi_like',
  role: 'mbt',
  hull: { hp: 30000, armor: { front: 700, side: 300, rear: 150 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1, sight_tiles: 12, signature: 1 },
  weapons: [
    { id: 'lavi_gun', type: 'apfsds', range_tiles: 12, effective_range_tiles: 9.6, accuracy: 0.85, penetration: 1300, damage: 1, rof_per_min: 60, can_target: ['ground'] },
    { id: 'lavi_coax', type: 'hmg', range_tiles: 8, accuracy: 0.5, penetration: 22, damage: 1, rof_per_min: 120, can_target: ['ground', 'air'] },
  ],
};

const HOVER: UnitTypeJson = {
  id: 'f_hover',
  role: 'helicopter',
  hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 2, domain: 'air' },
  sensors: { optics: 1, sight_tiles: 1, signature: 1 },
};

/** Wheeled and short-armed: it has to drive right up to what it chases. */
const BUGGY: UnitTypeJson = {
  id: 'f_buggy',
  role: 'technical',
  hull: { hp: 30000, armor: { front: 20, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.0 },
  sensors: { optics: 1, sight_tiles: 8, signature: 1 },
  weapons: [{ id: 'buggy_mg', ...GUN, range_tiles: 2, effective_range_tiles: 1.5 }],
};

describe('focus fix: a released focus takes its chase leg with it (I1)', () => {
  function chasing(type: UnitTypeJson): { sim: Sim; me: number; far: number } {
    const sim = new Sim({ seed: 0x430, width: 64, height: 32, capacity: 16 });
    const me = sim.spawn(sim.addUnitType(type), 0, fx.from(10.5), fx.from(16.5));
    const far = sim.spawn(sim.addUnitType(POST), 1, fx.from(24.5), fx.from(16.5));
    sim.identifyTo(0, far);
    sim.queueCommand({ kind: 'attack', ids: [me], target: far });
    runCollect(sim, 5, () => sim.identifyTo(0, far));
    expect(sim.state.moving[me]).toBe(1);
    return { sim, me, far };
  }

  it('an accepted smoke order stops the chase where it stands', () => {
    const { sim, me, far } = chasing(SMOKER);
    sim.queueCommand({ kind: 'smoke', ids: [me], x: sim.state.posX[me], y: fx.from(18.5) });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(-1);
    expect(sim.state.moving[me]).toBe(0);
    const x = sim.state.posX[me];
    runCollect(sim, 600, () => sim.identifyTo(0, far));
    expect(sim.state.posX[me]).toBe(x);
  });

  it('a refused order stops it too', () => {
    // RIFLES has no smoke: the order is refused, and still releases the focus.
    const { sim, me, far } = chasing(RIFLES);
    sim.queueCommand({ kind: 'smoke', ids: [me], x: sim.state.posX[me], y: fx.from(18.5) });
    sim.tick();
    expect(sim.state.focusTarget[me]).toBe(-1);
    const x = sim.state.posX[me];
    runCollect(sim, 600, () => sim.identifyTo(0, far));
    expect(sim.state.posX[me]).toBe(x);
  });

  it('an appended move starts fresh instead of queueing behind the chase', () => {
    const { sim, me, far } = chasing(RIFLES);
    const x0 = fx.toNumber(sim.state.posX[me]);
    sim.queueCommand({ kind: 'move', ids: [me], x: fx.from(4.5), y: fx.from(16.5), append: true, exact: true });
    let maxX = x0;
    runCollect(sim, 15 * TICKS_PER_SECOND, () => {
      sim.identifyTo(0, far);
      maxX = Math.max(maxX, fx.toNumber(sim.state.posX[me]));
    });
    expect(maxX).toBeLessThanOrEqual(x0 + 0.06);
    expect(fx.toNumber(sim.state.posX[me])).toBeCloseTo(4.5, 3);
  });
});

describe('focus fix: no fixable blocker parks the unit (R-3b)', () => {
  it('a focus only an out-of-range slot can reach is closed on, and the coax fires', () => {
    const sim = new Sim({ seed: 0x431, width: 64, height: 32, capacity: 16 });
    const lavi = sim.spawn(sim.addUnitType(LAVI_LIKE), 0, fx.from(6.5), fx.from(16.5));
    const heli = sim.spawn(sim.addUnitType(HOVER), 1, fx.from(22.5), fx.from(16.5));
    sim.identifyTo(0, heli);
    sim.queueCommand({ kind: 'attack', ids: [lavi], target: heli });
    const fires = firesBy(runCollect(sim, 1200, () => sim.identifyTo(0, heli)), lavi);
    expect(tiles(sim, lavi, heli)).toBeLessThanOrEqual(8);
    const coax = fires.filter((e) => e.weaponId === 'lavi_coax');
    expect(coax.length).toBeGreaterThan(0);
    expect(coax.every((e) => e.target === heli)).toBe(true);
    expect(sim.state.focusTarget[lavi]).toBe(heli);
  });

  it('with no sight line it closes past the wall until it can see, then fires', () => {
    const { sim, me, foe } = world();
    sim.teleport(foe, fx.from(14.5), fx.from(16.5));
    sim.identifyTo(0, foe);
    for (let y = 10; y <= 22; y++) sim.setBlocked(12, y, true);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    const fires = firesBy(runCollect(sim, 40 * TICKS_PER_SECOND, () => sim.identifyTo(0, foe)), me);
    expect(fires.length).toBeGreaterThan(0);
    expect(fires.every((e) => e.target === foe)).toBe(true);
    expect(sim.state.moving[me]).toBe(0);
    expect(fx.toNumber(sim.state.posX[me]) !== 10.5 || fx.toNumber(sim.state.posY[me]) !== 16.5).toBe(true);
  });

  it('a rifle at a tank front, inside effective range with a clear line, still holds', () => {
    const { sim, me, foe } = world();
    sim.debugKill(foe);
    const heavy = sim.spawn(sim.addUnitType(HEAVY), 1, fx.from(15.5), fx.from(16.5), 32768);
    sim.identifyTo(0, heavy);
    sim.queueCommand({ kind: 'attack', ids: [me], target: heavy });
    const x = sim.state.posX[me];
    runCollect(sim, 5 * TICKS_PER_SECOND, () => sim.identifyTo(0, heavy));
    expect(sim.state.posX[me]).toBe(x);
    expect(sim.state.focusTarget[me]).toBe(heavy);
  });
});

describe('focus fix: the chase follows what the side knows (R-14)', () => {
  it('an identified but unseen target moving away does not drag the goal', () => {
    const { sim, me, foe } = world();
    sim.teleport(foe, fx.from(17.5), fx.from(16.5)); // in sight (8), out of reach (6)
    sim.identifyTo(0, foe);
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    sim.tick();
    expect(sim.state.moving[me]).toBe(1);
    expect(int32(sim, 'goalX')[me] >> 16).toBe(17);
    // Out of everyone's sight; still identified for a while.
    sim.teleport(foe, fx.from(40.5), fx.from(16.5));
    let checked = 0;
    for (let t = 0; t < 40; t++) {
      sim.tick();
      if (sim.contactConfidence(0, foe) < IDENTIFIED_AT) break;
      expect(sim.state.focusTarget[me]).toBe(foe);
      expect(int32(sim, 'goalX')[me] >> 16).toBe(17);
      checked++;
    }
    expect(checked).toBe(40);
  });
});

describe('focus fix: the stored goal is the snapped one', () => {
  it('a vehicle chasing a man into a boulder field drives to its edge and waits', () => {
    const sim = new Sim({ seed: 0x432, width: 64, height: 32, capacity: 16 });
    for (let y = 14; y <= 19; y++) for (let x = 20; x <= 23; x++) sim.setBoulder(x, y, true);
    const buggy = sim.spawn(sim.addUnitType(BUGGY), 0, fx.from(10.5), fx.from(16.5));
    const man = sim.spawn(sim.addUnitType(POST), 1, fx.from(21.5), fx.from(16.5));
    sim.identifyTo(0, man);
    sim.queueCommand({ kind: 'attack', ids: [buggy], target: man });
    sim.tick();
    const gx = int32(sim, 'goalX')[buggy];
    const gy = int32(sim, 'goalY')[buggy];
    // A tile the buggy can stand on, at its centre.
    expect(gx >> 16 < 20 || gx >> 16 > 23 || gy >> 16 < 14 || gy >> 16 > 19).toBe(true);
    expect(gx & 0xffff).toBe(0x8000);
    expect(gy & 0xffff).toBe(0x8000);
    runCollect(sim, 30 * TICKS_PER_SECOND, () => sim.identifyTo(0, man));
    // Arrived and waiting, not pressing on a boulder with its leg still live.
    expect(sim.state.moving[buggy]).toBe(0);
    expect(sim.state.posX[buggy] >> 16).toBe(gx >> 16);
    expect(sim.state.posY[buggy] >> 16).toBe(gy >> 16);
    expect(sim.state.focusTarget[buggy]).toBe(man);
  });
});

// GH-2978: the chase goal is snapped to a tile the chaser's mask leaves OPEN, not one it can REACH. In
// `bir_tarsha_4_clearance` (seed 1, tick 1886) a Lavi and a Namer with an `attack` on the ATGM team behind the
// east T-wall were sent to its own tile, (39.5, 23.5): open ground, but in the quadrant the wall seals from every
// vehicle. Their field there is all DIR_NONE, so stepMovement's final-leg fallback drove them straight into the
// wall, and they stood pressed against it, order live, for about 47 s until the plan re-ordered them
// (`pnpm contact-stop:probe -- --missions=1`). `demolish`, `garrison` and the tunnel charge each guarded this trap;
// the chase did not. The first test was written against that sim and failed on it.
describe('focus: a chase whose target stands where the chaser cannot go (GH-2978)', () => {
  it('a vehicle chasing a man inside a closed boulder ring is not left pressing on it with its leg live', () => {
    const sim = new Sim({ seed: 0x433, width: 64, height: 32, capacity: 16 });
    // A closed ring, x 19..27 and y 12..20: the man's tile is open ground, and no wheel or track reaches it.
    for (let x = 19; x <= 27; x++) for (const y of [12, 20]) sim.setBoulder(x, y, true);
    for (let y = 13; y <= 19; y++) for (const x of [19, 27]) sim.setBoulder(x, y, true);
    const buggy = sim.spawn(sim.addUnitType(BUGGY), 0, fx.from(10.5), fx.from(16.5));
    const man = sim.spawn(sim.addUnitType(POST), 1, fx.from(23.5), fx.from(16.5));
    sim.identifyTo(0, man);
    sim.queueCommand({ kind: 'attack', ids: [buggy], target: man });
    // Boulders hide nothing, and the side keeps seeing him: the order stands for the whole run.
    let stillFor = 0;
    let lastX = sim.state.posX[buggy];
    let lastY = sim.state.posY[buggy];
    for (let t = 0; t < 30 * TICKS_PER_SECOND; t++) {
      sim.identifyTo(0, man);
      sim.tick();
      const x = sim.state.posX[buggy];
      const y = sim.state.posY[buggy];
      stillFor = x === lastX && y === lastY ? stillFor + 1 : 0;
      lastX = x;
      lastY = y;
    }
    expect(sim.state.focusTarget[buggy]).toBe(man);
    // The man is out of the buggy's 2-tile reach from anywhere outside the ring.
    expect(Math.abs(fx.toNumber(fx.sub(sim.state.posX[buggy], sim.state.posX[man])))).toBeGreaterThan(3);
    // Stopped, or still getting somewhere: never a live leg that has not moved for 10 s.
    expect({ moving: sim.state.moving[buggy], stillSeconds: stillFor / TICKS_PER_SECOND >= 10 }).not.toEqual({ moving: 1, stillSeconds: true });
  });

  // The lead's ruling (22 Dec 2026): it drives to the nearest spot it can reach, holds there, and engages if the
  // target comes in range.
  /** The closed ring of the test above, the chaser west of it and the target at its centre. `open` leaves gaps. */
  function ringWorld(wall: 'boulder' | 'blocked' = 'boulder', corners = true) {
    const sim = new Sim({ seed: 0x433, width: 64, height: 32, capacity: 16 });
    const set = (x: number, y: number): void => (wall === 'boulder' ? sim.setBoulder(x, y, true) : sim.setBlocked(x, y, true));
    for (let x = corners ? 19 : 20; x <= (corners ? 27 : 26); x++) for (const y of [12, 20]) set(x, y);
    for (let y = 13; y <= 19; y++) for (const x of [19, 27]) set(x, y);
    const buggy = sim.spawn(sim.addUnitType(BUGGY), 0, fx.from(10.5), fx.from(16.5));
    const target = sim.spawn(sim.addUnitType(POST), 1, fx.from(23.5), fx.from(16.5));
    sim.identifyTo(0, target);
    sim.queueCommand({ kind: 'attack', ids: [buggy], target });
    const run = (seconds: number): SimEvent[] => runCollect(sim, seconds * TICKS_PER_SECOND, () => sim.identifyTo(0, target));
    const tile = (): [number, number] => [sim.state.posX[buggy] >> 16, sim.state.posY[buggy] >> 16];
    return { sim, buggy, target, run, tile };
  }

  it('it closes to the tile of its own ground nearest the target, holds there, and follows when the target moves', () => {
    const { sim, buggy, target, run, tile } = ringWorld();
    run(30);
    // Four tiles are 5 from the target, one outside each side of the ring; the west one is nearest the chaser.
    expect(tile()).toEqual([18, 16]);
    expect(sim.state.moving[buggy]).toBe(0);
    expect(sim.state.focusTarget[buggy]).toBe(target);
    // The target steps one tile south: the tile below the ring is now 4 from it, and the chaser goes round.
    sim.teleport(target, fx.from(23.5), fx.from(17.5));
    run(60);
    expect(tile()).toEqual([23, 21]);
    expect(sim.state.moving[buggy]).toBe(0);
    expect(sim.state.focusTarget[buggy]).toBe(target);
    // The ring opens on its west side: there is a route, and the chase is a chase again.
    sim.setBoulder(19, 16, false);
    run(60);
    const dx = fx.toNumber(fx.sub(sim.state.posX[buggy], sim.state.posX[target]));
    const dy = fx.toNumber(fx.sub(sim.state.posY[buggy], sim.state.posY[target]));
    expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(2.5);
  });

  it('a chaser standing on a tile its own mask blocks takes no stand-in: that case is as it was', () => {
    // No ring: one boulder, under the buggy. Its tile carries no label, so "its own ground" means nothing and
    // the chase keeps the target's tile as its goal. It does not move, before this change or after it (a hull on
    // a tile it may not stand on is stuck there, whatever its order): pinned so the stand-in does not reach it.
    const sim = new Sim({ seed: 0x433, width: 64, height: 32, capacity: 16 });
    const buggy = sim.spawn(sim.addUnitType(BUGGY), 0, fx.from(10.5), fx.from(16.5));
    sim.setBoulder(10, 16, true);
    const target = sim.spawn(sim.addUnitType(POST), 1, fx.from(20.5), fx.from(16.5));
    sim.identifyTo(0, target);
    sim.queueCommand({ kind: 'attack', ids: [buggy], target });
    runCollect(sim, 30 * TICKS_PER_SECOND, () => sim.identifyTo(0, target));
    const inner = sim as unknown as { goalX: Int32Array; goalY: Int32Array };
    expect([inner.goalX[buggy] >> 16, inner.goalY[buggy] >> 16]).toEqual([20, 16]);
    expect([sim.state.posX[buggy] >> 16, sim.state.posY[buggy] >> 16]).toEqual([10, 16]);
  });

  it('holding there, it engages a target that comes inside its reach', () => {
    const { sim, buggy, target, run, tile } = ringWorld();
    expect(firesBy(run(30), buggy)).toHaveLength(0);
    expect(tile()).toEqual([18, 16]);
    // Still inside the ring, now 1.5 tiles from the chaser: boulders stop wheels, not rounds.
    sim.teleport(target, fx.from(20.0), fx.from(16.5));
    const fires = firesBy(run(10), buggy);
    expect(fires.length).toBeGreaterThan(0);
    expect(fires.every((e) => e.target === target)).toBe(true);
    expect(tile()).toEqual([18, 16]);
  });

  it('a gap only a corner-cutting diagonal could pass is not a way in: the labels step as the flow field does', () => {
    const { sim, buggy, run, tile } = ringWorld('boulder', false);
    run(30);
    expect(tile()).toEqual([18, 16]);
    expect(sim.state.moving[buggy]).toBe(0);
  });

  it('a wall of blocked tiles is read the same way (a vehicle on a map with no boulders shares the foot labels)', () => {
    const { sim, buggy, target, run, tile } = ringWorld('blocked');
    run(30);
    expect(tile()).toEqual([18, 16]);
    expect(sim.state.moving[buggy]).toBe(0);
    expect(sim.state.focusTarget[buggy]).toBe(target);
  });

  it('a target it CAN reach is chased to its own tile: no stand-in is taken, and the chase closes', () => {
    // The same ground with a gap in the ring from the start. Tick for tick the same world as one built without
    // the ring's far side at all would not be a fair twin; the claims here are that the goal is the target's own
    // tile on every tick it is under way, and that the chase closes.
    const { sim, buggy, target } = ringWorld();
    sim.setBoulder(19, 16, false);
    const inner = sim as unknown as { goalX: Int32Array; goalY: Int32Array };
    const targetTile = [sim.state.posX[target] >> 16, sim.state.posY[target] >> 16];
    let underWay = 0;
    let elsewhere = 0;
    for (let t = 0; t < 40 * TICKS_PER_SECOND; t++) {
      sim.identifyTo(0, target);
      sim.tick();
      if (sim.state.moving[buggy] !== 1) continue;
      underWay++;
      if (inner.goalX[buggy] >> 16 !== targetTile[0] || inner.goalY[buggy] >> 16 !== targetTile[1]) elsewhere++;
    }
    expect(underWay).toBeGreaterThan(0);
    expect(elsewhere).toBe(0);
    const dx = fx.toNumber(fx.sub(sim.state.posX[buggy], sim.state.posX[target]));
    expect(Math.abs(dx)).toBeLessThanOrEqual(2.5);
    expect(sim.state.moving[buggy]).toBe(0);
  });

  it('a snapshot cut on the way to the stand-in, and one cut while holding, restore to worlds that run on byte for byte', () => {
    for (const cutAfter of [4, 30]) {
      const live = ringWorld();
      live.run(cutAfter);
      const restored = ringWorld();
      restoreSim(restored.sim, encodeSim(live.sim));
      expect(restored.sim.hash(), `cut at ${cutAfter} s`).toBe(live.sim.hash());
      // The target moves after the cut, so both worlds must work the stand-in out again.
      live.sim.teleport(live.target, fx.from(23.5), fx.from(17.5));
      restored.sim.teleport(restored.target, fx.from(23.5), fx.from(17.5));
      for (let n = 0; n < 40 * TICKS_PER_SECOND; n++) {
        live.sim.identifyTo(0, live.target);
        restored.sim.identifyTo(0, restored.target);
        live.sim.tick();
        restored.sim.tick();
        expect(restored.sim.hash(), `cut at ${cutAfter} s, tick +${n}`).toBe(live.sim.hash());
      }
      expect(restored.tile()).toEqual([23, 21]);
      expect(encodeSim(restored.sim)).toEqual(encodeSim(live.sim));
    }
  }, 60_000);

  // Both label sets: a boulder ring is read off the vehicle labels, a blocked-tile ring (no boulder on the map, so
  // the vehicle mask IS the foot mask) off the foot labels.
  it.each(['boulder', 'blocked'] as const)('a restore into a sim that had worked its labels out for OTHER ground does not keep them (%s ring)', (wall) => {
    const live = ringWorld(wall);
    live.run(4);
    // The target sim has played 2 s on a ring with a gap, so its labels say there is a way in.
    const used = ringWorld(wall);
    if (wall === 'boulder') used.sim.setBoulder(19, 16, false);
    else used.sim.setBlocked(19, 16, false);
    used.run(2);
    restoreSim(used.sim, encodeSim(live.sim));
    expect(used.sim.hash()).toBe(live.sim.hash());
    for (let n = 0; n < 30 * TICKS_PER_SECOND; n++) {
      live.sim.identifyTo(0, live.target);
      used.sim.identifyTo(0, used.target);
      live.sim.tick();
      used.sim.tick();
      expect(used.sim.hash(), `tick +${n}`).toBe(live.sim.hash());
    }
    expect(used.tile()).toEqual([18, 16]);
  }, 60_000);

  it('a blocked-tile ring that opens after the labels were worked out is a way in from then on', () => {
    const { sim, buggy, target, run, tile } = ringWorld('blocked');
    run(30);
    expect(tile()).toEqual([18, 16]);
    sim.setBlocked(19, 16, false);
    run(60);
    const dx = fx.toNumber(fx.sub(sim.state.posX[buggy], sim.state.posX[target]));
    const dy = fx.toNumber(fx.sub(sim.state.posY[buggy], sim.state.posY[target]));
    expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(2.5);
  });

  it('a man chasing into a boulder ring walks in: boulders are his own ground, and he reads the foot labels', () => {
    const sim = new Sim({ seed: 0x433, width: 64, height: 32, capacity: 16 });
    for (let x = 19; x <= 27; x++) for (const y of [12, 20]) sim.setBoulder(x, y, true);
    for (let y = 13; y <= 19; y++) for (const x of [19, 27]) sim.setBoulder(x, y, true);
    // A rifleman with the buggy's short gun, so "in reach" is 1.5 tiles and he has to go inside to get it.
    const runner: UnitTypeJson = { ...RIFLES, id: 'f_runner', weapons: [{ id: 'runner_gun', ...GUN, range_tiles: 2, effective_range_tiles: 1.5 }] };
    const me = sim.spawn(sim.addUnitType(runner), 0, fx.from(10.5), fx.from(16.5));
    const target = sim.spawn(sim.addUnitType(POST), 1, fx.from(23.5), fx.from(16.5));
    sim.identifyTo(0, target);
    sim.queueCommand({ kind: 'attack', ids: [me], target });
    // His goal is the target's own tile throughout, never a tile outside the ring.
    const inner = sim as unknown as { goalX: Int32Array; goalY: Int32Array };
    let elsewhere = 0;
    for (let t = 0; t < 60 * TICKS_PER_SECOND; t++) {
      sim.identifyTo(0, target);
      sim.tick();
      if (sim.state.moving[me] === 1 && (inner.goalX[me] >> 16 !== 23 || inner.goalY[me] >> 16 !== 16)) elsewhere++;
    }
    expect(elsewhere).toBe(0);
    const dx = fx.toNumber(fx.sub(sim.state.posX[me], sim.state.posX[target]));
    const dy = fx.toNumber(fx.sub(sim.state.posY[me], sim.state.posY[target]));
    expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(2);
  });

  it('a kneeling man ordered again onto the stand-in he was making for gets up and walks on', () => {
    // Halted on the way he takes a knee, at rest short of a stand-in whose tile his old goal is already on. The
    // same order again must start his leg: "the goal tile has not changed" is not "he is there".
    // A blocked-tile ring, so there is no way in on foot either.
    const { sim, target } = ringWorld('blocked');
    // A hull on the map, far off, so separation is live in this world as it is in play.
    const hull: UnitTypeJson = { ...BUGGY, id: 'f_hull', mobility: { speed_tiles_s: 1.0, footprint: { half_length_tiles: 1, half_width_tiles: 0.5 } } };
    sim.spawn(sim.addUnitType(hull), 0, fx.from(50.5), fx.from(28.5));
    const me = sim.spawn(sim.addUnitType(RIFLES), 0, fx.from(10.5), fx.from(14.5));
    sim.queueCommand({ kind: 'attack', ids: [me], target });
    const each = (): void => sim.identifyTo(0, target);
    // On his way to (18, 16), the stand-in, he is halted: the goal he had stays written, and he takes a knee.
    runCollect(sim, 4 * TICKS_PER_SECOND, each);
    expect(sim.state.moving[me]).toBe(1);
    sim.queueCommand({ kind: 'halt', ids: [me] });
    runCollect(sim, 3 * TICKS_PER_SECOND, each);
    expect(sim.state.focusTarget[me]).toBe(-1);
    expect(sim.state.moving[me]).toBe(0);
    expect(sim.state.brace[me]).toBe(BRACE_KNEELING);
    expect(sim.state.posX[me] >> 16).toBeLessThan(18);
    // The same order again: the stand-in is the tile his old goal is on, and he is at rest short of it.
    sim.queueCommand({ kind: 'attack', ids: [me], target });
    runCollect(sim, 15 * TICKS_PER_SECOND, each);
    expect([sim.state.posX[me], sim.state.posY[me]]).toEqual([fx.from(18.5), fx.from(16.5)]);
    expect(sim.state.moving[me]).toBe(0);
  });

  it('it holds at the centre of the stand-in whichever way it came in: from the north, down one column', () => {
    const sim = new Sim({ seed: 0x433, width: 64, height: 32, capacity: 16 });
    for (let x = 19; x <= 27; x++) for (const y of [12, 20]) sim.setBoulder(x, y, true);
    for (let y = 13; y <= 19; y++) for (const x of [19, 27]) sim.setBoulder(x, y, true);
    // Due north of the target: of the four tiles 5 from it, (23, 11) is nearest the chaser, straight down x 23.5.
    const buggy = sim.spawn(sim.addUnitType(BUGGY), 0, fx.from(23.5), fx.from(3.5));
    const target = sim.spawn(sim.addUnitType(POST), 1, fx.from(23.5), fx.from(16.5));
    sim.identifyTo(0, target);
    sim.queueCommand({ kind: 'attack', ids: [buggy], target });
    runCollect(sim, 30 * TICKS_PER_SECOND, () => sim.identifyTo(0, target));
    expect([sim.state.posX[buggy], sim.state.posY[buggy]]).toEqual([fx.from(23.5), fx.from(11.5)]);
    expect(sim.state.moving[buggy]).toBe(0);
  });

  it('a target standing on a tile the chaser cannot enter: the stand-in is nearest the TARGET, and in reach of it', () => {
    const sim = new Sim({ seed: 0x433, width: 64, height: 32, capacity: 16 });
    // A boulder band three tiles thick, x 20..22, the whole height. The man stands in the middle of it (a boulder
    // tile is open ground on foot); the buggy comes from the east. `snapOpenTile` answers the first open tile in
    // its scan order, which is not the nearest to him and need not be on the buggy's side. The first version
    // searched from that tile and rested at (23, 14), 2.83 tiles off: out of a 2-tile gun's range for good.
    for (let y = 0; y < 32; y++) for (const x of [20, 21, 22]) sim.setBoulder(x, y, true);
    const buggy = sim.spawn(sim.addUnitType(BUGGY), 0, fx.from(40.5), fx.from(16.5));
    const man = sim.spawn(sim.addUnitType(POST), 1, fx.from(21.5), fx.from(16.5));
    sim.identifyTo(0, man);
    sim.queueCommand({ kind: 'attack', ids: [buggy], target: man });
    const events = runCollect(sim, 60 * TICKS_PER_SECOND, () => sim.identifyTo(0, man));
    // (23, 16) is the buggy's own tile nearest (21, 16): 2 tiles, against 2.24 for the tiles above and below it.
    expect([sim.state.posX[buggy] >> 16, sim.state.posY[buggy] >> 16]).toEqual([23, 16]);
    expect(sim.state.moving[buggy]).toBe(0);
    expect(sim.state.focusTarget[buggy]).toBe(man);
    expect(tiles(sim, buggy, man)).toBeLessThanOrEqual(2);
    expect(firesBy(events, buggy).length).toBeGreaterThan(0);
  });

  // The search itself, on a hand-made label map: literals only, no sim behaviour in the oracle.
  describe('the tile of its own ground nearest the target', () => {
    interface Inner {
      nearestOwnGround(labels: Int32Array, mine: number, gx: number, gy: number, i: number): number;
      goalX: Int32Array;
      goalY: Int32Array;
    }
    function scene(unit: [number, number], goal: [number, number], mine: readonly [number, number][], W = 16, H = W) {
      const sim = new Sim({ seed: 1, width: W, height: H, capacity: 4 });
      const id = sim.spawn(sim.addUnitType(BUGGY), 0, fx.from(unit[0] + 0.5), fx.from(unit[1] + 0.5));
      const inner = sim as unknown as Inner;
      inner.goalX[id] = fx.from(goal[0] + 0.5);
      inner.goalY[id] = fx.from(goal[1] + 0.5);
      const labels = new Int32Array(W * H).fill(2);
      for (const [x, y] of mine) labels[y * W + x] = 1;
      const at = (gx: number, gy: number): [number, number] => {
        const r = inner.nearestOwnGround(labels, 1, gx, gy, id);
        return [r % W, Math.floor(r / W)];
      };
      return { at };
    }

    it('is nearest in a straight line, not by ring: (4, 0) away, 16, beats (3, 3) away, 18, though its ring is later', () => {
      expect(scene([15, 15], [15, 15], [[5, 5], [6, 2]]).at(2, 2)).toEqual([6, 2]);
      // And the nearer one wins on the earlier ring too: (3, 0) away, 9, against (3, 3) away, 18.
      expect(scene([15, 15], [15, 15], [[5, 5], [5, 2]]).at(2, 2)).toEqual([5, 2]);
    });

    it('between two equally near, takes the one nearer the unit', () => {
      // (2, 6) and (6, 2) are both 4 from (2, 2). From (0, 7) the first is 5 away (squared) and the second 61.
      expect(scene([0, 7], [15, 15], [[2, 6], [6, 2]]).at(2, 2)).toEqual([2, 6]);
      expect(scene([7, 0], [15, 15], [[2, 6], [6, 2]]).at(2, 2)).toEqual([6, 2]);
    });

    it('between two equally near, keeps the goal the unit already holds, wherever the unit is', () => {
      expect(scene([0, 7], [6, 2], [[2, 6], [6, 2]]).at(2, 2)).toEqual([6, 2]);
      expect(scene([7, 0], [2, 6], [[2, 6], [6, 2]]).at(2, 2)).toEqual([2, 6]);
      // A held goal that is farther does not win: nearest comes first.
      expect(scene([0, 7], [9, 2], [[2, 6], [9, 2]]).at(2, 2)).toEqual([2, 6]);
    });

    it('a tie found on a LATER ring still counts: (5, 0) away and (3, 4) away are both 25', () => {
      // (5, 6) is on ring 4 of (2, 2) and (7, 2) on ring 5. The unit stands beside the second, so the tie is its.
      expect(scene([9, 2], [15, 15], [[5, 6], [7, 2]]).at(2, 2)).toEqual([7, 2]);
      expect(scene([5, 9], [15, 15], [[5, 6], [7, 2]]).at(2, 2)).toEqual([5, 6]);
    });

    it('a ring that runs off the west edge does not come back in on the row above', () => {
      // From (0, 5), ring 1's west column is x = -1. Unclipped, tile (-1, 5) is index 79, which is (15, 4).
      expect(scene([8, 8], [15, 15], [[15, 4], [3, 5]]).at(0, 5)).toEqual([3, 5]);
      // And off the east edge: from (15, 5), x = 16 on row 5 is index 96, which is (0, 6).
      expect(scene([8, 8], [15, 15], [[0, 6], [12, 5]]).at(15, 5)).toEqual([12, 5]);
    });

    it('looks as far as the map is long, on its longer side', () => {
      expect(scene([0, 0], [15, 15], [[15, 2]]).at(1, 2)).toEqual([15, 2]); // 14 out
      expect(scene([0, 0], [31, 7], [[30, 2]], 32, 8).at(2, 2)).toEqual([30, 2]); // 28 out on a map 8 high
      expect(scene([0, 0], [7, 31], [[2, 30]], 8, 32).at(2, 2)).toEqual([2, 30]); // and on a map 8 wide
    });

    it('with nothing of its own ground on the map, answers the tile the unit stands on', () => {
      expect(scene([3, 9], [15, 15], []).at(2, 2)).toEqual([3, 9]);
    });
  });
});

// Task 2b (R-22): a hysteresis band at the effective-range edge. The rifleman
// has an effective range of 6 tiles (GUN) and a maximum of 8; the slack is
// half a tile. A target that steps from 6.0 to 6.4 tiles used to stand a
// halted, kneeling man up (focusInReach false, moving 1) and sit him down
// again when it stepped back: a drop and a rise for a tenth of a tile.
describe('focus: a held stance across the reach edge (R-22)', () => {
  it('a stopped focused unit does not rise for a target that steps just past its effective range', () => {
    // The literals below are written for a half-tile band; this ties them to
    // the constant, so retuning it points here instead of passing silently.
    expect(fx.toNumber(FOCUS_REACH_SLACK)).toBe(0.5);
    const { sim, me, foe } = world(); // the foe stands exactly 6.0 away: the edge
    sim.queueCommand({ kind: 'attack', ids: [me], target: foe });
    runCollect(sim, 2 * KNEEL_DROP_TICKS, () => sim.identifyTo(0, foe));
    expect(sim.state.moving[me]).toBe(0);
    expect(sim.state.brace[me]).toBe(BRACE_KNEELING);
    const x = sim.state.posX[me];
    const y = sim.state.posY[me];

    // The target wanders across the plain edge and back, never to 6.5. Not
    // one tick of it stands the man up, or sets him walking.
    let upright = 0;
    let walking = 0;
    for (const d of [6.2, 6.4, 5.9, 6.45, 6.1, 6.4, 6.0]) {
      sim.teleport(foe, fx.from(10.5 + d), fx.from(16.5));
      for (let k = 0; k < 10; k++) {
        sim.identifyTo(0, foe);
        sim.tick();
        if (sim.state.brace[me] !== BRACE_KNEELING) upright++;
        if (sim.state.moving[me] !== 0) walking++;
      }
      expect(sim.state.focusTarget[me]).toBe(foe);
    }
    expect(upright).toBe(0);
    expect(walking).toBe(0);
    expect(sim.state.posX[me]).toBe(x);
    expect(sim.state.posY[me]).toBe(y);

    // Clearly beyond effective + slack: now he closes, and stands to do it.
    sim.teleport(foe, fx.from(10.5 + 6.6), fx.from(16.5));
    sim.identifyTo(0, foe);
    sim.tick();
    expect(sim.state.moving[me]).toBe(1);
    runCollect(sim, TICKS_PER_SECOND, () => sim.identifyTo(0, foe));
    expect(sim.state.posX[me]).toBeGreaterThan(x);
    // Walking again, so he stops at the PLAIN edge, not half a tile short of it.
    runCollect(sim, 5 * TICKS_PER_SECOND, () => sim.identifyTo(0, foe));
    expect(sim.state.moving[me]).toBe(0);
    expect(tiles(sim, me, foe)).toBeLessThanOrEqual(6);
    expect(tiles(sim, me, foe)).toBeGreaterThan(5.9);
  });

  it('a moving focused unit still stops at the plain effective range', () => {
    const { sim, me, post } = world();
    const far = sim.spawn(post, 1, fx.from(24.5), fx.from(16.5));
    sim.queueCommand({ kind: 'attack', ids: [me], target: far });
    let stopped = false;
    let inBand = 0; // ticks spent walking between 6.0 and 6.5 tiles off
    for (let t = 0; t < 30 * TICKS_PER_SECOND && !stopped; t++) {
      sim.identifyTo(0, far);
      sim.tick();
      if (t === 0) expect(sim.state.moving[me]).toBe(1);
      if (t > 0 && sim.state.moving[me] === 0) stopped = true;
      else if (tiles(sim, me, far) > 6 && tiles(sim, me, far) <= 6.5) inBand++;
    }
    expect(stopped).toBe(true);
    // It walked THROUGH the band (a step is 0.05 tile, so about ten ticks) and
    // stopped one step inside the plain edge, not at the slack edge.
    expect(inBand).toBeGreaterThan(5);
    const d = tiles(sim, me, far);
    expect(d).toBeLessThanOrEqual(6);
    expect(d).toBeGreaterThan(5.9);
  });

  it('a stopped unit holding on a front it cannot hurt keeps holding across the band', () => {
    // R-3b's hold rule, which has its own effective-range comparison: a
    // rifle at a tank's front, clear line, inside 6 tiles holds (it cannot be
    // helped by walking). The tank backs off to 6.2: still holds.
    const { sim, me, foe } = world();
    sim.debugKill(foe);
    const heavy = sim.spawn(sim.addUnitType(HEAVY), 1, fx.from(15.5), fx.from(16.5), 32768);
    sim.identifyTo(0, heavy);
    sim.queueCommand({ kind: 'attack', ids: [me], target: heavy });
    runCollect(sim, 2 * KNEEL_DROP_TICKS, () => sim.identifyTo(0, heavy));
    expect(sim.state.moving[me]).toBe(0);
    expect(sim.state.brace[me]).toBe(BRACE_KNEELING);
    const x = sim.state.posX[me];
    sim.teleport(heavy, fx.from(10.5 + 6.3), fx.from(16.5));
    runCollect(sim, 3 * TICKS_PER_SECOND, () => sim.identifyTo(0, heavy));
    expect(sim.state.posX[me]).toBe(x);
    expect(sim.state.moving[me]).toBe(0);
    expect(sim.state.brace[me]).toBe(BRACE_KNEELING);
    expect(sim.state.focusTarget[me]).toBe(heavy);
  });
});
