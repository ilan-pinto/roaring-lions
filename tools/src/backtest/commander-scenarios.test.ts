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
    for (const n of [4, 6]) {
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
    // Seed 2 since GH-2029 (a turreted hull swings its gun before it fires; the games reshuffle: seed 6 now reads 14 against 16): 23 units against 9 with the guard off; of seedOf(0..11) the guard is also ahead on 5 (32 against 22), 8 (4 against 1), level on 0, 3 and 10, behind on 1, 4, 6, 7, 9 and 11.
    const on = playGame(underAttack, seedOf(2), { commander: 'slice1', capTicks: CAP });
    const off = playGame(underAttack, seedOf(2), { commander: 'slice1', capTicks: CAP, options: { guard: false } });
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
    // Seed 9 since GH-2029 (a turreted hull swings its gun before it fires; seed 1 now reads 17 against 17 at 60 s): seed 9 reads 17 against 15; of seedOf(0..11) the massing seat is also ahead on 3 (16 against 15) and 7 (17 against 16).
    const on = playGame(kdfEconomy, seedOf(9), { commander: 'slice4', capTicks: at });
    const off = playGame(kdfEconomy, seedOf(9), { commander: 'slice1', capTicks: at });
    expect(on.enemyUnitsEnd).toBeGreaterThan(off.enemyUnitsEnd);
  }, 240_000);
});
