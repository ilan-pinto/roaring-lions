// The cap-game tracer (GH-2376). Its fixtures are LITERALS read off the sim on 16 Dec 2026 (re-read under VEHICLE_TO_INFANTRY_GAP 2, GH-1360 S5b; the first reading, on dev's tip, was under gap 1) (seed index 42005,
// wadi_tarfan, the KDF mirror, west passive); they are not recomputed here. GH-2750 (20 Dec 2026: anti-armour weapons rank an unarmed hard hull, the
// D9 each mirror seat fields, at its plain distance) re-read them all: the attacker's D9 now draws the defender's AT fire, so on 42005 and 42006 the
// attacker razes the camp instead of being wiped, and the fixtures below are the first seeds that still show each case (each named where it is used). Each test was seen red under a one-line mutation of
// camp-cap-trace.ts, listed in the commit message. GH-2962 / GH-2990 (23 Dec 2026: a vehicle holds off a standing one, drives round it, and on a full count drives through and clears it)
// re-read them all again: every one of these games has vehicles in it and plays out another way, so each case is shown on the first seed that still has it (named where it is used).
import { describe, expect, it } from 'vitest';
import { describeTrace, scanCapSeeds, traceCampGame, type CampTrace } from './camp-cap-trace';
import { playMode } from './versus-modes';
import { seedOf } from './versus-probe';

describe('traceCampGame', () => {
  // GH-2750: seed 42008 (was 42005, which the attacker now wins by razing the camp at 1600). Of 42000..42199 with the west passive it is the
  // first cap game (17 in all: 42008, 42022, 42051, ...).
  // GH-2962 / GH-2990: seed 42041 (was 42008, which the attacker now wins by razing the camp at 1160). Of 42000..42199 with the west passive it is the first cap game
  // (16 in all: 42041, 42042, 42050, 42051, ...).
  it('reads the cap game of seed 42041: the attacker has no armed unit at tick 4180, the camp stands at 922 of 1200, and the game runs on to 30000', () => {
    const t = traceCampGame('wadi_tarfan', 42041);
    expect(t.by).toBe('cap');
    expect(t.winner).toBe(0);
    expect(t.ticks).toBe(30000);
    expect(t.wipeTick).toBe(4180);
    expect(t.wipedSide).toBe(1);
    expect(t.ticksAfterWipe).toBe(25820);
    expect(t.firstContactTick).toBe(161);
    expect(t.camp.maxHp).toBe(1200);
    expect(Math.round(t.camp.minHp)).toBe(922);
    expect(Math.round(t.camp.endHp)).toBe(922);
    expect(t.camp.lastHitTick).toBe(2945);
    expect(t.camp.hitsByType).toEqual({ heli_peten: 1, inf_squad: 159, mbt_lavi: 2 });
    expect(t.orderRounds).toBe(11);
    // The whole arrival list, so a casualty on the ground (`wounded_kdf`, which the real list has none of) cannot slip in.
    expect(t.arrivals.map((a) => `${a.type}#${a.id}@${a.tick}`)).toEqual([
      'recon_drone#26@245', 'apc_eitan#19@379', 'jeep_shoded#25@385', 'ifv_namer#17@540', 'ifv_namer#18@585',
      'dozer_d9#27@950', 'at_team#29@994', 'mbt_lavi#16@1411', 'mbt_lavi#15@1443',
    ]);
    expect(t.neverArrived.map((a) => a.id)).toEqual([20, 21, 22, 23, 24, 28]);
    expect(t.deaths[0]).toEqual({ tick: 196, id: 28, side: 1, type: 'heli_peten', by: 0, byType: 'mbt_lavi', weapon: 'gun_120', atX: 22, atY: 20 });
  }, 120_000);

  // GH-2750: the same game, longer (was 1140). GH-2962 / GH-2990: the same seed, shorter (was 2060).
  it('reads a game the goal decided: seed 42000 razes the camp at tick 1600 and no side was wiped', () => {
    const t = traceCampGame('wadi_tarfan', 42000);
    expect(t.by).toBe('objective');
    expect(t.winner).toBe(1);
    expect(t.ticks).toBe(1600);
    expect(t.wipeTick).toBeNull();
    expect(t.wipedSide).toBeNull();
    expect(t.ticksAfterWipe).toBeNull();
    expect(t.camp.endHp).toBe(0);
  }, 120_000);

  // GH-1360 S5b: the old fixture here, seed 42059 (the PASSIVE west wiped at tick 2780, the east razing the camp at 3380), no longer
  // exists. With the vehicle-to-infantry gap at 2 no seed of 42000..42199 on wadi_tarfan, wadi_tarfan_l or milh_flats wipes the
  // passive end (side 0) before the camp falls, read with the tracer on 16 Dec 2026; so the side mapping is pinned from both ends
  // instead: seed 42005 wipes the ATTACKER when it is side 1 (above), seed 42006 wipes the attacker when it is side 0 (passive end 1).
  // GH-2750: seed 42078 (was 42006, which the attacker now wins by razing the camp at 3140). Of 42000..42199 with the passive end 1 the cap
  // games are 42057, 42070 (no wipe), 42078, 42101, 42121, 42123, 42127, 42150 and 42165; 42078 is the first that wipes, as 42006 did, past tick 5000.
  // GH-2962 / GH-2990: seed 42012 (was 42078, which the attacker now wins by razing the camp at 1160). Of 42000..42199 with the passive end 1 the cap games are 42012, 42021,
  // 42025, 42033, 42046, 42052, 42060, 42087, 42119, 42127, 42164 and 42182; 42012 is the first, and it wipes the attacker.
  it('reads the wiped side from the attacker whichever end it is: seed 42012 with the passive end 1 wipes side 0 at tick 2480', () => {
    const t = traceCampGame('wadi_tarfan', 42012, { passive: 1 });
    expect(t.by).toBe('cap');
    expect(t.winner).toBe(1);
    expect(t.ticks).toBe(30000);
    expect(t.wipeTick).toBe(2480);
    expect(t.wipedSide).toBe(0);
    expect(t.ticksAfterWipe).toBe(27520);
    expect(t.orderRounds).toBe(8);
    expect(Math.round(t.camp.endHp)).toBe(930);
  }, 120_000);

  // GH-2750: Milh Flats seed 42355 with the passive end 1 (was wadi_tarfan 42014, which now razes the camp at 4440 with no wipe). No seed of
  // 42000..43399 on wadi_tarfan, with either end passive, decides the goal on the wipe tick any more; of 42000..42399 on wadi_tarfan_l and
  // milh_flats (both ends passive) this is the only one. Here the attacker is side 0, so it also pins the wiped side from that end.
  // GH-2962 / GH-2990: Milh Flats seed 42318 with the passive end 0 (was 42355 with the passive end 1, which now razes the camp at 3220 with no wipe). Of 42000..42199 on
  // wadi_tarfan and 42000..42399 on wadi_tarfan_l and milh_flats (both ends passive, 2,000 games) it is the only game decided on its wipe tick, and the side that ran out is the
  // PASSIVE one: side 0, the defender, loses its last armed unit on the tick its camp falls. That is the case the note above says no seed showed after GH-1360 S5b, so this test
  // now pins the wiped side from the passive end as well as `ticksAfterWipe` 0.
  it('reads a game the goal decided on the very tick a side ran out of armed units: milh_flats seed 42318 (passive end 0) razes the camp at 2820, wipe tick 2820, the passive side wiped', () => {
    const t = traceCampGame('milh_flats', 42318, { passive: 0 });
    expect(t.by).toBe('objective');
    expect(t.winner).toBe(1);
    expect(t.ticks).toBe(2820);
    expect(t.wipeTick).toBe(2820);
    expect(t.wipedSide).toBe(0);
    expect(t.ticksAfterWipe).toBe(0);
    expect(t.orderRounds).toBe(8);
    expect(t.camp.endHp).toBe(0);
  }, 120_000);

  it('plays the probe\'s own game: the finish, winner, ticks and wipe tick are the ones playMode reads for the same seeds', () => {
    for (const k of [42000, 42005, 42014]) {
      const g = playMode('wadi_tarfan', 'camp', seedOf(k), { passive: 0 });
      const t = traceCampGame('wadi_tarfan', k);
      expect([t.by, t.winner, t.ticks, t.wipeTick ?? undefined]).toEqual([g.by, g.winner, g.ticks, g.wipeTick]);
    }
  }, 120_000);

  // GH-2750: 42005..42022 (was 42005..42008, which now holds 42008 alone), so the scan still returns two.
  // GH-2962 / GH-2990: 42040..42042 (42005..42022 now holds none), so the scan still returns two, after one seed that is not a cap game.
  it('scans a block for its cap games with the probe\'s own play: 42040..42042 holds 42041 and 42042', () => {
    expect(scanCapSeeds('wadi_tarfan', 42040, 3)).toEqual([42041, 42042]);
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
