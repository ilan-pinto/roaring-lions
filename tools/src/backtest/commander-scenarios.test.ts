// GH-1391 slice 1: each commander behaviour has a scripted scenario, a real room played to a fixed tick on a fixed seed, in which REMOVING the behaviour
// changes the result. The cells are the probe's (`commander-probe.ts`); every number below was read off the run and every comparison seen red with the
// behaviour's switch the other way (the commit lists the mutations). Deterministic: same seed, same game.
import { describe, expect, it } from 'vitest';
import { playGame, seedOf, type Cell } from './commander-probe';

const CAP = 9000; // 7.5 sim-minutes: long enough for production to matter, short enough for a test
const sarimEconomy: Cell = { map: 'tel_marum', matchup: 'sarim', winMode: null, commanderSeat: 0, baseline: 'passive' };
const kdfEconomy: Cell = { map: 'tel_marum', matchup: 'kdf', winMode: null, commanderSeat: 0, baseline: 'passive' };
const underAttack: Cell = { map: 'wadi_tarfan', matchup: 'sarim', winMode: null, commanderSeat: 0, baseline: 'rush' };

describe('production: the seat queues units from its camp\'s line', () => {
  it('with it, a Sarim commander in an economy room issues build orders and stands with more units than without it', () => {
    const on = playGame(sarimEconomy, seedOf(0), { commander: 'slice1', capTicks: CAP });
    const off = playGame(sarimEconomy, seedOf(0), { commander: 'slice1', capTicks: CAP, options: { produce: false } });
    expect(off.buildOrders).toBe(0);
    expect(on.buildOrders).toBeGreaterThanOrEqual(8);
    expect(on.ownUnitsEnd).toBeGreaterThan(off.ownUnitsEnd + 8);
  }, 120_000);

  it('the shipped seat (no commander) never builds, in the same room', () => {
    const rush = playGame(sarimEconomy, seedOf(0), { commander: 'rush', capTicks: CAP });
    expect(rush.buildOrders).toBe(0);
  }, 120_000);
});

describe('zones: the seat takes and holds income zones', () => {
  it('with it, the seat holds zones for far more of the game than without it (zone-board samples held, every 5 s)', () => {
    // Seed 1 since GH-1963 (tracked hulls pivot at 35 to 40 deg/s): on seed 0 the switch reads 221 against 112 now (under 2x); on seeds 1 to 7 it reads 311 against 47 (1), 296/55, 238/73, 243/68, 105/0, 200/40, 308/55.
    const on = playGame(kdfEconomy, seedOf(1), { commander: 'slice1', capTicks: CAP });
    const off = playGame(kdfEconomy, seedOf(1), { commander: 'slice1', capTicks: CAP, options: { zones: false } });
    expect(on.zoneSamplesHeld).toBeGreaterThan(off.zoneSamplesHeld * 2);
  }, 120_000);
});

describe('zones: taking, apart from holding', () => {
  it('with the idle units sent to take them, the seat holds zones for more of the game than if they only held what they happened to stand in', () => {
    const on = playGame(kdfEconomy, seedOf(0), { commander: 'slice1', capTicks: CAP });
    const off = playGame(kdfEconomy, seedOf(0), { commander: 'slice1', capTicks: CAP, options: { takeZones: false } });
    expect(on.zoneSamplesHeld).toBeGreaterThan(off.zoneSamplesHeld);
  }, 120_000);
});

describe('defend: a threat at the camp is met at the camp', () => {
  it('with it, the commander stands with more units against a rushing opponent, on two seeds, than without it', () => {
    // Seeds 1 and 3 since the review of PR 1893 (the room is spawned with its reserved ground and the two ends are exact twins; was seeds 3 and 7 under the first cut of GH-1360 S4,
    // and 0 and 1 before it): of seedOf(0..7) the defend switch wins on 1 (3 against 1 units), 3 (20 against 1) and 5 (13 against 10), ties on 0, 2, 4 and 7, and loses on 6.
    // Seeds 4 and 6 since GH-1963 (tracked hulls pivot at 35 to 40 deg/s; the games reshuffle): of seedOf(0..7) the defend switch now wins on 4 (12 against 4), 6 (12 against 3) and 7 (38 against 37), ties on 0 and 2, and loses on 1, 3 and 5.
    // Seeds 4 and 14 since GH-1807 (the plain group order's origin is the tile that holds the members' mean): only the games of seeds 1, 6 and 8 of seedOf(0..15) moved (the other 13 are
    // byte for byte what dev plays, the commander seat's 16 games on the other end of the map are all unchanged), so seed 6 (12 against 3 on dev) now ends 0 against 3. Of seedOf(0..15) the defend
    // switch wins on 4 (12 against 4), 7 (38 against 37) and 14 (37 against 35), ties on 0, 2, 10, 12, 13 and 15, and loses on 1, 3, 5, 6, 8, 9 and 11. On dev it won on 4, 6, 7, 8 and 14 and lost on 1, 3, 5, 9 and 11.
    // Seeds 4 and 8 since GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2: the rush opponent's opening group dresses one row deeper and the fights re-toss; seed 14 now ties, 35 against 35): of
    // seedOf(0..19) the defend switch wins on 4 (17 against 8), 6 (1 against 0), 8 (16 against 0), 11 (4 against 2) and 18 (4 against 2), ties on 0, 2, 5, 7, 10, 13, 14 and 15, and loses on 1, 3, 9, 12, 16, 17 and 19.
    // Seeds 1 and 7 since GH-2962 / GH-2990 (a vehicle holds off a standing one, drives round it, and on a full count drives through and clears it; every game with vehicles re-tosses):
    // seed 4 now ties (31 against 31) and seed 8 loses (1 against 13). Of seedOf(0..19) the defend switch wins on 0 (23 against 20), 1 (6 against 5), 2 (7 against 3), 3 (12 against 11),
    // 7 (16 against 6), 9 (8 against 4), 12 (28 against 7) and 15 (23 against 19), ties on 4, 5, 10, 11, 13, 14, 16, 17 and 18, and loses on 6, 8 and 19. Those are read with Sarim's own
    // starting table for this map (GH-2990, a commit that can be left out); with the generic table the switch wins on 1 (2 against 0), 5, 7 (29 against 20), 8, 13 and 18. Seeds 1 and
    // 7 win under both, so the pick holds either way.
    // Seeds 0 and 1 since GH-3293 (teams on foot have bodies, so every room re-tosses): seed 7 now ties (29 against 29). Of seedOf(0..19) the defend switch wins on 0 (26 against 12), 1 (21 against 20),
    // 3, 4, 8 (18 against 13), 10 (26 against 16) and 17 (6 against 1), ties on 2, 6, 7, 12, 13 and 15, and loses on 5, 9, 11, 14, 16, 18 and 19.
    // Like the earlier picks, these are seeds where it wins and not a rate: the scan is GH-1921.
    for (const n of [0, 1]) {
      const on = playGame(underAttack, seedOf(n), { commander: 'slice1', capTicks: CAP });
      const off = playGame(underAttack, seedOf(n), { commander: 'slice1', capTicks: CAP, options: { defend: false } });
      expect(on.ownUnitsEnd, `seed ${n}`).toBeGreaterThan(off.ownUnitsEnd);
    }
  }, 240_000);
});

describe('the guard: what was built stays to defend', () => {
  it('with it, the commander stands with more units against a rushing opponent than with the built units marched out at once', () => {
    // Seed 3 since GH-1360 S4 (20 units against 4 with the guard off after the review of PR 1893; was 22 against 10; on seedOf(0..7) the guard is also ahead on 1, level on 0, 2 and 4, and behind on 5, 6 and 7). Was seed 0.
    // Seed 6 since GH-1963 (12 units against 5 with the guard off; on seedOf(0..7) the guard is also ahead on 4 (12 against 6) and 7 (38 against 37), level on 2, behind on 0, 1, 3 and 5).
    // Seed 4 since GH-1807 (12 units against 6 with the guard off): seed 6 (12 against 5 on dev) now ends 0 against 1, the only change to the guard's pair. Of seedOf(0..15) the guard is ahead on 1, 4, 7, 9, 11
    // and 14, level on 10, 13 and 15, and behind on 0, 2, 3, 5, 6, 8 and 12.
    // Seed 8 since GH-2750 (anti-armour weapons rank KDF's unarmed D9 at its plain distance; 12 units against 9 with the guard off): seed 4 now ends 19 against 30. Of seedOf(0..15)
    // the guard is ahead on 8, 9 (9 against 5) and 11 (4 against 1), level on 2, 6, 7, 10, 13, 14 and 15, and behind on 0, 1, 3, 4, 5 and 12 (it was ahead on six). Fewer seeds show
    // the guard's gain: a real drop on this one cell and sixteen seeds, so a read to watch, not a measured rate.
    // Seed 19 since GH-2962 / GH-2990 (9 units against 5 with the guard off): seed 8 now ends 1 against 0 with Sarim's own starting table for this map (GH-2990, a commit that can be
    // left out) and 17 against 22 with the generic one. Of seedOf(0..19), with the map's own table, the guard is ahead on 1 (6 against 1), 2, 3, 8, 9, 10, 12 and 19, level on 6 and 11, and
    // behind on 0, 4, 5, 7 and 13 to 18; with the generic table it is ahead on 2, 4, 14, 15, 16 and 19 (7 against 0). Seeds 2 and 19 are ahead under both, so the pick holds either way.
    // GH-3293 (teams on foot have bodies): seed 19 still shows it (4 against 2). Of seedOf(0..19) the guard is ahead on 0, 1 (21 against 8), 2, 6 (15 against 1), 8 (18 against 9), 9, 14, 16, 17 and 19,
    // level on 13, and behind on 3, 4, 5, 7, 10, 11, 12, 15 and 18.
    const on = playGame(underAttack, seedOf(19), { commander: 'slice1', capTicks: CAP });
    const off = playGame(underAttack, seedOf(19), { commander: 'slice1', capTicks: CAP, options: { guard: false } });
    expect(on.ownUnitsEnd).toBeGreaterThan(off.ownUnitsEnd);
  }, 120_000);
});

describe('what the commander does not change', () => {
  it('in a mirror room (no economy, no zones) it plays the shipped script move for move: the same game, to the tick and the outcome', () => {
    const cell: Cell = { map: 'tel_marum', matchup: 'mirror', winMode: null, commanderSeat: 0, baseline: 'rush' };
    const a = playGame(cell, seedOf(0), { commander: 'rush' });
    const b = playGame(cell, seedOf(0), { commander: 'slice1' });
    expect([b.ticks, b.winner, b.by, b.commanderOrders]).toEqual([a.ticks, a.winner, a.by, a.commanderOrders]);
  }, 120_000);
});

// ---- slice 2 (GH-1391): the scout and the counter are opt-in; each changes a real game when switched on -------------------------------

const mirrorRush: Cell = { map: 'beit_sahwan_outskirts', matchup: 'mirror', winMode: null, commanderSeat: 0, baseline: 'rush' };

describe('slice 2: the scout', () => {
  it('with it on the commander sends a unit ahead with a move order (one), and with it off it sends none, on two seeds', () => {
    for (const n of [0, 1]) {
      const on = playGame(mirrorRush, seedOf(n), { commander: 'slice2', options: { counter: false } });
      const off = playGame(mirrorRush, seedOf(n), { commander: 'slice1' });
      expect(off.moveOrders, `seed ${n}`).toBe(0);
      expect(on.moveOrders, `seed ${n}`).toBeGreaterThanOrEqual(1);
    }
  }, 240_000);
});

describe('slice 2: the counter', () => {
  it('against a rushing KDF force a Sarim commander builds more infantry with it than without it', () => {
    // Wadi Tarfan since GH-2023 (Sarim's tel_marum Kornet teams stand in two lines of seven): on Tel Marum the counter is now LEVEL on every one of seedOf(0..11) (1 against 1 or 2 against 2), so that cell no longer shows what the switch does. On Wadi Tarfan, which the change did not touch, it is ahead on 11 of seedOf(0..11) (seed 2: 5 against 2) and level on seed 9.
    const cell: Cell = { map: 'wadi_tarfan', matchup: 'sarim', winMode: null, commanderSeat: 0, baseline: 'rush' };
    // Seed 2 since GH-1963 (tracked hulls pivot at 35 to 40 deg/s; 5 against 1 on Tel Marum): seed 0 read 1 against 1 then; of seedOf(0..7) the counter was ahead on 2, 3 (3 against 2) and 7 (4 against 2) and level on the rest.
    const on = playGame(cell, seedOf(2), { commander: 'slice2', capTicks: CAP, options: { scout: false } });
    const off = playGame(cell, seedOf(2), { commander: 'slice1', capTicks: CAP });
    expect(on.builtKinds.inf).toBeGreaterThan(off.builtKinds.inf);
  }, 240_000);
});

describe('slice 3: retreat', () => {
  it('with it on, a commander that is losing sends units home with move orders in a real room; with it off it sends none, on two seeds', () => {
    for (const n of [0, 1]) {
      const on = playGame(underAttack, seedOf(n), { commander: 'slice3', capTicks: CAP });
      const off = playGame(underAttack, seedOf(n), { commander: 'slice1', capTicks: CAP });
      expect(off.moveOrders, `seed ${n}`).toBe(0);
      expect(on.moveOrders, `seed ${n}`).toBeGreaterThanOrEqual(1);
    }
  }, 240_000);
});

describe('slice 4: mass, then commit', () => {
  it('in an economy room against a passive foe the massing seat leaves the enemy untouched for the first minute, where the slice 1 seat is already killing it', () => {
    const at = 1200; // 60 s
    // Seed 1 since GH-1900: Sarim's tel_marum table is its own now (spread down the lane), and on seed 0 both seats read 21 at 60 s; seed 1 reads 22 against 19, and at 90 s 19 against 15.
    const on = playGame(kdfEconomy, seedOf(1), { commander: 'slice4', capTicks: at });
    const off = playGame(kdfEconomy, seedOf(1), { commander: 'slice1', capTicks: at });
    expect(on.enemyUnitsEnd).toBeGreaterThan(off.enemyUnitsEnd);
  }, 240_000);
});

// GH-3296: the flag task, in the rooms the lobby plays the flag in (set-up rooms: 180 s behind the line, a 45 s hold, ground units only). The
// commander has no level here, so it plays the flag as Hard does: an armoured guard and a raider that goes round.
// Every tick below was read off the run; each comparison was seen red with the part's switch the other way.
// Re-read on GH-3296 joined with dev (GH-3399, dev 6f887fff4). A seed changed only where the old one no longer showed its scenario; of seeds 0 to 23 on
// rujm_sawda and wadi_tarfan the new ones do. Read once more on GH-3293 (teams on foot have bodies, so the fights re-toss), by the same rule, on seeds 0 to 23. A raided room that ends by annihilation before the old tick shows nothing about a guard or a late raider.
const flagRoom = (map: string): Cell => ({ map, matchup: 'mirror', winMode: 'flag', commanderSeat: 1, baseline: 'rush' });

describe('the flag: the raider goes round the fight and takes a flag nobody stands on', () => {
  const games: [string, number, number][] = [['rujm_sawda', 1, 5020], ['rujm_sawda', 2, 5020], ['rujm_sawda', 3, 5020], ['wadi_tarfan', 2, 5120], ['wadi_tarfan', 4, 7520], ['wadi_tarfan', 3, 5120]];

  it('against a force that marches out and leaves its flag, the seat wins by the flag; with the task off, no raider, or a raider sent straight, the same game is decided by the fight', () => {
    for (const [map, n, tick] of games) {
      const on = playGame(flagRoom(map), seedOf(n), { commander: 'slice1' });
      expect([on.winner, on.by, on.ticks], `${map} seed ${n}`).toEqual(['commander', 'objective/flag', tick]);
      const off = playGame(flagRoom(map), seedOf(n), { commander: 'slice1', options: { flag: false } });
      expect(off.by, `${map} seed ${n}, the task off`).toBe('annihilation');
      expect(off.moveOrders, `${map} seed ${n}, the task off`).toBe(0);
      const none = playGame(flagRoom(map), seedOf(n), { commander: 'slice1', options: { flagRaid: 'none' } });
      expect(none.by, `${map} seed ${n}, no raider`).toBe('annihilation');
      const straight = playGame(flagRoom(map), seedOf(n), { commander: 'slice1', options: { flagRaid: 'straight' } });
      expect(straight.by, `${map} seed ${n}, a raider sent straight`).toBe('annihilation');
    }
  }, 400_000);
});

describe('the flag: a guard and an answer keep a raider\'s count from running', () => {
  // The other seat is the commander with the flag task: it sends a raider round the fight, as above.
  // [map, seed, the tick the flag falls with neither a guard nor an answer (the task off)].
  const games: [string, number, number][] = [['rujm_sawda', 0, 5020], ['rujm_sawda', 1, 5020], ['rujm_sawda', 4, 5020], ['wadi_tarfan', 1, 5120]];

  it('a seat that does not play the flag loses it to that raider; with its armoured guard the room is decided by the fight, well after', () => {
    for (const [map, n, bare] of games) {
      const off = playGame(flagRoom(map), seedOf(n), { commander: 'slice1', options: { flag: false }, opponent: {} });
      expect([off.winner, off.by, off.ticks], `${map} seed ${n}, the task off`).toEqual(['baseline', 'objective/flag', bare]);
      const on = playGame(flagRoom(map), seedOf(n), { commander: 'slice1', opponent: {} });
      expect(on.by, `${map} seed ${n}`).toBe('annihilation');
      expect(on.ticks, `${map} seed ${n}`).toBeGreaterThan(bare + 400);
    }
  }, 400_000);

  it('with no guard, the two called back from the field reach the ground in time in some rooms and not in others', () => {
    // [map, seed, winner, by, tick]. The first three: the answer alone kept the flag (in the third the seat lost the fight, not the flag). The last two: it fell before the two arrived.
    const read: [string, number, string, string, number][] = [
      ['wadi_tarfan', 4, 'commander', 'annihilation', 6880], ['wadi_tarfan', 1, 'commander', 'annihilation', 5520], ['rujm_sawda', 3, 'baseline', 'annihilation', 6340],
      ['rujm_sawda', 1, 'baseline', 'objective/flag', 5020], ['rujm_sawda', 7, 'baseline', 'objective/flag', 5020],
    ];
    for (const [map, n, winner, by, tick] of read) {
      const r = playGame(flagRoom(map), seedOf(n), { commander: 'slice1', options: { flagGuard: 'none' }, opponent: {} });
      expect([r.winner, r.by, r.ticks], `${map} seed ${n}, no guard`).toEqual([winner, by, tick]);
    }
  }, 400_000);

  it('the cheapest unit on guard (a mortar team) is shot off the flag in one room where the armoured one is not', () => {
    const soft = playGame(flagRoom('rujm_sawda'), seedOf(11), { commander: 'slice1', options: { flagGuard: 'cheapest' }, opponent: {} });
    expect([soft.winner, soft.by, soft.ticks]).toEqual(['baseline', 'objective/flag', 5080]);
    const hard = playGame(flagRoom('rujm_sawda'), seedOf(11), { commander: 'slice1', opponent: {} });
    expect([hard.by, hard.ticks]).toEqual(['annihilation', 6760]);
  }, 240_000);
});

describe('the flag: a raider that leaves later takes the flag later', () => {
  // Medium's options, as literals: with the rest of its table, a raider round the fight from 255 s on the room clock and the cheapest unit on guard.
  // The other end is `rush`. [map, seed, the tick the flag falls to the late raider, the tick it falls to one that leaves at once].
  const late = { scout: true, retreat: false, target: 'contacts', group: true, groupSlack: 1.15, retreatRatio: 1, flagRaid: 'round', flagRaidFromSeconds: 255, flagGuard: 'cheapest' } as const;
  const games: [string, number, number, number][] = [['rujm_sawda', 2, 7360, 5260], ['rujm_sawda', 5, 7360, 5260], ['wadi_tarfan', 1, 6680, 4980], ['wadi_tarfan', 3, 6680, 4980]];

  it('the same room is won by the flag both ways, 1,700 to 2,100 ticks apart', () => {
    for (const [map, n, lateTick, atOnceTick] of games) {
      const a = playGame(flagRoom(map), seedOf(n), { commander: 'slice1', options: late });
      expect([a.winner, a.by, a.ticks], `${map} seed ${n}, from 255 s`).toEqual(['commander', 'objective/flag', lateTick]);
      const b = playGame(flagRoom(map), seedOf(n), { commander: 'slice1', options: { ...late, flagRaidFromSeconds: 0 } });
      expect([b.winner, b.by, b.ticks], `${map} seed ${n}, at once`).toEqual(['commander', 'objective/flag', atOnceTick]);
    }
  }, 400_000);
});
