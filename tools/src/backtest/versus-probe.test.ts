// The versus probe's own checks (#561). The probe is report-only -- no verdict it
// prints fails anything -- so what must NOT be allowed to pass quietly is the
// probe itself: a table from an instrument that cannot tell west from east.
// Each test below is seen red under a one-line mutation of versus-probe.ts (the
// header there lists them; the commit message says which was run).
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { doctrines, versusRules, type MapId } from '@lions/data';
import { VERSUS_FAIR_MAPS } from '@lions/net';
import { fx, MED_TO_WOUNDED_ORDERED, type Command } from '@lions/sim';
import { buildMatchWorld } from '../../../packages/app/src/net/match-world';
import {
  CAP_TICKS_DEFAULT, DECIDE_EVERY_TICKS, FAIR_MAX_PERCENT, ORDER_EVERY_TICKS, SEEDS_DEFAULT,
  MEDIC_STATION_BACK_TILES, MEDIC_STATION_SLACK_TILES, RESCUE_BUY_DEFAULT, RESCUE_FRONT_MARGIN_TILES, RESCUE_RESERVE_SECONDS, RESCUE_SAFE_TILES, reserveOf, candidateMaps, cellName, centroid, economySelfCheck, forceMixOf, humanHeldOf, layoutOf, loneSurvivorOf, main, marchersOf, order, parseArrangements, parsePair, perSeedOverridesOf, planRescueBuy, planRound, play,
  rescueRound, reading, roomConfig, seedOf, selfCheck, tally, withOverrides, world, finish, bothAirLost, type Played, type PlayFn,
  TUNNEL_CELLS, playTunnelCells, tunnelSelfCheck, withoutVersusRoutes,
} from './versus-probe';
import { PER_SEED_SCHEMA, parsePerSeed, type PerSeedFile } from './per-seed';
import { versusSpawns } from '../../../packages/app/src/net/versus-force';
import { roomReserved } from '../../../packages/app/src/net/versus-reserved';
import { versusAnchors } from '../../../packages/app/src/net/versus-seats';

// Every test that plays FULL games carries this instead of vitest's 5 s
// default: the M1, M3 and uncut mutants and `main`'s two runs (four or more
// tel_marum games each), the cut-side control (eight, on four maps), and
// "one seed as one game" (two, but the file's first, so it also pays the
// sim's first-game warm-up).
// They are CPU-bound sim runs with no I/O, and each game is the claim, so
// they are not cut. Measured single-file, Apple M3 Pro, 2026-10-15, six
// runs with the load average at 38-106 on 12 cores throughout (no idle run
// was to be had): the fastest two read M3 0.42-0.51 s, uncut 0.65-0.68 s,
// main 0.73-0.84 s; the other four up to 2.9 / 3.3 / 3.1 s; and under a full
// parallel `pnpm test` on a loaded machine they crossed 5 s more than once.
// Re-measured 2026-10-15 for the four added since, three runs each at a load
// average of 12-20 then three at 31-78: one seed 0.34-0.35 / 0.62-3.30 s, the
// cut side 0.16-0.18 / 0.30-1.04 s, M1 0.26-0.28 / 0.35-2.07 s, main's exit 2
// 0.26 / 0.33-2.09 s. "One seed" crossing 5 s was reported from agents' full
// parallel runs, not reproduced single-file (3.30 s at most).
// The margin is for contention only: needing it on a quiet machine would be
// a regression. (`selfCheck` on every open map, below, keeps its own 60 s.)
// Measured (26 Oct, load average 4-10): the slowest 30 s test here ("main exits 2 when the tunnel
// orders never reach the sim") takes 4.5-4.8 s alone and 4.5 s inside the file; the rest take 0.6-3.5 s.
// Under a heavily loaded machine (inside a full `pnpm test`, load ~100) that same test took 36.6 s, past
// the old 30 s limit: a ~7.8x slowdown. 90 s is ~2.5x that observed worst case. A hung game still fails,
// only later. No assertion depends on it.
const FULL_GAMES_TIMEOUT_MS = 90_000;

const game = (winner: 0 | 1 | null, by: Played['by'] = 'annihilation', ticks = 1200): Played => ({ winner, by, ticks });

describe('the probe parameters the lead set (#561, #589)', () => {
  it('re-orders every 20 s, decides on surviving value at a 10-minute cap, and the bar is 60/40 at 48 seeds', () => {
    expect(ORDER_EVERY_TICKS).toBe(20 * 20);
    expect(CAP_TICKS_DEFAULT).toBe(10 * 60 * 20);
    expect(DECIDE_EVERY_TICKS).toBe(20);
    expect(FAIR_MAX_PERCENT).toBe(60);
    expect(SEEDS_DEFAULT).toBe(48);
    expect(seedOf(0)).toBe(1000);
    expect(seedOf(2)).toBe(1000 + 2 * 7919);
  });
});

describe('play', () => {
  it('reads one seed as one game, run to run', () => {
    const a = play('tel_marum', ['kdf', 'kdf'], seedOf(3));
    expect(play('tel_marum', ['kdf', 'kdf'], seedOf(3))).toEqual(a);
    expect(a.ticks).toBeGreaterThan(0);
  }, FULL_GAMES_TIMEOUT_MS);
  it('a game nobody closes in is decided on surviving value at the cap: level forces draw, the larger force wins', () => {
    // 2 s: the forces are 28 tiles apart and no one has fired.
    expect(play('tel_marum', ['kdf', 'kdf'], seedOf(0), { capTicks: 40 })).toEqual({ winner: null, by: 'cap', ticks: 40 });
    // Side 1 cut to one unit: side 0 holds more value at the cap, whichever the ground.
    expect(play('tel_marum', ['kdf', 'kdf'], seedOf(0), { capTicks: 40, cutSide: 1 })).toEqual({ winner: 0, by: 'cap', ticks: 40 });
    expect(play('tel_marum', ['kdf', 'kdf'], seedOf(0), { capTicks: 40, cutSide: 0 })).toEqual({ winner: 1, by: 'cap', ticks: 40 });
  });
  it('GH-913 L8: the cap rule is asked at the MAP\'s cap: a 35-minute map reads at 42,000 ticks, not the default 30,000, so a stood-down game is decided and not left ongoing', () => {
    // Without the per-map cap the final read is `outcomeOf(sim, 30000)` against a 42,000-tick cap: ongoing, and play() throws.
    expect(play('rujm_sawda', ['kdf', 'kdf'], seedOf(0), { capTicks: 40 })).toEqual({ winner: null, by: 'cap', ticks: 40 });
    expect(play('rujm_sawda', ['kdf', 'kdf'], seedOf(0), { capTicks: 40, cutSide: 1 })).toEqual({ winner: 0, by: 'cap', ticks: 40 });
  });
  it('a side cut to one unit loses to the other by annihilation, on each spawn: the sides are told apart', () => {
    for (const map of VERSUS_FAIR_MAPS) {
      expect(play(map as MapId, ['kdf', 'kdf'], seedOf(0), { cutSide: 1 })).toMatchObject({ winner: 0, by: 'annihilation' });
      expect(play(map as MapId, ['kdf', 'kdf'], seedOf(0), { cutSide: 0 })).toMatchObject({ winner: 1, by: 'annihilation' });
    }
  }, FULL_GAMES_TIMEOUT_MS);
  // GH-421: the lone survivor is an infantry squad, not the first unit placed (a Lavi). A full-health
  // Lavi alone was sometimes never found inside the cap (seed 4 of 0-11 on main, 0 and 7 under vehicle
  // avoidance) and on seed 5 it won. Ninety-six games, ~4 s alone.
  it('a side cut to one unit loses by annihilation on every seed of 0-11, on each open map and from each end', () => {
    for (const map of VERSUS_FAIR_MAPS) {
      for (let n = 0; n < 12; n++) {
        expect(play(map as MapId, ['kdf', 'kdf'], seedOf(n), { cutSide: 1 }), `${map} seed ${n} east cut`).toMatchObject({ winner: 0, by: 'annihilation' });
        expect(play(map as MapId, ['kdf', 'kdf'], seedOf(n), { cutSide: 0 }), `${map} seed ${n} west cut`).toMatchObject({ winner: 1, by: 'annihilation' });
      }
    }
  }, 120_000);
  it('keeps the first infantry-role unit placed, and refuses a side with none', () => {
    const roles = ['armour', 'armour', 'infantry', 'infantry', 'artillery'];
    expect(loneSurvivorOf([10, 11, 12, 13, 14], (id) => roles[id - 10])).toBe(12);
    expect(() => loneSurvivorOf([10, 11], () => 'armour')).toThrow('no infantry unit to keep');
  });
});

describe('selfCheck', () => {
  // Four games a map, on every map a room is offered on: four maps since the
  // versus maps (2026-10-14), ~2 s alone and ~8 s under a full parallel run.
  it('passes on the probe as shipped, on each map a room is offered on', () => {
    for (const map of VERSUS_FAIR_MAPS) expect(selfCheck(map as MapId), map).toEqual([]);
  }, 60_000);

  // The mutants below stand in for the source mutations in versus-probe.ts's
  // header (M1 swaps the winner, M2 orders nobody, M3 unseeds the sim): each is
  // a `play` that is wrong in one way, and the check has to name it.
  const swapped: PlayFn = (m, a, s, o) => {
    const g = play(m, a, s, o);
    return { ...g, winner: g.winner === null ? null : g.winner === 0 ? 1 : 0 };
  };
  const ordersNobody: PlayFn = (m, a, s, o) => play(m, a, s, { ...o, capTicks: 100 });   // nobody closes before the cap
  const unseeded = (): PlayFn => { let n = 0; return (m, a, s, o) => play(m, a, s + (n++ % 2), o); };
  const uncut: PlayFn = (m, a, s, o) => play(m, a, s, { ...o, cutSide: undefined });

  it('goes red when the sides are swapped (M1)', () => {
    const failed = selfCheck('tel_marum', swapped);
    expect(failed).toHaveLength(2);
    expect(failed[0]).toContain('should win by annihilation');
  }, FULL_GAMES_TIMEOUT_MS);
  it('goes red when the orders never close the distance, so a control runs to the cap (M2)', () => {
    const failed = selfCheck('tel_marum', ordersNobody);
    expect(failed.length).toBeGreaterThanOrEqual(2);
    expect(failed.join('\n')).toContain('by cap');
  });
  it('goes red when one seed reads two different games (M3)', () => {
    const failed = selfCheck('tel_marum', unseeded());
    expect(failed.some((f) => f.includes('one seed played twice'))).toBe(true);
  }, FULL_GAMES_TIMEOUT_MS);
  it('goes red when the control does not cut the weak side', () => {
    expect(selfCheck('tel_marum', uncut).length).toBeGreaterThanOrEqual(1);
  }, FULL_GAMES_TIMEOUT_MS);
});

describe('world(): the map\'s room capacity (GH-913 L3)', () => {
  it('is 512 on rujm_sawda and 256 on the shipped matchup maps, and agrees with buildMatchWorld', () => {
    expect(world('rujm_sawda', 1).sim.capacity).toBe(512);
    for (const map of ['tel_marum', 'wadi_tarfan'] as const) {
      expect(world(map, 1).sim.capacity, map).toBe(256);
    }
    for (const map of ['rujm_sawda', 'wadi_tarfan'] as const) {
      expect(world(map, 1).sim.capacity, map).toBe(buildMatchWorld(roomConfig(map, ['kdf', 'sarim'], 1)).sim.capacity);
    }
  });
});

describe('centroid (wounds on in versus, 23 Oct 2026)', () => {
  it('marches on the standing force: a man down is left out of his side\'s centroid', () => {
    const { sim, typeOf } = world('tel_marum', 1000);
    const squad = typeOf.get('inf_squad');
    const down = typeOf.get('wounded_kdf');
    expect(squad).toBeDefined();
    expect(down).toBeDefined();
    sim.spawn(squad ?? -1, 0, fx.from(10), fx.from(10));
    const man = sim.spawn(down ?? -1, 0, fx.from(30), fx.from(30));
    expect(sim.isDown(man)).toBe(true);
    expect(centroid(sim, 0)).toEqual([fx.from(10), fx.from(10)]);
  });
});

describe('tally', () => {
  it('counts wins by side, draws, how the games ended and their length', () => {
    const t = tally([game(0), game(0, 'cap', 12000), game(1, 'stalemate', 600), game(null, 'mutual', 400), game(null, 'cap', 12000), game(1, 'airOnly', 1200)]);
    expect(t).toEqual({ seeds: 6, wins: [2, 2], draws: 2, by: { annihilation: 1, mutual: 1, stalemate: 1, cap: 2, airOnly: 1 }, ticks: 1200 + 12000 + 600 + 400 + 12000 + 1200 });
  });
  it('an empty cell is zero everywhere', () => {
    expect(tally([])).toEqual({ seeds: 0, wins: [0, 0], draws: 0, by: { annihilation: 0, mutual: 0, stalemate: 0, cap: 0, airOnly: 0 }, ticks: 0 });
  });
});

describe('reading (the 60/40 bar)', () => {
  const cell = (w0: number, w1: number, seeds = 48) => tally([...Array(w0).fill(game(0)), ...Array(w1).fill(game(1)), ...Array(seeds - w0 - w1).fill(game(null, 'cap'))]);

  it('a mirror cell is read by side: west against east', () => {
    expect(reading(['kdf', 'kdf'], cell(20, 28))).toMatchObject({ labels: ['west', 'east'], wins: [20, 28], leader: 'east', leaderPercent: 58.3, within: true });
  });
  it('28 of 48 is within 60/40 and 29 of 48 is not, from either side', () => {
    expect(reading(['kdf', 'kdf'], cell(20, 28)).within).toBe(true);
    expect(reading(['kdf', 'kdf'], cell(19, 29)).within).toBe(false);
    expect(reading(['kdf', 'kdf'], cell(29, 19)).within).toBe(false);
    expect(reading(['kdf', 'kdf'], cell(28, 20)).within).toBe(true);
  });
  it('the bar is inclusive: exactly 60% is within, one more is not', () => {
    expect(reading(['kdf', 'kdf'], cell(6, 4, 10)).within).toBe(true);
    expect(reading(['kdf', 'kdf'], cell(3, 7, 10)).within).toBe(false);
  });
  it('level is no leader', () => {
    expect(reading(['kdf', 'kdf'], cell(24, 24))).toMatchObject({ leader: null, leaderPercent: 50, within: true });
  });
  it('a draw is nobody\'s: the share is of all the seeds', () => {
    expect(reading(['kdf', 'kdf'], cell(29, 0, 48))).toMatchObject({ leaderPercent: 60.4, within: false });
    expect(reading(['kdf', 'kdf'], cell(28, 0, 48))).toMatchObject({ leaderPercent: 58.3, within: true });
  });
  it('a KDF-against-Sarim cell is read by faction, whichever spawn each stands on', () => {
    // KDF west: the west wins are the KDF's.
    expect(reading(['kdf', 'sarim'], cell(19, 29))).toMatchObject({ labels: ['KDF', 'Sarim'], wins: [19, 29], leader: 'Sarim' });
    // Sarim west: the east wins are the KDF's.
    expect(reading(['sarim', 'kdf'], cell(19, 29))).toMatchObject({ labels: ['KDF', 'Sarim'], wins: [29, 19], leader: 'KDF' });
  });
});

describe('cells by END (LD1, N3 Task 2)', () => {
  it('lays a cell out as a room seats it: the KDF on side 0 at whichever end it stands', () => {
    expect(layoutOf(['kdf', 'kdf'])).toEqual({ sideOfEnd: [0, 1], factions: ['kdf', 'kdf'], ends: ['friendly', 'hostile'] });
    expect(layoutOf(['kdf', 'sarim'])).toEqual({ sideOfEnd: [0, 1], factions: ['kdf', 'sarim'], ends: ['friendly', 'hostile'] });
    // Sarim friendly: Sarim is side 1 on the friendly end, the KDF side 0 on the hostile end.
    expect(layoutOf(['sarim', 'kdf'])).toEqual({ sideOfEnd: [1, 0], factions: ['kdf', 'sarim'], ends: ['hostile', 'friendly'] });
  });
  it('names a faction cell by the faction at the friendly end', () => {
    expect(cellName(['kdf', 'kdf'])).toBe('kdf/kdf');
    expect(cellName(['kdf', 'sarim'])).toBe('KDF friendly');
    expect(cellName(['sarim', 'kdf'])).toBe('Sarim friendly');
  });
  it('a Sarim-friendly cell reports its winner by END: the hostile KDF cut to one unit loses', () => {
    // capTicks 40: the larger force holds more value at the cap, so the friendly end (Sarim, side 1) wins.
    expect(play('tel_marum', ['sarim', 'kdf'], seedOf(0), { capTicks: 40, cutSide: 1 })).toEqual({ winner: 0, by: 'cap', ticks: 40 });
    expect(play('tel_marum', ['sarim', 'kdf'], seedOf(0), { capTicks: 40, cutSide: 0 })).toEqual({ winner: 1, by: 'cap', ticks: 40 });
  });
});

describe('the command line', () => {
  it('reads arrangements as <faction>/<faction>', () => {
    expect(parseArrangements('kdf/kdf,kdf/sarim,sarim/kdf')).toEqual([['kdf', 'kdf'], ['kdf', 'sarim'], ['sarim', 'kdf']]);
    for (const bad of ['kdf', 'kdf/rif', 'kdf/sarim/kdf', '', 'kdf/kdf,']) expect(() => parseArrangements(bad), bad).toThrow(/--arr/);
  });
  it('--maps=all is every shipped map but the tile studies and the tutorial, the open ones among them', () => {
    const all = candidateMaps();
    for (const map of VERSUS_FAIR_MAPS) expect(all).toContain(map);
    expect(all.filter((m) => m.startsWith('tile_') || m === 'tutorial_ground')).toEqual([]);
    expect(all.length).toBeGreaterThan(VERSUS_FAIR_MAPS.length);
  });
});

describe('main', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const run = (playFn?: PlayFn) => {
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => { out.push(a.join(' ')); });
    vi.spyOn(console, 'error').mockImplementation((...a) => { err.push(a.join(' ')); });
    const code = main(['--maps=tel_marum', '--seeds=2', '--arr=kdf/kdf'], playFn);
    return { code, out: out.join('\n'), err: err.join('\n') };
  };

  it('prints the table and exits 0 -- report-only -- whatever the reading says', () => {
    const r = run();
    expect(r.code).toBe(0);
    expect(r.out).toContain('self-check: 1 map(s)');
    expect(r.out).toMatch(/tel_marum\s+kdf\/kdf\s+\d+\s+\d+/);
    // Two seeds are not the bar, and it says so.
    expect(r.out).toContain('only 2 seeds: the bar is 48');
  }, FULL_GAMES_TIMEOUT_MS);
  it('a failed self-check exits 2 and prints no table: a probe that cannot tell its sides apart reports nothing', () => {
    const swapped: PlayFn = (m, a, s, o) => {
      const g = play(m, a, s, o);
      return { ...g, winner: g.winner === null ? null : g.winner === 0 ? 1 : 0 };
    };
    const r = run(swapped);
    expect(r.code).toBe(2);
    expect(r.err).toContain('SELF-CHECK FAILED');
    expect(r.out).not.toMatch(/tel_marum\s+kdf\/kdf/);
  }, FULL_GAMES_TIMEOUT_MS);
  it('refuses a map the build does not ship', () => {
    expect(() => main(['--maps=atlantis'])).toThrow(/not a shipped map/);
  });
  it('reads on the room\'s seat table by default, and labels the single-player table a control', () => {
    expect(run().out).toContain('seat table: room (humanHeld [true, true]');
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => { out.push(a.join(' ')); });
    expect(main(['--maps=tel_marum', '--seeds=1', '--arr=kdf/kdf', '--rules=default'])).toBe(0);
    expect(out.join('\n')).toContain('control: single-player seat table');
    expect(() => main(['--rules=solo'])).toThrow(/--rules/);
  }, FULL_GAMES_TIMEOUT_MS);
  it('the economy arm refuses what it cannot play: a mirror cell, the control seat table, a map with no rules file, a sweep without --economy', () => {
    expect(() => main(['--economy', '--arr=kdf/kdf'])).toThrow(/KDF-against-Sarim/);
    expect(() => main(['--economy', '--rules=default'])).toThrow(/--rules=default/);
    expect(() => main(['--economy', '--maps=milh_flats'])).toThrow(/no versus rules file/);
    expect(() => main(['--start=3000/4800'])).toThrow(/need --economy/);
    expect(() => parsePair('start', '3000')).toThrow(/--start/);
    expect(parsePair('pop-cap', '40/56')).toEqual([40, 56]);
  });
  it('--economy prints what the economy did: units built and the final purse, by faction', () => {
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => { out.push(a.join(' ')); });
    expect(main(['--economy', '--maps=tel_marum', '--seeds=1', '--arr=kdf/sarim'])).toBe(0);
    const text = out.join('\n');
    expect(text).toContain('economy: buildMatchWorld + matchTick; start kdf 1500 / sarim 2400; pop cap kdf 40 / sarim 56; income as shipped');
    expect(text).toContain('built K/S');
    expect(text).toMatch(/tel_marum\s+KDF friendly\s+\d+\s+\d+\s+\d+\s+\S+\s+[\d.]+\s+[\d.]+\/[\d.]+\s+\d+\/\d+/);
  }, FULL_GAMES_TIMEOUT_MS);
});

describe('the seat table (N3 Task 7: a room\'s, by default)', () => {
  it('a room holds both sides; the control holds side 0 alone (the Sim\'s default)', () => {
    expect(humanHeldOf('room', 'tel_marum', ['kdf', 'sarim'], 1000)).toEqual([true, true]);
    expect(humanHeldOf('default', 'tel_marum', ['kdf', 'sarim'], 1000)).toBeUndefined();
  });
  it('play is on the room\'s table unless told otherwise: a wadi_tarfan game the two tables decide differently', () => {
    // LITERALS, read at 0cb0ced2 (games-room.jsonl, and the default-rules run of N3 Task 2):
    // Sarim friendly, seed 246489, KDF wins by annihilation at 4160 ticks under the room's
    // table and at 3760 under the single-player one, whose side 1 auto-breaches walls.
    // Re-read when wounds opened to versus (the lead, 23 Oct 2026: the wounded types join the
    // roster and the wound block is in the hash). Was 4580 / 5160; still two different games.
    // Re-read when vehicle formation ranks went 3 deep (GH-421): on seed 246489 the two
    // tables played the SAME game (4220 ticks both), so the pin moved to seedOf(7) = 56433.
    // Re-read for GH-769 (Wadi Tarfan seats (11,11)/(36,36), tunnel capacity 3), on main
    // alone: seed 246489 played the same game under both tables, so the pin moved to
    // seedOf(28) = 222732. Re-read with both changes together (24 Oct): seedOf(0) = 1000 is
    // the first of 40 where the tables differ -- Sarim (side 1) wins by annihilation at
    // 2500 under the room's table and at 2480 under the single-player one. Was seedOf(7)
    // on the GH-421 branch and seedOf(28) on main.
    // Re-read for GH-421 Stage 2 (movers-only vehicle avoidance, 25 Oct 2026): hulls no longer drive
    // through one another, and on seeds 0-16 the two tables played the SAME game. Of seeds 0-39
    // three differ -- 17, 29, 39 -- and the pin moves to the first, seedOf(17) = 135623: winner 1 by
    // annihilation at 5420 ticks under the room's table and at 5280 under the single-player one.
    // Was seedOf(0) = 1000 (2500 / 2480 ticks).
    // Re-read for GH-560 (HP alone ends a vehicle, 28 Oct 2026): seedOf(17) is still the first of 40 where the
    // tables differ (seeds 0-16 play the same game under both), and it differs more: the room's table is
    // still won by side 1 by annihilation, at 4440 ticks (was 5420), and the single-player one is now won by
    // side 0 at 3480 (was side 1 at 5280). The seed stays.
    // Re-read for GH-929 (a big group order seats every unit, 1 Nov 2026): Sarim's 26-unit force no longer
    // leaves its last four infantry at the click, so every wadi_tarfan game changed. seedOf(17) now plays the
    // SAME game under both tables (side 0, 2000 ticks), and of seeds 0-39 the first that differs is
    // seedOf(1) = 8919: side 0 by annihilation at 2520 under the room's table, at 2060 under the
    // single-player one. Was seedOf(17) = 135623 (side 1 at 4440 / side 0 at 3480).
    // Re-read for GH-945 (Wadi Tarfan seats (10,10)/(37,37), every tunnel route at capacity 3): of seeds 0-39 the first
    // where the tables differ is seedOf(0) = 1000: side 1 by annihilation at 3240 under the room's table, at 2920
    // under the single-player one. Was seedOf(1) = 8919 (side 0 at 2520 / 2060).
    // Re-read for GH-1360 S4 (each end stands in the assembly layout): seeds seedOf(0) = 1000 and seedOf(1) = 8919 play the SAME game under both tables, and the
    // first of seeds 0-23 where they differ is seedOf(2) = 16838: side 0 by annihilation at 2580 ticks under the room's table, at 1400 under the single-player
    // one. Was seedOf(0) = 1000 (side 1 at 3240 / 2920).
    // Re-read in the review of PR 1893 (`play` now spawns with the room's reserved ground, as `buildMatchWorld` does): seedOf(2) = 16838 is still the first that differs
    // (seeds 0 and 1 play the same game), side 0 by annihilation at 1980 ticks under the room's table, at 2160 under the single-player one. Were 2580 / 1400.
    // Re-read for GH-1807 (the plain group order's origin is the tile that holds the members' mean position): seeds 0 and 1 still play the same game under both tables (side 1 at 3500 and 2440
    // now, the group orders reshuffled them) and seedOf(2) = 16838 is still the first that differs, the same winner, side 0 by annihilation: at 1720 ticks under the room's table, at 1380 under the
    // single-player one. Were 1980 / 2160.
    // Re-read for GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2: a mixed group order dresses one row deeper): seedOf(2) = 16838 now plays the SAME game under both tables (side 0 at 2180) and
    // seedOf(0) = 1000 is the first of seeds 0-23 that differs again, the same winner, side 1 by annihilation: at 2780 ticks under the room's table, at 3100 under the single-player one
    // (seed 1 differs too, at 2200 / 1960). Were seedOf(2): 1720 / 1380.
    // Re-read for GH-2750 (Sarim's anti-armour weapons rank KDF's unarmed D9 at its plain distance): seedOf(0) = 1000 is still the first that differs, the same
    // winner, side 1 by annihilation: at 3140 ticks under the room's table, at 3520 under the single-player one (seeds 1 and 2 differ too). Were 2780 / 3100.
    // Re-read for GH-2962 (a vehicle drives round a parked hull that covers its goal): seedOf(0) = 1000 still differs, the same winner; the
    // room's game is unmoved at 3140 ticks and the single-player one ends at 3740. Was 3520.
    // Re-read for GH-2962's fallback (a vehicle that cannot get round drives through) and its release of a hull it is already inside: seedOf(0) = 1000
    // still differs, the same winner, at 3340 ticks under the room's table and 3280 under the single-player one. Were 3140 / 3740.
    // Re-read for the merge of GH-2962's fallback with GH-2990's rule as it stands now (a gate looked for along the hull's way, and a refused halt to fire
    // given 2 s or 1.5 tiles): seedOf(0) = 1000 still differs, the same winner, at 4200 ticks under the room's table and 3800 under the single-player
    // one. Were 3340 / 3280.
    // Re-read for GH-2990's Sarim table on wadi_tarfan (`VERSUS_SARIM_WADI_TARFAN`: the generic table without its last rocket battery): seeds 0 to 7 now
    // play the SAME game under both seat tables (seedOf(0) = 1000: side 0 at 2640 under both), and seedOf(8) = 64352 is the first of seeds 0-23 that differs,
    // the same winner, side 0 by annihilation: at 1940 ticks under the room's table, at 1800 under the single-player one. Were seedOf(0): 4200 / 3800, side 1;
    // with the map's row taken out of `SARIM_BY_SEATS` those read back (watched).
    // Re-read for GH-3293 (foot teams have bodies): seedOf(0) = 1000 is the first of seeds 0-23 that differs, and the winner differs with it: side 0 at 1760 under
    // the room's table, side 1 at 3040 under the single-player one (seeds 12 and 22 differ too). Were seedOf(8): 1940 / 1800, side 0.
    // Re-read for GH-3507 (faster missiles): seedOf(0) = 1000 is still the first of seeds 0-23 that differs, the same winner now: side 1 at 2880 ticks under the
    // room's table, at 2380 under the single-player one (seeds 2, 12 and 22 differ too, 12 in its winner). Were side 0 at 1760 / side 1 at 3040.
    const seed = seedOf(0);
    expect(seed).toBe(1000);
    expect(play('wadi_tarfan', ['sarim', 'kdf'], seed)).toEqual({ winner: 1, by: 'annihilation', ticks: 2880 });
    expect(play('wadi_tarfan', ['sarim', 'kdf'], seed, { rules: 'default' })).toEqual({ winner: 1, by: 'annihilation', ticks: 2380 });
  }, FULL_GAMES_TIMEOUT_MS);
});

describe('the economy arm (N3 Task 7)', () => {
  // The plan rebuilds toward the doctrine's own force mix (`planRound`). LITERALS
  // throughout: the mixes and costs are read off data/ by hand, not from the code.
  // KDF placed force: Lavi 2, Namer 2, Eitan 1, squad 3, AT team 2, mortar 1, jeep 1,
  // Peten 1 (drone and D9 unarmed); Yahalom is on the menu and not in the force.
  // Sarim: rifles 2, Kornet 14, ZU truck 6, MANPADS 2, Grad 2; recoilless and the six GH-3051 added (technical, motorcycle,
  // RPG team, militia cell, mortar crew, paramotor) are on the menu and not in the force.
  const freshPlan = (arr: ['kdf', 'sarim'] | ['sarim', 'kdf'], map = 'tel_marum' as MapId) => {
    // The literal sequences below were read off a 3000 / 4800 start (the doctrines' value until the
    // lead's 1500 / 2400 of 22 Oct), so the world is built under that override: a purse change must
    // not silently rewrite the rule's witness.
    const w = withOverrides({ start: [3000, 4800] }, () => buildMatchWorld(roomConfig(map, arr, 1000)));
    const rt = w.runtime;
    if (rt === null) throw new Error('no runtime');
    return { w, rt, plan: (side: 0 | 1) => planRound(rt, w.sim, w.doctrineBySide[side].menu, forceMixOf(w.factions[side]), side, 'after') };
  };
  it('the plan rebuilds the force mix: a fresh purse buys the missing type, then one of each in menu order', () => {
    const { rt, plan } = freshPlan(['kdf', 'sarim']);
    // KDF 3000: every fielded type stands at ratio 1 and Yahalom at 0, so Yahalom (260) first,
    // then the ties in menu order -- Lavi 906, Namer 630, Eitan 520, squad 292, AT team 236 --
    // and the 156 left covers nothing (mortar 209). The drone (210) and D9 are unarmed: never bought.
    expect(plan(0)).toEqual(['yahalom_squad', 'mbt_lavi', 'ifv_namer', 'apc_eitan', 'inf_squad', 'at_team']);
    expect(rt.logisticsOf(0)).toBe(156);
    expect(rt.productionOf(0).map((p) => p.unit)).toEqual(['yahalom_squad', 'mbt_lavi', 'ifv_namer', 'apc_eitan', 'inf_squad', 'at_team']);
    // Sarim 4800: the seven types not in the force (0/1) first, in menu order -- recoilless 205, technical 331, motorcycle 244,
    // RPG 210, militia 280, mortar crew 198, paramotor 275 (1743) -- then the ratio-1 ties in menu order -- rifles 340, Kornet 235,
    // ZU 324, MANPADS 210, Grad 201, recoilless 205, technical 331, motorcycle 244, RPG 210, militia 280 (2580) -- and the line's
    // queue bound (one in progress + 16) ends the round with 477 unspent.
    expect(plan(1)).toEqual([
      'recoilless_team', 'technical', 'moto_rpg', 'rpg_team', 'militia_cell', 'mortar_crew', 'paramotor',
      'sarim_rifles', 'atgm_cell', 'gun_truck', 'manpad_team', 'rocket_battery', 'recoilless_team', 'technical', 'moto_rpg', 'rpg_team', 'militia_cell',
    ]);
    expect(rt.logisticsOf(1)).toBe(477);
    // What is queued and in progress counts. Cancel the queued AT team (refund 236, purse 392):
    // the line holds Yahalom in progress and Lavi, Namer, Eitan, squad queued, so the AT team
    // (2 living / 2) ties at 1 with the mortar, jeep, Peten and Yahalom and is first by menu.
    // Uncounted, the queued types would read 1 and the squad (292) would be bought instead;
    // the in-progress Yahalom uncounted would read 0 and be bought first.
    expect(rt.cancelBuild(0, 4, 0)).toBe(true);
    expect(rt.logisticsOf(0)).toBe(392);
    expect(plan(0)).toEqual(['at_team']);
    expect(rt.logisticsOf(0)).toBe(156);
    // A second round with the queue full and the purse short buys nothing.
    expect(plan(0)).toEqual([]);
    expect(plan(1)).toEqual([]);
  });
  it('the plan buys what a side has lost, by ratio to the mix, and falls through a refusal to the next', () => {
    const { w, rt, plan } = freshPlan(['kdf', 'sarim']);
    const ofType = (side: 0 | 1, t: string) => w.bySide[side].filter((i) => w.sim.unitTypes[w.sim.state.typeIdx[i]]?.id === t);
    for (const id of ofType(0, 'inf_squad')) w.sim.debugKill(id);
    // The drone and the D9 lost too: both read 0/1, and neither is armed, so neither is bought.
    for (const id of [...ofType(0, 'recon_drone'), ...ofType(0, 'dozer_d9')]) w.sim.debugKill(id);
    for (const id of ofType(1, 'atgm_cell').slice(0, 7)) w.sim.debugKill(id);
    // KDF, squads 0/3 and Yahalom 0/1 tie at 0 (squad first by menu), then squad 1/3, 2/3;
    // at the ratio-1 tie Lavi (906) and Namer (630) leave 328, the Eitan (520) is REFUSED,
    // and the plan falls through to the squad (292): 36 left.
    expect(plan(0)).toEqual(['inf_squad', 'yahalom_squad', 'inf_squad', 'inf_squad', 'mbt_lavi', 'ifv_namer', 'inf_squad']);
    expect(rt.logisticsOf(0)).toBe(36);
    // Sarim, 7 of 14 Kornet teams lost: the seven types not in the force (0), then seven Kornets back up to 14/14,
    // then the ratio-1 ties in menu order until the queue is full.
    expect(plan(1)).toEqual([
      'recoilless_team', 'technical', 'moto_rpg', 'rpg_team', 'militia_cell', 'mortar_crew', 'paramotor',
      'atgm_cell', 'atgm_cell', 'atgm_cell', 'atgm_cell', 'atgm_cell', 'atgm_cell', 'atgm_cell',
      'sarim_rifles', 'atgm_cell', 'gun_truck',
    ]);
    expect(rt.logisticsOf(1)).toBe(513);
  });
  it('the ratio climb, on the six types a force of this shape is bought from: unequal ratios are ordered, not only ties', () => {
    // The twelve-unit menu fills the queue before any type gets far past 1, so the climb is read on the six-unit menu (GH-3051).
    // Sarim 4800: recoilless (0/1), one of each at ratio 1, recoilless again (1/1 is the lowest), then the Kornet wall and the
    // ZU screen climb by ratio (15/14 < 7/6 < 16/14 ...), rifles at the 3/2 tie, to the queue bound.
    const { w, rt } = freshPlan(['kdf', 'sarim']);
    const six = ['sarim_rifles', 'atgm_cell', 'gun_truck', 'manpad_team', 'rocket_battery', 'recoilless_team'];
    expect(planRound(rt, w.sim, six, forceMixOf(w.factions[1]), 1, 'after')).toEqual([
      'recoilless_team', 'sarim_rifles', 'atgm_cell', 'gun_truck', 'manpad_team', 'rocket_battery', 'recoilless_team',
      'atgm_cell', 'atgm_cell', 'gun_truck', 'atgm_cell', 'atgm_cell', 'gun_truck', 'atgm_cell', 'atgm_cell', 'sarim_rifles', 'atgm_cell',
    ]);
    expect(rt.logisticsOf(1)).toBe(447);
  });
  it('the plan is the same for a faction on either end: swapping the ends changes nothing either buys', () => {
    for (const map of Object.keys(versusRules) as MapId[]) {
      const a = freshPlan(['kdf', 'sarim'], map);
      const b = freshPlan(['sarim', 'kdf'], map);
      // KDF is side 0 and Sarim side 1 in both rooms (`sidesOfFactions`); only the ends differ.
      expect(a.w.endOfSide).not.toEqual(b.w.endOfSide);
      expect(b.plan(0), `${map} KDF`).toEqual(a.plan(0));
      expect(b.plan(1), `${map} Sarim`).toEqual(a.plan(1));
    }
  });
  it('the economy self-check passes on each map with a rules file', () => {
    for (const map of Object.keys(versusRules)) expect(economySelfCheck(map as MapId), map).toEqual([]);
  }, 120_000); // steady 30 s of the 60 s (GH-1079, 14 Nov): 50% headroom was thin under load
  it('goes red when the plan never queues: no side fields a built unit (the no-queue mutation)', () => {
    const noQueue: PlayFn = (m, a, s, o) => play(m, a, s, { ...o, plan: false });
    const failed = economySelfCheck('tel_marum', noQueue);
    expect(failed.join('\n')).toContain('at least one built unit');
  }, FULL_GAMES_TIMEOUT_MS);
  it('goes red when the sides are swapped', () => {
    const swapped: PlayFn = (m, a, s, o) => {
      const g = play(m, a, s, o);
      return { ...g, winner: g.winner === null ? null : g.winner === 0 ? 1 : 0 };
    };
    expect(economySelfCheck('tel_marum', swapped).filter((f) => f.includes('should win by annihilation'))).toHaveLength(2);
  }, FULL_GAMES_TIMEOUT_MS);
  it('goes red when the outcome rule forgets production: a side with a camp and a purse is called beaten at once', () => {
    const noProduction: PlayFn = (m, a, s, o) => {
      const g = play(m, a, s, o);
      // What the units-only rule reads on a wiped end: beaten on the first decision tick.
      return o?.wipeSide !== undefined ? { winner: o.wipeSide === 0 ? 1 : 0, by: 'annihilation', ticks: DECIDE_EVERY_TICKS } : g;
    };
    expect(economySelfCheck('tel_marum', noProduction).filter((f) => f.includes('should not be beaten'))).toHaveLength(2);
  }, FULL_GAMES_TIMEOUT_MS);
  it('goes red when the control keeps the weak end\'s camp: it buys its way back', () => {
    // The control destroys the cut end's camp as well; without that the weak end's purse
    // fields a force and the strong end no longer wins by annihilation.
    const campKept: PlayFn = (m, a, s, o) => (o?.economy === true && o.cutSide !== undefined ? play(m, a, s, { ...o, cutSide: undefined }) : play(m, a, s, o));
    expect(economySelfCheck('tel_marum', campKept).length).toBeGreaterThanOrEqual(1);
  }, FULL_GAMES_TIMEOUT_MS);
});

describe('the sweep overrides (in memory only)', () => {
  it('lays start purses, population caps and an income scale over the data for one run, and puts the data back', () => {
    const kdf = doctrines.kdf;
    const rules = versusRules.tel_marum;
    const seen = withOverrides({ start: [1000, 1600], popCap: [30, 42], rateScalePercent: 50 }, () => {
      const w = buildMatchWorld(roomConfig('tel_marum', ['kdf', 'sarim'], 1000));
      return {
        purse: [w.runtime?.logisticsOf(0), w.runtime?.logisticsOf(1)],
        cap: [w.runtime?.populationView(0)?.cap, w.runtime?.populationView(1)?.cap],
        rates: versusRules.tel_marum.income_zones.map((z) => z.rate_per_min),
      };
    });
    expect(seen).toEqual({ purse: [1000, 1600], cap: [30, 42], rates: [20, 20, 10, 10, 10] });
    expect(doctrines.kdf).toBe(kdf);
    expect(versusRules.tel_marum).toBe(rules);
    expect(doctrines.kdf.budget.logistics_start).toBe(1500);
    expect(() => withOverrides({ start: [1, 1] }, () => { throw new Error('boom'); })).toThrow('boom');
    expect(doctrines.sarim.budget.logistics_start).toBe(2400);
  });
});

describe('the tunnel arm (GH-681, T5)', () => {
  const tun = { entered: 0, stalled: 0, surfaced: 0, raids: 0, exits: 0, identified: 0, charges: 0, collapsed: 0, collapseKills: 0 };
  const g = (over: Partial<Played> = {}): Played => ({ winner: 0, by: 'annihilation', ticks: 1200, econ: { built: [1, 1], purse: [0, 0] }, tun, ...over });
  const games = (cell2Surfaced: number, offTicks = 1200) => ({
    cells: { off: [g({ ticks: offTicks })], noAnswer: [g({ tun: { ...tun, surfaced: cell2Surfaced } })], answer: [g()], turtle: [g()] },
    routeless: [g()],
  });

  it('the self-check passes a run whose cell 2 came up and whose cell 1 is the routeless game', () => {
    expect(tunnelSelfCheck('tel_marum', ['kdf', 'sarim'], games(3))).toEqual([]);
  });
  it('goes red when cell 2 never surfaced: the Sarim plan did not run (the enterTunnel no-op)', () => {
    expect(tunnelSelfCheck('tel_marum', ['kdf', 'sarim'], games(0))).toHaveLength(1);
  });
  it('goes red when cell 1 is not the routeless game: an unordered route moved a game', () => {
    expect(tunnelSelfCheck('tel_marum', ['kdf', 'sarim'], games(3, 1220))).toHaveLength(1);
  });

  it('the routeless world registers no versus route, and puts the rules back', () => {
    const rules = versusRules.tel_marum;
    expect(buildMatchWorld(roomConfig('tel_marum', ['kdf', 'sarim'], 1000)).sim.tunnelCount).toBe(2);
    expect(withoutVersusRoutes(() => buildMatchWorld(roomConfig('tel_marum', ['kdf', 'sarim'], 1000)).sim.tunnelCount)).toBe(0);
    expect(versusRules.tel_marum).toBe(rules);
  });

  it('one seed through the four cells: cell 1 is the routeless game, cell 2 goes below and comes up, the turtle never vents', () => {
    const r = playTunnelCells('tel_marum', ['kdf', 'sarim'], 1, CAP_TICKS_DEFAULT);
    expect(TUNNEL_CELLS.map((c) => r.cells[c].length)).toEqual([1, 1, 1, 1]);
    const { tun: offTun, ...off } = r.cells.off[0];
    expect(off).toEqual(r.routeless[0]);
    expect(offTun).toMatchObject({ entered: 0, surfaced: 0, raids: 0, exits: 0, charges: 0 });
    expect(r.cells.noAnswer[0].tun?.entered).toBeGreaterThan(0);
    expect(r.cells.noAnswer[0].tun?.surfaced).toBeGreaterThan(0);
    expect(r.cells.noAnswer[0].tun?.charges).toBe(0);
    expect(r.cells.turtle[0].tun).toMatchObject({ surfaced: 0, raids: 0, exits: 0 });
    expect(r.cells.turtle[0].tun?.entered).toBeGreaterThan(0);
  }, FULL_GAMES_TIMEOUT_MS);

  it('main exits 2 when the tunnel orders never reach the sim, and prints no table', () => {
    // Stands in for the sim mutation (enterTunnel a no-op): the tunnel cells play the plain economy game.
    const noTunnels: PlayFn = (m, a, s, o) => play(m, a, s, { ...o, tunnels: o?.tunnels === undefined ? undefined : 'off' });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(main(['--tunnels', '--seeds=1', '--maps=tel_marum', '--arr=kdf/sarim'], noTunnels)).toBe(2);
      expect(log.mock.calls.flat().join('\n')).not.toContain('the bar (lead');
      expect(err.mock.calls.flat().join('\n')).toContain("no 'surfaced' event");
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
  }, FULL_GAMES_TIMEOUT_MS);
});

describe('the formation arm (GH-859 P1a, spec 8.7)', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  /** Two squads a side on open ground of a real versus world; returns what `order` queued and the world. */
  function ordered(formation: Parameters<typeof order>[3]) {
    const { sim, typeOf } = world('tel_marum', 1000);
    const squad = typeOf.get('inf_squad') ?? -1;
    const ids: [number[], number[]] = [[], []];
    for (const side of [0, 1] as const) {
      for (let k = 0; k < 2; k++) ids[side].push(sim.spawn(squad, side, fx.from(10 + 30 * side), fx.from(10 + 2 * k)));
    }
    const queued: Command[] = [];
    const queue = sim.queueCommand.bind(sim);
    sim.queueCommand = (c: Command) => { queued.push(c); queue(c); };
    order(sim, (side) => ids[side], [0, 1], formation);
    sim.tick();
    return { sim, ids, queued };
  }

  it('names the formation on the carrying end\'s attack-moves only, and the sim forms exactly that end', () => {
    const both = ordered({ id: 'attack', ends: [true, true] });
    expect(both.queued.map((c) => (c.kind === 'attackMove' ? c.formation : 'x'))).toEqual(['attack', 'attack']);
    expect(both.ids.flat().map((id) => both.sim.formationGroupOf(id) >= 0)).toEqual([true, true, true, true]);

    const friendly = ordered({ id: 'attack', ends: [true, false] });
    expect(friendly.queued.map((c) => (c.kind === 'attackMove' ? c.formation : 'x'))).toEqual(['attack', undefined]);
    expect(friendly.ids.flat().map((id) => friendly.sim.formationGroupOf(id) >= 0)).toEqual([true, true, false, false]);

    const none = ordered(undefined);
    expect(none.queued.every((c) => c.kind === 'attackMove' && !('formation' in c))).toBe(true);
    expect(none.ids.flat().map((id) => none.sim.formationGroupOf(id) >= 0)).toEqual([false, false, false, false]);
  });

  /** The real room force of a KDF mirror (it carries aircraft), ordered once; returns what `order` queued. */
  function orderedForce(formation: Parameters<typeof order>[3]) {
    const { sim, typeOf, map } = world('beit_sahwan_outskirts', 1000);
    const { sideOfEnd, factions, ends } = layoutOf(['kdf', 'kdf']);
    const force = versusSpawns(sim, typeOf, versusAnchors(map), factions, ends, [undefined, undefined], roomReserved(map, factions));
    const queued: Command[] = [];
    sim.queueCommand = ((q) => (c: Command) => { queued.push(c); q(c); })(sim.queueCommand.bind(sim));
    order(sim, (side) => force.bySide[side], sideOfEnd, formation);
    const air = (id: number): boolean => sim.unitTypes[sim.state.typeIdx[id]].isAir;
    return { sim, force, sideOfEnd, queued, air };
  }
  const attackMoves = (queued: Command[]) => queued.map((c) => {
    if (c.kind !== 'attackMove') throw new Error(`unexpected ${c.kind}`);
    return c;
  });

  it('a one-end arm: the formed end sends one order carrying the formation, the loose end sends its ground and then its aircraft apart (Q2)', () => {
    const { force, sideOfEnd, queued, air } = orderedForce({ id: 'attack', ends: [true, false] });
    // Not vacuous: each side fields aircraft AND ground units, so the split has two non-empty halves.
    for (const side of [0, 1] as const) {
      expect(force.bySide[side].filter(air).length, `side ${side} aircraft`).toBeGreaterThan(0);
      expect(force.bySide[side].filter((id) => !air(id)).length, `side ${side} ground`).toBeGreaterThan(0);
    }
    const cmds = attackMoves(queued);
    expect(cmds).toHaveLength(3);
    const [formed, ground, aloft] = cmds;
    // The formed (friendly) end: one command, every id, the formation named.
    expect(formed.formation).toBe('attack');
    expect([...formed.ids].sort((a, b) => a - b)).toEqual([...force.bySide[sideOfEnd[0]]].sort((a, b) => a - b));
    // The loose end: ground first, then aircraft, no formation, the same point.
    expect(ground.ids.length).toBeGreaterThan(0);
    expect(ground.ids.some(air)).toBe(false);
    expect(aloft.ids.length).toBeGreaterThan(0);
    expect(aloft.ids.every(air)).toBe(true);
    expect('formation' in ground).toBe(false);
    expect('formation' in aloft).toBe(false);
    expect([ground.x, ground.y]).toEqual([aloft.x, aloft.y]);
    expect([...ground.ids, ...aloft.ids].sort((a, b) => a - b)).toEqual([...force.bySide[sideOfEnd[1]]].sort((a, b) => a - b));
    // And from the other end: the hostile carries it, the friendly splits.
    const flipped = attackMoves(orderedForce({ id: 'attack', ends: [false, true] }).queued);
    expect(flipped.map((c) => c.formation)).toEqual([undefined, undefined, 'attack']);
  });

  it('with no formation, and with both ends formed, each end still sends exactly one order (the base arm and (b) are unchanged)', () => {
    const none = orderedForce(undefined);
    expect(none.force.bySide[0].filter(none.air).length).toBeGreaterThan(0);
    const plain = attackMoves(none.queued);
    expect(plain).toHaveLength(2);
    expect(plain.every((c) => !('formation' in c))).toBe(true);
    // Aircraft ride inside the one order, as before.
    expect(plain.every((c) => c.ids.some(none.air) && c.ids.some((id) => !none.air(id)))).toBe(true);
    const both = attackMoves(orderedForce({ id: 'attack', ends: [true, true] }).queued);
    expect(both).toHaveLength(2);
    expect(both.map((c) => c.formation)).toEqual(['attack', 'attack']);
  });

  it('rides on every game the run plays, controls included, and --formation-end picks the end', () => {
    const seen: (unknown)[] = [];
    const spy: PlayFn = (m, a, sd, o) => { seen.push(o?.formation); return play(m, a, sd, o); };
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(main(['--maps=tel_marum', '--seeds=1', '--arr=kdf/kdf', '--formation=attack'], spy)).toBe(0);
    expect(seen.length).toBeGreaterThanOrEqual(4);
    expect(seen.every((f) => JSON.stringify(f) === JSON.stringify({ id: 'attack', ends: [true, true] }))).toBe(true);
    seen.length = 0;
    expect(main(['--maps=tel_marum', '--seeds=1', '--arr=kdf/kdf', '--formation=attack', '--formation-end=hostile'], spy)).toBe(0);
    expect(seen.every((f) => JSON.stringify(f) === JSON.stringify({ id: 'attack', ends: [false, true] }))).toBe(true);
    seen.length = 0;
    expect(main(['--maps=tel_marum', '--seeds=1', '--arr=kdf/kdf'], spy)).toBe(0);
    expect(seen.every((f) => f === undefined)).toBe(true);
  }, FULL_GAMES_TIMEOUT_MS);

  it('refuses what would silently play a plain order', () => {
    expect(() => main(['--formation=nosuch'])).toThrow(/not a shipped formation/);
    expect(() => main(['--formation=ambush'])).toThrow(/move formation/);
    expect(() => main(['--formation-end=friendly'])).toThrow(/give --formation/);
    expect(() => main(['--formation=attack', '--formation-end=both'])).toThrow(/friendly or hostile/);
  });
});

describe('seed sets, one tunnel cell and per-seed files (GH-859 P1b Task 7, the S4 gate\'s instruments)', () => {
  let dir = '';
  afterEach(() => { vi.restoreAllMocks(); if (dir !== '') rmSync(dir, { recursive: true, force: true }); dir = ''; });
  const tmp = (name: string): string => {
    if (dir === '') dir = mkdtempSync(join(tmpdir(), 'versus-probe-'));
    return join(dir, name);
  };
  const quiet = (): void => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  };
  const read = (path: string): PerSeedFile => {
    const { file, faults } = parsePerSeed(JSON.parse(readFileSync(path, 'utf8')) as unknown, path);
    expect(faults).toEqual([]);
    return file;
  };
  const base = ['--maps=tel_marum', '--arr=kdf/kdf', '--seeds=2'];

  it('--seed-from=192 --seeds=2 plays seedOf(192) and seedOf(193), and only those in the table', () => {
    // Literals: 1000 + 7919 * 192 and 1000 + 7919 * 193.
    expect(seedOf(192)).toBe(1_521_448);
    expect(seedOf(193)).toBe(1_529_367);
    quiet();
    const seen: number[] = [];
    const spy: PlayFn = (m, a, sd, o) => { seen.push(sd); return play(m, a, sd, o); };
    const out = tmp('b.json');
    expect(main([...base, '--seed-from=192', `--per-seed=${out}`], spy)).toBe(0);
    // The controls keep their own seed (seedOf(0)); every other game is the table's.
    expect(seen.filter((sd) => sd !== seedOf(0))).toEqual([1_521_448, 1_529_367]);
    const f = read(out);
    expect(f).toMatchObject({ schema: PER_SEED_SCHEMA, seedFrom: 192, seeds: 2, rules: 'room', capSeconds: 600, formation: null });
    expect(f.cells).toHaveLength(1);
    expect(f.cells[0].rows.map((r) => [r.n, r.seed])).toEqual([[192, 1_521_448], [193, 1_529_367]]);
  }, FULL_GAMES_TIMEOUT_MS);

  it('a set-B game is not the set-A game at the same index', () => {
    quiet();
    const a = tmp('a.json');
    const b = tmp('b.json');
    expect(main([...base, `--per-seed=${a}`])).toBe(0);
    // From 194 since GH-3293 (was 192): seeds 1 and 193 now happen to end alike, side 1 by annihilation at 2260.
    expect(main([...base, '--seed-from=194', `--per-seed=${b}`])).toBe(0);
    const ra = read(a).cells[0].rows;
    const rb = read(b).cells[0].rows;
    expect(ra.map((r) => r.n)).toEqual([0, 1]);
    for (let i = 0; i < 2; i++) {
      expect([rb[i].winner, rb[i].by, rb[i].ticks], `index ${i}`).not.toEqual([ra[i].winner, ra[i].by, ra[i].ticks]);
    }
  }, FULL_GAMES_TIMEOUT_MS);

  it('--per-seed marks a one-end arm with looseAir, and no other arm (so the S4 gate cannot pair a file from before Q2)', () => {
    quiet();
    const fileOf = (extra: string[]): PerSeedFile => {
      const out = tmp(`f${extra.join('')}.json`);
      expect(main([...base, '--seeds=1', ...extra, `--per-seed=${out}`])).toBe(0);
      return read(out);
    };
    expect(fileOf(['--formation=attack', '--formation-end=friendly']).formation).toEqual({ id: 'attack', ends: [true, false], looseAir: 'separate' });
    expect(fileOf(['--formation=attack', '--formation-end=hostile']).formation).toEqual({ id: 'attack', ends: [false, true], looseAir: 'separate' });
    expect(fileOf(['--formation=attack']).formation).toEqual({ id: 'attack', ends: [true, true] });
    const plain = fileOf([]);
    expect(plain.formation).toBeNull();
    // GH-2294: a run with none of the override flags records four nulls, which the S4 gate pairs with an old file.
    expect(plain.overrides).toEqual({ start: null, popCap: null, rateScalePercent: null, rescueBuy: null });
    // The reader keeps the mark and refuses a value it does not know.
    const raw = { schema: PER_SEED_SCHEMA, seedFrom: 0, seeds: 0, rules: 'room', capSeconds: 600, cells: [] };
    expect(parsePerSeed({ ...raw, formation: { id: 'attack', ends: [true, false], looseAir: 'separate' } }, 'x').file.formation).toEqual({ id: 'attack', ends: [true, false], looseAir: 'separate' });
    expect(parsePerSeed({ ...raw, formation: { id: 'attack', ends: [true, false], looseAir: 'plain' } }, 'x').faults.join('\n')).toContain('looseAir');
  }, FULL_GAMES_TIMEOUT_MS);

  it('records each override flag as given and null when it was not (GH-2294, M-6), field by field', () => {
    expect(perSeedOverridesOf({}, undefined)).toEqual({ start: null, popCap: null, rateScalePercent: null, rescueBuy: null });
    expect(perSeedOverridesOf({ start: [2400, 3840] }, undefined)).toEqual({ start: [2400, 3840], popCap: null, rateScalePercent: null, rescueBuy: null });
    expect(perSeedOverridesOf({ popCap: [60, 80] }, undefined)).toEqual({ start: null, popCap: [60, 80], rateScalePercent: null, rescueBuy: null });
    expect(perSeedOverridesOf({ rateScalePercent: 0 }, undefined)).toEqual({ start: null, popCap: null, rateScalePercent: 0, rescueBuy: null });
    expect(perSeedOverridesOf({}, 'opening')).toEqual({ start: null, popCap: null, rateScalePercent: null, rescueBuy: 'opening' });
  });

  it('--per-seed writes one row per seed per cell, each the game the probe played', () => {
    quiet();
    const out = tmp('p.json');
    expect(main(['--maps=tel_marum', '--arr=kdf/kdf,kdf/sarim', '--seeds=3', `--per-seed=${out}`])).toBe(0);
    const f = read(out);
    expect(f.cells.map((c) => c.key)).toEqual(['tel_marum kdf/kdf placed', 'tel_marum KDF friendly placed']);
    expect(f.cells.map((c) => c.rows.length)).toEqual([3, 3]);
    expect(f.cells[1].rows.map((r) => r.n)).toEqual([0, 1, 2]);
    const g = play('tel_marum', ['kdf', 'sarim'], seedOf(2));
    expect(f.cells[1].rows[2]).toEqual({ n: 2, seed: seedOf(2), winner: g.winner, by: g.by, ticks: g.ticks });
  }, FULL_GAMES_TIMEOUT_MS);

  it('writes nothing when the self-check fails, and says where it wrote when it passes', () => {
    const out = tmp('never.json');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const swapped: PlayFn = (m, a, s, o) => {
      const g = play(m, a, s, o);
      return { ...g, winner: g.winner === null ? null : g.winner === 0 ? 1 : 0 };
    };
    expect(main([...base, `--per-seed=${out}`], swapped)).toBe(2);
    expect(existsSync(out)).toBe(false);
    log.mockClear();
    expect(main(['--maps=tel_marum', '--arr=kdf/kdf', '--seeds=1', `--per-seed=${out}`])).toBe(0);
    expect(log.mock.calls.flat().join('\n')).toContain(`per-seed file: ${out} (1 cell(s), 1 games)`);
  }, FULL_GAMES_TIMEOUT_MS);

  it('--tunnel-cell=answer plays exactly one cell and no routeless twin', () => {
    const only = playTunnelCells('tel_marum', ['kdf', 'sarim'], 1, CAP_TICKS_DEFAULT, play, { only: 'answer' });
    expect(TUNNEL_CELLS.map((c) => only.cells[c].length)).toEqual([0, 0, 1, 0]);
    expect(only.routeless).toEqual([]);
    expect(only.cells.answer[0].tun?.entered).toBeGreaterThan(0);
    // And through main: one game in the tunnel arm, one cell in the file.
    quiet();
    const tunnelGames: (string | undefined)[] = [];
    const spy: PlayFn = (m, a, sd, o) => { if (o?.tunnels !== undefined) tunnelGames.push(o.tunnels); return play(m, a, sd, o); };
    const out = tmp('t.json');
    expect(main(['--tunnels', '--tunnel-cell=answer', '--maps=tel_marum', '--arr=kdf/sarim', '--seeds=1', `--per-seed=${out}`], spy)).toBe(0);
    expect(tunnelGames).toEqual(['answer']);
    const f = read(out);
    expect(f.cells.map((c) => [c.key, c.world, c.rows.length])).toEqual([['tel_marum KDF friendly tunnel-answer', 'tunnel-answer', 1]]);
  }, FULL_GAMES_TIMEOUT_MS);

  it('one cell alone is checked for what it can prove: it took a unit below, or (off) it did not', () => {
    const tun = { entered: 0, stalled: 0, surfaced: 0, raids: 0, exits: 0, identified: 0, charges: 0, collapsed: 0, collapseKills: 0 };
    const g = (entered: number): Played => ({ winner: 0, by: 'annihilation', ticks: 1200, econ: { built: [1, 1], purse: [0, 0] }, tun: { ...tun, entered } });
    const cells = (only: (typeof TUNNEL_CELLS)[number], entered: number) => {
      const c = { off: [], noAnswer: [], answer: [], turtle: [] } as Record<(typeof TUNNEL_CELLS)[number], Played[]>;
      c[only] = [g(entered)];
      return { cells: c, routeless: [] };
    };
    expect(tunnelSelfCheck('tel_marum', ['kdf', 'sarim'], cells('answer', 4))).toEqual([]);
    expect(tunnelSelfCheck('tel_marum', ['kdf', 'sarim'], cells('answer', 0))).toHaveLength(1);
    expect(tunnelSelfCheck('tel_marum', ['kdf', 'sarim'], cells('turtle', 0))).toHaveLength(1);
    expect(tunnelSelfCheck('tel_marum', ['kdf', 'sarim'], cells('off', 0))).toEqual([]);
    expect(tunnelSelfCheck('tel_marum', ['kdf', 'sarim'], cells('off', 2))).toHaveLength(1);
    // Nothing played is a fault, not a vacuous pass.
    expect(tunnelSelfCheck('tel_marum', ['kdf', 'sarim'], { cells: { off: [], noAnswer: [], answer: [], turtle: [] }, routeless: [] })).toHaveLength(1);
  });

  it('refuses what it cannot play', () => {
    expect(() => main(['--seed-from=-1'])).toThrow(/--seed-from/);
    expect(() => main(['--seed-from=1.5'])).toThrow(/--seed-from/);
    expect(() => main(['--tunnels', '--tunnel-cell=bogus'])).toThrow(/--tunnel-cell/);
    expect(() => main(['--economy', '--tunnel-cell=answer'])).toThrow(/give --tunnels/);
    expect(() => main(['--per-seed='])).toThrow(/--per-seed/);
  });
});

// The rescue arm (GH-707, the lead, 30 Oct 2026). LITERALS throughout.
describe('the rescue arm', () => {
  const room = (start?: [number, number]) => {
    const w = withOverrides(start === undefined ? {} : { start }, () => buildMatchWorld(roomConfig('tel_marum', ['kdf', 'sarim'], 1000)));
    const rt = w.runtime;
    if (rt === null) throw new Error('no runtime');
    return { w, rt };
  };
  const typeIdx = (w: ReturnType<typeof room>['w'], id: string): number => w.sim.unitTypes.findIndex((t) => t.id === id);
  /** One KDF rifle squad of the probe's own making, at `x` tiles from the KDF anchor along the row, hit until a man falls DOWN. Returns that man. */
  const downManAt = (w: ReturnType<typeof room>['w'], dx: number): number => {
    const [ax, ay] = w.anchors[w.endOfSide[0]];
    const squad = w.sim.spawn(typeIdx(w, 'inf_squad'), 0, fx.from(ax + dx + 0.5), fx.from(ay + 0.5));
    const before = w.sim.entityCount;
    const shooter = w.bySide[1][0];
    for (let k = 0; k < 20 && w.sim.entityCount === before; k++) {
      (w.sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage(squad, fx.fromInt(100), shooter);
    }
    expect(w.sim.entityCount, 'a man went down').toBeGreaterThan(before);
    return before;
  };
  const menu0 = doctrines.kdf.menu; // the same array the harness pushes the medic onto

  it('the plan does not count the medic team as armed: a fresh 3000 purse never buys one, though it is on the menu and carries carbines', () => {
    const { rt, w } = room([3000, 4800]);
    expect(menu0).toContain('inf_medic_squad');
    const bought = planRound(rt, w.sim, menu0, forceMixOf('kdf'), 0, 'off');
    expect(bought).toEqual(['yahalom_squad', 'mbt_lavi', 'ifv_namer', 'apc_eitan', 'inf_squad', 'at_team']);
    expect(bought).not.toContain('inf_medic_squad');
  });

  it('planRescueBuy: nothing while no man is down; one team once he is; never a second while one is queued; Sarim never', () => {
    const { rt, w } = room();
    expect(planRescueBuy(rt, w.sim, menu0, 0)).toBeNull(); // nobody down
    downManAt(w, 2);
    const purse = rt.logisticsOf(0);
    expect(planRescueBuy(rt, w.sim, menu0, 0)).toBe('inf_medic_squad');
    expect(rt.logisticsOf(0)).toBe(purse - 295);
    expect(planRescueBuy(rt, w.sim, menu0, 0)).toBeNull(); // one at a time: it is queued now
    // Sarim has men down too, and no rescue unit on its menu.
    const sarimMan = w.bySide[1][0];
    (w.sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage(sarimMan, fx.fromInt(100), w.bySide[0][0]);
    expect(planRescueBuy(rt, w.sim, doctrines.sarim.menu, 1)).toBeNull();
  });

  it('after, before, save: the medic comes after the combat purchases, before them, or the combat purchases are HELD for it', () => {
    // 3000 purse: the combat plan spends it down to 156, which cannot cover the medic (295): `after` buys none.
    const a = room([3000, 4800]);
    downManAt(a.w, 2);
    expect(planRound(a.rt, a.w.sim, menu0, forceMixOf('kdf'), 0, 'after')).not.toContain('inf_medic_squad');
    // `before` puts it first.
    const b = room([3000, 4800]);
    downManAt(b.w, 2);
    expect(planRound(b.rt, b.w.sim, menu0, forceMixOf('kdf'), 0, 'before')[0]).toBe('inf_medic_squad');
    // 250 purse, man down: `after` spends it on a combat unit; `save` holds the round (the medic is 295) and buys nothing.
    const c = room([250, 4800]);
    downManAt(c.w, 2);
    const after = planRound(c.rt, c.w.sim, menu0, forceMixOf('kdf'), 0, 'after');
    expect(after.length).toBeGreaterThan(0);
    const d = room([250, 4800]);
    downManAt(d.w, 2);
    expect(planRound(d.rt, d.w.sim, menu0, forceMixOf('kdf'), 0, 'save')).toEqual([]);
    expect(d.rt.logisticsOf(0)).toBe(250);
  });

  it('after: with nothing armed left to buy the medic is bought (the positive case); off never buys it', () => {
    const a = room();
    downManAt(a.w, 2);
    expect(planRound(a.rt, a.w.sim, ['inf_medic_squad'], new Map(), 0, 'after')).toEqual(['inf_medic_squad']);
    const b = room();
    downManAt(b.w, 2);
    expect(planRound(b.rt, b.w.sim, ['inf_medic_squad'], new Map(), 0, 'off')).toEqual([]);
  });

  it('rescueRound sends an idle medic to the nearest man down, and not into fire, not twice, not while he carries', () => {
    const { w } = room();
    const [ax, ay] = w.anchors[w.endOfSide[0]];
    const medic = w.sim.spawn(typeIdx(w, 'inf_medic_squad'), 0, fx.from(ax + 0.5), fx.from(ay + 0.5));
    expect(rescueRound(w.sim, 0)).toBe(0); // nobody down
    const near = downManAt(w, 3);
    downManAt(w, 6); // a second, farther
    expect(rescueRound(w.sim, 0)).toBe(1);
    w.sim.tick();
    expect([w.sim.state.medState[medic], w.sim.state.medTarget[medic]]).toEqual([MED_TO_WOUNDED_ORDERED, near]);
    expect(rescueRound(w.sim, 0)).toBe(0); // he is on a job: not re-ordered
  });

  it('rescueRound does not order a medic who carries a man, even while his state reads idle', () => {
    const { w } = room();
    const [ax, ay] = w.anchors[w.endOfSide[0]];
    const medic = w.sim.spawn(typeIdx(w, 'inf_medic_squad'), 0, fx.from(ax + 0.5), fx.from(ay + 0.5));
    const aboard = downManAt(w, 3);
    downManAt(w, 6);
    expect(w.sim.embarkAtSpawn(medic, aboard)).toBe(true);
    expect(w.sim.state.medState[medic]).toBe(0);
    expect(rescueRound(w.sim, 0)).toBe(0);
  });

  it('rescueRound sends nobody to a man with an armed enemy within RESCUE_SAFE_TILES of him (a constructed failing input), and goes once it is gone', () => {
    expect(RESCUE_SAFE_TILES).toBe(10);
    const { w } = room();
    const [ax, ay] = w.anchors[w.endOfSide[0]];
    w.sim.spawn(typeIdx(w, 'inf_medic_squad'), 0, fx.from(ax + 0.5), fx.from(ay + 0.5));
    const man = downManAt(w, 3);
    // A Sarim rifle squad 4 tiles from him: under fire.
    const foe = w.sim.spawn(typeIdx(w, 'sarim_rifles'), 1, fx.from(ax + 3 + 4 + 0.5), fx.from(ay + 0.5));
    expect(rescueRound(w.sim, 0)).toBe(0);
    w.sim.debugKill(foe);
    expect(rescueRound(w.sim, 0)).toBe(1);
    void man;
  });

  it('reserve: the combat purchases leave the medic\'s price in the purse for the first minute; the first man down buys the medic; the reserve is released after the window', () => {
    // A fresh 1500 purse (the KDF opening), nobody down: the combat plan spends it down to the 295 the reserve keeps.
    const a = room();
    expect(RESCUE_RESERVE_SECONDS).toBe(60);
    expect(reserveOf(a.rt, a.w.sim, menu0, 0)).toBe(295);
    const bought = planRound(a.rt, a.w.sim, menu0, forceMixOf('kdf'), 0, 'reserve');
    expect(bought).not.toContain('inf_medic_squad');
    expect(bought.length).toBeGreaterThan(0);
    expect(a.rt.logisticsOf(0)).toBeGreaterThanOrEqual(295);
    // CONTROL (the other half of the falsification): the same room under `off` spends below 295.
    const b = room();
    planRound(b.rt, b.w.sim, menu0, forceMixOf('kdf'), 0, 'off');
    expect(b.rt.logisticsOf(0)).toBeLessThan(295);
    // A man down: the next round buys the medic FIRST, from that reserve.
    downManAt(a.w, 2);
    const next = planRound(a.rt, a.w.sim, menu0, forceMixOf('kdf'), 0, 'reserve');
    expect(next[0]).toBe('inf_medic_squad');
    expect(reserveOf(a.rt, a.w.sim, menu0, 0)).toBe(0); // bought: nothing left to hold back for
    // Sarim has no rescue unit on its menu: it holds nothing back.
    expect(reserveOf(a.rt, a.w.sim, doctrines.sarim.menu, 1)).toBe(0);
    // After the window the reserve is released.
    const c = room();
    for (let i = 0; i < RESCUE_RESERVE_SECONDS * 20; i++) c.w.sim.tick();
    expect(reserveOf(c.rt, c.w.sim, menu0, 0)).toBe(0);
  }, 60_000);

  it('opening buys the medic in the first round with nobody down, once; `before` waits for a man to be down', () => {
    const a = room();
    expect(planRound(a.rt, a.w.sim, menu0, forceMixOf('kdf'), 0, 'opening')[0]).toBe('inf_medic_squad');
    const b = room();
    expect(planRound(b.rt, b.w.sim, menu0, forceMixOf('kdf'), 0, 'before')).not.toContain('inf_medic_squad');
    // A later round with the medic dead (none living or queued) and nobody down: `opening` does not buy a second.
    const c = room([3000, 4800]);
    for (let i = 0; i < ORDER_EVERY_TICKS; i++) c.w.sim.tick();
    expect(planRound(c.rt, c.w.sim, menu0, forceMixOf('kdf'), 0, 'opening')).not.toContain('inf_medic_squad');
  }, 60_000);

  it('rescueRound walks an idle medic to his station behind the line, leaves him once there, and does not re-order a walking one', () => {
    expect(MEDIC_STATION_BACK_TILES).toBe(5);
    expect(MEDIC_STATION_SLACK_TILES).toBe(4);
    const { w } = room();
    const camp = w.anchors[w.endOfSide[0]];
    const medic = w.sim.spawn(typeIdx(w, 'inf_medic_squad'), 0, fx.from(camp[0] + 0.5), fx.from(camp[1] + 0.5));
    // The line is the side's armed units: put one 20 tiles out along the row, remove the rest, so the station is known.
    const line = w.bySide[0].filter((id) => w.sim.state.alive[id] === 1);
    for (const id of line) w.sim.debugKill(id);
    const front = w.sim.spawn(typeIdx(w, 'inf_squad'), 0, fx.from(camp[0] + 20.5), fx.from(camp[1] + 0.5));
    const x0 = w.sim.state.posX[medic];
    expect(rescueRound(w.sim, 0)).toBe(0); // no camp given: no station walk (the placed-force worlds)
    expect(rescueRound(w.sim, 0, camp)).toBe(1);
    for (let i = 0; i < 40; i++) w.sim.tick();
    expect(w.sim.state.moving[medic]).toBe(1);
    expect(w.sim.state.posX[medic]).toBeGreaterThan(x0); // toward the line
    expect(rescueRound(w.sim, 0, camp)).toBe(0); // walking: not re-ordered
    // Within the slack of his station: left alone. The station is 5 tiles behind the line, toward the camp.
    const there = room().w;
    const c2 = there.anchors[there.endOfSide[0]];
    for (const id of there.bySide[0]) there.sim.debugKill(id);
    there.sim.spawn(typeIdx(there, 'inf_squad'), 0, fx.from(c2[0] + 20.5), fx.from(c2[1] + 0.5));
    const m2 = there.sim.spawn(typeIdx(there, 'inf_medic_squad'), 0, fx.from(c2[0] + 15.5), fx.from(c2[1] + 0.5));
    void m2; void front;
    expect(rescueRound(there.sim, 0, c2)).toBe(0);
    // No standing armed unit left: no line, no station.
    for (let i = 0; i < there.sim.entityCount; i++) if (there.sim.state.alive[i] === 1 && there.sim.state.side[i] === 0 && there.sim.unitTypes[there.sim.state.typeIdx[i]].rescue == null) there.sim.debugKill(i);
    expect(rescueRound(there.sim, 0, c2)).toBe(0);
  }, 60_000);

  it('rescueRound goes to a man with an enemy near him when the front has moved past him (his own line is nearer the enemy), not when it has not', () => {
    expect(RESCUE_FRONT_MARGIN_TILES).toBe(3);
    const { w } = room();
    const [ax, ay] = w.anchors[w.endOfSide[0]];
    for (const id of w.bySide[0]) w.sim.debugKill(id);
    w.sim.spawn(typeIdx(w, 'inf_medic_squad'), 0, fx.from(ax + 0.5), fx.from(ay + 0.5));
    downManAt(w, 3);
    // A Sarim rifle squad 6 tiles from him: inside RESCUE_SAFE_TILES; none of his own armed units stands anywhere near.
    const foe = w.sim.spawn(typeIdx(w, 'sarim_rifles'), 1, fx.from(ax + 3 + 6 + 0.5), fx.from(ay + 0.5));
    expect(rescueRound(w.sim, 0)).toBe(0);
    // His own rifle squad 1 tile from the foe, 5 tiles nearer it than he is: the front is past him.
    const ours = w.sim.spawn(typeIdx(w, 'inf_squad'), 0, fx.from(ax + 3 + 6 - 1 + 0.5), fx.from(ay + 0.5));
    expect(rescueRound(w.sim, 0)).toBe(1);
    // CONTROL: it is the line that makes the difference, not the foe leaving.
    w.sim.debugKill(ours);
    expect(w.sim.state.alive[foe]).toBe(1);
  }, 60_000);

  it('a rescue unit is left out of the attack-move, so the next re-order does not take it off the job', () => {
    const { w } = room();
    const [ax, ay] = w.anchors[w.endOfSide[0]];
    const medic = w.sim.spawn(typeIdx(w, 'inf_medic_squad'), 0, fx.from(ax + 0.5), fx.from(ay + 0.5));
    const squad = w.bySide[0][0];
    const marchers = marchersOf(w.sim, 0);
    expect(marchers).toContain(squad);
    expect(marchers).not.toContain(medic);
    expect(marchersOf(w.sim, 0, (id) => id === squad)).not.toContain(squad); // a unit the tunnel plan holds is still held
    // And a game with the opening buy delivers its one medic team.
    const g = play('tel_marum', ['kdf', 'sarim'], seedOf(0), { economy: true, rescueBuy: 'opening', capTicks: 4 * ORDER_EVERY_TICKS });
    expect(g.econ?.rescue?.[0]).toBe(1);
  }, 60_000);

  it('--rescue-buy is validated and needs --economy', () => {
    expect(() => main(['--economy', '--rescue-buy=often'])).toThrow(/not reserve, after, before, save, opening or off/);
    expect(() => main(['--rescue-buy=after'])).toThrow(/needs --economy/);
  });
});

describe('the rescue arm on the shipped menu (GH-707, 3 Nov 2026)', () => {
  it('the medic team is on the KDF menu as shipped; a plain economy run buys one (the default arm), `after` and `off` buy none, and the menu is left as it was', () => {
    const logged: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { logged.push(a.join(' ')); });
    const menu = [...doctrines.kdf.menu];
    expect(menu).toContain('inf_medic_squad');
    expect(RESCUE_BUY_DEFAULT).toBe('opening');
    const row = (flags: string[]): string => {
      logged.length = 0;
      expect(main(['--economy', '--maps=wadi_tarfan', '--seeds=1', '--arr=sarim/kdf', ...flags])).toBe(0);
      return logged.find((l) => l.startsWith('wadi_tarfan')) ?? '';
    };
    expect(row([])).toMatch(/\s1\.0\/\d\.\d\/\d\.\d\s/); // med/adm/rej: one medic team a game
    expect(row(['--rescue-buy=opening'])).toMatch(/\s1\.0\/\d\.\d\/\d\.\d\s/);
    // The ruled rule and the unbought control read the same as main: no medic team.
    expect(row(['--rescue-buy=after'])).toMatch(/\s0\.0\/0\.0\/0\.0\s/);
    expect(row(['--rescue-buy=off'])).toMatch(/\s0\.0\/0\.0\/0\.0\s/);
    expect(logged.some((l) => l.includes('the default is opening'))).toBe(true);
    expect(doctrines.kdf.menu).toEqual(menu);
  }, 240_000);
});

describe('the aircraft-only end rule in the placed-force world (GH-2298)', () => {
  // The constructed stall: the friendly end keeps only its aircraft (the KDF force's heli_peten and recon drones) and nobody is ordered, so
  // nothing closes the distance and nothing but a rule can end the game. 1,200 is the room's grace (`AIR_ONLY_GRACE_TICKS`), a literal here.
  const stall = { capTicks: 1600, airOnlyEnd: 0 as const, orders: false };
  afterEach(() => { vi.restoreAllMocks(); });

  it('under the flag the aircraft-only end loses at the grace, as airOnly; without it the same board runs to the cap', () => {
    const on = play('tel_marum', ['kdf', 'kdf'], seedOf(0), { ...stall, airOnly: true });
    expect(on.winner).toBe(1);
    expect(on.by).toBe('airOnly');
    expect(on.ticks).toBeGreaterThanOrEqual(1200);
    expect(on.ticks).toBeLessThanOrEqual(1200 + DECIDE_EVERY_TICKS);
    expect(play('tel_marum', ['kdf', 'kdf'], seedOf(0), stall)).toMatchObject({ by: 'cap', ticks: 1600 });
    // The hostile end the same way round: the END is read back, not the side.
    expect(play('tel_marum', ['kdf', 'kdf'], seedOf(0), { ...stall, airOnlyEnd: 1, airOnly: true })).toMatchObject({ winner: 0, by: 'airOnly' });
    // Both ends aircraft-only: both clocks run out on the same tick, `outcomeOf` reads a mutual draw, and the probe names the rule.
    const both = play('tel_marum', ['kdf', 'kdf'], seedOf(0), { ...stall, airOnlyEnd: 'both', airOnly: true });
    expect(both).toMatchObject({ winner: null, by: 'airOnly' });
    expect(both.ticks).toBeLessThanOrEqual(1200 + DECIDE_EVERY_TICKS);
    expect(play('tel_marum', ['kdf', 'kdf'], seedOf(0), { ...stall, airOnlyEnd: 'both' })).toMatchObject({ by: 'cap', ticks: 1600 });
  }, FULL_GAMES_TIMEOUT_MS);

  it('the control refuses an end with no aircraft to keep (the Sarim force has none)', () => {
    expect(() => play('tel_marum', ['sarim', 'kdf'], seedOf(0), { ...stall, airOnly: true })).toThrow(/no aircraft/);
  });

  it('finish names the rule: a win with cause air_only, and a mutual draw only when both clocks ran out', () => {
    const ends = [0, 1] as const;
    expect(finish({ kind: 'won', side: 1, by: 'annihilation', cause: 'air_only' }, 1200, ends)).toEqual({ winner: 1, by: 'airOnly', ticks: 1200 });
    expect(finish({ kind: 'won', side: 1, by: 'annihilation' }, 900, ends)).toEqual({ winner: 1, by: 'annihilation', ticks: 900 });
    expect(finish({ kind: 'draw', by: 'mutual' }, 1220, ends, true)).toEqual({ winner: null, by: 'airOnly', ticks: 1220 });
    expect(finish({ kind: 'draw', by: 'mutual' }, 1220, ends, false)).toEqual({ winner: null, by: 'mutual', ticks: 1220 });
    // Both clocks, not either: one side's alone is not the rule deciding a draw.
    const lost = (sides: (0 | 1)[]) => ({ airOnlyLost: (side: 0 | 1) => sides.includes(side) });
    expect([bothAirLost(lost([0, 1])), bothAirLost(lost([0])), bothAirLost(lost([1])), bothAirLost(lost([]))]).toEqual([true, false, false, false]);
  });

  it('--air-only names the column and marks the per-seed file; a default run does neither; --economy refuses it', () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((m: unknown) => { lines.push(String(m)); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), 'versus-probe-air-'));
    try {
      const on = join(dir, 'on.json');
      const off = join(dir, 'off.json');
      // The flag rides on every game, the controls included: a spy sees it on each call.
      const seen: (boolean | undefined)[] = [];
      const spy: PlayFn = (m, a, sd, o) => { seen.push(o?.airOnly); return play(m, a, sd, o); };
      expect(main(['--maps=tel_marum', '--arr=kdf/kdf', '--seeds=1', '--air-only', `--per-seed=${on}`], spy)).toBe(0);
      expect(seen.length).toBeGreaterThan(1);
      expect(seen.every((x) => x === true)).toBe(true);
      expect(lines.some((l) => l.includes('annih/stale/cap/mutual/air'))).toBe(true);
      expect(lines.some((l) => l.startsWith('aircraft-only rule: on'))).toBe(true);
      const read = (p: string) => parsePerSeed(JSON.parse(readFileSync(p, 'utf8')) as unknown, p);
      expect(read(on).file.airOnly).toBe(true);
      lines.length = 0;
      const seenOff: (boolean | undefined)[] = [];
      expect(main(['--maps=tel_marum', '--arr=kdf/kdf', '--seeds=1', `--per-seed=${off}`], (m, a, sd, o) => { seenOff.push(o?.airOnly); return play(m, a, sd, o); })).toBe(0);
      expect(seenOff.every((x) => x === undefined)).toBe(true);
      expect(lines.some((l) => l.includes('/air') || l.includes('aircraft-only'))).toBe(false);
      expect('airOnly' in read(off).file).toBe(false);
      expect(read(off).faults).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(() => main(['--economy', '--air-only'])).toThrow(/plays it already/);
  }, FULL_GAMES_TIMEOUT_MS);

  it('the per-seed reader accepts the airOnly finish and the file mark, and refuses any other mark', () => {
    const raw = { schema: PER_SEED_SCHEMA, seedFrom: 0, seeds: 1, rules: 'room', capSeconds: 600, formation: null, cells: [{ key: 'k', map: 'tel_marum', arr: 'kdf/kdf', world: 'placed', rows: [{ n: 0, seed: 1000, winner: 1, by: 'airOnly', ticks: 1200 }] }] };
    expect(parsePerSeed(raw, 'x').faults).toEqual([]);
    expect(parsePerSeed(raw, 'x').file.cells[0].rows[0].by).toBe('airOnly');
    expect(parsePerSeed({ ...raw, airOnly: true }, 'x').file.airOnly).toBe(true);
    expect(parsePerSeed({ ...raw, airOnly: false }, 'x').faults.join('\n')).toContain('airOnly');
    const unknown = { ...raw, cells: [{ ...raw.cells[0], rows: [{ ...raw.cells[0].rows[0], by: 'airborne' }] }] };
    expect(parsePerSeed(unknown, 'x').faults).toHaveLength(1);
  });
});

// GH-2990: a map with a Sarim table of its own is rebuilt toward the force it fields THERE. The plan's mix is where a table's reading in an economy room comes
// from as much as the start itself: read through the generic mix, the wadi_tarfan and wadi_tarfan_l economy cells were not the games the tables were measured on.
describe('the build plan follows the map\'s own force table (GH-2990)', () => {
  const mixOn = (map: 'wadi_tarfan' | 'wadi_tarfan_l' | 'tel_marum' | 'milh_flats', faction: 'kdf' | 'sarim') => forceMixOf(faction, buildMatchWorld(roomConfig(map, ['kdf', 'sarim'], 1)).anchors);
  it('one rocket battery on wadi_tarfan, fifteen Kornet teams on wadi_tarfan_l, and the generic mix everywhere else and with no seats given', () => {
    expect(Object.fromEntries(forceMixOf('sarim'))).toEqual({ sarim_rifles: 2, atgm_cell: 14, gun_truck: 6, manpad_team: 2, rocket_battery: 2 });
    expect(Object.fromEntries(mixOn('wadi_tarfan', 'sarim'))).toEqual({ sarim_rifles: 2, atgm_cell: 14, gun_truck: 6, manpad_team: 2, rocket_battery: 1 });
    expect(Object.fromEntries(mixOn('wadi_tarfan_l', 'sarim'))).toEqual({ sarim_rifles: 2, atgm_cell: 15, gun_truck: 6, manpad_team: 2, rocket_battery: 2 });
    expect(mixOn('tel_marum', 'sarim')).toEqual(forceMixOf('sarim'));
    for (const map of ['wadi_tarfan', 'wadi_tarfan_l'] as const) expect(mixOn(map, 'kdf')).toEqual(forceMixOf('kdf'));
  });
});

describe('onTick in a camp game (GH-2996)', () => {
  it('a camp game calls onTick once per finished tick, as a placed-force game does', () => {
    const ticks = 3 * ORDER_EVERY_TICKS; // 3 re-orders, no decision before the 4th: the game runs to its cap
    for (const economy of [false, true]) {
      let calls = 0;
      let last = -1;
      let monotone = true;
      play('tel_marum', ['kdf', 'sarim'], seedOf(0), {
        economy,
        capTicks: ticks,
        onTick: (sim) => {
          calls++;
          if (sim.tickCount !== last + 1 && last !== -1) monotone = false;
          last = sim.tickCount;
        },
      });
      expect(calls, `economy ${economy}`).toBe(ticks);
      expect(monotone, `economy ${economy}: every tick once, in order`).toBe(true);
    }
  }, 120_000);

  it('the tunnel arm calls it too (it is an economy game)', () => {
    let calls = 0;
    play('tel_marum', ['kdf', 'sarim'], seedOf(0), { tunnels: 'off' as never, capTicks: ORDER_EVERY_TICKS, onTick: () => { calls++; } });
    expect(calls).toBe(ORDER_EVERY_TICKS);
  }, 120_000);
});
