// GH-298 (officers, build plan GH-2796 slice S3): the officer command aura. An officer is a unit type with an
// `officer` block; its `aura.area` effects may carry the officer fields (supp_recovery_mult, rout_delay_mult,
// fire_distribution, work_rate_mult, build_rate_mult), and its `aura.hostile_area` marks ENEMY ambushers. They are
// read by the same stepUnitAuras pass as the medic's aura, with the same no-stacking rule, plus one rule of their own:
// a PINNED officer commands nobody. Every read is behind `officerLive`, set by the first officer's spawn.
//
// Every expected number is a literal with its hand arithmetic beside it, never a value read back from the code under
// test (`unit-aura.test.ts` is the model):
//   lambda per tick 0.15/s x 0.05 s = 0.0075; x 65536 = 491.52 -> 492 (SUPP_DECAY_LAMBDA_TICK).
//   x 1.5: 492 x 1.5 = 738; e^(-738 / 65536) = e^(-0.011261) = 0.988802; x 65536 = 64802.1 -> 64802.
//   x 1.2: fx.from(1.2) = 78643; 492 x 78643 / 65536 = 590.4 -> 590; e^(-590 / 65536) = 0.991037; x 65536 = 64948.6 -> 64948.
//   rout: 200 x 1.5 = 300; 200 x 2 = 400.
//   [10, 7]: 65536 + trunc(196608 x 65536 / 458752) = 65536 + 28086 = 93622; 100 ticks / (93622 / 65536) = 70.0003 -> 70.
//     fx.from(10 / 7) rounds to 93623, and 100 / 1.4285736 = 69.99996 -> 69 (G-NUM N-12).
//   [4, 3]: 65536 + trunc(65536 x 65536 / 196608) = 65536 + 21845 = 87381.
//   hostile radius 3: 3 x 3 = 9 tiles^2 = 589824 raw; signature_mult 2 = 131072.
import { describe, expect, it } from 'vitest';
import { fx, type Fx } from './fixed';
import { Sim, unitTypeFromJson, type SimEvent, type UnitTypeJson } from './sim';
import { structureTypeFromJson } from './structures';

const SQUAD: UnitTypeJson = {
  id: 'oa_squad', role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.6 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};
const TANK: UnitTypeJson = {
  id: 'oa_tank', role: 'mbt',
  hull: { hp: 3000, armor: { front: 700, side: 300, rear: 150 } },
  mobility: { speed_tiles_s: 1.1 },
  sensors: { optics: 1, sight_tiles: 12, signature: 1 },
  weapons: [],
};
/** Maya's Presence (G-NUM): radius 5, foot, recovery x1.5, rout delay x1.5. */
const MAYA: UnitTypeJson = {
  ...SQUAD, id: 'oa_maya', officer: { branch: 'infantry' },
  aura: { area: [{ radius: 5, affects: 'foot', supp_recovery_mult: 1.5, rout_delay_mult: 1.5 }] },
};
/** A second infantry officer with the OTHER trade: slower recovery (x1.2), longer rout delay (x2). */
const OTHER: UnitTypeJson = {
  ...SQUAD, id: 'oa_other', officer: { branch: 'infantry' },
  aura: { area: [{ radius: 5, affects: 'foot', supp_recovery_mult: 1.2, rout_delay_mult: 2 }] },
};
/** Ronen's command tank: crew drill (x1.5) and fire distribution for vehicles within 6. */
const RONEN: UnitTypeJson = {
  ...TANK, id: 'oa_ronen', officer: { branch: 'armour' },
  aura: { area: [{ radius: 6, affects: 'vehicle', supp_recovery_mult: 1.5, fire_distribution: true }] },
};
/** Dalia: work site (10/7 work, 4/3 build) for foot within 4, and prove-the-route (ambushers within 3 read x2). */
const DALIA: UnitTypeJson = {
  ...SQUAD, id: 'oa_dalia', role: 'engineer', officer: { branch: 'engineer' },
  aura: {
    area: [{ radius: 4, affects: 'foot', work_rate_mult: [10, 7], build_rate_mult: [4, 3] }],
    hostile_area: [{ radius: 3, stance: 'ambush', signature_mult: 2 }],
  },
};
/** Sagi: an observer only, no area (S6 reads it). */
const SAGI: UnitTypeJson = { ...SQUAD, id: 'oa_sagi', officer: { branch: 'fires' }, aura: { observer: { indirect_scatter_mult: 0.5 } } };

const at = (n: number): Fx => fx.from(n);
const SUPP_DECAY = 65046;
const ONE = 65536;

function run(sim: Sim, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.tick());
  return out;
}

function world(types: readonly UnitTypeJson[]): { sim: Sim; t: number[] } {
  const sim = new Sim({ seed: 0x298, width: 48, height: 32, capacity: 32 });
  return { sim, t: types.map((j) => sim.addUnitType(j)) };
}

describe('officer aura parse', () => {
  it('supp_recovery_mult 1.5 loads as 64802 (+-1); 1 and absent keep SUPP_DECAY 65046 exactly', () => {
    const e = unitTypeFromJson(MAYA).aura?.[0];
    expect(e?.suppDecay).toBeGreaterThanOrEqual(64801);
    expect(e?.suppDecay).toBeLessThanOrEqual(64803);
    const one = { ...MAYA, aura: { area: [{ radius: 5, affects: 'foot', supp_recovery_mult: 1 }] } };
    expect(unitTypeFromJson(one).aura?.[0]?.suppDecay).toBe(65046);
    expect(unitTypeFromJson(SQUAD).aura).toBeNull();
    const plain = { ...MAYA, aura: { area: [{ radius: 5, affects: 'foot' }] } };
    expect(unitTypeFromJson(plain).aura?.[0]?.suppDecay).toBe(65046);
    expect(unitTypeFromJson(OTHER).aura?.[0]?.suppDecay).toBe(64948);
  });
  it('rout_delay_mult 1.5 is 300 ticks and 2 is 400; absent is 200', () => {
    expect(unitTypeFromJson(MAYA).aura?.[0]?.routTicks).toBe(300);
    expect(unitTypeFromJson(OTHER).aura?.[0]?.routTicks).toBe(400);
    expect(unitTypeFromJson(RONEN).aura?.[0]?.routTicks).toBe(200);
  });
  it('work [10, 7] is 93622 and build [4, 3] is 87381 (fx.div truncates; fx.from(10 / 7) would be 93623)', () => {
    const e = unitTypeFromJson(DALIA).aura?.[0];
    expect(e?.workRate).toBe(93622);
    expect(e?.buildRate).toBe(87381);
    expect(e?.officer).toBe(true);
  });
  it('fire_distribution and the hostile area', () => {
    expect(unitTypeFromJson(RONEN).aura?.[0]?.distribute).toBe(true);
    const h = unitTypeFromJson(DALIA).hostileArea;
    expect(h).toEqual([{ radiusSq: 589824, sigMult: 131072 }]);
  });
  it('an observer-only aura (Sagi) parses: no area, no hostile area, an officer', () => {
    const t = unitTypeFromJson(SAGI);
    expect(t.aura).toBeNull();
    expect(t.hostileArea).toBeNull();
    expect(t.isOfficer).toBe(true);
    expect(unitTypeFromJson(SQUAD).isOfficer).toBe(false);
  });
  it('refuses officer fields on a non-officer, a structure, out-of-band values and another stance', () => {
    const area = (e: Record<string, unknown>) => ({ ...SQUAD, id: 'x', aura: { area: [{ radius: 2, affects: 'foot', ...e }] } });
    expect(() => unitTypeFromJson(area({ supp_recovery_mult: 1.5 }) as UnitTypeJson)).toThrow(/officer block/);
    expect(() => unitTypeFromJson(area({ work_rate_mult: [10, 7] }) as UnitTypeJson)).toThrow(/officer block/);
    expect(() =>
      unitTypeFromJson({ ...SQUAD, id: 'y', aura: { hostile_area: [{ radius: 3, stance: 'ambush', signature_mult: 2 }] } }),
    ).toThrow(/hostile_area needs an officer block/);
    expect(() =>
      unitTypeFromJson({ ...SQUAD, id: 'w', aura: { observer: { indirect_scatter_mult: 0.5 } } }),
    ).toThrow(/observer needs an officer block/);
    expect(() =>
      structureTypeFromJson({ id: 's', hp_per_tile: 1, aura: { area: [{ radius: 1, affects: 'foot', supp_recovery_mult: 1.5 }] } }, 20),
    ).toThrow(/units only/);
    const off = (e: Record<string, unknown>) => ({ ...area(e), officer: { branch: 'infantry' } }) as UnitTypeJson;
    expect(() => unitTypeFromJson(off({ supp_recovery_mult: 1.6 }))).toThrow(/1\.\.1\.5/);
    expect(() => unitTypeFromJson(off({ supp_recovery_mult: 0.9 }))).toThrow(/1\.\.1\.5/);
    expect(() => unitTypeFromJson(off({ rout_delay_mult: 2.5 }))).toThrow(/1\.\.2/);
    expect(() => unitTypeFromJson(off({ work_rate_mult: [8, 5] }))).toThrow(/1\.\.1\.5/);
    expect(() => unitTypeFromJson(off({ work_rate_mult: [0, 1] }))).toThrow(/two integers/);
    expect(() => unitTypeFromJson(off({ build_rate_mult: [1.5, 1] }))).toThrow(/two integers/);
    expect(() =>
      unitTypeFromJson({ ...DALIA, id: 'z', aura: { hostile_area: [{ radius: 3, stance: 'hold', signature_mult: 2 }] } }),
    ).toThrow(/expected ambush/);
  });
});

describe('officerLive: the one gate', () => {
  /** A squad under fire beside a medic-free world for 300 ticks; `withOfficerType` registers (never spawns) Maya. */
  function hashAfter(withOfficerType: boolean): { hash: number; live: boolean } {
    const { sim, t } = world(withOfficerType ? [SQUAD, MAYA] : [SQUAD]);
    const sq = sim.spawn(t[0], 0, at(10.5), at(10.5));
    for (let i = 0; i < 300; i++) {
      if (i % 50 === 0) sim.debugSuppress(sq, at(2));
      sim.tick();
    }
    return { hash: sim.hash(), live: sim.officersLive };
  }
  it('registering an officer type moves nothing: the flag stays off and the hash is the same', () => {
    const a = hashAfter(false);
    const b = hashAfter(true);
    expect(a.live).toBe(false);
    expect(b.live).toBe(false);
    expect(b.hash).toBe(a.hash);
  });
  it('spawning one turns it on, and the officer block then folds into the hash', () => {
    // The control spawns a non-officer twin with Maya's id at her type index and her spot: every byte but the officer
    // block is the same, so the two hashes differ only if the fold is there.
    const hashWith = (officer: boolean): { hash: number; live: boolean } => {
      // The plain twin carries a (non-officer) aura too, so the unit-aura latch is on in both and only the fold differs.
      const twin: UnitTypeJson = { ...SQUAD, id: 'oa_maya', aura: { area: [{ radius: 5, affects: 'foot' }] } };
      const { sim, t } = world([SQUAD, officer ? MAYA : twin]);
      sim.spawn(t[0], 0, at(10.5), at(10.5));
      sim.spawn(t[1], 0, at(30.5), at(20.5));
      return { hash: sim.hash(), live: sim.officersLive };
    };
    const plain = hashWith(false);
    const officer = hashWith(true);
    expect(plain.live).toBe(false);
    expect(officer.live).toBe(true);
    expect(officer.hash).not.toBe(plain.hash);
  });
});

describe("Maya's Presence", () => {
  // Maya at (20.5, 15.5). (24.5, 15.5) is 4 tiles off, inside 5; (26.5, 15.5) is 6, outside.
  function presence() {
    const { sim, t } = world([SQUAD, MAYA, TANK]);
    const maya = sim.spawn(t[1], 0, at(20.5), at(15.5));
    const near = sim.spawn(t[0], 0, at(24.5), at(15.5));
    const far = sim.spawn(t[0], 0, at(26.5), at(15.5));
    const tank = sim.spawn(t[2], 0, at(20.5), at(17.5));
    const enemy = sim.spawn(t[0], 1, at(22.5), at(14.5));
    return { sim, maya, near, far, tank, enemy };
  }
  it('covers own foot within 5 (decay 64802, rout 300) and nothing else: not herself, a vehicle, the far squad or the enemy', () => {
    const { sim, maya, near, far, tank, enemy } = presence();
    run(sim, 1); // tick 0 is a cadence tick
    expect(sim.state.auraSuppDecay[near]).toBe(64802);
    expect(sim.state.auraRoutTicks[near]).toBe(300);
    for (const id of [maya, far, tank, enemy]) {
      expect(sim.state.auraSuppDecay[id]).toBe(SUPP_DECAY);
      expect(sim.state.auraRoutTicks[id]).toBe(200);
    }
  });
  it('suppression decays at the covered rate: one tick takes s x 64802 under her, s x 65046 out of her reach', () => {
    const { sim, near, far } = presence();
    sim.debugSuppress(near, at(1));
    sim.debugSuppress(far, at(1));
    const sn = sim.state.suppression[near];
    const sf = sim.state.suppression[far];
    run(sim, 1);
    expect(sim.state.suppression[near]).toBe(fx.mul(sn, 64802));
    expect(sim.state.suppression[far]).toBe(fx.mul(sf, 65046));
  });
  it('a pinned officer commands nobody: off from the next cadence tick, back once she unpins', () => {
    const { sim, maya, near } = presence();
    sim.debugSuppress(maya, at(2)); // pinned in tick 0's upkeep, after tick 0's aura pass
    run(sim, 1);
    expect(sim.state.pinned[maya]).toBe(1);
    expect(sim.state.auraSuppDecay[near]).toBe(64802);
    run(sim, 10); // ticks 1..10: tick 10 refreshes
    expect(sim.state.auraSuppDecay[near]).toBe(SUPP_DECAY);
    expect(sim.state.auraRoutTicks[near]).toBe(300 - 100);
    let t = 11;
    while (sim.state.pinned[maya] === 1 && t < 600) {
      sim.tick();
      t++;
    }
    expect(sim.state.pinned[maya]).toBe(0);
    run(sim, 10); // at least one cadence tick after she unpinned
    expect(sim.state.auraSuppDecay[near]).toBe(64802);
  });
  it('a dead officer commands nobody from the next cadence tick', () => {
    const { sim, maya, near } = presence();
    run(sim, 1);
    sim.debugKill(maya);
    run(sim, 10);
    expect(sim.state.auraSuppDecay[near]).toBe(SUPP_DECAY);
  });
});

describe('two officers do not stack, and the answer is order-free', () => {
  // Maya gives decay 64802 and rout 300; OTHER gives 64948 and 400. A squad under both keeps the better of each: 64802
  // (the smaller decay) and 400 (the longer delay), whichever officer was spawned first.
  function both(mayaFirst: boolean): { decay: number; rout: number } {
    const { sim, t } = world([SQUAD, MAYA, OTHER]);
    const a = mayaFirst ? t[1] : t[2];
    const b = mayaFirst ? t[2] : t[1];
    sim.spawn(a, 0, at(20.5), at(15.5));
    sim.spawn(b, 0, at(21.5), at(16.5));
    const sq = sim.spawn(t[0], 0, at(22.5), at(15.5));
    run(sim, 1);
    return { decay: sim.state.auraSuppDecay[sq], rout: sim.state.auraRoutTicks[sq] };
  }
  it('Maya first', () => {
    expect(both(true)).toEqual({ decay: 64802, rout: 400 });
  });
  it('the other first', () => {
    expect(both(false)).toEqual({ decay: 64802, rout: 400 });
  });
});

describe('the rout rule (D3): one world-wide switch', () => {
  /** A soft squad held pinned (suppressed to the cap every 50 ticks) from tick 0; returns the tick it routs. */
  function routTick(opts: { officer: 'none' | 'near' | 'far'; killOfficerAt?: number }): number {
    const { sim, t } = world([SQUAD, MAYA]);
    const sq = sim.spawn(t[0], 0, at(20.5), at(15.5));
    const maya = opts.officer === 'none' ? -1 : sim.spawn(t[1], 0, at(opts.officer === 'near' ? 23.5 : 40.5), at(15.5));
    for (let tick = 0; tick < 600; tick++) {
      if (tick % 50 === 0) sim.debugSuppress(sq, at(2));
      if (tick === opts.killOfficerAt && maya >= 0) sim.debugKill(maya);
      const ev = sim.tick();
      if (ev.some((e) => e.kind === 'routed' && e.entity === sq)) return tick;
    }
    return -1;
  }
  // Pinned in tick 0's upkeep, which also counts it: pinnedTicks reads 1 after tick 0, so N after tick N - 1.
  it('no officer in the world: routs at pinnedTicks 200, tick 199 (=== ROUT_AFTER_TICKS, as ever)', () => {
    expect(routTick({ officer: 'none' })).toBe(199);
  });
  it('under Presence (300): tick 299', () => {
    expect(routTick({ officer: 'near' })).toBe(299);
  });
  it('an officer in the world but out of reach: 200 again, tick 199', () => {
    expect(routTick({ officer: 'far' })).toBe(199);
  });
  // Why `>=`: the officer dies before tick 250 (pinnedTicks 250 after tick 249). Tick 250 is a cadence tick: the
  // threshold falls to 200, and 251 >= 200 routs it on that tick. Under `===` it would never rout.
  it('the aura lapses mid-pin: routs on the cadence tick after it is gone (250), not never', () => {
    expect(routTick({ officer: 'near', killOfficerAt: 250 })).toBe(250);
  });

  // Why the switch is world-wide and not `>=` everywhere: a soft hull whose mobility is killed is never routed, and a
  // crew field fix (or a workshop) can clear the kill while it is still pinned, past 200. With no officer in the world
  // the rule is `=== 200`, so the moment has passed and it never routs, as on dev; under `>=` it would rout on the tick
  // the kill clears. The kill is set and cleared by hand here, as the fix would (tick 0 and tick 260).
  function fixedHullRout(officer: boolean): number {
    const { sim, t } = world([SQUAD, MAYA]);
    const sq = sim.spawn(t[0], 0, at(20.5), at(15.5));
    if (officer) sim.spawn(t[1], 0, at(40.5), at(25.5)); // out of reach: the threshold stays 200
    sim.state.mobilityKilled[sq] = 1;
    for (let tick = 0; tick < 400; tick++) {
      if (tick % 50 === 0) sim.debugSuppress(sq, at(2));
      if (tick === 260) sim.state.mobilityKilled[sq] = 0;
      const ev = sim.tick();
      if (ev.some((e) => e.kind === 'routed' && e.entity === sq)) return tick;
    }
    return -1;
  }
  it('a hull freed past 200 while pinned: never routs with no officer in the world (=== 200, as on dev)', () => {
    expect(fixedHullRout(false)).toBe(-1);
  });
  it('the same hull with an officer anywhere in the world routs on the tick it is freed (>= 200)', () => {
    expect(fixedHullRout(true)).toBe(260);
  });
});

describe("Ronen's crew drill and fire distribution", () => {
  it('covers vehicles within 6 (decay 64802, distribute 1), not foot, not past 6', () => {
    const { sim, t } = world([SQUAD, TANK, RONEN]);
    sim.spawn(t[2], 0, at(20.5), at(15.5));
    const near = sim.spawn(t[1], 0, at(25.5), at(15.5));
    const far = sim.spawn(t[1], 0, at(27.5), at(15.5));
    const sq = sim.spawn(t[0], 0, at(22.5), at(15.5));
    run(sim, 1);
    expect(sim.state.auraSuppDecay[near]).toBe(64802);
    expect(sim.state.auraDistribute[near]).toBe(1);
    expect(sim.state.auraSuppDecay[far]).toBe(SUPP_DECAY);
    expect(sim.state.auraDistribute[far]).toBe(0);
    expect(sim.state.auraSuppDecay[sq]).toBe(SUPP_DECAY);
    expect(sim.state.auraDistribute[sq]).toBe(0);
  });
});

describe("Dalia's prove-the-route", () => {
  // Dalia (side 0) at (20.5, 15.5); the ambusher 2 tiles off is inside 3, the other 4 tiles off is not.
  function route(daliaSide: number) {
    const { sim, t } = world([SQUAD, DALIA]);
    sim.spawn(t[1], daliaSide, at(20.5), at(15.5));
    const obs = sim.spawn(t[0], 0, at(14.5), at(15.5));
    const ambusher = sim.spawn(t[0], 1, at(22.5), at(15.5));
    const open = sim.spawn(t[0], 1, at(20.5), at(17.5));
    const distant = sim.spawn(t[0], 1, at(24.5), at(15.5));
    const ownAmbush = sim.spawn(t[0], 0, at(21.5), at(14.5));
    // A 1-tile trigger radius: Dalia stands 2 tiles off, so the trap does not spring on her (it would clear the stance).
    for (const id of [ambusher, distant, ownAmbush]) sim.setAmbush(id, at(1));
    run(sim, 1);
    return { sim, obs, ambusher, open, distant, ownAmbush };
  }
  it('an enemy in ambush within 3 reads x2 (131072); not one in the open, past 3, or her own side', () => {
    const { sim, ambusher, open, distant, ownAmbush } = route(0);
    expect(sim.state.auraSigMult[ambusher]).toBe(131072);
    expect(sim.state.auraSigMult[open]).toBe(ONE);
    expect(sim.state.auraSigMult[distant]).toBe(ONE);
    expect(sim.state.auraSigMult[ownAmbush]).toBe(ONE);
  });
  it('a side-1 officer marks nobody: only the KDF side reads the multiplier (the plan\'s G-NUM: KDF officers)', () => {
    const { sim, ambusher, ownAmbush } = route(1);
    // On side 1 her "enemy" ambusher is side 0's (ownAmbush); the column is written, but sigMultFor reads it for a
    // side-0 observer only, and a side-0 observer looking at a side-0 unit is not detection.
    expect(sim.state.auraSigMult[ambusher]).toBe(ONE);
    expect(sim.state.auraSigMult[ownAmbush]).toBe(131072);
    const enemyObs = sim.spawn(sim.unitTypes.findIndex((u) => u.id === 'oa_squad'), 1, at(27.5), at(14.5));
    run(sim, 1);
    const seen = sim.debugDetection(enemyObs, ownAmbush);
    expect(seen?.signature ?? 0).toBeGreaterThan(0);
    const { sim: c, ownAmbush: cAmb } = route(0); // Dalia on side 0: the side-0 ambusher is her own, never marked
    const cObs = c.spawn(c.unitTypes.findIndex((u) => u.id === 'oa_squad'), 1, at(27.5), at(14.5));
    run(c, 1);
    expect(c.state.auraSigMult[cAmb]).toBe(ONE);
    expect(seen?.signature).toBe(c.debugDetection(cObs, cAmb)?.signature);
  });
  it('a side-0 observer reads the ambusher at twice the signature it would without her', () => {
    const w = route(0);
    const control = (() => {
      const { sim, t } = world([SQUAD, DALIA]);
      sim.spawn(t[1], 0, at(40.5), at(25.5)); // an officer in the world, far away: the flag is on, the multiplier ONE
      const obs = sim.spawn(t[0], 0, at(14.5), at(15.5));
      const amb = sim.spawn(t[0], 1, at(22.5), at(15.5));
      sim.setAmbush(amb, at(1));
      run(sim, 1);
      return { sim, obs, amb };
    })();
    expect(w.sim.state.auraSigMult[w.ambusher]).toBe(131072);
    expect(control.sim.state.auraSigMult[control.amb]).toBe(ONE);
    const seen = w.sim.debugDetection(w.obs, w.ambusher);
    const base = control.sim.debugDetection(control.obs, control.amb);
    expect(base?.visible).toBe(true);
    expect(seen?.visible).toBe(true);
    expect(base?.signature).toBeGreaterThan(0);
    expect(seen?.signature).toBe(fx.mul(base?.signature ?? 0, 131072));
  });
});

describe("Dalia's work site", () => {
  const SAPPER: UnitTypeJson = { ...SQUAD, id: 'oa_sapper', role: 'engineer', abilities: ['demolish'] };
  /** A sapper beside a one-tile shack (demolition_time_s absent: 5 s, 100 ticks); Dalia `dx` tiles from the sapper. */
  function ticksToLevel(daliaAt: number | null): number {
    const { sim, t } = world([SAPPER, DALIA]);
    const st = sim.addStructureType({ id: 'oa_shack', hp_per_tile: 100 });
    sim.addStructure(st, [10 * 48 + 10]);
    sim.spawn(t[0], 0, at(11.5), at(10.5));
    if (daliaAt !== null) sim.spawn(t[1], 0, at(11.5 + daliaAt), at(10.5));
    for (let n = 1; n <= 400; n++) {
      sim.tick();
      if (sim.structureAt(10, 10) < 0) return n;
    }
    return -1;
  }
  it('demolition: 100 ticks alone, 70 under her (10/7), 100 again with her past 4 tiles', () => {
    expect(ticksToLevel(null)).toBe(100);
    expect(ticksToLevel(2)).toBe(70);
    expect(ticksToLevel(6)).toBe(100);
  });

  // CHARGE_SECONDS 8 s = 160 ticks; under her 160 x 65536 / 93622 = 112.0003 -> 112. The charge starts on tick 1 (the
  // order is applied at tick 0's head and the charger already stands on the route), so it collapses on tick 160 alone.
  it('a tunnel charge: 8 s (160 ticks) alone, 112 under her', () => {
    const CHARGER: UnitTypeJson = { ...SQUAD, id: 'oa_charger', abilities: ['tunnel_charge', 'mark_tunnel'] };
    function collapseTick(withDalia: boolean): number {
      const { sim, t } = world([CHARGER, DALIA]);
      const route = sim.addTunnel({ id: 'oa_tn', points: [[30, 10], [40, 10]], dig_tiles_per_s: 1, pre_dug: true });
      const me = sim.spawn(t[0], 0, at(30.5), at(11.5));
      if (withDalia) sim.spawn(t[1], 0, at(31.5), at(12.5));
      sim.identifyTunnelTo(0, route);
      sim.queueCommand({ kind: 'chargeTunnel', ids: [me], tunnel: route });
      for (let n = 0; n < 400; n++) {
        if (sim.tick().some((e) => e.kind === 'tunnelCollapsed')) return n;
      }
      return -1;
    }
    expect(collapseTick(false)).toBe(160);
    expect(collapseTick(true)).toBe(112);
  });

  it('construction: one engineer adds 163 a tick alone, 217 under her (163 x 87381 / 65536 = 217.3 -> 217)', () => {
    const ENGINEER: UnitTypeJson = { ...SQUAD, id: 'oa_engineer', role: 'engineer', abilities: ['construct'] };
    const MEDIC_STATION = {
      id: 'oa_station', name: 'Station', hp_per_tile: 200, garrison_slots: 2, rubble_cover: 1, owner: 0,
      buildable: { cost: { logistics: 250 }, build_time_s: 20, footprint: [2, 2] },
    };
    function stepAt(withDalia: boolean): number {
      const { sim, t } = world([ENGINEER, DALIA]);
      const station = sim.addStructureType(MEDIC_STATION);
      const b = sim.spawn(t[0], 0, at(3.5), at(4.5));
      if (withDalia) sim.spawn(t[1], 0, at(2.5), at(6.5));
      sim.queueCommand({ kind: 'construct', ids: [b], structType: station, x: 4, y: 4 });
      run(sim, 20);
      const s = sim.works.structure[0];
      const p = sim.structures.progress[s];
      run(sim, 1);
      return sim.structures.progress[s] - p;
    }
    expect(stepAt(false)).toBe(163);
    expect(stepAt(true)).toBe(217);
  });
});

describe("an officer's fallen man (D2, for S7)", () => {
  const WOUNDED: UnitTypeJson = {
    id: 'oa_wounded', role: 'wounded',
    hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
    mobility: { speed_tiles_s: 0.12, wheeled: false },
    sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
  };
  const wounds = { wound_chance: 1, bleed_s: 60, type: 'oa_wounded' };
  const TEAM: UnitTypeJson = { ...MAYA, id: 'oa_maya_team', hull: { hp: 200, armor: { front: 10, side: 10, rear: 10 }, figures: 2, wounds } };
  const PAIR: UnitTypeJson = { ...SQUAD, id: 'oa_pair', hull: { hp: 200, armor: { front: 10, side: 10, rear: 10 }, figures: 2, wounds } };
  it("records the officer on his man, and -1 on any other squad's", () => {
    const { sim, t } = world([TEAM, PAIR, WOUNDED]);
    const maya = sim.spawn(t[0], 0, at(20.5), at(15.5));
    const pair = sim.spawn(t[1], 0, at(10.5), at(15.5));
    const hit = (id: number) =>
      (sim as unknown as { applyDamage(t: number, d: Fx, by: number): void }).applyDamage(id, fx.fromInt(100), -1);
    const before = sim.entityCount;
    hit(maya); // 100 of 200 hp: one of two men falls
    hit(pair);
    const fallen = [];
    for (let id = before; id < sim.entityCount; id++) fallen.push(id);
    expect(fallen.length).toBe(2);
    expect(sim.state.bornOfOfficer[fallen[0]]).toBe(maya);
    expect(sim.state.bornOfOfficer[fallen[1]]).toBe(-1);
    expect(sim.state.bornOfOfficer[pair]).toBe(-1);
  });
});
