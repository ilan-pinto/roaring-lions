// The skirmish probe (GH-3351): its tables are the open cells', its arms are what they claim, and it refuses a set that is not whole.
// Oracles are literals: the map lists, the counts a config carries, and hand-built runs with rates worked out by hand.
import { describe, expect, it } from 'vitest';
import { offlineConfig } from '../../../packages/app/src/net/offline-match';
import {
  ARMS, PROBE_LEVELS, READING_GAMES, READING_POINTS, SEEDS_A_CELL, SEED_BASE, STAND_INS, TABLES,
  armFault, askedOf, carriedBy, cellsOf, planRefusal, playSkirmish, pooled, readingOf, report, requestOf, runKey, shortfalls, tableText, trustPoints,
  type Arm, type ProbeLevel, type SkirmishRun, type StandIn, type TableSpec,
} from './skirmish-probe-match';

const table = (id: string): TableSpec => {
  const t = TABLES.find((x) => x.id === id);
  if (t === undefined) throw new Error(`no table ${id}`);
  return t;
};
const SEVEN = ['beit_sahwan_outskirts', 'milh_flats_l', 'milh_flats', 'rujm_sawda', 'tel_marum', 'wadi_tarfan_l', 'wadi_tarfan'];

/** A whole set for a table, every game won or lost as `won` says. */
function runsFor(t: TableSpec, seeds: number, won: (r: { map: string; level: ProbeLevel; standIn: StandIn; arm: Arm; n: number }) => boolean): SkirmishRun[] {
  const out: SkirmishRun[] = [];
  for (const c of cellsOf(t)) for (const level of PROBE_LEVELS) for (const standIn of t.standIns) for (const arm of t.arms) for (let n = 0; n < seeds; n++) {
    const swaps: [number, number] = arm !== 'swap' ? [0, 0] : [8, t.matchup !== 'mirror' ? 0 : level === 'easy' ? 7 : 8];
    out.push({ table: t.id, map: c.map, matchup: t.matchup, winMode: t.winMode, level, standIn, arm, seed: SEED_BASE + n, verdict: won({ map: c.map, level, standIn, arm, n }) ? 'player' : 'computer', by: 'annihilation', ticks: 100, swaps, menu: arm === 'menu' ? 12 : 0, built: [{}, {}] });
  }
  return out;
}

describe('the tables are the open cells of their kind', () => {
  it('six tables, in the design\'s order, with the maps the lobby seats the computer on', () => {
    expect(TABLES.map((t) => t.id)).toEqual(['mirror', 'mirror-points', 'mirror-flag', 'mirror-camp', 'kdf-camp', 'kdf-menu']);
    expect(cellsOf(table('mirror')).map((c) => c.map)).toEqual(SEVEN);
    expect(cellsOf(table('mirror-points')).map((c) => c.map)).toEqual(SEVEN);
    expect(cellsOf(table('mirror-flag')).map((c) => c.map)).toEqual(['milh_flats_l', 'rujm_sawda', 'wadi_tarfan_l', 'wadi_tarfan']);
    expect(cellsOf(table('mirror-camp')).map((c) => c.map)).toEqual(['milh_flats', 'wadi_tarfan_l', 'wadi_tarfan']);
    expect(cellsOf(table('kdf-camp')).map((c) => c.map)).toEqual(['wadi_tarfan_l', 'wadi_tarfan']);
    expect(cellsOf(table('kdf-menu')).map((c) => c.map)).toEqual(['tel_marum', 'wadi_tarfan_l', 'wadi_tarfan']);
  });
  it('the reading is taken on the four KDF against KDF tables; the two against Sarim are reported', () => {
    expect(TABLES.filter((t) => t.reading).map((t) => t.id)).toEqual(['mirror', 'mirror-points', 'mirror-flag', 'mirror-camp']);
    expect([READING_POINTS, READING_GAMES, SEEDS_A_CELL, SEED_BASE]).toEqual([8, 168, 12, 335100]);
    // 7 maps x 2 stand-ins x 12 seeds is the 168 games the 8 points were stated for.
    expect(cellsOf(table('mirror')).length * STAND_INS.length * SEEDS_A_CELL).toBe(168);
    expect(askedOf(table('mirror'), 12, SEED_BASE)).toHaveLength(1008);
    expect(askedOf(table('kdf-menu'), 12, SEED_BASE)).toHaveLength(3 * 3 * 1 * 2 * 12);
  });
});

describe('an arm is what it claims', () => {
  const cell = { map: 'milh_flats_l', matchup: 'mirror' as const, winMode: null };
  it('the whole difference between two arms is what the request hands offlineConfig', () => {
    const std = requestOf(cell, 'hard', 'standard', 7);
    expect('owned' in std || 'swaps' in std).toBe(false);
    expect([std.map, std.matchup, std.level, std.seed, 'winMode' in std]).toEqual(['milh_flats_l', 'mirror', 'hard', 7, false]);
    const swap = requestOf(cell, 'hard', 'swap', 7);
    expect([[...(swap.owned ?? [])].length, [...(swap.swaps ?? [])].length]).toEqual([12, 12]);
    const menu = requestOf(cell, 'hard', 'menu', 7);
    expect([[...(menu.owned ?? [])].length, 'swaps' in menu]).toEqual([12, false]);
    expect({ ...swap, owned: undefined, swaps: undefined }).toEqual({ ...std, owned: undefined, swaps: undefined });
    expect(requestOf({ map: 'wadi_tarfan', matchup: 'kdf', winMode: 'camp' }, 'easy', 'standard', 1).winMode).toBe('camp');
  });
  it('what the real config carries, kind by kind', () => {
    const carried = (c: { map: string; matchup: 'mirror' | 'kdf'; winMode: 'camp' | 'points' | 'flag' | null }, level: ProbeLevel, arm: Arm) => carriedBy(offlineConfig(requestOf(c, level, arm, 1)));
    expect(carried(cell, 'hard', 'standard')).toEqual({ swaps: [0, 0], menu: 0 });
    expect(carried(cell, 'hard', 'swap')).toEqual({ swaps: [8, 8], menu: 0 });
    expect(carried(cell, 'medium', 'swap')).toEqual({ swaps: [8, 8], menu: 0 });
    expect(carried(cell, 'easy', 'swap')).toEqual({ swaps: [8, 7], menu: 0 });
    expect(carried({ map: 'wadi_tarfan', matchup: 'mirror', winMode: 'flag' }, 'hard', 'swap')).toEqual({ swaps: [8, 8], menu: 0 });
    expect(carried({ map: 'wadi_tarfan', matchup: 'kdf', winMode: 'camp' }, 'hard', 'swap')).toEqual({ swaps: [8, 0], menu: 0 });
    expect(carried({ map: 'wadi_tarfan', matchup: 'kdf', winMode: null }, 'hard', 'menu')).toEqual({ swaps: [0, 0], menu: 12 });
    // The swap arm in the kind that has a camp is the menu, not a swap: `armFault` is what catches a table that asks for it.
    expect(carried({ map: 'wadi_tarfan', matchup: 'kdf', winMode: null }, 'hard', 'swap')).toEqual({ swaps: [0, 0], menu: 12 });
  });
  it('armFault names a run that did not play its arm', () => {
    const r = (arm: Arm, matchup: 'mirror' | 'kdf', level: ProbeLevel, swaps: [number, number], menu: number) => armFault({ arm, matchup, level, swaps, menu });
    expect(r('standard', 'mirror', 'hard', [0, 0], 0)).toBeNull();
    expect(r('swap', 'mirror', 'hard', [8, 8], 0)).toBeNull();
    expect(r('swap', 'mirror', 'easy', [8, 7], 0)).toBeNull();
    expect(r('swap', 'kdf', 'easy', [8, 0], 0)).toBeNull();
    expect(r('menu', 'kdf', 'hard', [0, 0], 12)).toBeNull();
    expect(r('swap', 'mirror', 'hard', [0, 0], 0)).toBe('swap carried 0/0 swaps, 0 on the menu, not 8/8 and 0');
    expect(r('swap', 'mirror', 'hard', [8, 0], 0)).toBe('swap carried 8/0 swaps, 0 on the menu, not 8/8 and 0');
    expect(r('swap', 'mirror', 'easy', [8, 8], 0)).toBe('swap carried 8/8 swaps, 0 on the menu, not 8/7 and 0');
    expect(r('swap', 'kdf', 'hard', [8, 8], 0)).toBe('swap carried 8/8 swaps, 0 on the menu, not 8/0 and 0');
    expect(r('swap', 'kdf', 'hard', [0, 0], 12)).toBe('swap carried 0/0 swaps, 12 on the menu, not 8/0 and 0');
    expect(r('standard', 'mirror', 'hard', [8, 8], 0)).toBe('standard carried 8/8 swaps, 0 on the menu, not 0/0 and 0');
    expect(r('standard', 'kdf', 'hard', [0, 0], 12)).toBe('standard carried 0/0 swaps, 12 on the menu, not 0/0 and 0');
    expect(r('menu', 'kdf', 'hard', [0, 0], 0)).toBe('menu carried 0/0 swaps, 0 on the menu, not 0/0 and 12');
    expect(ARMS).toEqual(['standard', 'swap', 'menu']);
  });
  it('one real match: the swap arm against Easy plays its arm, to a result, the same way twice', () => {
    const a = playSkirmish('mirror', cell, 'easy', 'swap', SEED_BASE, 'hard');
    expect(armFault(a)).toBeNull();
    expect([a.table, a.map, a.level, a.standIn, a.arm, a.seed, a.swaps, a.menu]).toEqual(['mirror', 'milh_flats_l', 'easy', 'hard', 'swap', 335100, [8, 7], 0]);
    expect(['player', 'computer', 'draw']).toContain(a.verdict);
    expect(a.by).not.toBe('none');
    expect(a.ticks).toBeGreaterThan(200);
    expect(playSkirmish('mirror', cell, 'easy', 'swap', SEED_BASE, 'hard')).toEqual(a);
    // The stand-in's brain is the one named: Easy's plays the same seed another way.
    const e = playSkirmish('mirror', cell, 'easy', 'swap', SEED_BASE, 'easy');
    expect(e.standIn).toBe('easy');
    expect([e.ticks, e.verdict, e.by]).not.toEqual([a.ticks, a.verdict, a.by]);
    // The standard arm on the same seed is another match: its config carries nothing.
    const s = playSkirmish('mirror', cell, 'easy', 'standard', SEED_BASE, 'hard');
    expect([s.swaps, s.menu, armFault(s)]).toEqual([[0, 0], 0, null]);
    // Four whole matches: 3.3 s measured, and past the default 5 s on a busy machine (5.9 s and 9.7 s seen).
  }, 120_000);
});

describe('an incomplete set is refused', () => {
  const plan = { tables: TABLES, maps: null, levels: ['easy', 'medium', 'hard'], seeds: 12, base: SEED_BASE };
  it('before a game: every open map of each table, all three levels, a known table, a seed', () => {
    expect(planRefusal(plan)).toBeNull();
    expect(planRefusal({ ...plan, levels: ['hard', 'easy', 'medium'] })).toBeNull();
    expect(planRefusal({ ...plan, tables: [table('mirror')], maps: SEVEN })).toBeNull();
    expect(planRefusal({ ...plan, tables: [table('mirror')], maps: SEVEN.slice(0, 6) })).toBe('mirror: maps beit_sahwan_outskirts,milh_flats_l,milh_flats,rujm_sawda,tel_marum,wadi_tarfan_l leave out wadi_tarfan; a pooled row needs every open ground of its kind (7)');
    expect(planRefusal({ ...plan, tables: [table('kdf-camp')], maps: ['wadi_tarfan'] })).toBe('kdf-camp: maps wadi_tarfan leave out wadi_tarfan_l; a pooled row needs every open ground of its kind (2)');
    expect(planRefusal({ ...plan, maps: [] })).toBe('mirror: maps (none) leave out beit_sahwan_outskirts, milh_flats_l, milh_flats, rujm_sawda, tel_marum, wadi_tarfan_l, wadi_tarfan; a pooled row needs every open ground of its kind (7)');
    expect(planRefusal({ ...plan, levels: ['easy', 'hard'] })).toBe('levels easy,hard: the probe reads all three (easy, medium, hard) or nothing');
    expect(planRefusal({ ...plan, levels: ['easy', 'medium', 'hard', 'brutal'] })).toBe('levels easy,medium,hard,brutal: the probe reads all three (easy, medium, hard) or nothing');
    expect(planRefusal({ ...plan, levels: [] })).toBe('levels (none): the probe reads all three (easy, medium, hard) or nothing');
    expect(planRefusal({ ...plan, tables: [] })).toBe('no table asked for');
    expect(planRefusal({ ...plan, seeds: 0 })).toBe('--seeds=0: at least one seed a cell');
    expect(planRefusal({ ...plan, seeds: 1.5 })).toBe('--seeds=1.5: at least one seed a cell');
    expect(planRefusal({ ...plan, base: Number.NaN })).toBe('--seed-base=NaN: a whole number');
    expect(planRefusal({ ...plan, tables: [{ ...table('mirror'), id: 'sarim-flag', matchup: 'sarim', winMode: 'flag' }] })).toBe('sarim-flag: no open ground for this kind');
  });
  it('after the games: a missing game, a game twice, a stray game and a run that did not play its arm', () => {
    const t = table('mirror-camp');
    const whole = runsFor(t, 2, () => true);
    expect(whole).toHaveLength(3 * 3 * 2 * 2 * 2);
    expect(shortfalls(t, whole, 2, SEED_BASE)).toEqual([]);
    // Runs of another table are not this one's business.
    expect(shortfalls(t, [...whole, ...runsFor(table('kdf-camp'), 2, () => true)], 2, SEED_BASE)).toEqual([]);
    const first = runKey(whole[0]);
    expect(first).toBe('mirror-camp|milh_flats|easy|hard|standard|335100');
    expect(shortfalls(t, whole.slice(1), 2, SEED_BASE)).toEqual([`1 of 72 game(s) not played, first ${first}`]);
    expect(shortfalls(t, [], 2, SEED_BASE)).toEqual([`72 of 72 game(s) not played, first ${first}`]);
    expect(shortfalls(t, [...whole, whole[0]], 2, SEED_BASE)).toEqual([`1 game(s) played more than once, first ${first}`]);
    expect(shortfalls(t, [...whole, { ...whole[0], seed: 1 }], 2, SEED_BASE)).toEqual(['1 game(s) nobody asked for, first mirror-camp|milh_flats|easy|hard|standard|1']);
    // Asked for three seeds a cell, played two.
    expect(shortfalls(t, whole, 3, SEED_BASE)).toEqual(['36 of 108 game(s) not played, first mirror-camp|milh_flats|easy|hard|standard|335102']);
    const lame = whole.map((r) => (r.arm === 'swap' && r.level === 'hard' && r.map === 'wadi_tarfan' ? { ...r, swaps: [0, 0] as [number, number] } : r));
    expect(shortfalls(t, lame, 2, SEED_BASE)).toEqual(['4 game(s) did not play their arm, first mirror-camp|wadi_tarfan|hard|hard|swap|335100: swap carried 0/0 swaps, 0 on the menu, not 8/8 and 0']);
  });
});

describe('the tables and the reading', () => {
  const t = table('mirror');
  // 12 seeds a cell. Standard: the player wins seeds 0..8 (75%) at every level. Swap: easy 75%, medium wins 0..9 (83.3%, +8.3), hard wins 0..7 (66.7%, -8.3).
  const runs = runsFor(t, 12, ({ arm, level, n }) => (arm === 'standard' ? n < 9 : level === 'easy' ? n < 9 : level === 'medium' ? n < 10 : n < 8));

  it('pools the player\'s wins over maps, seeds and stand-ins, and by one map', () => {
    const p = pooled(t, runs);
    expect(p.standard.hard).toEqual({ wins: 126, games: 168 });
    expect(p.swap.medium).toEqual({ wins: 140, games: 168 });
    expect(p.swap.hard).toEqual({ wins: 112, games: 168 });
    expect(pooled(t, runs, 'tel_marum').swap.hard).toEqual({ wins: 16, games: 24 });
    // A draw is a game and not a win; another table's runs are not counted.
    const drawn = runs.map((r, i) => (i === 0 ? { ...r, verdict: 'draw' as const } : r));
    expect(pooled(t, [...drawn, ...runsFor(table('mirror-flag'), 1, () => true)]).standard.easy).toEqual({ wins: 125, games: 168 });
  });
  it('reads the second arm against the first, in points, and says which levels are outside 8', () => {
    const r = readingOf(t, runs);
    expect(r.map((x) => [x.level, x.games, x.within])).toEqual([['easy', 168, true], ['medium', 168, false], ['hard', 168, false]]);
    expect(r.map((x) => Number(x.diff.toFixed(2)))).toEqual([0, 8.33, -8.33]);
    // Exactly 8 points is inside: 100 seeds, 50 against 58 and against 42.
    const edge = readingOf(t, runsFor(t, 100, ({ arm, level, n }) => (arm === 'standard' ? n < 50 : level === 'medium' ? n < 58 : level === 'hard' ? n < 42 : n < 50)));
    expect(edge.map((x) => [x.diff, x.within])).toEqual([[0, true], [8, true], [-8, true]]);
    const past = readingOf(t, runsFor(t, 100, ({ arm, n }) => (arm === 'standard' ? n < 50 : n < 59)));
    expect(past.map((x) => [x.diff, x.within])).toEqual([[9, false], [9, false], [9, false]]);
  });
  it('trustPoints: 8 points at 168 games, twice that at a quarter of the games', () => {
    expect([trustPoints(168), trustPoints(42), trustPoints(0)]).toEqual([8, 16, 100]);
  });
  it('prints the pooled rows, a row a map, a line a level and the reading', () => {
    const text = tableText(t, runs);
    expect(text).toContain('## KDF against KDF, annihilation (the Skirmish screen)');
    expect(text).toContain('7 map(s) x 2 stand-in(s): 168 games a cell.');
    expect(text).toContain('| standard kit |  75% |  75% |  75% |');
    expect(text).toContain('| swap, both sides |  75% |  83% |  67% |');
    expect(text).toContain('| tel_marum | 75% / 75% / 75% | 75% / 83% / 67% |');
    expect(text).toContain('medium: swap, both sides 83% against standard kit 75%: +8.3 points (168 games a cell; two rates differ for real past about 8)');
    expect(text).toContain('hard: swap, both sides 67% against standard kit 75%: -8.3 points');
    expect(text).toContain('READING: OUTSIDE 8 points at medium, hard; past what 168 games a cell can tell apart (about 8 points): medium, hard');
    expect(tableText(t, runsFor(t, 12, ({ n }) => n < 9))).toContain('READING: within 8 points at every level');
    // Against Sarim the computer swaps nothing, so the row is "swap", and a table that takes no reading prints none.
    const camp = tableText(table('kdf-camp'), runsFor(table('kdf-camp'), 12, ({ arm, n }) => (arm === 'standard' ? n < 6 : n < 9)));
    expect(camp).toContain('| swap |  75% |  75% |  75% |');
    expect(camp).toContain('hard: swap 75% against standard kit 50%: +25.0 points (48 games a cell; two rates differ for real past about 15)');
    expect(camp).not.toContain('READING');
    // A small table: 3 maps x 2 stand-ins x 12 seeds is 72 games a cell, which cannot tell 8 points from none (about 12).
    // Hard is 9 of 12 against 8 of 12: -8.3 points, outside 8 and inside 12. Medium is 9 against 7: -16.7, past both.
    const small = table('mirror-camp');
    const smallText = tableText(small, runsFor(small, 12, ({ arm, level, n }) => (arm === 'standard' ? n < 9 : level === 'hard' ? n < 8 : level === 'medium' ? n < 7 : n < 9)));
    expect(smallText).toContain('READING: OUTSIDE 8 points at medium, hard; past what 72 games a cell can tell apart (about 12 points): medium');
    expect(tableText(small, runsFor(small, 12, ({ arm, level, n }) => (arm === 'standard' ? n < 9 : level === 'hard' ? n < 8 : n < 9)))).toContain('READING: OUTSIDE 8 points at hard; past what 72 games a cell can tell apart (about 12 points): none');
    const menu = tableText(table('kdf-menu'), runsFor(table('kdf-menu'), 16, () => false));
    expect(menu).toContain('3 map(s) x 1 stand-in(s): 48 games a cell.');
    expect(menu).toContain('| all twelve on the camp menu |   0% |   0% |   0% |');
  });
});

describe('the report', () => {
  it('names its seeds and prints each table, or says why one is not a reading', () => {
    const t = table('mirror-camp');
    const whole = runsFor(t, 2, () => true);
    const ok = report([t], whole, 2, SEED_BASE, '3 s');
    expect(ok.short).toBe(false);
    expect(ok.text.split('\n')[0]).toBe('skirmish probe (GH-3351): 1 table(s), 72 games, 3 s');
    expect(ok.text).toContain('seeds 335100 to 335101, 2 a cell');
    expect(ok.text).toContain('## KDF against KDF, camp');
    expect(ok.text).toContain('| swap, both sides | 100% | 100% | 100% |');
    const cut = report([t, table('kdf-camp')], whole.slice(1), 2, SEED_BASE, '3 s');
    expect(cut.short).toBe(true);
    expect(cut.text).toContain('NOT A READING: the set is incomplete.\n  1 of 72 game(s) not played, first mirror-camp|milh_flats|easy|hard|standard|335100');
    expect(cut.text).toContain('  48 of 48 game(s) not played, first kdf-camp|wadi_tarfan_l|easy|hard|standard|335100');
    // No table is printed for a set that is not whole.
    expect(cut.text).not.toContain('| standard kit |');
  });
});
