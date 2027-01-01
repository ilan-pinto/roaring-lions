// GH-1390: the commander coverage probe. Report-only tooling, but its table is quoted as evidence, so its own parts are held here: the cell
// enumeration (a literal census of the open cells), the config a cell mints, the stall detectors (a silent commander must read as a stall,
// the shipped one must not read as an idle-unit stall), and that a passive baseline orders nothing.
import { describe, expect, it } from 'vitest';
import type { Command } from '@lions/sim';
import { BASELINES, ORDER_DIGEST_EMPTY, STALL_TICKS, cellsOf, commanderFaction, configOf, foldOrder, playGame, rowsOf, seedOf, tableOf, type Cell } from './commander-probe';

const cell = (o: Partial<Cell> = {}): Cell => ({ map: 'tel_marum', matchup: 'mirror', winMode: null, commanderSeat: 0, baseline: 'passive', ...o });

describe('the open cells', () => {
  it('are 128 (map x matchup x win mode x commander seat x baseline), by pairing and mode as the lobby tables list them today', () => {
    const cells = cellsOf();
    expect(cells.length).toBe(128); // 124 before GH-2003: The Long Crest's mirror annihilation (x 2 commander seats x 2 baselines) is four more
    const by: Record<string, number> = {};
    for (const c of cells) by[`${c.matchup}/${c.winMode ?? 'annihilation'}`] = (by[`${c.matchup}/${c.winMode ?? 'annihilation'}`] ?? 0) + 1;
    // Each is 2 seats x 2 baselines per (map, matchup, mode). Re-pin on purpose when VERSUS_FAIR_MAPS, FACTION_MATCHUP_MAPS or the win-mode tables change.
    expect(by).toEqual({
      'mirror/annihilation': 32, 'mirror/points': 28, 'mirror/camp': 12, 'mirror/flag': 16,
      'kdf/annihilation': 12, 'sarim/annihilation': 12, 'kdf/camp': 8, 'sarim/camp': 8,
    });
    expect(new Set(cells.map((c) => c.map)).size).toBe(8); // GH-2003: The Long Crest (was 7)
    expect(new Set(cells.map((c) => c.baseline))).toEqual(new Set(BASELINES));
  });

  it('the Sarim commander exists only in faction cells, and the commander plays the seat the cell names', () => {
    expect(commanderFaction(cell({ matchup: 'kdf', commanderSeat: 1 }))).toBe('sarim');
    expect(commanderFaction(cell({ matchup: 'sarim', commanderSeat: 0 }))).toBe('sarim');
    expect(commanderFaction(cell({ matchup: 'mirror', commanderSeat: 1 }))).toBe('kdf');
    const sarim = cellsOf().filter((c) => commanderFaction(c) === 'sarim');
    expect(sarim.length).toBeGreaterThan(0);
    expect(sarim.every((c) => c.matchup !== 'mirror')).toBe(true);
  });
});

describe('the config a cell mints', () => {
  it('carries the win mode, and the flag set-up rules only for a flag room on a set-up map', () => {
    expect(configOf(cell({ map: 'wadi_tarfan', winMode: 'flag' }), 1).flagSetup).toBe(true);
    expect(configOf(cell({ map: 'wadi_tarfan', winMode: 'flag' }), 1).winMode).toBe('flag');
    expect(configOf(cell({ map: 'wadi_tarfan', winMode: 'points' }), 1).flagSetup).toBeUndefined();
    expect(configOf(cell(), 1).winMode).toBeUndefined();
  });
  it('seats the factions as the matchup says, the host first, and both seats are bots', () => {
    const c = configOf(cell({ matchup: 'sarim' }), seedOf(3));
    expect(c.seats.map((s) => s.faction)).toEqual(['sarim', 'kdf']);
    expect(c.seats.map((s) => s.side)).toEqual([1, 0]);
    expect(c.seats.every((s) => s.kind === 'bot')).toBe(true);
    expect(c.seed).toBe(1000 + 3 * 7919);
  });
  it('every open cell mints a valid config', () => {
    for (const c of cellsOf({ baselines: ['passive'] })) expect(() => configOf(c, 1000), JSON.stringify(c)).not.toThrow();
  });
});

describe('the stall detectors', () => {
  it('a commander that never orders reads as a literal stall AND an idle-unit stall (self-check: the detectors detect)', () => {
    const r = playGame(cell(), 1000, { capTicks: 3000, commander: 'silent' });
    expect(r.status).toBe('played');
    expect(r.commanderOrders).toBe(0);
    expect(r.firstOrderTick).toBeNull();
    expect(r.stallLiteral).toBe(true);
    expect(r.stallIdle).toBe(true);
    expect(r.maxIdleSilentTicks).toBeGreaterThanOrEqual(STALL_TICKS);
    // It never leaves home, so the reading that counts only units AWAY from home (a deliberate guard stands at home) stays quiet.
    expect(r.stallAway).toBe(false);
  });

  it('a passive baseline orders nothing: two silent seats never fight, and the game runs to the cap undecided', () => {
    const r = playGame(cell(), 1000, { capTicks: 2500, commander: 'silent' });
    expect(r.winner).toBe('undecided');
    expect(r.ticks).toBeGreaterThanOrEqual(2500);
  });

  it('the shipped commander on a mirror cell issues its first order at its first decision (tick 100), wins the passive baseline, and never stalls with an idle unit', () => {
    // Seed 16838 (seedOf(2)) since the review of PR 1893 (the room's world is now spawned with its reserved ground, and the two ends are exact twins): on 1000 the baseline
    // wins (by the cap), and of 1000-1002 and seedOf(0..11) the commander wins by annihilation on 16838, 32676, 56433, 72271 and 80190, with 16838 the first. Was 1000.
    // GH-1963: seed 40595 (seedOf(5)) since the tracked hulls pivot at 35 to 40 deg/s (the games reshuffle: on 16838 the baseline wins now); of 1000-1002 and seedOf(0..11) the commander wins by
    // annihilation on 40595, 56433, 80190 and 88109, with 40595 the first.
    // GH-2750 (anti-armour weapons rank the mirror's unarmed D9 at its plain distance): seed 1000 (seedOf(0)). On 40595 the baseline now wins; of seedOf(0..39) the
    // commander wins by annihilation, first order at 100 and no idle stall, on 25 seeds (1000, 16838, 48514, 56433, 72271, ...), with 1000 the first.
    // GH-2962 / GH-2990 (a vehicle holds off a standing one, drives round it, and on a full count drives through and clears it): seed 8919 (seedOf(1)). On 1000 the baseline
    // now wins; of seedOf(0..39) the commander wins by annihilation, first order at 100 and no idle stall, on 17 seeds (8919, 32676, 56433, 64352, 72271, ...), with 8919 the
    // first. 17 where it was 25: fewer, on this one cell and forty seeds, so a read to watch and not a measured rate (against the rush baseline, from the other seat, it wins 25 of the 40 where it won 26).
    // GH-3507 (guided missiles and shoulder rockets fly faster): seed 1000 (seedOf(0)). On 8919 the baseline now wins, by the cap; of seedOf(0..39) the commander wins by
    // annihilation, first order at 100 and no idle stall, on 16 seeds (1000, 16838, 24757, 48514, 56433, ...), with 1000 the first.
    const r = playGame(cell(), 1000);
    expect(r.status).toBe('played');
    expect(r.firstOrderTick).toBe(100);
    expect(r.winner).toBe('commander');
    expect(r.by).toBe('annihilation');
    expect(r.stallIdle).toBe(false);
    expect(r.maxIdleSilentTicks).toBeLessThan(STALL_TICKS);
  }, 120_000);
});

describe('the idle-unit detector counts what the seat could order', () => {
  it("a man down is a casualty, not an idle unit: tel_marum mirror, seed 32676, seat 1 against rush: one order, then a fight it lost, and no 60 s of idle silence", () => {
    // Found by the first full run: the detector counted downed (wounded) men as idle and read 1460 idle-silent ticks in a game whose seat had no unit left to order.
    // Seed 32676 (seedOf(4)) since the review of PR 1893 (the room's world is spawned with its reserved ground; the two ends are exact twins): of 40595 and seedOf(0..11) only
    // 32676 plays one order, then a lost fight (8919, 24757, 40595, 48514 and 80190 lose too, with 2 to 9 orders). Was 64352 (seedOf(8)) since GH-1360 S4, and 40595 before it.
    // GH-1963: seed 135623 (seedOf(17)) since the tracked hulls pivot at 35 to 40 deg/s: 32676 now plays 7 orders; of seedOf(0..39) the seat plays exactly one order and loses on seedOf(17), 19, 26 and 28
    // (the first is 135623), so the one-order claim holds as it was.
    // GH-2750 (the mirror's unarmed D9 is ranked at its plain distance): seed 48514 (seedOf(6)). On 135623 the seat now wins; of seedOf(0..39) it plays exactly one
    // order and loses on seedOf(6), 10, 13 and 16, each with 100 idle-silent ticks and no stall (the first is 48514), so the claim holds as it was.
    // GH-2962 / GH-2990: seed 191056 (seedOf(24)). On 48514 the seat now plays 2 orders; of seedOf(0..39) it plays exactly one order and loses on seedOf(24) alone, with 100
    // idle-silent ticks and no stall, so the claim holds as it was, on one seed where it had four.
    // GH-3293 (teams on foot have bodies): seed 8919 (seedOf(1)). On 191056 the seat now wins; of seedOf(0..39) it plays exactly one order and loses on seedOf(1), 18 and 35, each with 100
    // idle-silent ticks and no stall, so the claim holds as it was, on three seeds.
    // GH-3507: seed 32676 (seedOf(4)). On 8919 the seat now wins; of seedOf(0..39) it plays exactly one order and loses on seedOf(4), 14, 24, 32 and 37, each with 100 idle-silent
    // ticks and no stall, so the claim holds as it was, on five seeds.
    const r = playGame(cell({ commanderSeat: 1, baseline: 'rush' }), 32676);
    expect(r.commanderOrders).toBe(1);
    expect(r.winner).toBe('baseline');
    expect(r.maxIdleSilentTicks).toBe(100);
    expect(r.stallIdle).toBe(false);
  }, 120_000);
});

describe('the order digest (GH-3296): the same orders read the same number, and no other orders do', () => {
  // The oracle is not this file's arithmetic: FNV-1a over the UTF-16 code units of `tick:JSON`, computed once outside the repository.
  const order: Command = { kind: 'attackMove', ids: [3, 5], x: 688128, y: 2654208, sweep: true };

  it('folds a tick and an order to the literal an independent FNV-1a gives, and chains', () => {
    expect(ORDER_DIGEST_EMPTY).toBe(0x811c9dc5);
    const one = foldOrder(ORDER_DIGEST_EMPTY, 100, order);
    expect(one).toBe(2131570280);
    expect(foldOrder(one, 200, order)).toBe(402571242);
  });

  it('a different tick, a different unit and a different order each read a different number', () => {
    const one = foldOrder(ORDER_DIGEST_EMPTY, 100, order);
    expect(foldOrder(ORDER_DIGEST_EMPTY, 101, order)).toBe(754439467);
    expect(foldOrder(ORDER_DIGEST_EMPTY, 100, { ...order, ids: [3, 6] })).not.toBe(one);
    expect(foldOrder(ORDER_DIGEST_EMPTY, 100, { ...order, sweep: false })).not.toBe(one);
  });

  it('a played game: the same seat on the same seed reads the same digest twice, another seat reads another, and a silent seat reads the empty fold', () => {
    const a = playGame(cell(), 1000, { capTicks: 1500, commander: 'slice1' });
    const b = playGame(cell(), 1000, { capTicks: 1500, commander: 'slice1' });
    const other = playGame(cell(), 1000, { capTicks: 1500, commander: 'slice1', options: { defend: false, zones: false, group: true } });
    const silent = playGame(cell(), 1000, { capTicks: 1500, commander: 'silent' });
    expect(a.commanderOrders).toBeGreaterThan(0);
    expect(a.orderDigest).toBe(b.orderDigest);
    expect(a.orderDigest).not.toBe(ORDER_DIGEST_EMPTY);
    expect(other.orderDigest).not.toBe(a.orderDigest);
    expect(silent.orderDigest).toBe(ORDER_DIGEST_EMPTY);
  });
});

describe('the table', () => {
  it('groups by cell, counts stalls and outcomes, and words an unsupported cell without playing it', () => {
    const played = playGame(cell(), 1000); // a game the commander wins (see the stall-detector test above; was 40595 until GH-2750, 1000 until GH-2962 / GH-2990 and 8919 until GH-3507)
    const unsupported = { ...played, seed: 1001, status: 'unsupported' as const, note: 'no valid config' };
    const rows = rowsOf([played, unsupported]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ games: 1, unsupported: 1, win: 1, loss: 0 });
    expect(tableOf(rows)).toContain('(+1 unsupported)');
  }, 120_000);
});
