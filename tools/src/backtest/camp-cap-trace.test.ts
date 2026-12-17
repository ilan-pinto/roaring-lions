// The cap-game tracer (GH-2376). Its fixtures are LITERALS read off the sim on 16 Dec 2026 (re-read under VEHICLE_TO_INFANTRY_GAP 2, GH-1360 S5b; the first reading, on dev's tip, was under gap 1) (seed index 42005,
// wadi_tarfan, the KDF mirror, west passive); they are not recomputed here. Each test was seen red under a one-line mutation of
// camp-cap-trace.ts, listed in the commit message.
import { describe, expect, it } from 'vitest';
import { describeTrace, scanCapSeeds, traceCampGame, type CampTrace } from './camp-cap-trace';
import { playMode } from './versus-modes';
import { seedOf } from './versus-probe';

describe('traceCampGame', () => {
  it('reads the cap game of seed 42005: the attacker has no armed unit at tick 4740, the camp stands at 319 of 1200, and the game runs on to 30000', () => {
    const t = traceCampGame('wadi_tarfan', 42005);
    expect(t.by).toBe('cap');
    expect(t.winner).toBe(0);
    expect(t.ticks).toBe(30000);
    expect(t.wipeTick).toBe(4740);
    expect(t.wipedSide).toBe(1);
    expect(t.ticksAfterWipe).toBe(25260);
    expect(t.firstContactTick).toBe(161);
    expect(t.camp.maxHp).toBe(1200);
    expect(Math.round(t.camp.minHp)).toBe(319);
    expect(Math.round(t.camp.endHp)).toBe(319);
    expect(t.camp.lastHitTick).toBe(4719);
    expect(t.camp.hitsByType).toEqual({ heli_peten: 1, jeep_shoded: 1, inf_squad: 283, mbt_lavi: 189 });
    expect(t.orderRounds).toBe(16);
    // The whole arrival list, so a casualty on the ground (`wounded_kdf`, which the real list has none of) cannot slip in.
    expect(t.arrivals.map((a) => `${a.type}#${a.id}@${a.tick}`)).toEqual([
      'recon_drone#26@245', 'jeep_shoded#25@380', 'ifv_namer#17@794', 'dozer_d9#27@980', 'at_team#29@1090',
      'mbt_lavi#15@1176', 'mbt_lavi#16@1196', 'ifv_namer#18@1202', 'at_team#23@1714',
    ]);
    expect(t.neverArrived.map((a) => a.id)).toEqual([19, 20, 21, 22, 24, 28]);
    expect(t.deaths[0]).toEqual({ tick: 238, id: 28, side: 1, type: 'heli_peten', by: 0, byType: 'mbt_lavi', weapon: 'gun_120', atX: 22, atY: 20 });
  }, 120_000);

  it('reads a game the goal decided: seed 42000 razes the camp at tick 1140 and no side was wiped', () => {
    const t = traceCampGame('wadi_tarfan', 42000);
    expect(t.by).toBe('objective');
    expect(t.winner).toBe(1);
    expect(t.ticks).toBe(1140);
    expect(t.wipeTick).toBeNull();
    expect(t.wipedSide).toBeNull();
    expect(t.ticksAfterWipe).toBeNull();
    expect(t.camp.endHp).toBe(0);
  }, 120_000);

  // GH-1360 S5b: the old fixture here, seed 42059 (the PASSIVE west wiped at tick 2780, the east razing the camp at 3380), no longer
  // exists. With the vehicle-to-infantry gap at 2 no seed of 42000..42199 on wadi_tarfan, wadi_tarfan_l or milh_flats wipes the
  // passive end (side 0) before the camp falls, read with the tracer on 16 Dec 2026; so the side mapping is pinned from both ends
  // instead: seed 42005 wipes the ATTACKER when it is side 1 (above), seed 42006 wipes the attacker when it is side 0 (passive end 1).
  it('reads the wiped side from the attacker whichever end it is: seed 42006 with the passive end 1 wipes side 0 at tick 5560', () => {
    const t = traceCampGame('wadi_tarfan', 42006, { passive: 1 });
    expect(t.by).toBe('cap');
    expect(t.winner).toBe(1);
    expect(t.ticks).toBe(30000);
    expect(t.wipeTick).toBe(5560);
    expect(t.wipedSide).toBe(0);
    expect(t.ticksAfterWipe).toBe(24440);
    expect(t.orderRounds).toBe(14);
    expect(Math.round(t.camp.endHp)).toBe(373);
  }, 120_000);

  it('reads a game the goal decided on the very tick the attacker ran out of armed units: seed 42014 razes the camp at 6540, wipe tick 6540', () => {
    const t = traceCampGame('wadi_tarfan', 42014);
    expect(t.by).toBe('objective');
    expect(t.winner).toBe(1);
    expect(t.ticks).toBe(6540);
    expect(t.wipeTick).toBe(6540);
    expect(t.wipedSide).toBe(1);
    expect(t.ticksAfterWipe).toBe(0);
    expect(t.orderRounds).toBe(17);
    expect(t.camp.endHp).toBe(0);
  }, 120_000);

  it('plays the probe\'s own game: the finish, winner, ticks and wipe tick are the ones playMode reads for the same seeds', () => {
    for (const k of [42000, 42005, 42014]) {
      const g = playMode('wadi_tarfan', 'camp', seedOf(k), { passive: 0 });
      const t = traceCampGame('wadi_tarfan', k);
      expect([t.by, t.winner, t.ticks, t.wipeTick ?? undefined]).toEqual([g.by, g.winner, g.ticks, g.wipeTick]);
    }
  }, 120_000);

  it('scans a block for its cap games with the probe\'s own play: 42005..42008 holds 42005 and 42008', () => {
    expect(scanCapSeeds('wadi_tarfan', 42005, 4)).toEqual([42005, 42008]);
  }, 120_000);
});

describe('describeTrace', () => {
  it('prints the fields a reader needs, from a literal trace', () => {
    const t: CampTrace = {
      seedIndex: 7, seed: 1000 + 7919 * 7, by: 'cap', winner: 0, ticks: 30000, wipeTick: 4520, wipedSide: 1,
      arrivals: [{ id: 3, type: 'mbt_lavi', tick: 1176 }], neverArrived: [{ id: 9, type: 'inf_squad', tick: -1 }],
      deaths: [{ tick: 238, id: 28, side: 1, type: 'heli_peten', by: 0, byType: 'mbt_lavi', weapon: 'gun_120', atX: 22, atY: 20 }],
      camp: { maxHp: 1200, minHp: 938, endHp: 938, hitsByType: { inf_squad: 62 }, lastHitTick: 2103 },
      firstContactTick: 161, orderRounds: 19, ticksAfterWipe: 25480,
    };
    const out = describeTrace(t);
    expect(out).toContain('side 1 had no armed unit at tick 4520; the game ran 25480 ticks more');
    expect(out).toContain('mbt_lavi#3@1176');
    expect(out).toContain('238 #28 heli_peten side 1 <- mbt_lavi#0 gun_120 @22,20');
    expect(out).toContain('lowest 938, at the end 938, last hit tick 2103');
  });
});
