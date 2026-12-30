// The skirmish probe's match and its tables (GH-3351, slice S3 of the GH-3345 design; `skirmish-probe.ts` is the command).
//
// ONE MATCH is the shipped offline skirmish: `offlineConfig` writes the config exactly as the lobby does, `buildMatchWorld`
// builds it, and the computer's seat is the one `offlineMatch` arms for that config. THE PLAYER IS A STAND-IN: the shipped
// commander on the human seat, with the behaviour of a named level (Hard's, or Easy's). No patch, no test switch: an arm
// differs from its neighbour only in what the request hands `offlineConfig`.
//
//   standard   nothing owned: the standard force, the standard camp menu
//   swap       the twelve Store specials owned and all picked (`OfflineRequest.swaps`, GH-3349). In a match with no camp the
//              eight that have a partner take their partners' places; in KDF against KDF the computer makes the same swaps,
//              less the ones its level left no partner for. That is the rule, so this arm is "swap, both sides" there.
//   menu       the twelve owned and nothing picked: in the one kind with a camp (KDF against Sarim, annihilation) they join
//              the player's camp menu (GH-2362), and the stand-in buys from it as the computer buys.
//
// A run that claims an arm it did not play is worthless, so every match records what its config really carried (`swaps`,
// `menu`) and `armFault` says when that is not what the arm means. The tables refuse a set with a fault or a missing game.
import type { Command } from '@lions/sim';
import { matchCapTicksOf, type MatchConfig, type Matchup, type Stamped, type WinMode } from '@lions/net';
import type { ComputerLevelId } from '@lions/data';
import { buildMatchWorld, matchTick } from '../../../packages/app/src/net/match-world';
import { offlineMatch, HUMAN_SEAT, COMPUTER_SEAT, type OfflineRequest } from '../../../packages/app/src/net/offline-match';
import { STORE_SPECIAL_IDS } from '../../../packages/app/src/net/offline-specials';
import { OPEN_COMPUTER_CELLS } from '../../../packages/app/src/net/computer/open-cells';
import { runFrames, seatWorldFor } from '../../../packages/app/src/net/frame-step';
import { decideOnHashTick, goalsOf, productionOf, type LocalDecision } from '../../../packages/app/src/net/outcome';
import { ComputerSeat } from '../../../packages/app/src/net/computer/computer-seat';
import { createCommander } from '../../../packages/app/src/net/computer/commander';
import { commanderOptionsOf } from '../../../packages/app/src/net/computer/level-behaviour';
import { PairTransport, type SeatLike } from './commander-probe';

export const PROBE_LEVELS = ['easy', 'medium', 'hard'] as const;
export type ProbeLevel = (typeof PROBE_LEVELS)[number];
/** Whose brain plays the human seat. Both, so a reading is not one commander's habit. */
export const STAND_INS = ['hard', 'easy'] as const;
export type StandIn = (typeof STAND_INS)[number];
export const ARMS = ['standard', 'swap', 'menu'] as const;
export type Arm = (typeof ARMS)[number];

/** The seeds no earlier run used: the design's trial took 334500 to 334515 and the start-layout test 334900. Seed n of a cell is base + n. */
export const SEED_BASE = 335100;
export const SEEDS_A_CELL = 12;
/** The S3 reading (the design, section 10): with the swap on both sides each level stays within this many points of the standard force. */
export const READING_POINTS = 8;
/** Games in a pooled cell at which two rates differ for real when they are `READING_POINTS` apart (the design, section 5). */
export const READING_GAMES = 168;

export interface ProbeCell { map: string; matchup: Matchup; winMode: WinMode | null }
export const cellKey = (c: ProbeCell): string => `${c.map}:${c.matchup}:${c.winMode ?? 'annihilation'}`;

export interface TableSpec {
  id: string;
  title: string;
  matchup: Matchup;
  winMode: WinMode | null;
  /** The first arm is the baseline every other is read against. */
  arms: readonly Arm[];
  standIns: readonly StandIn[];
  /** The reading is taken here: the design's 8 points for the seven maps, and the same sum for the goal modes it did not measure. */
  reading: boolean;
}

/** The tables, in the order of the design's section 5. Their maps are never written here: `cellsOf` reads them off the open cells. */
export const TABLES: readonly TableSpec[] = [
  { id: 'mirror', title: 'KDF against KDF, annihilation (the Skirmish screen)', matchup: 'mirror', winMode: null, arms: ['standard', 'swap'], standIns: STAND_INS, reading: true },
  { id: 'mirror-points', title: 'KDF against KDF, points', matchup: 'mirror', winMode: 'points', arms: ['standard', 'swap'], standIns: STAND_INS, reading: true },
  { id: 'mirror-flag', title: 'KDF against KDF, flag', matchup: 'mirror', winMode: 'flag', arms: ['standard', 'swap'], standIns: STAND_INS, reading: true },
  { id: 'mirror-camp', title: 'KDF against KDF, camp', matchup: 'mirror', winMode: 'camp', arms: ['standard', 'swap'], standIns: STAND_INS, reading: true },
  { id: 'kdf-camp', title: 'KDF against Sarim, camp (the computer is Sarim and swaps nothing)', matchup: 'kdf', winMode: 'camp', arms: ['standard', 'swap'], standIns: STAND_INS, reading: false },
  { id: 'kdf-menu', title: 'KDF against Sarim, annihilation (the kind open today: the camp menu)', matchup: 'kdf', winMode: null, arms: ['standard', 'menu'], standIns: ['hard'], reading: false },
];

/** Every open cell of a table's kind: the grounds where the lobby seats the computer for that pairing and goal. */
export function cellsOf(t: Pick<TableSpec, 'matchup' | 'winMode'>): ProbeCell[] {
  return OPEN_COMPUTER_CELLS.filter((c) => c.matchup === t.matchup && c.winModes.includes(t.winMode)).map((c) => ({ map: c.map, matchup: t.matchup, winMode: t.winMode }));
}

export interface ProbePlan { tables: readonly TableSpec[]; maps: readonly string[] | null; levels: readonly string[]; seeds: number; base: number }

/**
 * Why a plan may not run, or `null`. A pooled row is a statement about EVERY open ground of its kind at EVERY level, so a
 * plan that names fewer maps than a table has, a level set that is not the three, a table that does not exist, or no seed
 * at all is refused before a game is played: a short table would read like a whole one.
 */
export function planRefusal(p: ProbePlan): string | null {
  if (p.tables.length === 0) return 'no table asked for';
  if (!Number.isInteger(p.seeds) || p.seeds < 1) return `--seeds=${p.seeds}: at least one seed a cell`;
  if (!Number.isInteger(p.base) || p.base < 0) return `--seed-base=${p.base}: a whole number`;
  const levels = [...new Set(p.levels)].sort();
  if (levels.join(',') !== [...PROBE_LEVELS].sort().join(',')) return `levels ${p.levels.join(',') || '(none)'}: the probe reads all three (${PROBE_LEVELS.join(', ')}) or nothing`;
  for (const t of p.tables) {
    const full = cellsOf(t).map((c) => c.map);
    if (full.length === 0) return `${t.id}: no open ground for this kind`;
    if (p.maps === null) continue;
    const missing = full.filter((m) => !p.maps?.includes(m));
    if (missing.length > 0) return `${t.id}: maps ${p.maps.join(',') || '(none)'} leave out ${missing.join(', ')}; a pooled row needs every open ground of its kind (${full.length})`;
  }
  return null;
}

export interface SkirmishRun {
  table: string;
  map: string;
  matchup: Matchup;
  winMode: WinMode | null;
  level: ProbeLevel;
  standIn: StandIn;
  arm: Arm;
  seed: number;
  verdict: 'player' | 'computer' | 'draw';
  by: string;
  ticks: number;
  /** What the config really carried: the swaps on the player's seat and on the computer's, and the specials on the player's camp menu. */
  swaps: [number, number];
  menu: number;
  /** What each seat ordered built, player then computer. */
  built: [Record<string, number>, Record<string, number>];
}

/** The request an arm hands `offlineConfig`. The whole difference between two arms is here. */
export function requestOf(cell: ProbeCell, level: ProbeLevel, arm: Arm, seed: number): OfflineRequest {
  return {
    map: cell.map, matchup: cell.matchup, ...(cell.winMode === null ? {} : { winMode: cell.winMode }),
    callsign: 'Probe', computerName: 'Computer', build: 'probe+0', seed, level,
    ...(arm === 'standard' ? {} : { owned: STORE_SPECIAL_IDS }),
    ...(arm === 'swap' ? { swaps: STORE_SPECIAL_IDS } : {}),
  };
}

/** What an arm's config carries, as `SkirmishRun` records it. */
export function carriedBy(config: MatchConfig): Pick<SkirmishRun, 'swaps' | 'menu'> {
  const h = config.seats[HUMAN_SEAT];
  const c = config.seats[COMPUTER_SEAT];
  return { swaps: [h.swaps?.length ?? 0, c.swaps?.length ?? 0], menu: h.unlocks.length };
}

/**
 * Why a run is not the arm it claims, or `null`. The standard arm carries nothing. The swap arm carries the eight on the
 * player's seat and no menu; in KDF against KDF the computer carries the eight too, seven against Easy (no Lavi is left for
 * the ambush tank), and none when it is Sarim. The menu arm carries the twelve on the menu and no swap.
 */
export function armFault(r: Pick<SkirmishRun, 'arm' | 'matchup' | 'level' | 'swaps' | 'menu'>): string | null {
  const want: { swaps: [number, number]; menu: number } =
    r.arm === 'standard' ? { swaps: [0, 0], menu: 0 }
    : r.arm === 'menu' ? { swaps: [0, 0], menu: 12 }
    : { swaps: [8, r.matchup !== 'mirror' ? 0 : r.level === 'easy' ? 7 : 8], menu: 0 };
  const got = `${r.swaps[0]}/${r.swaps[1]} swaps, ${r.menu} on the menu`;
  return r.swaps[0] === want.swaps[0] && r.swaps[1] === want.swaps[1] && r.menu === want.menu ? null : `${r.arm} carried ${got}, not ${want.swaps[0]}/${want.swaps[1]} and ${want.menu}`;
}

/** One match, played to the sim's own result or to the room's cap (decided there on standing value by the same rule). */
export function playSkirmish(table: string, cell: ProbeCell, level: ProbeLevel, arm: Arm, seed: number, standIn: StandIn): SkirmishRun {
  // The config AND the computer's seat come from `offlineMatch`, the lobby's own function: the seat is armed for the level the config names.
  const { config, computer } = offlineMatch(requestOf(cell, level, arm, seed));
  const hs = config.seats[HUMAN_SEAT].side;
  const cs = config.seats[COMPUTER_SEAT].side;
  const world = buildMatchWorld(config);
  const sim = world.sim;
  const built: [Record<string, number>, Record<string, number>] = [{}, {}];
  const count = (who: 0 | 1, cmd: Command): void => {
    if (cmd.kind === 'build') built[who][cmd.unit] = (built[who][cmd.unit] ?? 0) + 1;
  };
  // The stand-in: the shipped commander on the human seat. It is handed no level, so it fields the whole force the config gives its seat.
  const inner = new ComputerSeat({ seat: HUMAN_SEAT, side: hs, commander: createCommander(commanderOptionsOf(standIn as ComputerLevelId)) });
  const player: SeatLike = {
    attach: (w) => { inner.attach(w); },
    decidesAt: (t) => inner.decidesAt(t),
    commandsFor: (tick): Stamped[] => inner.commandsFor(tick),
  };
  const transport = new PairTransport([player, computer], (seat, _tick, cmd) => count(seat === HUMAN_SEAT ? 0 : 1, cmd));
  transport.attach(world);
  const cap = matchCapTicksOf(config);
  let decided: LocalDecision | null = null;
  const step = {
    transport, sim, seatWorld: seatWorldFor(config, sim), config,
    runTick: () => { matchTick(world); },
    runtimeDigest: () => world.runtime?.digest() ?? 0,
    stopAfter: (tick: number): boolean => {
      decided = decideOnHashTick(decided, tick, config, sim, productionOf(world), goalsOf(world));
      return decided !== null;
    },
  };
  while (decided === null && sim.tickCount <= cap) {
    if (runFrames(step, 1).ran === 0) break;
  }
  const d = decided as LocalDecision | null;
  let verdict: SkirmishRun['verdict'] = 'draw';
  if (d !== null && d.result.kind !== 'draw' && 'side' in d.result) verdict = d.result.side === cs ? 'computer' : 'player';
  return { table, map: cell.map, matchup: cell.matchup, winMode: cell.winMode, level, standIn, arm, seed, verdict, by: d === null ? 'none' : String(d.result.by), ticks: sim.tickCount, ...carriedBy(config), built };
}

/** Every game a plan asks of one table, as keys: what `shortfalls` holds the runs against. */
export function askedOf(t: TableSpec, seeds: number, base: number): string[] {
  const out: string[] = [];
  for (const c of cellsOf(t)) for (const level of PROBE_LEVELS) for (const standIn of t.standIns) for (const arm of t.arms) for (let n = 0; n < seeds; n++) out.push(runKey({ table: t.id, map: c.map, level, standIn, arm, seed: base + n }));
  return out;
}
export const runKey = (r: Pick<SkirmishRun, 'table' | 'map' | 'level' | 'standIn' | 'arm' | 'seed'>): string => `${r.table}|${r.map}|${r.level}|${r.standIn}|${r.arm}|${r.seed}`;

/**
 * What stops a table being printed as a reading: a game the plan asked for and no run played, a game played twice, a game
 * nobody asked for, and a run that is not the arm it claims. Empty when the set is whole.
 */
export function shortfalls(t: TableSpec, runs: readonly SkirmishRun[], seeds: number, base: number): string[] {
  const mine = runs.filter((r) => r.table === t.id);
  const asked = new Set(askedOf(t, seeds, base));
  const seen = new Map<string, number>();
  for (const r of mine) seen.set(runKey(r), (seen.get(runKey(r)) ?? 0) + 1);
  const out: string[] = [];
  const missing = [...asked].filter((k) => !seen.has(k));
  if (missing.length > 0) out.push(`${missing.length} of ${asked.size} game(s) not played, first ${missing[0]}`);
  const twice = [...seen].filter(([, n]) => n > 1);
  if (twice.length > 0) out.push(`${twice.length} game(s) played more than once, first ${twice[0][0]}`);
  const stray = [...seen.keys()].filter((k) => !asked.has(k));
  if (stray.length > 0) out.push(`${stray.length} game(s) nobody asked for, first ${stray[0]}`);
  const faults = mine.map((r) => [r, armFault(r)] as const).filter(([, why]) => why !== null);
  if (faults.length > 0) out.push(`${faults.length} game(s) did not play their arm, first ${runKey(faults[0][0])}: ${faults[0][1]}`);
  return out;
}

export interface Rate { wins: number; games: number }
export const pct = (r: Rate): number => (r.games === 0 ? 0 : (100 * r.wins) / r.games);

/** The player's wins, by arm and level, pooled over a table's maps, seeds and stand-ins (or one map's, with `map`). */
export function pooled(t: TableSpec, runs: readonly SkirmishRun[], map?: string): Record<string, Record<ProbeLevel, Rate>> {
  const out: Record<string, Record<ProbeLevel, Rate>> = {};
  for (const arm of t.arms) out[arm] = { easy: { wins: 0, games: 0 }, medium: { wins: 0, games: 0 }, hard: { wins: 0, games: 0 } };
  for (const r of runs) {
    if (r.table !== t.id || (map !== undefined && r.map !== map) || !(r.arm in out)) continue;
    const cell = out[r.arm][r.level];
    cell.games++;
    if (r.verdict === 'player') cell.wins++;
  }
  return out;
}

export interface Reading { level: ProbeLevel; base: number; arm: number; diff: number; games: number; within: boolean }

/** A table's reading: at each level, the second arm's rate less the first's, in points, and whether it is inside `READING_POINTS`. */
export function readingOf(t: TableSpec, runs: readonly SkirmishRun[]): Reading[] {
  const p = pooled(t, runs);
  const [a, b] = t.arms;
  return PROBE_LEVELS.map((level) => {
    const base = pct(p[a][level]);
    const arm = pct(p[b][level]);
    const diff = arm - base;
    return { level, base, arm, diff, games: p[a][level].games, within: Math.abs(diff) <= READING_POINTS };
  });
}

/** How far apart two rates of `games` games must be to differ for real: 8 points at 168 games, growing as the games fall (the design, section 5). */
export const trustPoints = (games: number): number => (games <= 0 ? 100 : READING_POINTS * Math.sqrt(READING_GAMES / games));

/** The whole report: the header that names the seeds, then each table, or why a table is not a reading. `short` when any set is incomplete. */
export function report(tables: readonly TableSpec[], runs: readonly SkirmishRun[], seeds: number, base: number, how: string): { text: string; short: boolean } {
  const out: string[] = [];
  out.push(`skirmish probe (GH-3351): ${tables.length} table(s), ${runs.length} games, ${how}`);
  out.push(`seeds ${base} to ${base + seeds - 1}, ${seeds} a cell; the same seeds for every arm, level and stand-in, so two arms of a cell differ by the arm alone`);
  out.push('the player is a stand-in: the shipped commander on the human seat, once with the behaviour of Hard and once of Easy. It uses no ability and buys as the computer buys.');
  out.push('not played (no input in the game for them): the design\'s add-for-free rows, its one-unit rows, its save-for-one-unit rows, the medical table');
  let short = false;
  for (const t of tables) {
    out.push('');
    const gaps = shortfalls(t, runs, seeds, base);
    if (gaps.length > 0) {
      short = true;
      out.push(`## ${t.title}`, 'NOT A READING: the set is incomplete.', ...gaps.map((g) => `  ${g}`));
    } else out.push(tableText(t, runs));
  }
  return { text: out.join('\n'), short };
}

const ARM_LABEL: Record<Arm, string> = { standard: 'standard kit', swap: 'swap', menu: 'all twelve on the camp menu' };
const cellText = (r: Rate): string => `${pct(r).toFixed(0)}%`.padStart(4);

/** One table as text: a pooled row an arm, then a row a map, then the reading. */
export function tableText(t: TableSpec, runs: readonly SkirmishRun[]): string {
  const cells = cellsOf(t);
  const p = pooled(t, runs);
  const games = p[t.arms[0]].easy.games;
  const label = (arm: Arm): string => (arm === 'swap' && t.matchup === 'mirror' ? 'swap, both sides' : ARM_LABEL[arm]);
  const out: string[] = [];
  out.push(`## ${t.title}`);
  out.push(`${cells.length} map(s) x ${t.standIns.length} stand-in(s): ${games} games a cell. The player's wins.`);
  out.push('');
  out.push(`| The player's force | vs Easy | vs Medium | vs Hard |`);
  out.push('|---|---|---|---|');
  for (const arm of t.arms) out.push(`| ${label(arm)} | ${PROBE_LEVELS.map((l) => cellText(p[arm][l])).join(' | ')} |`);
  out.push('');
  out.push(`| Map | ${t.arms.map((a) => `${label(a)}: Easy / Medium / Hard`).join(' | ')} |`);
  out.push(`|---|${t.arms.map(() => '---').join('|')}|`);
  for (const c of cells) {
    const m = pooled(t, runs, c.map);
    out.push(`| ${c.map} | ${t.arms.map((a) => PROBE_LEVELS.map((l) => cellText(m[a][l]).trim()).join(' / ')).join(' | ')} |`);
  }
  out.push('');
  const reading = readingOf(t, runs);
  const [a, b] = t.arms;
  for (const r of reading) {
    const sign = r.diff >= 0 ? '+' : '';
    out.push(`${r.level}: ${label(b)} ${r.arm.toFixed(0)}% against ${label(a)} ${r.base.toFixed(0)}%: ${sign}${r.diff.toFixed(1)} points (${r.games} games a cell; two rates differ for real past about ${trustPoints(r.games).toFixed(0)})`);
  }
  if (t.reading) {
    const out8 = reading.filter((r) => !r.within);
    // A table with fewer games than the 168 the 8 points were stated for cannot tell 8 points from none: say which of the
    // levels outside 8 are also past what its own games can tell apart, so a small table's noise is not read as a finding.
    const real = out8.filter((r) => Math.abs(r.diff) > trustPoints(r.games));
    out.push(out8.length === 0
      ? `READING: within ${READING_POINTS} points at every level`
      : `READING: OUTSIDE ${READING_POINTS} points at ${out8.map((r) => r.level).join(', ')}; past what ${games} games a cell can tell apart (about ${trustPoints(games).toFixed(0)} points): ${real.length === 0 ? 'none' : real.map((r) => r.level).join(', ')}`);
  }
  return out.join('\n');
}
