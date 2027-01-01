// GH-1391 slice 1: each commander behaviour has a scripted scenario, a real room played to a fixed tick on a fixed seed, in which REMOVING the behaviour
// changes the result. The cells are the probe's (`commander-probe.ts`); every number below was read off the run and every comparison seen red with the
// behaviour's switch the other way (the commit lists the mutations). Deterministic: same seed, same game.
import { describe, expect, it } from 'vitest';
import type { Command } from '@lions/sim';
import type { CommanderOptions } from '../../../packages/app/src/net/computer/commander';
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
    // Seed 0 since GH-3507 (faster missiles): on seed 1 the switch reads 257 against 195 now (under 2x), and on seeds 2 and 3 it is under 2x as well; on 0 and 4 to 7 it reads 257 against 99 (0), 268/86, 256/58, 287/89, 256/105.
    const on = playGame(kdfEconomy, seedOf(0), { commander: 'slice1', capTicks: CAP });
    const off = playGame(kdfEconomy, seedOf(0), { commander: 'slice1', capTicks: CAP, options: { zones: false } });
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

// GH-3051. These two used to claim an OUTCOME against `rush` on Wadi Tarfan: with the behaviour, more units left, on seeds where that was so. Read over
// 1,024 games it is not true (GH-3399): against a rushing opponent neither behaviour can be shown to leave more units, and the guard leaves fewer. What is
// held here is what is true: WHO is called to a threat or kept back, and when, in played games; and the guard's gain against an opponent that stays home.

/** One decision of the commander in a played game, reduced to what the two behaviours are about. Literals on purpose: home is ten tiles from the camp. */
interface Decision { threatAt: [number, number] | null; home: number[]; field: number[]; builtHome: number[]; commands: readonly Command[]; keep: ReadonlySet<number> }
const decisionsOf = (options: CommanderOptions): Decision[] => {
  const out: Decision[] = [];
  let start: Set<number> | null = null;
  playGame(underAttack, seedOf(0), {
    commander: 'slice1', capTicks: CAP, options,
    watch: (view, answer) => {
      if (start === null && view.units.length > 0) start = new Set(view.units.map((u) => u.id));
      const far = (t: readonly number[]): number => Math.hypot(t[0]! - view.camp[0], t[1]! - view.camp[1]);
      const near = view.contacts.filter((c) => far(c.tile) <= 10).sort((x, y) => far(x.tile) - far(y.tile))[0];
      const idle = view.units.filter((u) => u.flags.includes('idle') && !u.flags.some((f) => f === 'disarmed' || f === 'immobile' || f === 'routed'));
      const home = idle.filter((u) => far(u.tile) <= 10).map((u) => u.id);
      out.push({
        threatAt: near === undefined ? null : [near.tile[0], near.tile[1]],
        home, field: idle.filter((u) => far(u.tile) > 10).map((u) => u.id), builtHome: home.filter((id) => !start!.has(id)),
        commands: answer.commands, keep: answer.keep,
      });
    },
  });
  return out;
};
const named = (c: Command): readonly number[] => ('ids' in c ? c.ids : []);
/** The ids sent, with the sweep, to the very tile of the nearest contact at the camp. */
const sentAtThreat = (d: Decision): number[] => d.commands.flatMap((c) =>
  c.kind === 'attackMove' && c.sweep === true && d.threatAt !== null && Math.floor(c.x / 65536) === d.threatAt[0] && Math.floor(c.y / 65536) === d.threatAt[1] ? [...c.ids] : []);

describe('defend: a threat at the camp calls every able unit standing idle at home, and nobody from the field', () => {
  it('on each decision with a contact within ten tiles of the camp; with defend off the same units are not sent at it', () => {
    const threats = decisionsOf({}).filter((d) => d.threatAt !== null && d.home.length > 0);
    expect(threats.length).toBeGreaterThan(0);
    expect(threats.some((d) => d.field.length > 0), 'a unit stands idle in the field on some threat decision').toBe(true);
    for (const d of threats) {
      expect(sentAtThreat(d)).toEqual(expect.arrayContaining(d.home));
      for (const id of d.field) expect(sentAtThreat(d)).not.toContain(id);
    }
    const off = decisionsOf({ defend: false }).find((d) => d.threatAt !== null && d.home.length > 0);
    expect(off).toBeDefined();
    expect(sentAtThreat(off!)).not.toEqual(expect.arrayContaining(off!.home));
  }, 120_000);
});

describe('the guard: what was built stays at home while nobody is at the camp', () => {
  it('a built unit standing idle at home is named in no order and kept from the sweep; with the guard off such a unit is ordered away', () => {
    const quiet = decisionsOf({}).filter((d) => d.threatAt === null && d.builtHome.length > 0);
    expect(quiet.length).toBeGreaterThan(0);
    for (const d of quiet) {
      for (const id of d.builtHome) {
        expect(d.commands.flatMap(named)).not.toContain(id);
        expect(d.keep.has(id)).toBe(true);
      }
    }
    const off = decisionsOf({ guard: false }).filter((d) => d.threatAt === null);
    expect(off.some((d) => d.builtHome.some((id) => d.commands.flatMap(named).includes(id)))).toBe(true);
  }, 120_000);

  // The gain it does give: against an opponent that stays home. Seeds 0 to 7, none picked. Read at 27.8 units left against 14.6 on Wadi Tarfan and 11.0
  // against 3.1 on Tel Marum; asked here for four a game, about half the smaller gap.
  it.each(['wadi_tarfan', 'tel_marum'])('against an opponent that stays home it leaves at least four more units a game (%s, the mean over seeds 0 to 7)', (map) => {
    const cell: Cell = { map, matchup: 'sarim', winMode: null, commanderSeat: 0, baseline: 'passive' };
    const mean = (options: CommanderOptions): number => [0, 1, 2, 3, 4, 5, 6, 7].reduce((sum, n) => sum + playGame(cell, seedOf(n), { commander: 'slice1', capTicks: CAP, options }).ownUnitsEnd, 0) / 8;
    expect(mean({})).toBeGreaterThanOrEqual(mean({ guard: false }) + 4);
  }, 600_000);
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
// rujm_sawda and wadi_tarfan the new ones do. Read once more on GH-3293 (teams on foot have bodies, so the fights re-toss), by the same rule, on seeds 0 to 23; and on GH-3507 (faster missiles) too. A raided room that ends by annihilation before the old tick shows nothing about a guard or a late raider.
const flagRoom = (map: string): Cell => ({ map, matchup: 'mirror', winMode: 'flag', commanderSeat: 1, baseline: 'rush' });

describe('the flag: the raider goes round the fight and takes a flag nobody stands on', () => {
  const games: [string, number, number][] = [['rujm_sawda', 1, 5020], ['rujm_sawda', 2, 5020], ['rujm_sawda', 3, 5020], ['wadi_tarfan', 5, 5220], ['wadi_tarfan', 7, 5120], ['wadi_tarfan', 3, 5520]];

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
  const games: [string, number, number][] = [['rujm_sawda', 1, 5020], ['rujm_sawda', 2, 5020], ['rujm_sawda', 4, 5020], ['wadi_tarfan', 1, 4920]];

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
      ['wadi_tarfan', 4, 'commander', 'annihilation', 6160], ['wadi_tarfan', 1, 'commander', 'annihilation', 6340], ['rujm_sawda', 3, 'baseline', 'annihilation', 6940],
      ['rujm_sawda', 1, 'baseline', 'objective/flag', 5020], ['rujm_sawda', 4, 'baseline', 'objective/flag', 5020],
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
    expect([hard.by, hard.ticks]).toEqual(['annihilation', 6740]);
  }, 240_000);
});

describe('the flag: a raider that leaves later takes the flag later', () => {
  // Medium's options, as literals: with the rest of its table, a raider round the fight from 255 s on the room clock and the cheapest unit on guard.
  // The other end is `rush`. [map, seed, the tick the flag falls to the late raider, the tick it falls to one that leaves at once].
  const late = { scout: true, retreat: false, target: 'contacts', group: true, groupSlack: 1.15, retreatRatio: 1, flagRaid: 'round', flagRaidFromSeconds: 255, flagGuard: 'cheapest' } as const;
  const games: [string, number, number, number][] = [['rujm_sawda', 2, 7360, 5260], ['rujm_sawda', 5, 7360, 5260], ['wadi_tarfan', 1, 6680, 4980], ['wadi_tarfan', 2, 6680, 4980]];

  it('the same room is won by the flag both ways, 1,700 to 2,100 ticks apart', () => {
    for (const [map, n, lateTick, atOnceTick] of games) {
      const a = playGame(flagRoom(map), seedOf(n), { commander: 'slice1', options: late });
      expect([a.winner, a.by, a.ticks], `${map} seed ${n}, from 255 s`).toEqual(['commander', 'objective/flag', lateTick]);
      const b = playGame(flagRoom(map), seedOf(n), { commander: 'slice1', options: { ...late, flagRaidFromSeconds: 0 } });
      expect([b.winner, b.by, b.ticks], `${map} seed ${n}, at once`).toEqual(['commander', 'objective/flag', atOnceTick]);
    }
  }, 400_000);
});
