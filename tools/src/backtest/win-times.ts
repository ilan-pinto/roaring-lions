// GH-3335 (part of GH-1396): how long each winning plan takes, kept on file, so a change that makes a mission much longer
// to win is noticed. The playtest fails only when a mission cannot be won inside its time limit. REPORT ONLY: no threshold,
// no gate, not in CI. The times are SCRIPTED plans with perfect information, not how long a person takes.
//
//   tools/node_modules/.bin/tsx tools/src/backtest/win-times.ts   compare a fresh 30-seed sweep with win_times.json (~3 min, 4 cores)
//   pnpm playtest -- --win-times                                  rewrite win_times.json from the plan sweep (`plan-sweep.ts`)
//
// The report runs only the plan sweep's seed children (`playtest.ts` with `PT_PLAN_CHILD=1`), which skip the controls and
// the replays. A LINE is a run of `playtest.ts` that expects a victory and is swept (not `pinned-only.ts`'s).
import { fork, type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { isMain } from '../../is-main.mjs';
import { isPinnedOnly } from './pinned-only';
import type { RunRecord } from './playtest-run';

export const WIN_TIMES_PATH = fileURLToPath(new URL('./win_times.json', import.meta.url));

/** One line's winning runs over the seeds. The times are absent when no seed won. */
export interface WinLine {
  wins: number;
  fastest_s?: number;
  middle_s?: number;
  slowest_s?: number;
}

export interface WinTimes {
  note: string;
  seeds: number;
  lines: Record<string, WinLine>;
}

type Runs = ReadonlyMap<number, readonly Pick<RunRecord, 'label' | 'expect' | 'result' | 'minutes'>[]>;

const NOTE = 'Seconds of the scripted winning plans (perfect information), not how long a person takes. Written by `pnpm playtest -- --win-times`.';
const round = (s: number): number => Math.round(s * 100) / 100;

export function winTimes(seeds: readonly number[], bySeed: Runs): WinTimes {
  const labels = new Set<string>();
  for (const seed of seeds) {
    for (const r of bySeed.get(seed) ?? []) if (r.expect === 'victory' && !isPinnedOnly(r.label)) labels.add(r.label);
  }
  const lines: Record<string, WinLine> = {};
  for (const label of [...labels].sort()) {
    const s: number[] = [];
    for (const seed of seeds) {
      const r = bySeed.get(seed)?.find((x) => x.label === label);
      if (r?.result === 'victory') s.push(r.minutes * 60);
    }
    s.sort((a, b) => a - b);
    const n = s.length;
    lines[label] =
      n === 0 ? { wins: 0 } : { wins: n, fastest_s: round(s[0]), middle_s: round((s[(n - 1) >> 1] + s[n >> 1]) / 2), slowest_s: round(s[n - 1]) };
  }
  return { note: NOTE, seeds: seeds.length, lines };
}

export const serialise = (file: WinTimes): string => JSON.stringify(file, null, 2) + '\n';

/** Why this sweep must not be written, if it must not: the spread of a partial sweep is not the spread. */
export function writeRefusal(seeds: readonly number[], bySeed: Runs, failed: readonly number[], sweepOff: boolean): string | undefined {
  if (sweepOff) return '--win-times needs the 30-seed sweep (PT_PLAN_SWEEP=0 is on); one seed is not a spread';
  const missing = seeds.filter((s) => failed.includes(s) || !bySeed.has(s));
  if (missing.length > 0) return `${missing.length} seed(s) failed (${missing.join(', ')}); a partial sweep would record the wrong spread`;
  return undefined;
}

/** `--win-times` on the plan sweep. Without the flag it does and prints nothing. True when the write was refused. */
export function recordWinTimes(
  argv: readonly string[],
  seeds: readonly number[],
  bySeed: Runs,
  failed: readonly number[],
  sweepOff: boolean,
  path: string = WIN_TIMES_PATH
): boolean {
  if (!argv.includes('--win-times')) return false;
  const refused = writeRefusal(seeds, bySeed, failed, sweepOff);
  if (refused !== undefined) {
    console.error(`win_times: FAILED — ${refused}`);
    return true;
  }
  const file = winTimes(seeds, bySeed);
  writeFileSync(path, serialise(file));
  console.log(`win_times: wrote ${Object.keys(file.lines).length} lines to tools/src/backtest/win_times.json`);
  return false;
}

export interface Change {
  label: string;
  then: WinLine;
  now: WinLine;
}

export interface Comparison {
  /** Lines with a win on both sides, the largest change first. */
  moved: Change[];
  /** Lines in both, with no winning run on one side or the other. */
  noWin: Change[];
  added: string[];
  gone: string[];
}

/** How far a time moved, the same for twice as long as for half. */
const far = (then: number, now: number): number => Math.abs(Math.log(now / then));

export function compare(then: WinTimes, now: WinTimes): Comparison {
  const moved: (Change & { key: readonly [number, number] })[] = [];
  const noWin: Change[] = [];
  for (const [label, a] of Object.entries(then.lines)) {
    const b = now.lines[label];
    if (b === undefined) continue;
    if (a.wins === 0 || b.wins === 0) {
      noWin.push({ label, then: a, now: b });
      continue;
    }
    const middle = far(a.middle_s as number, b.middle_s as number);
    const ends = Math.max(far(a.fastest_s as number, b.fastest_s as number), far(a.slowest_s as number, b.slowest_s as number));
    moved.push({ label, then: a, now: b, key: [middle, ends] });
  }
  moved.sort((x, y) => y.key[0] - x.key[0] || y.key[1] - x.key[1] || x.label.localeCompare(y.label));
  return {
    moved: moved.map(({ label, then: a, now: b }) => ({ label, then: a, now: b })),
    noWin,
    added: Object.keys(now.lines).filter((l) => !(l in then.lines)),
    gone: Object.keys(then.lines).filter((l) => !(l in now.lines)),
  };
}

const pair = (a: number | undefined, b: number | undefined): string => (a === b ? `${a}` : `${a} -> ${b}`);
const percent = (a: number, b: number): string => {
  const p = Math.round((b / a - 1) * 100);
  return p > 0 ? `+${p}%` : `${p}%`;
};

export function render(c: Comparison): string {
  const changed = c.moved.filter(({ then: a, now: b }) => a.fastest_s !== b.fastest_s || a.middle_s !== b.middle_s || a.slowest_s !== b.slowest_s || a.wins !== b.wins);
  return [
    'Scripted winning plans with perfect information, not how long a person takes. Times in seconds, then -> now.',
    `${c.moved.length} line(s) compared, ${changed.length} moved; ${c.added.length} new, ${c.gone.length} gone, ${c.noWin.length} without a win to compare.`,
    `New: ${c.added.join(', ') || 'none'}`,
    `Gone: ${c.gone.join(', ') || 'none'}`,
    `No win to compare: ${c.noWin.map((n) => `${n.label} (wins ${pair(n.then.wins, n.now.wins)})`).join(', ') || 'none'}`,
    '',
    '| line | middle | change | fastest | slowest | wins |',
    '|---|---|---|---|---|---|',
    ...c.moved.map(
      ({ label, then: a, now: b }) =>
        `| ${label} | ${pair(a.middle_s, b.middle_s)} | ${percent(a.middle_s as number, b.middle_s as number)} | ${pair(a.fastest_s, b.fastest_s)} | ${pair(a.slowest_s, b.slowest_s)} | ${pair(a.wins, b.wins)} |`
    ),
    '',
  ].join('\n');
}

/** One seed's child of the plan sweep, at Standard: its run records, or why there are none. */
function playSeed(seed: number): Promise<readonly RunRecord[] | string> {
  const path = fileURLToPath(new URL('./playtest.ts', import.meta.url));
  const env = { ...process.env, PT_SEED: String(seed), PT_PLAN_CHILD: '1', PT_SWEEP_WORKERS: '0', PT_POSTURE: 'standard', PT_RELIEF_JOIN: '0', PT_CHALLENGE: '0' };
  return new Promise((resolve) => {
    const child: ChildProcess = fork(path, [], { execArgv: process.execArgv, env, serialization: 'advanced', silent: true });
    let errors = '';
    let runs: readonly RunRecord[] | undefined;
    child.stderr?.on('data', (d: Buffer) => (errors = (errors + d.toString()).slice(-2000)));
    child.stdout?.resume();
    child.on('message', (msg: { runs: RunRecord[] }) => (runs = msg.runs));
    child.on('close', (code) => resolve(runs ?? `exit ${code}: ${errors.trim().split('\n').find((l) => /Error|FAILED/.test(l)) ?? 'no report'}`));
  });
}

async function main(): Promise<void> {
  const { SWEEP_SEEDS } = await import('./passive-sweep');
  const then = JSON.parse(readFileSync(WIN_TIMES_PATH, 'utf8')) as WinTimes;
  const bySeed = new Map<number, readonly RunRecord[]>();
  const failed: string[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < SWEEP_SEEDS.length) {
      const seed = SWEEP_SEEDS[next++];
      const got = await playSeed(seed);
      if (typeof got === 'string') failed.push(`seed ${seed} (${got})`);
      else bySeed.set(seed, got);
      process.stderr.write(`seed ${seed} read\n`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), SWEEP_SEEDS.length) }, worker));
  if (failed.length > 0) console.log(`PARTIAL SWEEP, read the table with care: ${failed.join('; ')}`);
  if (bySeed.size === 0) {
    process.exitCode = 1;
    return;
  }
  console.log(render(compare(then, winTimes(SWEEP_SEEDS, bySeed))));
}

if (isMain(import.meta.url, process.argv[1])) await main();
