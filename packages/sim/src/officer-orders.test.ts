// GH-298 (officers, build plan GH-2796 slice S5): Maya's and Dalia's orders, `rally`, `assaultOrder` and `digIn`.
// Each names its officer in its own field, never in `ids`, so the shared prelude of applyCommands never runs for one,
// and a refused order changes nothing (GH-420). An order spends a charge; the rally also cools down.
//
// Every expected number is a literal with its hand arithmetic beside it, never a value read back from the code under
// test (`officer-aura.test.ts` is the model). fx.mul(a, b) is (a * b) >> 16.
//   SUPP_DECAY 65046; UNPIN_AT 29491; PIN_AT 45875.
//   rally: min(s, 29490) then one decay: 29490 x 65046 >> 16 = 29269 (under 29491: unpinned).
//     29714 x 65046 >> 16 = 29491 = UNPIN_AT, NOT under it (the plan's falsification value); 29491 -> 29270 stays green.
//   radii: rally 4 -> 16 tiles^2 = 1048576 raw; assault 6 -> 36 = 2359296; dig-in 3 -> 9 = 589824.
//   assault: pin_at fx.from(0.85) = 55706 (0.85 x 65536 = 55705.6); supp_taken fx.from(0.8) = 52429; 20 s = 400 ticks.
//     0.80 (52429) decays to 52429 x 65046 >> 16 = 52036: above PIN_AT 45875, under 55706.
//     veterancy 1: ONE - VET_SUPP_BONUS 5243 = 60293. 1001 x 60293 >> 16 = 920; 920 x 52429 >> 16 = 736.
//       The other order: 1001 x 52429 >> 16 = 800; 800 x 60293 >> 16 = 735 (so "x0.8 before veterancy" reads 735).
//     32768 -> 30146 with veterancy alone; 30146 x 52429 >> 16 = 24116 under the order.
//   after-cost: ONE - (ONE - d) x 0.5: d = 65046 -> 65536 - (490 x 32768 >> 16 = 245) = 65291 (the spec's number);
//     under Presence d = 64802 -> 65536 - (734 x 32768 >> 16 = 367) = 65169 (the spec's 65168 is e^(-lambda x 0.75);
//     this is its first-order form, one ulp apart, so both orders of the multiply agree on a tick).
//   dig-in cover: COVER_HIT [65536, 24576, 9011, 5898]; COVER_SUPP [65536, 31130, 9011, 5898].
//     a splash's suppression is supp x BOUNCE_SUPP_MULT 2: fx.from(0.1) = 6554 -> 13108; x 31130 >> 16 = 6226.
//   rally signature x2: self_signature_mult 2 = 131072, so the signature doubles exactly; 10 s = 200 ticks.
import { describe, expect, it } from 'vitest';
import { fx, type Fx } from './fixed';
import { Sim, unitTypeFromJson, type Command, type SimEvent, type UnitTypeJson } from './sim';

/** suppression_resistance 0: the intake factor is exactly ONE (the default 0.5 halves to 0.75), so the literals below
 *  are the order's and veterancy's alone. */
const SQUAD: UnitTypeJson = {
  id: 'oo_squad', role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, suppression_resistance: 0 },
  mobility: { speed_tiles_s: 1.6 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};
const RIFLES: UnitTypeJson = {
  ...SQUAD, id: 'oo_rifles',
  weapons: [{ id: 'rifles', type: 'small_arms', range_tiles: 7, effective_range_tiles: 5.5, accuracy: 0.6, penetration: 8, damage: 25, suppression: 40, rof_per_min: 300 }],
};
const TANK: UnitTypeJson = {
  id: 'oo_tank', role: 'mbt',
  hull: { hp: 3000, armor: { front: 700, side: 300, rear: 150 } },
  mobility: { speed_tiles_s: 1.1 },
  sensors: { optics: 1, sight_tiles: 12, signature: 1 },
  weapons: [],
};
const MAYA_ORDERS = {
  rally: { charges: 2, cooldown_s: 30, radius: 4, self_signature_mult: 2.0, self_signature_s: 10 },
  assault_order: { charges: 1, radius: 6, duration_s: 20, pin_at: 0.85, supp_taken_mult: 0.8, after_s: 20, after_recovery_mult: 0.5 },
};
/** Maya's orders (the staged numbers) WITHOUT her Presence, so the decay under her is SUPP_DECAY and the rally's
 *  literal-tick numbers hold (Presence's radius 5 covers the rally's 4, and would decay 29714 under the line too). */
const MAYA: UnitTypeJson = { ...SQUAD, id: 'oo_maya', officer: { branch: 'infantry' }, abilities: ['rally', 'assault_order'], orders: MAYA_ORDERS };
/** The same with her Presence (foot within 5 recover x1.5): the after-cost under it. */
const MAYA_P: UnitTypeJson = {
  ...MAYA, id: 'oo_maya_p',
  aura: { area: [{ radius: 5, affects: 'foot', supp_recovery_mult: 1.5, rout_delay_mult: 1.5 }] },
};
/** Dalia's dig-in, the staged numbers (cap 1: cover 0 becomes 1, cover 1 stays 1). */
const DALIA: UnitTypeJson = {
  ...SQUAD, id: 'oo_dalia', role: 'engineer', officer: { branch: 'engineer' }, abilities: ['dig_in'],
  orders: { dig_in: { charges: 2, radius: 3, settle_s: 20, cover_step: 1, cover_cap: 1 } },
};

const at = (n: number): Fx => fx.from(n);
const UNPIN_AT = 29491;

function world(types: readonly UnitTypeJson[], seed = 0x2985): { sim: Sim; t: number[] } {
  const sim = new Sim({ seed, width: 48, height: 32, capacity: 32 });
  return { sim, t: types.map((j) => sim.addUnitType(j)) };
}

function run(sim: Sim, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.tick());
  return out;
}

/** Pin unit `u` the plain way: suppression 1.0 and one tick (65536 x 65046 >> 16 = 65046 > PIN_AT). */
function pin(sim: Sim, u: number): void {
  sim.debugSuppress(u, 65536);
}

const refusals = (ev: SimEvent[]) => ev.filter((e) => e.kind === 'orderRefused');

describe('officer orders: parse', () => {
  it('slots in the fixed order, and the staged numbers in ticks and Q16.16', () => {
    const m = unitTypeFromJson(MAYA).orders;
    expect(m?.rally).toEqual({ slot: 0, charges: 2, cooldownTicks: 600, radiusSq: 1048576, selfSigMult: 131072, selfSigTicks: 200 });
    expect(m?.assault).toEqual({
      slot: 1, charges: 1, radiusSq: 2359296, durationTicks: 400, pinAt: 55706, suppTakenMult: 52429, afterTicks: 400, afterRecoveryMult: 32768,
    });
    expect(m?.digIn).toBeNull();
    const d = unitTypeFromJson(DALIA).orders;
    expect(d?.digIn).toEqual({ slot: 0, charges: 2, radiusSq: 589824, settleTicks: 400, coverStep: 1, coverCap: 1 });
    expect(d?.rally).toBeNull();
    expect(unitTypeFromJson(SQUAD).orders).toBeNull();
  });

  it('refuses orders without an officer block, an order without its ability, and three charged orders', () => {
    expect(() => unitTypeFromJson({ ...SQUAD, id: 'x1', abilities: ['rally'], orders: { rally: MAYA_ORDERS.rally } })).toThrow(/officer block/);
    expect(() => unitTypeFromJson({ ...MAYA, id: 'x2', abilities: ['rally'] })).toThrow(/assault_order ability/);
    expect(() =>
      unitTypeFromJson({
        ...MAYA, id: 'x3', abilities: ['rally', 'assault_order', 'dig_in'],
        orders: { ...MAYA_ORDERS, dig_in: { charges: 1, radius: 3, settle_s: 20, cover_step: 1, cover_cap: 1 } },
      }),
    ).toThrow(/at most two/);
    expect(() => unitTypeFromJson({ ...MAYA, id: 'x4', orders: { ...MAYA_ORDERS, rally: { ...MAYA_ORDERS.rally, charges: 0 } } })).toThrow(/charges/);
  });

  it('a world holds one type with an assault order', () => {
    const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 8 });
    sim.addUnitType(MAYA);
    expect(() => sim.addUnitType(MAYA_P)).toThrow(/one type with an assault order/);
  });

  it('an officer spawns with each order full; a squad carries none', () => {
    const { sim, t } = world([SQUAD, MAYA, DALIA]);
    const maya = sim.spawn(t[1], 0, at(10.5), at(10.5));
    const dalia = sim.spawn(t[2], 0, at(20.5), at(10.5));
    const sq = sim.spawn(t[0], 0, at(12.5), at(10.5));
    expect(sim.officerOrderOf(maya, 'rally')).toEqual({ charges: 2, readyTick: 0 });
    expect(sim.officerOrderOf(maya, 'assault_order')).toEqual({ charges: 1, readyTick: 0 });
    expect(sim.officerOrderOf(maya, 'dig_in')).toBeNull();
    expect(sim.officerOrderOf(dalia, 'dig_in')).toEqual({ charges: 2, readyTick: 0 });
    expect(sim.officerOrderOf(sq, 'rally')).toBeNull();
  });
});

describe('officer orders: rally', () => {
  /** Maya at (10.5, 10.5); a squad 2 tiles east, one 5 tiles west (outside 4), a tank 2 tiles north, an enemy squad 2
   *  tiles south. All four pinned before the rally. */
  function rallyWorld() {
    const { sim, t } = world([SQUAD, MAYA, TANK]);
    const maya = sim.spawn(t[1], 0, at(10.5), at(10.5));
    const near = sim.spawn(t[0], 0, at(12.5), at(10.5));
    const far = sim.spawn(t[0], 0, at(5.5), at(10.5));
    const tank = sim.spawn(t[2], 0, at(10.5), at(8.5));
    const enemy = sim.spawn(t[0], 1, at(10.5), at(12.5));
    for (const u of [near, far, tank, enemy]) pin(sim, u);
    sim.tick();
    return { sim, maya, near, far, tank, enemy };
  }

  it('a pinned unit rallied on tick t reads unpinned at the end of tick t (literal 29269)', () => {
    const w = rallyWorld();
    const { sim } = w;
    for (const u of [w.near, w.far, w.tank, w.enemy]) expect(sim.state.pinned[u]).toBe(1);
    sim.queueCommand({ kind: 'rally', officer: w.maya });
    const ev = sim.tick();
    expect(sim.state.suppression[w.near]).toBe(29269);
    expect(sim.state.pinned[w.near]).toBe(0);
    expect(ev.some((e) => e.kind === 'unpinned' && e.entity === w.near)).toBe(true);
    // Out of reach, not foot, not hers: untouched, still pinned.
    for (const u of [w.far, w.tank, w.enemy]) {
      expect(sim.state.pinned[u]).toBe(1);
      expect(sim.state.suppression[u]).toBeGreaterThan(UNPIN_AT);
    }
    expect(refusals(ev)).toEqual([]);
  });

  it('the rally lowers only the pinned and the routed: an unpinned man at 40000 beside her decays as before (39700)', () => {
    const { sim, t } = world([SQUAD, MAYA]);
    const maya = sim.spawn(t[1], 0, at(10.5), at(10.5));
    const u = sim.spawn(t[0], 0, at(12.5), at(10.5));
    sim.tick();
    sim.state.suppression[u] = 40000; // under PIN_AT (45875): shaken, not pinned
    sim.queueCommand({ kind: 'rally', officer: maya });
    sim.tick();
    expect(sim.state.pinned[u]).toBe(0);
    expect(sim.state.suppression[u]).toBe(39700); // 40000 x SUPP_DECAY, untouched by the rally
  });

  it('soft foot only: an armoured man on foot (front armour 700) pinned beside her stays pinned', () => {
    const ARMOURED: UnitTypeJson = { ...SQUAD, id: 'oo_armoured', hull: { ...SQUAD.hull, armor: { front: 700, side: 700, rear: 700 } } };
    const { sim, t } = world([SQUAD, MAYA, ARMOURED]);
    expect(unitTypeFromJson(ARMOURED).isSoft).toBe(false);
    const maya = sim.spawn(t[1], 0, at(10.5), at(10.5));
    const hard = sim.spawn(t[2], 0, at(12.5), at(10.5));
    pin(sim, hard);
    sim.tick();
    expect(sim.state.pinned[hard]).toBe(1);
    sim.queueCommand({ kind: 'rally', officer: maya });
    sim.tick();
    expect(sim.state.pinned[hard]).toBe(1);
  });

  it('a routed unit rallies: unpinned and rallied on the same tick', () => {
    const { sim, t } = world([SQUAD, MAYA]);
    const maya = sim.spawn(t[1], 0, at(10.5), at(10.5));
    const sq = sim.spawn(t[0], 0, at(12.5), at(10.5));
    let routedAt = -1;
    for (let k = 0; k < 400 && routedAt < 0; k++) {
      if (k % 50 === 0) sim.debugSuppress(sq, 131072);
      for (const e of sim.tick()) if (e.kind === 'routed' && e.entity === sq) routedAt = k;
    }
    expect(routedAt).toBeGreaterThan(0);
    sim.queueCommand({ kind: 'rally', officer: maya });
    const ev = sim.tick();
    expect(ev.some((e) => e.kind === 'rallied' && e.entity === sq)).toBe(true);
    expect(sim.state.routed[sq]).toBe(0);
  });

  it('charges and the cooldown: 2 charges, ready again 600 ticks on, then none', () => {
    const w = rallyWorld();
    const { sim } = w;
    const t0 = sim.tickCount;
    sim.queueCommand({ kind: 'rally', officer: w.maya });
    sim.tick();
    expect(sim.officerOrderOf(w.maya, 'rally')).toEqual({ charges: 1, readyTick: t0 + 600 });
    run(sim, 598); // now at tick t0 + 599
    pin(sim, w.near); // pinned again by the end of this tick: a rally with nobody to rally is refused
    sim.queueCommand({ kind: 'rally', officer: w.maya });
    let ev = sim.tick();
    expect(refusals(ev)).toEqual([{ kind: 'orderRefused', tick: t0 + 599, entity: w.maya, ability: 'rally', reason: 'cooling' }]);
    expect(sim.officerOrderOf(w.maya, 'rally')?.charges).toBe(1);
    sim.queueCommand({ kind: 'rally', officer: w.maya }); // tick t0 + 600: ready
    ev = sim.tick();
    expect(refusals(ev)).toEqual([]);
    expect(sim.officerOrderOf(w.maya, 'rally')).toEqual({ charges: 0, readyTick: t0 + 1200 });
    run(sim, 700);
    sim.queueCommand({ kind: 'rally', officer: w.maya });
    ev = sim.tick();
    expect(refusals(ev).map((e) => e.kind === 'orderRefused' && e.reason)).toEqual(['no_charges']);
  });

  it('she stood up: her signature doubles for 200 ticks, to the enemy', () => {
    const { sim, t } = world([SQUAD, MAYA]);
    const maya = sim.spawn(t[1], 0, at(10.5), at(10.5));
    const obs = sim.spawn(t[0], 1, at(15.5), at(10.5));
    pin(sim, sim.spawn(t[0], 0, at(8.5), at(10.5))); // the man she stands up for
    sim.tick();
    const base = sim.debugDetection(obs, maya)?.signature ?? -1;
    expect(base).toBeGreaterThan(0);
    sim.queueCommand({ kind: 'rally', officer: maya });
    sim.tick();
    expect(sim.debugDetection(obs, maya)?.signature).toBe(base * 2);
    run(sim, 198); // the order's tick plus 199: still raised
    expect(sim.debugDetection(obs, maya)?.signature).toBe(base * 2);
    sim.tick(); // tick 200 after the order: back
    expect(sim.debugDetection(obs, maya)?.signature).toBe(base);
  });
});

describe('officer orders: the rally paints her to a structure sensor too', () => {
  /** An enemy observation post (sight 9, optics 1.2) 8 tiles from a Maya with no unit observer near: ticks until it
   *  identifies her, with and without a rally on the second tick. */
  function ticksToIdentify(rally: boolean): number {
    const { sim, t } = world([SQUAD, MAYA]);
    const op = sim.addStructureType({ id: 'oo_op', hp_per_tile: 300, garrison_slots: 0, aura: { sensor: { sight: 9, optics: 1.2 } } });
    const tiles: number[] = [];
    for (let y = 10; y < 12; y++) for (let x = 20; x < 22; x++) tiles.push(y * sim.width + x);
    sim.addStructure(op, tiles, { owner: 1 });
    const maya = sim.spawn(t[1], 0, at(12.5), at(11));
    pin(sim, sim.spawn(t[0], 0, at(9.5), at(11))); // the man she stands up for, in both arms
    sim.tick();
    if (rally) sim.queueCommand({ kind: 'rally', officer: maya });
    for (let k = 0; k < 200; k++) {
      sim.tick();
      if (sim.contactLevel(1, maya) >= 2) return k;
    }
    return -1;
  }

  it('she is identified sooner after a rally than standing still', () => {
    const plain = ticksToIdentify(false);
    const raised = ticksToIdentify(true);
    expect(raised).toBeGreaterThanOrEqual(0);
    expect(plain === -1 || raised < plain).toBe(true);
  });
});

describe('officer orders: refusals change nothing', () => {
  /** Two identical worlds; `refused` gets the command, `control` does not. Equal hashes after the tick. */
  function pair(setup: (sim: Sim, maya: number) => void, cmd: (maya: number) => Parameters<Sim['queueCommand']>[0]) {
    const make = () => {
      const { sim, t } = world([SQUAD, MAYA]);
      const maya = sim.spawn(t[1], 0, at(10.5), at(10.5));
      const sq = sim.spawn(t[0], 0, at(12.5), at(10.5));
      pin(sim, sq);
      setup(sim, maya);
      sim.tick();
      return { sim, maya };
    };
    const a = make();
    const b = make();
    a.sim.queueCommand(cmd(a.maya));
    const ev = a.sim.tick();
    b.sim.tick();
    return { ev, hashA: a.sim.hash(), hashB: b.sim.hash(), sim: a.sim, maya: a.maya };
  }

  it('a pinned officer: orderRefused pinned, and the world reads as if no order was given', () => {
    const r = pair((sim, maya) => pin(sim, maya), (maya) => ({ kind: 'rally', officer: maya }));
    expect(refusals(r.ev).map((e) => e.kind === 'orderRefused' && e.reason)).toEqual(['pinned']);
    expect(r.hashA).toBe(r.hashB);
  });

  it('a rally naming an officer below ground changes no column (hash before equals hash after)', () => {
    const r = pair(
      (sim, maya) => {
        const route = sim.addTunnel({ id: 'tn_oo', points: [[8, 8], [14, 8]], dig_tiles_per_s: 1 });
        sim.putInTunnel(maya, route);
      },
      (maya) => ({ kind: 'rally', officer: maya }),
    );
    expect(refusals(r.ev).map((e) => e.kind === 'orderRefused' && e.reason)).toEqual(['buried']);
    expect(r.hashA).toBe(r.hashB);
  });

  // The lead's Q4 for the aura, "command has to stand where it can be shot", holds for the orders too. Before this, a rally from inside
  // an APC reached the pinned squad beside it.
  it.each([
    ['rally', MAYA, 'rally'],
    ['assaultOrder', MAYA, 'assault_order'],
    ['digIn', DALIA, 'dig_in'],
  ] as const)('%s from inside a carrier or a building is refused, and changes nothing', (kind, officer, ability) => {
    const APC: UnitTypeJson = { ...TANK, id: 'oo_apc', role: 'apc', hull: { ...TANK.hull, transport_slots: 4 } };
    const make = (where: 'carried' | 'garrisoned' | 'outside') => {
      const { sim, t } = world([SQUAD, { ...officer, abilities: [...(officer.abilities ?? []), 'garrison'] }, APC]);
      const s = sim.spawn(t[0], 0, at(11.5), at(9.5));
      const o = sim.spawn(t[1], 0, at(10.5), at(10.5));
      const apc = sim.spawn(t[2], 0, at(10.5), at(12.5));
      sim.addStructure(sim.addStructureType({ id: 'oo_hall', hp_per_tile: 260, garrison_slots: 2 }), [10 * sim.width + 11, 11 * sim.width + 11]);
      if (where === 'carried') expect(sim.embarkAtSpawn(apc, o)).toBe(true);
      if (where === 'garrisoned') sim.queueCommand({ kind: 'garrison', ids: [o], structure: 0 });
      run(sim, 10);
      expect([sim.state.carriedBy[o] >= 0, sim.state.garrisonedIn[o] >= 0]).toEqual([where === 'carried', where === 'garrisoned']);
      pin(sim, s);
      sim.tick();
      const cmd: Command = kind === 'assaultOrder' ? { kind, officer: o, squads: [s] } : { kind, officer: o };
      return { sim, s, o, cmd };
    };
    const out = make('outside'); // the control: the same order, the same squad in reach, given from the open
    out.sim.queueCommand(out.cmd);
    expect(refusals(out.sim.tick())).toEqual([]);
    for (const where of ['carried', 'garrisoned'] as const) {
      const a = make(where);
      const b = make(where);
      const charges = a.sim.officerOrderOf(a.o, ability);
      a.sim.queueCommand(a.cmd);
      const tick = a.sim.tickCount;
      expect(refusals(a.sim.tick()), where).toEqual([{ kind: 'orderRefused', tick, entity: a.o, ability, reason: where }]);
      b.sim.tick();
      expect(a.sim.officerOrderOf(a.o, ability), where).toEqual(charges);
      expect(a.sim.hash(), where).toBe(b.sim.hash());
    }
  });

  it('a non-officer, an order the type does not carry, a dead officer: no event and no change', () => {
    const r1 = pair(() => {}, () => ({ kind: 'rally', officer: 1 })); // the squad
    expect(r1.ev.filter((e) => e.kind === 'orderRefused')).toEqual([]);
    expect(r1.hashA).toBe(r1.hashB);
    const r2 = pair(() => {}, (maya) => ({ kind: 'digIn', officer: maya }));
    expect(r2.ev.filter((e) => e.kind === 'orderRefused')).toEqual([]);
    expect(r2.hashA).toBe(r2.hashB);
    const r3 = pair((sim, maya) => sim.debugKill(maya), (maya) => ({ kind: 'rally', officer: maya }));
    expect(r3.ev.filter((e) => e.kind === 'orderRefused')).toEqual([]);
    expect(r3.hashA).toBe(r3.hashB);
    const r4 = pair(() => {}, () => ({ kind: 'rally', officer: 99 }));
    expect(r4.hashA).toBe(r4.hashB);
  });
});

describe('officer orders: assault on my mark', () => {
  /** Maya at (10.5, 10.5); squad A 3 tiles east (veteran 1), B 8 tiles east (outside 6), a tank 2 north, an enemy 2
   *  south. The order names all four. */
  function assaultWorld(types: readonly UnitTypeJson[] = [SQUAD, MAYA, TANK]) {
    const { sim, t } = world(types);
    const maya = sim.spawn(t[1], 0, at(10.5), at(10.5));
    const a = sim.spawn(t[0], 0, at(13.5), at(10.5), 0, 1);
    const b = sim.spawn(t[0], 0, at(18.5), at(10.5), 0, 1);
    const tank = sim.spawn(t[2], 0, at(10.5), at(8.5));
    const enemy = sim.spawn(t[0], 1, at(10.5), at(12.5));
    sim.tick();
    return { sim, maya, a, b, tank, enemy };
  }

  it('the window and its after-cost land on own foot inside 6 only; one charge', () => {
    const w = assaultWorld();
    const { sim } = w;
    const t0 = sim.tickCount;
    sim.queueCommand({ kind: 'assaultOrder', officer: w.maya, squads: [w.a, w.b, w.tank, w.enemy, 77] });
    sim.tick();
    expect(sim.assaultWindowOf(w.a)).toEqual({ until: t0 + 400, recoverUntil: t0 + 800 });
    for (const u of [w.b, w.tank, w.enemy]) expect(sim.assaultWindowOf(u)).toEqual({ until: 0, recoverUntil: 0 });
    expect(sim.officerOrderOf(w.maya, 'assault_order')).toEqual({ charges: 0, readyTick: 0 });
    sim.queueCommand({ kind: 'assaultOrder', officer: w.maya, squads: [w.a] });
    const ev = sim.tick();
    expect(refusals(ev).map((e) => e.kind === 'orderRefused' && e.reason)).toEqual(['no_charges']);
    expect(sim.assaultWindowOf(w.a)).toEqual({ until: t0 + 400, recoverUntil: t0 + 800 });
  });

  it('a man in a carrier inside 6 takes no window: the order is for men on the ground', () => {
    const APC: UnitTypeJson = { ...TANK, id: 'oo_apc', role: 'apc', hull: { ...TANK.hull, transport_slots: 4 } };
    const { sim, t } = world([SQUAD, MAYA, APC]);
    const maya = sim.spawn(t[1], 0, at(10.5), at(10.5));
    const apc = sim.spawn(t[2], 0, at(12.5), at(10.5));
    const rider = sim.spawn(t[0], 0, at(12.5), at(10.5));
    expect(sim.embarkAtSpawn(apc, rider)).toBe(true);
    sim.tick();
    sim.queueCommand({ kind: 'assaultOrder', officer: maya, squads: [rider] });
    sim.tick();
    expect(sim.assaultWindowOf(rider)).toEqual({ until: 0, recoverUntil: 0 });
  });

  it('inside the window the pin line is 0.85: 0.80 decays to 52036 and does not pin; outside it, it does', () => {
    const w = assaultWorld();
    const { sim } = w;
    sim.queueCommand({ kind: 'assaultOrder', officer: w.maya, squads: [w.a, w.b] });
    // Exactly 0.80 by the column (debugSuppress would scale it by veterancy and, for A, by the order).
    sim.state.suppression[w.a] = 52429;
    sim.state.suppression[w.b] = 52429;
    sim.tick();
    expect(sim.state.suppression[w.a]).toBe(52036);
    expect(sim.state.suppression[w.b]).toBe(52036);
    expect(sim.state.pinned[w.a]).toBe(0);
    expect(sim.state.pinned[w.b]).toBe(1);
  });

  it('incoming x0.8 after veterancy, before cover (literal 736; the other order reads 735)', () => {
    const w = assaultWorld();
    const { sim } = w;
    sim.queueCommand({ kind: 'assaultOrder', officer: w.maya, squads: [w.a, w.b] });
    sim.tick();
    const a0 = sim.state.suppression[w.a];
    const b0 = sim.state.suppression[w.b];
    sim.debugSuppress(w.a, 1001);
    sim.debugSuppress(w.b, 1001);
    expect(sim.state.suppression[w.a] - a0).toBe(736);
    expect(sim.state.suppression[w.b] - b0).toBe(920);
    sim.debugSuppress(w.a, 32768);
    expect(sim.state.suppression[w.a] - a0).toBe(736 + 24116);
  });

  it('the window ends after 400 ticks; then 400 ticks of decay 65291; then SUPP_DECAY again', () => {
    const w = assaultWorld();
    const { sim } = w;
    const t0 = sim.tickCount;
    sim.queueCommand({ kind: 'assaultOrder', officer: w.maya, squads: [w.a] });
    run(sim, 400); // ticks t0 .. t0 + 399: the window
    const step = (): [number, number] => {
      sim.state.suppression[w.a] = 40000;
      sim.tick();
      return [sim.tickCount - 1, sim.state.suppression[w.a]];
    };
    // 40000 x 65291 >> 16 = 39850 (after-cost); 40000 x 65046 >> 16 = 39700 (none).
    expect(step()).toEqual([t0 + 400, 39850]);
    run(sim, 398);
    expect(step()).toEqual([t0 + 799, 39850]);
    expect(step()).toEqual([t0 + 800, 39700]);
  });

  it('inside the window the decay is unchanged (65046): only the line and the intake move', () => {
    const w = assaultWorld();
    const { sim } = w;
    sim.queueCommand({ kind: 'assaultOrder', officer: w.maya, squads: [w.a] });
    sim.state.suppression[w.a] = 40000;
    sim.tick();
    expect(sim.state.suppression[w.a]).toBe(39700);
  });

  it('under Presence the after-cost scales the covered decay: 65169', () => {
    const w = assaultWorld([SQUAD, MAYA_P, TANK]);
    const { sim } = w;
    sim.queueCommand({ kind: 'assaultOrder', officer: w.maya, squads: [w.a] });
    run(sim, 400);
    sim.state.suppression[w.a] = 40000;
    sim.tick();
    // 40000 x 65169 >> 16 = 39776 (2,606,760,000 / 65536 = 39776.0); covered without the after-cost: 40000 x 64802 >> 16 = 39552.
    expect(sim.state.suppression[w.a]).toBe(39776);
  });
});

describe('officer orders: dig in', () => {
  /** Dalia at (10.5, 10.5) on open ground; S 2 tiles east on cover 0; C 2 tiles west on cover 1; F 5 tiles south
   *  (outside 3); a tank 2 north. No enemy until one is wanted (\`shooter\`): a live rifle would pin S and stall the
   *  settle. */
  function digWorld() {
    const { sim, t } = world([SQUAD, DALIA, TANK, RIFLES]);
    sim.setCover(8, 10, 1);
    const dalia = sim.spawn(t[1], 0, at(10.5), at(10.5));
    const s = sim.spawn(t[0], 0, at(12.5), at(10.5));
    const c = sim.spawn(t[0], 0, at(8.5), at(10.5));
    const f = sim.spawn(t[0], 0, at(10.5), at(15.5));
    const tank = sim.spawn(t[2], 0, at(10.5), at(8.5));
    sim.tick();
    return { sim, t, dalia, s, c, f, tank };
  }
  /** An enemy rifle team 4 tiles south of (10.5, 10.5), revealed to side 1 with one tick. */
  function shooter(sim: Sim, rifles: number): number {
    const r = sim.spawn(rifles, 1, at(10.5), at(14.5));
    sim.queueCommand({ kind: 'reveal', side: 1, x: at(10.5), y: at(10.5) });
    sim.tick();
    return r;
  }
  const coverMod = (sim: Sim, from: number, target: number): number => {
    const p = sim.projectHit(from, target);
    return p.kind === 'shot' ? p.factors.coverMod : p.kind === 'unidentified' ? -2 : p.kind === 'holdingFire' ? -3 : -1;
  };

  it('settles in exactly 400 ticks, counting the order tick; then cover 0 reads 1 and cover 1 stays 1', () => {
    const before = digWorld();
    const r0 = shooter(before.sim, before.t[3]);
    expect(coverMod(before.sim, r0, before.s)).toBe(65536);
    expect(coverMod(before.sim, r0, before.c)).toBe(24576);
    const w = digWorld();
    const { sim } = w;
    sim.queueCommand({ kind: 'digIn', officer: w.dalia });
    sim.tick();
    expect(sim.digSettleOf(w.s)).toBe(399);
    run(sim, 398);
    expect(sim.isDugIn(w.s)).toBe(false);
    sim.tick();
    expect(sim.isDugIn(w.s)).toBe(true);
    expect(sim.isDugIn(w.c)).toBe(true);
    expect(sim.isDugIn(w.dalia)).toBe(true);
    expect(sim.isDugIn(w.f)).toBe(false);
    expect(sim.isDugIn(w.tank)).toBe(false);
    expect(sim.digSettleOf(w.f)).toBe(0);
    const r = shooter(sim, w.t[3]);
    expect(coverMod(sim, r, w.s)).toBe(24576);
    expect(coverMod(sim, r, w.c)).toBe(24576);
    expect(coverMod(sim, r, w.f)).toBe(65536);
    expect(sim.officerOrderOf(w.dalia, 'dig_in')).toEqual({ charges: 1, readyTick: 0 });
  });

  it('a man halting to fire reads the scrape too: a dug-in target in the open is not an exposed one', () => {
    // `coverLevelOf` decides BRACE_WANT_EXPOSED and whether a sweep stands and shoots or walks on. S on cover 0 dug in is 1, not 0;
    // C on cover 1 is at the scrape's cap already; F, outside the order, is still in the open.
    const level = (sim: Sim, t: number, from: number): number => (sim as unknown as { coverLevelOf(t: number, s: number): number }).coverLevelOf(t, from);
    const w = digWorld();
    const { sim } = w;
    sim.queueCommand({ kind: 'digIn', officer: w.dalia });
    run(sim, 399);
    expect([w.s, w.c, w.f].map((u) => level(sim, u, w.tank))).toEqual([0, 1, 0]); // one tick short of settled
    sim.tick();
    expect([w.s, w.c, w.f].map((u) => level(sim, u, w.tank))).toEqual([1, 1, 0]);
  });

  it('no cover before the settle ends: 200 ticks in, the scrape still reads as open ground', () => {
    const w = digWorld();
    const { sim } = w;
    sim.queueCommand({ kind: 'digIn', officer: w.dalia });
    run(sim, 199);
    const r = shooter(sim, w.t[3]);
    expect(sim.digSettleOf(w.s)).toBeGreaterThan(0);
    expect(coverMod(sim, r, w.s)).toBe(65536);
    expect(coverMod(sim, r, w.c)).toBe(24576);
  });

  it('boarding, garrisoning or going below ends it, with no step taken', () => {
    const APC: UnitTypeJson = { ...TANK, id: 'oo_apc', role: 'apc', hull: { ...TANK.hull, transport_slots: 4 } };
    const HUT = { id: 'oo_hut', hp_per_tile: 260, garrison_slots: 2 };
    const GSQUAD: UnitTypeJson = { ...SQUAD, id: 'oo_gsquad', abilities: ['garrison'] };
    const make = () => {
      const { sim, t } = world([GSQUAD, DALIA, APC]);
      const hut = sim.addStructureType(HUT);
      const dalia = sim.spawn(t[1], 0, at(10.5), at(10.5));
      const s = sim.spawn(t[0], 0, at(12.5), at(10.5));
      sim.queueCommand({ kind: 'digIn', officer: dalia });
      run(sim, 400);
      expect(sim.isDugIn(s)).toBe(true);
      return { sim, t, hut, s };
    };
    {
      const { sim, t, s } = make();
      const apc = sim.spawn(t[2], 0, at(12.5), at(10.5));
      expect(sim.embarkAtSpawn(apc, s)).toBe(true);
      expect(sim.state.moving[s]).toBe(0);
      sim.tick();
      expect(sim.isDugIn(s)).toBe(false);
      expect(sim.digSettleOf(s)).toBe(0);
    }
    {
      const { sim, hut, s } = make();
      sim.addStructure(hut, [10 * sim.width + 13, 11 * sim.width + 13]);
      sim.queueCommand({ kind: 'garrison', ids: [s], structure: 0 });
      let k = 0;
      const moved: number[] = [];
      while (sim.state.garrisonedIn[s] < 0 && k++ < 60) {
        sim.tick();
        moved.push(sim.state.moving[s]);
      }
      expect(sim.state.garrisonedIn[s]).toBe(0);
      expect(moved).toEqual([0]); // in from beside the door, no step
      expect(sim.isDugIn(s)).toBe(false);
    }
    {
      const { sim, s } = make();
      const route = sim.addTunnel({ id: 'tn_dig', points: [[12, 10], [16, 10]], dig_tiles_per_s: 1 });
      sim.putInTunnel(s, route);
      sim.tick();
      expect(sim.isDugIn(s)).toBe(false);
      expect(sim.digSettleOf(s)).toBe(0);
    }
  });

  it('the scrape reads in suppression too: a splash of 0.1 adds 6226 to the dug-in man, 13108 to the one in the open', () => {
    const w = digWorld();
    const { sim } = w;
    sim.queueCommand({ kind: 'digIn', officer: w.dalia });
    run(sim, 400);
    expect(sim.isDugIn(w.s)).toBe(true);
    // F is out of the order's reach, in the open, and the same 3 tiles from a point as S.
    const s0 = sim.state.suppression[w.s];
    sim.debugSplash(at(12.5), at(13.5), at(3.5), 0, 6554, -1, -1);
    expect(sim.state.suppression[w.s] - s0).toBe(6226);
    const f0 = sim.state.suppression[w.f]; // the first splash reached F too
    sim.debugSplash(at(10.5), at(18.5), at(3.5), 0, 6554, -1, -1);
    expect(sim.state.suppression[w.f] - f0).toBe(13108);
  });

  it('pinned ticks do not count: a man pinned at the order settles late by exactly his pinned ticks', () => {
    const w = digWorld();
    const { sim } = w;
    pin(sim, w.s);
    sim.tick();
    expect(sim.state.pinned[w.s]).toBe(1);
    sim.queueCommand({ kind: 'digIn', officer: w.dalia });
    let unpinnedAfter = -1;
    for (let k = 0; k < 400; k++) {
      for (const e of sim.tick()) if (e.kind === 'unpinned' && e.entity === w.s) unpinnedAfter = k;
    }
    expect(unpinnedAfter).toBeGreaterThan(0);
    // Ticks 0 .. unpinnedAfter - 1 were pinned (no count); from unpinnedAfter on, each tick counted.
    expect(sim.digSettleOf(w.s)).toBe(unpinnedAfter);
    expect(sim.isDugIn(w.s)).toBe(false);
  });

  it('moving ends it, dug or digging', () => {
    const w = digWorld();
    const { sim } = w;
    sim.queueCommand({ kind: 'digIn', officer: w.dalia });
    run(sim, 400);
    expect(sim.isDugIn(w.s)).toBe(true);
    sim.queueCommand({ kind: 'move', ids: [w.s, w.c], x: at(14.5), y: at(4.5) });
    sim.tick();
    expect(sim.isDugIn(w.s)).toBe(false);
    expect(sim.isDugIn(w.c)).toBe(false);
    expect(sim.digSettleOf(w.s)).toBe(0);
    expect(sim.isDugIn(w.dalia)).toBe(true);
  });

  it('two charges, no cooldown; the third is refused', () => {
    const w = digWorld();
    const { sim } = w;
    sim.queueCommand({ kind: 'digIn', officer: w.dalia });
    sim.tick();
    sim.spawn(w.t[0], 0, at(9.5), at(12.5)); // a squad not yet digging, 2.24 off: the second order has someone to reach
    sim.queueCommand({ kind: 'digIn', officer: w.dalia });
    let ev = sim.tick();
    expect(refusals(ev)).toEqual([]);
    sim.queueCommand({ kind: 'digIn', officer: w.dalia });
    ev = sim.tick();
    expect(refusals(ev).map((e) => e.kind === 'orderRefused' && e.reason)).toEqual(['no_charges']);
  });
});

// The lead's ruling of 22 Dec (PR 2894): an order that reaches nobody is refused, `no_one`, and costs nothing: no charge, no
// cooldown, no raised signature. "Reaches" means a unit the order would change: a rally with only calm men near her, or a
// dig-in round men who already dig, reaches nobody.
describe('officer orders: an order that reaches nobody is refused and costs nothing', () => {
  /** Two worlds alike; the first gets `cmd`. The squad is id 0 at `squadAt`, the officer id 1 at (10.5, 10.5). */
  function pairOf(officer: UnitTypeJson, squadAt: readonly [number, number], cmd: Parameters<Sim['queueCommand']>[0], prep: (sim: Sim) => void = () => {}) {
    const make = () => {
      const { sim, t } = world([SQUAD, officer]);
      sim.spawn(t[0], 0, at(squadAt[0]), at(squadAt[1]));
      sim.spawn(t[1], 0, at(10.5), at(10.5));
      prep(sim);
      sim.tick();
      return sim;
    };
    const a = make();
    const b = make();
    a.queueCommand(cmd);
    const tick = a.tickCount;
    const ev = a.tick();
    b.tick();
    return { a, b, tick, ev };
  }
  const RALLY = { kind: 'rally', officer: 1 } as const;
  const cases: readonly [string, UnitTypeJson, readonly [number, number], Parameters<Sim['queueCommand']>[0], 'rally' | 'assault_order' | 'dig_in', ((sim: Sim) => void)?][] = [
    ['a rally with only a calm squad beside her', MAYA, [12.5, 10.5], RALLY, 'rally'],
    ['a rally whose one pinned squad is 5 tiles off, outside 4', MAYA, [5.5, 10.5], RALLY, 'rally', (sim) => pin(sim, 0)],
    ['an assault that names nobody', MAYA, [12.5, 10.5], { kind: 'assaultOrder', officer: 1, squads: [] }, 'assault_order'],
    ['an assault on a squad 8 tiles off, outside 6', MAYA, [18.5, 10.5], { kind: 'assaultOrder', officer: 1, squads: [0] }, 'assault_order'],
  ];
  it.each(cases)('%s', (_name, officer, squadAt, cmd, ability, prep) => {
    const w = pairOf(officer, squadAt, cmd, prep);
    expect(refusals(w.ev)).toEqual([{ kind: 'orderRefused', tick: w.tick, entity: 1, ability, reason: 'no_one' }]);
    expect(w.a.officerOrderOf(1, ability)).toEqual({ charges: ability === 'rally' ? 2 : 1, readyTick: 0 });
    expect(w.a.hash()).toBe(w.b.hash());
  });

  it('a dig-in when everyone in reach already digs, herself too: the second order is refused and the charge stays', () => {
    const w = pairOf(DALIA, [12.5, 10.5], { kind: 'digIn', officer: 1 });
    expect(refusals(w.ev)).toEqual([]);
    expect(w.a.officerOrderOf(1, 'dig_in')).toEqual({ charges: 1, readyTick: 0 });
    const settle = [0, 1].map((u) => w.a.digSettleOf(u));
    w.a.queueCommand({ kind: 'digIn', officer: 1 });
    const t = w.a.tickCount;
    expect(refusals(w.a.tick())).toEqual([{ kind: 'orderRefused', tick: t, entity: 1, ability: 'dig_in', reason: 'no_one' }]);
    expect(w.a.officerOrderOf(1, 'dig_in')).toEqual({ charges: 1, readyTick: 0 });
    expect([0, 1].map((u) => w.a.digSettleOf(u))).toEqual(settle.map((n) => n - 1)); // not started over
  });

  it('a dig-in given on the march is refused, for a walking man does not dig; halted, the same order is taken', () => {
    const w = pairOf(DALIA, [12.5, 10.5], { kind: 'digIn', officer: 1 }, (sim) => sim.queueCommand({ kind: 'move', ids: [0, 1], x: at(30.5), y: at(10.5) }));
    expect([w.b.state.moving[0], w.b.state.moving[1]]).toEqual([1, 1]);
    expect(refusals(w.ev).map((e) => e.kind === 'orderRefused' && e.reason)).toEqual(['no_one']);
    expect(w.a.officerOrderOf(1, 'dig_in')).toEqual({ charges: 2, readyTick: 0 });
    expect(w.a.hash()).toBe(w.b.hash());
    w.a.queueCommand({ kind: 'halt', ids: [0, 1] });
    w.a.tick();
    w.a.queueCommand({ kind: 'digIn', officer: 1 });
    expect(refusals(w.a.tick())).toEqual([]);
    expect([0, 1].map((u) => w.a.digSettleOf(u))).toEqual([399, 399]);
  });

  it('one man standing among the walking is reached, and only he digs', () => {
    const w = pairOf(DALIA, [12.5, 10.5], { kind: 'digIn', officer: 1 }, (sim) => sim.queueCommand({ kind: 'move', ids: [1], x: at(30.5), y: at(10.5) }));
    expect(refusals(w.ev)).toEqual([]);
    expect(w.a.officerOrderOf(1, 'dig_in')).toEqual({ charges: 1, readyTick: 0 });
    expect([0, 1].map((u) => w.a.digSettleOf(u))).toEqual([399, 0]);
  });

  it('a man in a building is not reached: with only him left to dig, the order is refused and the charge stays', () => {
    const { sim, t } = world([{ ...SQUAD, abilities: ['garrison'] }, DALIA]);
    const s = sim.spawn(t[0], 0, at(11.5), at(10.5));
    const dalia = sim.spawn(t[1], 0, at(10.5), at(10.5));
    sim.addStructure(sim.addStructureType({ id: 'oo_house', hp_per_tile: 260, garrison_slots: 2 }), [10 * sim.width + 12, 11 * sim.width + 12]);
    sim.queueCommand({ kind: 'garrison', ids: [s], structure: 0 });
    run(sim, 10);
    expect(sim.state.garrisonedIn[s]).toBe(0);
    expect([sim.state.posX[s], sim.state.posY[s]]).toEqual([at(12.5), at(11)]); // 2.1 tiles from her: only the house keeps him out
    sim.queueCommand({ kind: 'digIn', officer: dalia }); // she digs herself in; he, inside and within 3 tiles, does not
    expect(refusals(sim.tick())).toEqual([]);
    expect(sim.digSettleOf(s)).toBe(0);
    sim.queueCommand({ kind: 'digIn', officer: dalia });
    expect(refusals(sim.tick()).map((e) => e.kind === 'orderRefused' && e.reason)).toEqual(['no_one']);
    expect(sim.officerOrderOf(dalia, 'dig_in')).toEqual({ charges: 1, readyTick: 0 });
  });

  it('she is on foot herself, so Dalia alone reaches someone: she digs in, and it costs the charge', () => {
    const w = pairOf(DALIA, [30.5, 10.5], { kind: 'digIn', officer: 1 });
    expect(refusals(w.ev)).toEqual([]);
    expect(w.a.officerOrderOf(1, 'dig_in')).toEqual({ charges: 1, readyTick: 0 });
    expect(w.a.digSettleOf(1)).toBeGreaterThan(0);
  });

  it('a refused rally is free: she may give it on the next tick, and the older reasons still speak first', () => {
    const w = pairOf(MAYA, [12.5, 10.5], RALLY);
    pin(w.a, 0);
    w.a.tick();
    w.a.queueCommand(RALLY);
    expect(refusals(w.a.tick())).toEqual([]);
    w.a.queueCommand(RALLY); // nobody is pinned now, and she is cooling: `cooling`, not `no_one`
    expect(refusals(w.a.tick()).map((e) => e.kind === 'orderRefused' && e.reason)).toEqual(['cooling']);
  });
});

describe('officer orders: a world with no officer', () => {
  it('the three kinds are dropped with no event and no change', () => {
    const make = () => {
      const { sim, t } = world([SQUAD]);
      sim.spawn(t[0], 0, at(10.5), at(10.5));
      sim.spawn(t[0], 0, at(12.5), at(10.5));
      sim.tick();
      return sim;
    };
    const a = make();
    const b = make();
    a.queueCommand({ kind: 'rally', officer: 0 });
    a.queueCommand({ kind: 'assaultOrder', officer: 0, squads: [1] });
    a.queueCommand({ kind: 'digIn', officer: 0 });
    const ev = a.tick();
    b.tick();
    expect(ev.filter((e) => e.kind === 'orderRefused')).toEqual([]);
    expect(a.hash()).toBe(b.hash());
  });
});
