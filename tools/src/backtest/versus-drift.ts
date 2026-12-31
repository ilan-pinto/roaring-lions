// The versus drift check (GH-2950, from GH-2898): has a pairing a room OFFERS drifted past 60/40?
//
// It WARNS and never fails a build for a lopsided cell: a drifted cell prints a GitHub `::warning::` line and exits 0, because what to do
// about it is the lead's trade (GH-2898). It exits 2 when it could not read: a cell with no games, a partial or doubled seed block, a
// missing shard, two builds in one reading, or a probe that fails its own self-check. A reading nobody made must not look like a pass.
// A cell whose control fails, whose game throws or whose games mostly draw is listed as UNREAD beside the others' readings, so it hides
// none of them, and the exit is 2; so is every room of a part that never arrived. A dead or silent player process ends its own part.
//
// THE CELLS come from the code's own lists (@lions/net), never from here: every map of `VERSUS_FAIR_MAPS`, every matchup
// `matchupAllowed` lets it host, as the annihilation room (an economy room for KDF v Sarim, `economyRoom`) and as each win mode
// `winModesOffered` puts in that lobby. A pairing no room can play is not read: GH-2898 found four of those outside 60/40.
// Not read either, because they are options inside a room and not pairings: field works, formations, tunnel plans.
//
// A FLAG ROW the flag did not decide is named a PLAIN FIGHT (GH-3286). Both ends attack-move, and that script rarely carries a flag home
// (GH-976 recorded it on 13 Nov; `--script=massed` does not get there either), so such a row says who wins the fight from the flag room's
// start and nothing about the flag. Each flag game records whether the flag decided it, and a row under the probe's goal-share bar
// (`GOAL_SHARE_MIN_PERCENT`, 70) is named as that. Its share is still read and still warns.
//
// THE GAMES are the probe's own (`versus-probe.ts` `play`, `versus-modes.ts` `playMode`): both ends attack-move, so a cell measures the
// ground, the seats and the two forces, never skill. A game here runs to the room's own cap and plays the room's aircraft-only end rule,
// where the probe's default stops at 10 minutes: a KDF v Sarim economy game on Tel Marum often runs past that.
//
// THE RULE. Each cell plays `FIRST_SEEDS` games. If its leader has `PLAY_ON_PERCENT` or more of the decided games it plays on to
// `EXTENDED_SEEDS`, and it warns when the 95% Wilson interval of the leader's share lies wholly above `FAIR_MAX_PERCENT` (60). The interval
// and not the point, so a fair cell's luck does not warn. By the exact binomial, the chance that ONE cell warns, by its true share:
//   55% 0.00   58% 0.07   60% 2.5   62% 24   65% 88   68% 99.8   (percent)
// So SILENCE IS NOT PROOF OF BALANCE: a room truly at 62% warns only about one time in four, and the output says so (`LIMIT_NOTE`).
// Those are for a cell with no draws. A drawing cell (a flag room) has fewer decided games, so its interval is wider and it warns later:
// 63.1% is the first share that warns on 960 decided games, 63.6% on 720.
// The seeds are one fixed block nobody tunes on (`SEED_FROM`), so an unchanged build reads the same table every night: a warning can only
// appear with a change to the game, and does not flicker. Do not tune a seat or a force on this block; a re-tune that has read it moves it.
//
//   pnpm versus:drift                                every offered cell, 4 processes
//   pnpm versus:drift -- --jobs=8                    more processes
//   pnpm versus:drift -- --cells=beit_sahwan         the cells whose name contains this (a look, not the check: it says so)
//   pnpm versus:drift -- --shard=1/4 --out=<file>    one part of the cells, written and not judged
//   pnpm versus:drift -- --merge=<dir>               judge the parts: every offered cell must be there, once, from one build
//
// Runs weekly on dev: .github/workflows/versus-drift.yml. Exit 0 read (warnings or not), 2 not read.

import { fork, type ChildProcess } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MapId } from '@lions/data';
import { MATCHUPS, VERSUS_FAIR_MAPS, economyRoom, factionsOfMatchup, matchCapTicks, matchupAllowed, winModesOffered, type Matchup, type WinMode } from '@lions/net';
import { isMain } from '../../is-main.mjs';
import { buildStamp } from './build-stamp';
import { GOAL_SHARE_MIN_PERCENT, modeSelfCheck, playMode } from './versus-modes';
import { FAIR_MAX_PERCENT, economySelfCheck, play, roomConfig, seedOf, selfCheck, type Arrangement, type PlayOptions } from './versus-probe';

/** The repo root: a relative `--out` or `--merge` is read from here, wherever pnpm started the script (GH-2681). */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** First index (into `seedOf`) of the block this check reads. */
export const SEED_FROM = 300000;
/** Games every cell plays. */
export const FIRST_SEEDS = 192;
/** Games a leaning cell plays in all. */
export const EXTENDED_SEEDS = 960;
/** The leader's share of the decided games, in percent, from which a cell plays on. */
export const PLAY_ON_PERCENT = 58;
/** Games one process plays before it reports back. */
const CHUNK = 24;
const Z95 = 1.959963984540054;

// ---------------------------------------------------------------------------
// The cells
// ---------------------------------------------------------------------------

export type RoomKind = 'annihilation' | 'economy' | WinMode;

export interface DriftCell {
  /** `<map> <matchup> <room kind>`. */
  key: string;
  map: MapId;
  matchup: Matchup;
  kind: RoomKind;
  /** The factions by END, the host's (friendly) first. */
  arr: Arrangement;
}

/** Every room the lobby can open, by map, pairing and kind, read from @lions/net at call time. */
export function offeredCells(): DriftCell[] {
  const out: DriftCell[] = [];
  for (const id of VERSUS_FAIR_MAPS) {
    const map = id as MapId;
    for (const matchup of MATCHUPS) {
      if (!matchupAllowed(matchup, map)) continue;
      const arr = factionsOfMatchup(matchup);
      const plain: RoomKind = economyRoom(roomConfig(map, arr, 0)) ? 'economy' : 'annihilation';
      for (const kind of [plain, ...winModesOffered(map, matchup)]) out.push({ key: `${map} ${matchup} ${kind}`, map, matchup, kind, arr });
    }
  }
  return out;
}

/** Part `i` of `n`: every n-th cell, so each part gets a share of the slow kinds. */
export const shardOf = (cells: readonly DriftCell[], i: number, n: number): DriftCell[] => cells.filter((_, k) => k % n === i);

// ---------------------------------------------------------------------------
// The games
// ---------------------------------------------------------------------------

/** One game: its index in the seed block and the END that won (0 friendly/west, 1 hostile/east), null for a draw. */
export interface DriftRow {
  n: number;
  w: 0 | 1 | null;
  /** A flag game only: whether the flag decided it. */
  goal?: boolean;
}

export interface CellRows {
  key: string;
  rows: DriftRow[];
  /** Why the cell could not be played, when it could not: it is then UNREAD whatever `rows` holds. */
  unread?: string;
}

/** What makes the probe's placed or economy game the room's: its aircraft-only end rule (an economy world plays it anyway) and its cap. */
const roomOptions = (cell: DriftCell): PlayOptions => ({ ...(cell.kind === 'economy' ? { economy: true } : { airOnly: true }), capTicks: matchCapTicks(cell.map) });

/** Game `n` of a cell, in the room the lobby would open. `probe` is the seam a test watches the asked room through. */
export function playGame(cell: DriftCell, n: number, probe: { play: typeof play; playMode: typeof playMode } = { play, playMode }): DriftRow {
  const seed = seedOf(n);
  if (cell.kind === 'annihilation' || cell.kind === 'economy') {
    return { n, w: probe.play(cell.map, cell.arr, seed, roomOptions(cell)).winner };
  }
  const game = probe.playMode(cell.map, cell.kind, seed, { arr: cell.arr, flagSetup: true });
  return { n, w: game.winner, ...(cell.kind === 'flag' ? { goal: game.by === 'objective' } : {}) };
}

/** The probe's own controls for a cell (a cut end must lose, one seed twice is one game), played in the cell's room; each failure is a
 *  sentence. The economy controls are the probe's KDF-hosted ones for both hosts. */
export function controlsOf(cell: DriftCell, probe: { play: typeof play; playMode: typeof playMode } = { play, playMode }): string[] {
  const inRoom: typeof play = (map, arr, seed, opts) => probe.play(map, arr, seed, { ...opts, ...roomOptions(cell) });
  if (cell.kind === 'annihilation') return selfCheck(cell.map, inRoom);
  if (cell.kind === 'economy') return economySelfCheck(cell.map, inRoom);
  return modeSelfCheck(cell.map, cell.kind, probe.playMode, cell.arr, { flagSetup: true });
}

/** Plays `count` games of a cell from index `from`, or says why the cell cannot be played. */
export type PlayChunk = (key: string, from: number, count: number) => Promise<DriftRow[] | { error: string }>;

/** Every cell's first block, then the rest of the block for a cell that leans, `width` chunks at a time. */
export async function playCells(cells: readonly DriftCell[], width: number, chunk: PlayChunk): Promise<CellRows[]> {
  const read = new Map(cells.map((c) => [c.key, [] as DriftRow[]]));
  const unread = new Map<string, string>();
  const queue: { key: string; from: number; count: number }[] = [];
  const enqueue = (key: string, from: number, to: number): void => {
    for (let n = from; n < to; n += CHUNK) queue.push({ key, from: SEED_FROM + n, count: Math.min(CHUNK, to - n) });
  };
  for (const c of cells) enqueue(c.key, 0, FIRST_SEEDS);
  let running = 0;
  await new Promise<void>((resolve, reject) => {
    const pump = (): void => {
      while (running < width && queue.length > 0) {
        const job = queue.shift() as (typeof queue)[number];
        if (unread.has(job.key)) continue;
        running++;
        chunk(job.key, job.from, job.count).then((got) => {
          running--;
          if ('error' in got) {
            unread.set(job.key, got.error);
            return pump();
          }
          if (got.length !== job.count) throw new Error(`versus drift: ${job.key} came back with ${got.length} of ${job.count} games from ${job.from}`);
          const rows = read.get(job.key) as DriftRow[];
          rows.push(...got);
          if (rows.length === FIRST_SEEDS && needsMoreSeeds(rows)) enqueue(job.key, FIRST_SEEDS, EXTENDED_SEEDS);
          pump();
        }).catch(reject);
      }
      if (running === 0) resolve();
    };
    pump();
  });
  return cells.map((c) => ({ key: c.key, rows: (read.get(c.key) as DriftRow[]).sort((a, b) => a.n - b.n), ...(unread.has(c.key) ? { unread: unread.get(c.key) } : {}) }));
}

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------

/** The 95% Wilson interval of `k` successes in `n`, as shares. */
export function wilson(k: number, n: number): [number, number] {
  const p = k / n;
  const d = 1 + (Z95 * Z95) / n;
  const mid = p + (Z95 * Z95) / (2 * n);
  const half = Z95 * Math.sqrt((p * (1 - p)) / n + (Z95 * Z95) / (4 * n * n));
  return [(mid - half) / d, (mid + half) / d];
}

const winsOf = (rows: readonly DriftRow[]): [number, number] => [rows.filter((r) => r.w === 0).length, rows.filter((r) => r.w === 1).length];

/** Whether a cell's first block leans enough to play on. */
export function needsMoreSeeds(rows: readonly DriftRow[]): boolean {
  const [a, b] = winsOf(rows);
  return Math.max(a, b) * 100 >= PLAY_ON_PERCENT * (a + b);
}

export interface CellRead {
  key: string;
  state: 'ok' | 'warn';
  /** The contender ahead: west/east in a mirror, KDF/Sarim otherwise. */
  leader: string;
  /** Its share of the decided games, and that share's 95% interval. */
  share: number;
  interval: [number, number];
  decided: number;
  draws: number;
  /** A flag room only: the games the flag decided, and whether too few did for the row to read flag play. */
  flagGames?: number;
  plain?: boolean;
}

/** Reads one cell, or throws: a cell that was not read in full is never `ok`. */
export function judgeCell(key: string, rows: readonly DriftRow[]): CellRead {
  if (rows.length !== FIRST_SEEDS && rows.length !== EXTENDED_SEEDS) throw new Error(`versus drift: ${key} holds ${rows.length} games, not ${FIRST_SEEDS} or ${EXTENDED_SEEDS}`);
  const seen = new Set(rows.map((r) => r.n));
  for (let n = SEED_FROM; n < SEED_FROM + rows.length; n++) if (!seen.has(n)) throw new Error(`versus drift: ${key} did not play its seeds: game ${n} is missing`);
  if (rows.length === FIRST_SEEDS && needsMoreSeeds(rows)) throw new Error(`versus drift: ${key} leans in its first ${FIRST_SEEDS} games and was not played on to ${EXTENDED_SEEDS}`);
  const [a, b] = winsOf(rows);
  const decided = a + b;
  if (decided * 2 < rows.length) throw new Error(`versus drift: ${key} decided ${decided} of ${rows.length} games: too few to read a share`);
  const matchup = key.split(' ')[1];
  const [first, second] = matchup === 'mirror' ? ['west', 'east'] : matchup === 'kdf' ? ['KDF', 'Sarim'] : ['Sarim', 'KDF'];
  const interval = wilson(Math.max(a, b), decided);
  const read: CellRead = { key, state: interval[0] * 100 > FAIR_MAX_PERCENT ? 'warn' : 'ok', leader: a >= b ? first : second, share: Math.max(a, b) / decided, interval, decided, draws: rows.length - decided };
  if (key.split(' ')[2] !== 'flag') return read;
  const unsaid = rows.filter((r) => typeof r.goal !== 'boolean').length;
  if (unsaid > 0) throw new Error(`versus drift: ${key} does not say how ${unsaid} of its games ended`);
  const flagGames = rows.filter((r) => r.goal).length;
  return { ...read, flagGames, plain: flagGames * 100 < GOAL_SHARE_MIN_PERCENT * rows.length };
}

// ---------------------------------------------------------------------------
// The parts
// ---------------------------------------------------------------------------

/** What one part of the run writes. */
export interface DriftFile {
  schema: 'versus-drift/1';
  /** The commit that played it (`build-stamp.ts`). */
  build: string;
  seedFrom: number;
  cells: CellRows[];
}

/** The parts as one reading, in `wanted`'s order. A wanted cell no part holds comes back `unread`; parts that contradict each other (two
 *  builds, another seed block, a cell twice or not offered) throw. */
export function mergeShards(files: readonly DriftFile[], wanted: readonly string[]): CellRows[] {
  if (wanted.length === 0) throw new Error('versus drift: no cell is offered, so there is nothing to read');
  if (files.length === 0) throw new Error('versus drift: no shard file to read');
  const byKey = new Map<string, CellRows>();
  for (const f of files) {
    if (f.schema !== 'versus-drift/1') throw new Error(`versus drift: not a drift file (schema ${String(f.schema)})`);
    if (f.build !== files[0].build) throw new Error(`versus drift: the parts are from two builds, ${files[0].build} and ${f.build}`);
    if (f.seedFrom !== SEED_FROM) throw new Error(`versus drift: a part was played on the seed block from ${f.seedFrom}, not ${SEED_FROM}`);
    for (const c of f.cells) {
      if (byKey.has(c.key)) throw new Error(`versus drift: ${c.key} was read twice`);
      if (!wanted.includes(c.key)) throw new Error(`versus drift: ${c.key} is not offered`);
      byKey.set(c.key, c);
    }
  }
  return wanted.map((key) => byKey.get(key) ?? { key, rows: [], unread: 'no part read it' });
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;
const rangeOf = (r: CellRead): string => `${pct(r.interval[0])} to ${pct(r.interval[1])}`;

/** Every cell read, and a sentence for each that could not be: one bad cell does not hide the others. */
export function judgeAll(cells: readonly CellRows[]): { read: CellRead[]; unread: string[] } {
  const read: CellRead[] = [];
  const unread: string[] = [];
  for (const c of cells) {
    if (c.unread !== undefined) {
      unread.push(`versus drift: ${c.key}: ${c.unread}`);
      continue;
    }
    try {
      read.push(judgeCell(c.key, c.rows));
    } catch (e) {
      unread.push(messageOf(e));
    }
  }
  return { read, unread };
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Printed under every table: a quiet run must not be read as a fair one. */
export const LIMIT_NOTE = 'No warning is not proof of balance: a room truly at 62% warns only about one time in four, at 65% about nine in ten. A room whose range reaches past 60% may be over it.';

/** The table, then one `::warning::` line per drifted cell and one `::error::` line per unread one. */
export function render(read: readonly CellRead[], unread: readonly string[], build: string): string {
  const warned = read.filter((r) => r.state === 'warn');
  const plain = read.filter((r) => r.plain);
  return [
    `Versus drift, build ${build}: ${read.length} cells read, ${warned.length} outside ${FAIR_MAX_PERCENT}/${100 - FAIR_MAX_PERCENT}, ${unread.length} UNREAD.`,
    '',
    '| Room | Leader | Share of decided games | 95% range | Decided | Draws | |',
    '|---|---|---|---|---|---|---|',
    ...read.map((r) => `| ${r.key}${r.plain ? ' (plain fight)' : ''} | ${r.leader} | ${pct(r.share)} | ${rangeOf(r)} | ${r.decided} | ${r.draws} | ${r.state === 'warn' ? 'WARN' : ''} |`),
    '',
    LIMIT_NOTE,
    '',
    ...(plain.length > 0 ? ['A plain fight: the flag decided too few games for the row to say anything about flag play.', ...plain.map((r) => `- ${r.key}: the flag decided ${r.flagGames} of ${r.decided + r.draws} games`), ''] : []),
    ...unread.map((u) => `UNREAD: ${u}`),
    ...unread.map((u) => `::error title=Versus drift could not read a cell::${u}`),
    ...warned.map((r) => `::warning title=Versus pairing outside ${FAIR_MAX_PERCENT}/${100 - FAIR_MAX_PERCENT}::${r.key}: ${r.leader} wins ${pct(r.share)} of ${r.decided} decided games (95% range ${rangeOf(r)})`),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// The command line
// ---------------------------------------------------------------------------

type Ask = { key: string; from: number; count: number } | { check: string };
type Answer = { rows: DriftRow[]; cpuMs: number } | { failures: string[]; cpuMs: number } | { error: string };

/** Whoever plays the games: child processes, or a test's stand-in. */
export interface Players {
  /** Plays a chunk of a cell, or its controls; `cpuMs` is the processor time it took. */
  ask: (a: Ask) => Promise<Answer>;
  close: () => void;
}

/** A child process: plays what it is sent until the parent is gone. */
function serve(): void {
  const cells = new Map(offeredCells().map((c) => [c.key, c]));
  process.on('disconnect', () => process.exit(0));
  process.on('message', (ask: Ask) => {
    const before = process.cpuUsage();
    const cpuMs = (): number => { const d = process.cpuUsage(before); return (d.user + d.system) / 1000; };
    let answer: Answer;
    try {
      const cell = cells.get('check' in ask ? ask.check : ask.key);
      if (cell === undefined) throw new Error('asked for a cell that is not offered');
      if ('check' in ask) {
        const failures = controlsOf(cell);
        answer = { failures, cpuMs: cpuMs() };
      } else {
        const rows = Array.from({ length: ask.count }, (_, i) => playGame(cell, ask.from + i));
        answer = { rows, cpuMs: cpuMs() };
      }
    } catch (e) {
      answer = { error: messageOf(e) };
    }
    process.send?.(answer);
  });
}

/** The longest one ask may take. A chunk is under a minute on a free machine; past this a player is stuck, not slow. */
const ASK_LIMIT_MS = 15 * 60_000;

/** `jobs` child processes, each given one ask at a time. A child that dies, cannot start or stays silent fails every ask from then on.
 *  `script` and `limitMs` are a test's seams. */
export function pool(jobs: number, script = fileURLToPath(import.meta.url), limitMs = ASK_LIMIT_MS): Players {
  let dead: Error | null = null;
  let closing = false;
  const pending = new Set<(e: Error) => void>();
  const fail = (e: Error): void => {
    if (closing) return;
    dead ??= e;
    for (const reject of pending) reject(dead);
    pending.clear();
  };
  const all: ChildProcess[] = Array.from({ length: jobs }, () => {
    const c = fork(script, ['--serve'], { execArgv: process.execArgv });
    c.on('error', fail);
    c.on('exit', (code) => fail(new Error(`versus drift: a player process exited ${String(code)}`)));
    return c;
  });
  const idle = [...all];
  const waiting: ((c: ChildProcess) => void)[] = [];
  return {
    ask: (a) => new Promise<Answer>((resolveAsk, reject) => {
      if (dead !== null) return reject(dead);
      pending.add(reject);
      const give = (c: ChildProcess): void => {
        const late = setTimeout(() => fail(new Error(`versus drift: a player process did not answer in ${limitMs / 1000} s`)), limitMs);
        late.unref();
        c.once('message', (m: Answer) => {
          clearTimeout(late);
          pending.delete(reject);
          const next = waiting.shift();
          if (next === undefined) idle.push(c); else next(c);
          resolveAsk(m);
        });
        c.send(a);
      };
      const c = idle.pop();
      if (c === undefined) waiting.push(give); else give(c);
    }),
    close: () => { closing = true; for (const c of all) c.kill(); },
  };
}

/** The controls of every cell, then its games. A cell whose control fails or whose game throws comes back `unread`; the others are played. */
export async function readCells(cells: readonly DriftCell[], jobs: number, players: Players): Promise<{ rows: CellRows[]; cpuMs: number }> {
  let cpuMs = 0;
  const ask = async (a: Ask): Promise<Answer> => {
    const got = await players.ask(a);
    if (!('error' in got)) cpuMs += got.cpuMs;
    return got;
  };
  const failed = new Map<string, string>();
  await Promise.all(cells.map(async (c) => {
    const a = await ask({ check: c.key });
    if ('error' in a) failed.set(c.key, `its controls threw: ${a.error}`);
    else if (!('failures' in a)) failed.set(c.key, 'its controls answered with games');
    else if (a.failures.length > 0) failed.set(c.key, `it failed the probe's self-check: ${a.failures.join('; ')}`);
  }));
  const played = await playCells(cells.filter((c) => !failed.has(c.key)), jobs, async (key, from, count) => {
    const a = await ask({ key, from, count });
    if ('error' in a) return { error: `games ${from} to ${from + count - 1} threw: ${a.error}` };
    return 'rows' in a ? a.rows : [];
  });
  const byKey = new Map(played.map((c) => [c.key, c]));
  return { rows: cells.map((c) => byKey.get(c.key) ?? { key: c.key, rows: [], unread: failed.get(c.key) ?? 'it was not played' }), cpuMs };
}

const flag = (args: readonly string[], name: string): string | undefined => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

/** The command line: 0 when every asked cell was read, a throw when one was not. */
export async function main(args: readonly string[], makePlayers: (jobs: number) => Players = pool): Promise<number> {
  const known = ['jobs', 'cells', 'shard', 'out', 'merge'];
  for (const a of args) if (a !== '--' && !known.some((k) => a.startsWith(`--${k}=`))) throw new Error(`versus drift: unknown argument ${a}`);
  const offered = offeredCells();
  const publish = (rows: readonly CellRows[], build: string, note = ''): number => {
    const { read, unread } = judgeAll(rows);
    const text = note + render(read, unread, build);
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text.split('\n').filter((l) => !l.startsWith('::')).join('\n')}\n`);
    return unread.length > 0 ? 2 : 0; // a drifted cell warns; only an unread one fails
  };

  const merge = flag(args, 'merge');
  if (merge !== undefined) {
    const dir = resolve(ROOT, merge);
    // Recursive: `actions/download-artifact` puts each part in a folder of its own.
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as DriftFile);
    const rows = mergeShards(files, offered.map((c) => c.key));
    const here = buildStamp();
    if (here.endsWith('+dirty')) throw new Error('versus drift: parts cannot be paired from a tree with uncommitted changes, since two such trees look alike; commit first');
    if (files[0].build !== here) throw new Error(`versus drift: the parts were played on build ${files[0].build} and this checkout is ${here}`);
    return publish(rows, here);
  }

  const jobs = Number(flag(args, 'jobs') ?? 4);
  if (!Number.isInteger(jobs) || jobs < 1) throw new Error('versus drift: --jobs takes a whole number from 1');
  const shard = flag(args, 'shard');
  const out = flag(args, 'out');
  const only = flag(args, 'cells');
  if ((shard === undefined) !== (out === undefined)) throw new Error('versus drift: --shard and --out go together (a part is written, not judged)');
  let cells = offered;
  if (shard !== undefined) {
    const m = /^(\d+)\/(\d+)$/.exec(shard);
    if (m === null || Number(m[1]) >= Number(m[2])) throw new Error('versus drift: --shard takes i/n with i from 0 to n-1');
    cells = shardOf(cells, Number(m[1]), Number(m[2]));
  }
  if (only !== undefined) cells = cells.filter((c) => c.key.includes(only));
  if (cells.length === 0) throw new Error('versus drift: no cell to read');

  const build = buildStamp();
  const started = Date.now();
  const players = makePlayers(jobs);
  try {
    const { rows, cpuMs } = await readCells(cells, jobs, players);
    console.error(`${rows.reduce((s, c) => s + c.rows.length, 0)} games in ${Math.round((Date.now() - started) / 1000)} s on ${jobs} processes, ${Math.round(cpuMs / 1000)} s of processor time`);
    if (out !== undefined) {
      const to = resolve(ROOT, out);
      mkdirSync(dirname(to), { recursive: true });
      const file: DriftFile = { schema: 'versus-drift/1', build, seedFrom: SEED_FROM, cells: rows };
      writeFileSync(to, `${JSON.stringify(file)}\n`);
      return 0;
    }
    return publish(rows, build, only === undefined ? '' : `A look at ${cells.length} of the ${offered.length} offered cells, not the check.\n\n`);
  } finally {
    players.close();
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  if (process.argv.includes('--serve') && process.send !== undefined) serve();
  else main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 2; });
}
