// The cap-game tracer (GH-2376). Its fixtures are LITERALS read off the sim on the tip of dev on 16 Dec 2026 (seed index 42005,
// wadi_tarfan, the KDF mirror, west passive); they are not recomputed here. Each test was seen red under a one-line mutation of
// camp-cap-trace.ts, listed in the commit message.
import { describe, expect, it } from 'vitest';
import { describeTrace, scanCapSeeds, traceCampGame, type CampTrace } from './camp-cap-trace';
import { playMode } from './versus-modes';
import { seedOf } from './versus-probe';

describe('traceCampGame', () => {
  it('reads the cap game of seed 42005: the attacker has no armed unit at tick 4520, the camp stands at 938 of 1200, and the game runs on to 30000', () => {
    const t = traceCampGame('wadi_tarfan', 42005);
    expect(t.by).toBe('cap');
    expect(t.winner).toBe(0);
    expect(t.ticks).toBe(30000);
    expect(t.wipeTick).toBe(4520);
    expect(t.wipedSide).toBe(1);
    expect(t.ticksAfterWipe).toBe(25480);
    expect(t.firstContactTick).toBe(161);
    expect(t.camp.maxHp).toBe(1200);
    expect(Math.round(t.camp.minHp)).toBe(938);
    expect(Math.round(t.camp.endHp)).toBe(938);
    expect(t.camp.lastHitTick).toBe(2103);
    expect(t.camp.hitsByType).toEqual({ heli_peten: 1, jeep_shoded: 1, inf_squad: 62 });
    expect(t.orderRounds).toBe(19);
    // The whole arrival list, so a casualty on the ground (`wounded_kdf`, which the real list has none of) cannot slip in.
    expect(t.arrivals.map((a) => `${a.type}#${a.id}@${a.tick}`)).toEqual([
      'recon_drone#26@245', 'jeep_shoded#25@380', 'inf_squad#22@779', 'ifv_namer#17@794', 'dozer_d9#27@980', 'at_team#29@1090',
      'mbt_lavi#15@1176', 'mbt_lavi#16@1196', 'ifv_namer#18@1202', 'at_team#23@1721', 'mortar_team#24@3977',
    ]);
    expect(t.neverArrived.map((a) => a.id)).toEqual([19, 20, 21, 28]);
    expect(t.deaths[0]).toEqual({ tick: 238, id: 28, side: 1, type: 'heli_peten', by: 0, byType: 'mbt_lavi', weapon: 'gun_120', atX: 22, atY: 20 });
  }, 120_000);

  it('reads a game the goal decided: seed 42000 razes the camp at tick 2880 and no side was wiped', () => {
    const t = traceCampGame('wadi_tarfan', 42000);
    expect(t.by).toBe('objective');
    expect(t.winner).toBe(1);
    expect(t.ticks).toBe(2880);
    expect(t.wipeTick).toBeNull();
    expect(t.wipedSide).toBeNull();
    expect(t.ticksAfterWipe).toBeNull();
    expect(t.camp.endHp).toBe(0);
  }, 120_000);

  it('reads a PASSIVE-side wipe: seed 42059 wipes the west at tick 2780 and the east razes the camp at 3380', () => {
    const t = traceCampGame('wadi_tarfan', 42059);
    expect(t.by).toBe('objective');
    expect(t.winner).toBe(1);
    expect(t.ticks).toBe(3380);
    expect(t.wipeTick).toBe(2780);
    expect(t.wipedSide).toBe(0);
    expect(t.ticksAfterWipe).toBe(600);
    expect(t.orderRounds).toBe(9);
    expect(t.camp.endHp).toBe(0);
  }, 120_000);

  it('plays the probe\'s own game: the finish, winner, ticks and wipe tick are the ones playMode reads for the same seeds', () => {
    for (const k of [42000, 42005, 42059]) {
      const g = playMode('wadi_tarfan', 'camp', seedOf(k), { passive: 0 });
      const t = traceCampGame('wadi_tarfan', k);
      expect([t.by, t.winner, t.ticks, t.wipeTick ?? undefined]).toEqual([g.by, g.winner, g.ticks, g.wipeTick]);
    }
  }, 120_000);

  it('scans a block for its cap games with the probe\'s own play: 42004..42006 holds 42005 and 42006', () => {
    expect(scanCapSeeds('wadi_tarfan', 42004, 3)).toEqual([42005, 42006]);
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
