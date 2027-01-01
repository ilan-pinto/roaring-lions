// GH-3507 (the lead, 31 Dec 2026: missiles fly faster): what each set of missile speeds does to the game. REPORT-ONLY: not wired into CI,
// `pnpm test` or `pnpm playtest`. No sim or data file changes: a trial set goes in through `missile-speed-preload.ts`, in memory.
//
//   cd tools
//   npx tsx src/backtest/missile-speed.ts --part=<part> --out=<dir> [--sets=today,before,b] [--jobs=2]
//   npx tsx src/backtest/missile-speed.ts --part=table --out=<dir> [--sets=...]
//
// The parts, each on its own, in any order and on any machine (the sim is integers, so two machines read the same):
//   flight     flight times at every weapon's own ranges; arithmetic, no sim
//   duels      small fights: active protection, smoke, a moving target, wasted shots (`--runs=400`)
//   balance    `pnpm balance`, every row
//   computer   the computer ladder, one piece a cell (`--cells=map:matchup,...`, default every open map's mirror;
//              `--seeds=30` games a level and plan). An economy cell (`wadi_tarfan:kdf`) is many times slower: nearly all its games run
//              to the 25 minute cap, so ask for those with few seeds
//   campaign   the winning campaign plans, one piece a seed (`--seeds=30`, `--from=0`), and what became of every missile in them
//   table      reads the pieces and prints the issue's tables; refuses pieces from two versions of the code, and says what is missing
//
// A piece is one JSON file, `<part>.<set>.<piece>.json`. A piece that is there is not run again, so a stopped run picks up where it was, and
// pieces from two machines are put together by copying the files into one folder.
//
// Other sets: `--trial=name:atgm,rpg,rocket` (repeatable), then `--sets=today,name`.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { units } from '@lions/data';
import { isMain } from '../../is-main.mjs';
import { TRIAL_CLASSES, heldSpeeds, parseSpeeds, type TrialClass } from './missile-speed-preload';
import { DUELS, addFates, noFates, playDuel, rangeAt, recordFates, type DuelRow, type Fates } from './missile-speed-duels';
import { SWEEP_SEEDS } from './passive-sweep';
import { LADDER_LEVELS, orderingViolations, winRate } from './computer-ladder-gate';
import { cellKey, isEconomyCell, ladderCells, tally, type MatchRun } from './computer-ladder-match';

/** `today` is `tuning.ts` as it stands and is checked against it (it was set `a` in the issue's tables; `before` was their `today`). Every missile stays slower than a tank round (10), and the rocket battery
 *  midway between the other two, as it is today. */
export const SETS: Record<string, readonly number[]> = { today: [6, 8, 7], before: [4, 6, 5], b: [8, 9, 8.5] };

export const PARTS = ['flight', 'duels', 'balance', 'computer', 'campaign'] as const;
type Part = (typeof PARTS)[number];

interface Piece<T> {
  part: Part;
  set: string;
  piece: string;
  speeds: readonly number[];
  head: string;
  machine: string;
  seconds: number;
  data: T;
}

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TOOLS = resolve(HERE, '../..');
const PRELOAD = join(HERE, 'missile-speed-preload.ts');
const SELF = fileURLToPath(import.meta.url);

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
function whole(name: string, fallback: number, least = 1): number {
  const n = Number(flag(name) ?? fallback);
  if (!Number.isInteger(n) || n < least) throw new Error(`missile-speed: --${name} takes a whole number from ${least}`);
  return n;
}

// ---------------------------------------------------------------- flight times

export interface FlightRow {
  cls: TrialClass;
  unit: string;
  weapon: string;
  range: number;
  what: 'shortest' | 'effective' | 'longest';
  ticks: number;
}

/** The sim's own count, in its own fixed point: whole ticks of `speed x DT`, rounded up, and it lands on the last of them. */
export function flightTicks(speed: number, tiles: number): number {
  const DT = 3277; // sim.ts: 1/20 s in Q16.16
  const perTick = Math.floor((speed * 65536 * DT) / 65536);
  return Math.max(1, Math.ceil(Math.floor((tiles * 65536 * 65536) / perTick) / 65536));
}
/** Seconds between the shot and the hit: a round steps in the tick it is fired. */
export const flightSeconds = (ticks: number): number => (ticks - 1) / 20;

export function flightRows(speeds: readonly number[]): FlightRow[] {
  const rows: FlightRow[] = [];
  for (const u of Object.values(units) as unknown as { id: string; weapons?: { id: string; type: string; range_tiles: number; effective_range_tiles?: number; min_range_tiles?: number }[] }[]) {
    for (const w of u.weapons ?? []) {
      const c = TRIAL_CLASSES.findIndex((t) => t === w.type);
      if (c < 0) continue;
      const add = (what: FlightRow['what'], range: number): void => void rows.push({ cls: TRIAL_CLASSES[c], unit: u.id, weapon: w.id, range, what, ticks: flightTicks(speeds[c], range) });
      add('shortest', w.min_range_tiles ?? 1);
      add('effective', w.effective_range_tiles ?? w.range_tiles);
      add('longest', w.range_tiles);
    }
  }
  return rows.sort((a, b) => TRIAL_CLASSES.indexOf(a.cls) - TRIAL_CLASSES.indexOf(b.cls) || a.unit.localeCompare(b.unit) || a.range - b.range);
}

// ------------------------------------------------------------ running a piece

const git = (...a: string[]): string => execFileSync('git', a, { cwd: TOOLS, encoding: 'utf8' }).trim();
/** The commit measured. Code or data that no commit holds is refused: the number could never be made again. */
function headNow(): string {
  const dirty = git('status', '--porcelain', '-uall', '--', '../packages', '../data', '.');
  if (dirty !== '' && !args.includes('--uncommitted')) throw new Error(`missile-speed: these files are not committed, so a reading could not be repeated (--uncommitted to look anyway):\n${dirty}`);
  return git('rev-parse', '--short=9', 'HEAD') + (dirty === '' ? '' : '+');
}

/** Runs `script` in a child at `speeds`. Refuses unless every process that ran it held them. */
async function child(script: string, scriptArgs: readonly string[], speeds: readonly number[], okCodes: readonly number[]): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'missile-speed-'));
  const proof = join(dir, 'proof');
  try {
    const text = await new Promise<string>((done, fail) => {
      const c = spawn(process.execPath, [...process.execArgv, '--import', PRELOAD, script, ...scriptArgs], {
        cwd: TOOLS,
        env: { ...process.env, MISSILE_SPEED: speeds.join(','), MISSILE_SPEED_PROOF: proof },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      c.stdout.on('data', (d: Buffer) => (out += d.toString()));
      c.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-3000)));
      c.on('error', fail);
      c.on('close', (code) => (code !== null && okCodes.includes(code) ? done(out) : fail(new Error(`missile-speed: ${script} ${scriptArgs.join(' ')} exited ${code}: ${err}`))));
    });
    checkProof(existsSync(proof) ? readFileSync(proof, 'utf8') : '', speeds);
    return text;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Every process must have said it held `speeds`, and at least one must have spoken. */
export function checkProof(text: string, speeds: readonly number[]): void {
  const lines = text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as { args: string[]; speeds: number[] });
  const wrong = lines.filter((l) => l.speeds.join() !== speeds.join());
  if (lines.length === 0) throw new Error('missile-speed: no process said which speeds it held');
  if (wrong.length > 0) throw new Error(`missile-speed: a process held ${wrong[0].speeds.join()} and not ${speeds.join()}: ${wrong[0].args.join(' ')}`);
}

export interface BalanceRow {
  table: string;
  name: string;
  pass: boolean;
  measured: string;
}
export function balanceRows(text: string): BalanceRow[] {
  const rows: BalanceRow[] = [];
  let table = '';
  for (const line of text.split('\n')) {
    const head = /validation targets — (.+)$/.exec(line);
    if (head !== null) table = head[1].trim();
    const m = /^(PASS|FAIL)\s+(.+?)\s+measured (.+?)\s+\(target /.exec(line);
    if (m !== null) rows.push({ table, name: m[2], pass: m[1] === 'PASS', measured: m[3] });
  }
  if (rows.length === 0) throw new Error('missile-speed: no balance row was read');
  return rows;
}

export interface PlanRun {
  plan: string;
  seed: number;
  result: string;
  stars: number;
  minutes: number;
  lost: number;
}
interface CampaignPiece {
  runs: PlanRun[];
  fates: Fates;
}

/** One seed of the campaign, in this process: the env is read when `playtest-run` is imported, so one seed a process. */
async function campaignChild(seed: number, to: string): Promise<void> {
  Object.assign(process.env, { PT_SEED: String(seed), PT_PLAN_CHILD: '1', PT_SWEEP_WORKERS: '0', PT_RELIEF_JOIN: '0', PT_CHALLENGE: '0' });
  delete process.env.PT_POSTURE;
  const { fates, stop } = recordFates();
  const { runLog } = await import('./playtest-run');
  await import('./playtest');
  stop();
  const runs: PlanRun[] = [];
  for (const r of runLog) {
    if (r.expect === 'victory' && !runs.some((x) => x.plan === r.label)) runs.push({ plan: r.label, seed, result: r.result, stars: r.stars, minutes: r.minutes, lost: r.lost });
  }
  if (runs.length === 0) throw new Error(`missile-speed: seed ${seed} played no winning plan`);
  writeFileSync(to, JSON.stringify({ runs, fates } satisfies CampaignPiece));
  // `playtest.ts` sets exit 1 for a plan that lost: here that is the reading.
  process.exitCode = 0;
}

async function viaFile<T>(run: (to: string) => Promise<unknown>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'missile-speed-'));
  try {
    const to = join(dir, 'out.json');
    await run(to);
    return JSON.parse(readFileSync(to, 'utf8')) as T;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The computer cells a plain run plays, as `--cells` spells them: the ladder's own. */
const defaultCells = (): string[] => ladderCells({}).map((c) => `${c.map}:${c.matchup}`);

interface Job {
  part: Part;
  set: string;
  piece: string;
  run: () => Promise<unknown>;
}

function jobsOf(part: Part, sets: Record<string, readonly number[]>): Job[] {
  return Object.entries(sets).flatMap(([set, speeds]): Job[] => {
    if (part === 'flight') return [{ part, set, piece: 'all', run: async () => flightRows(speeds) }];
    if (part === 'balance') return [{ part, set, piece: 'all', run: async () => balanceRows(await child('src/balance/cli.ts', [], speeds, [0, 1])) }];
    if (part === 'duels') {
      const runs = whole('runs', 400);
      return [{ part, set, piece: `${runs}`, run: () => viaFile<DuelRow[]>((to) => child(SELF, ['--duels-child', `--runs=${runs}`, `--to=${to}`], speeds, [0])) }];
    }
    if (part === 'computer') {
      const seeds = whole('seeds', 30);
      return (flag('cells')?.split(',') ?? defaultCells()).map((cell) => ({
        part,
        set,
        piece: `${cell.replaceAll(':', '-')}-${seeds}`,
        // Exit 1 is the ladder's own ordering gate, which one map alone cannot answer; 2 is a failure to run.
        run: async () => (await viaFile<{ runs: MatchRun[] }>((to) => child('src/backtest/computer-ladder.ts', [`--cells=${cell}`, `--seeds=${seeds}`, '--jobs=1', `--out=${to}`], speeds, [0, 1]))).runs,
      }));
    }
    const from = whole('from', 0, 0);
    return SWEEP_SEEDS.slice(from, from + whole('seeds', 30)).map((seed) => ({
      part,
      set,
      piece: `${seed}`,
      run: () => viaFile<CampaignPiece>((to) => child(SELF, [`--campaign-child=${seed}`, `--to=${to}`], speeds, [0])),
    }));
  });
}

async function runPart(part: Part, sets: Record<string, readonly number[]>, out: string): Promise<void> {
  const head = headNow();
  mkdirSync(out, { recursive: true });
  const fileOf = (j: Job): string => join(out, `${j.part}.${j.set}.${j.piece}.json`);
  const all = jobsOf(part, sets);
  const queue = all.filter((j) => !existsSync(fileOf(j)));
  console.error(`${part}: ${all.length} piece(s), ${all.length - queue.length} already there, at ${head}`);
  let left = queue.length;
  const worker = async (): Promise<void> => {
    for (let j = queue.shift(); j !== undefined; j = queue.shift()) {
      const t0 = Date.now();
      const data = await j.run();
      const seconds = Math.round((Date.now() - t0) / 1000);
      const piece: Piece<unknown> = { part, set: j.set, piece: j.piece, speeds: sets[j.set], head, machine: hostname(), seconds, data };
      // Written whole or not at all: a stopped run must not leave half a piece that reads as done.
      writeFileSync(`${fileOf(j)}.part`, `${JSON.stringify(piece)}\n`);
      renameSync(`${fileOf(j)}.part`, fileOf(j));
      console.error(`  ${j.set} ${j.piece}: ${seconds} s, ${--left} left`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(whole('jobs', 2), Math.max(1, queue.length)) }, worker));
}

// ------------------------------------------------------------------ the table

const row = (cells: readonly (string | number)[]): string => `| ${cells.join(' | ')} |`;
const head = (cells: readonly string[]): string[] => [row(cells), row(cells.map((_, i) => (i === 0 ? '---' : '---:')))];
const pc = (n: number): string => `${n.toFixed(0)}%`;

export function table(pieces: readonly Piece<unknown>[]): string {
  if (pieces.length === 0) throw new Error('missile-speed: no piece to read');
  const heads = [...new Set(pieces.map((p) => p.head))];
  if (heads.length > 1) throw new Error(`missile-speed: these pieces are of different code (${heads.join(', ')}); they cannot stand in one table`);
  const speeds = new Map<string, string>();
  for (const p of pieces) {
    const s = p.speeds.join(' / ');
    if ((speeds.get(p.set) ?? s) !== s) throw new Error(`missile-speed: set "${p.set}" was run at ${speeds.get(p.set)} and at ${s}`);
    speeds.set(p.set, s);
  }
  const sets = [...speeds.keys()].sort((x, y) => (x === 'today' ? -1 : y === 'today' ? 1 : x.localeCompare(y)));
  if (sets[0] !== 'today') throw new Error('missile-speed: no "today" piece, so there is nothing to compare with');
  const of = <T>(part: Part, set: string): Piece<T>[] => pieces.filter((p) => p.part === part && p.set === set) as Piece<T>[];
  const out = [`Measured on ${heads[0]}. Speeds in tiles a second, guided missile / shoulder rocket / rocket battery: ${sets.map((s) => `${s} ${speeds.get(s)}`).join('; ')}.`];
  /** The part's pieces, if every set has the same ones. A set that is short is named, and the part is not drawn. */
  const even = (part: Part): boolean => {
    const names = sets.map((s) => of(part, s).map((p) => p.piece).sort());
    const want = [...new Set(names.flat())];
    out.push('', `## ${part}`, '');
    if (want.length === 0) return out.push('Not run.'), false;
    const short = sets.flatMap((s, i) => want.filter((w) => !names[i].includes(w)).map((w) => `${s} ${w}`));
    if (short.length > 0) return out.push(`Not complete, so not shown. Missing: ${short.join(', ')}.`), false;
    return true;
  };

  if (even('flight')) {
    const by = sets.map((s) => of<FlightRow[]>('flight', s)[0].data);
    out.push('Seconds from the shot to the hit.', '', ...head(['weapon', 'range, tiles', ...sets]));
    by[0].forEach((r, i) => out.push(row([`${r.unit} \`${r.weapon}\` (${r.cls})`, `${r.range} ${r.what}`, ...by.map((b) => flightSeconds(b[i].ticks).toFixed(2))])));
  }

  if (even('balance')) {
    const by = sets.map((s) => of<BalanceRow[]>('balance', s)[0].data);
    out.push(...head(['table', 'target', ...sets]));
    by[0].forEach((r, i) => out.push(row([r.table, r.name, ...by.map((b) => (b[i].name === r.name ? `${b[i].measured}${b[i].pass ? '' : ' **OUT**'}` : '?'))])));
  }

  if (even('duels')) {
    const by = sets.map((s) => of<DuelRow[]>('duels', s)[0].data);
    out.push(`${by[0][0].runs} runs each. First hit: runs whose first missile was a hit when fired. Too late: missiles whose target was already dead. Busy: active protection fired within 2 s of its last shot.`, '');
    out.push(...head(['duel', 'set', 'first shot', 'first hit', 'all targets down', 'in', 'missiles', 'too late', 'busy', 'stopped', 'target moved']));
    by[0].forEach((r, i) =>
      by.forEach((b, k) => {
        const d = b[i];
        out.push(row([r.duel, sets[k], `${d.firstShotS.toFixed(1)} s`, pc(d.firstHitPct), pc(d.clearedPct), d.clearedPct === 0 ? '-' : `${d.clearedS.toFixed(1)} s`, d.missiles.toFixed(1), pc(d.tooLatePct), pc(d.apsBusyPct), pc(d.stoppedPct), `${d.moved.toFixed(1)} tiles`]));
      })
    );
  }

  if (even('computer')) {
    const by = sets.map((s) => of<MatchRun[]>('computer', s).flatMap((p) => p.data));
    const cells = by.map((r) => tally(r));
    out.push("The computer's wins, percent of games, all three player plans together: Easy / Medium / Hard.", '', ...head(['cell', 'games a level', ...sets]));
    for (const key of [...new Set(by[0].map((r) => cellKey(r)))].sort()) {
      const read = (c: (typeof cells)[number]): string =>
        LADDER_LEVELS.map((l) => {
          const t = Object.values(c[key]).map((p) => p[l]);
          const sum = { computer: 0, player: 0, draw: 0 };
          for (const x of t) for (const k of ['computer', 'player', 'draw'] as const) sum[k] += x[k];
          return (100 * winRate(sum)).toFixed(0);
        }).join(' / ');
      out.push(row([key, by[0].filter((r) => cellKey(r) === key).length / LADDER_LEVELS.length, ...cells.map(read)]));
    }
    out.push('', 'The ladder\'s own order, Easy < Medium < Hard, over the mirror cells:');
    by.forEach((r, i) => {
      const v = orderingViolations(tally(r.filter((x) => !isEconomyCell(x))));
      out.push(`- ${sets[i]}: ${v.length === 0 ? 'holds' : v.map((x) => `${x.map ?? 'all maps'} ${x.plan}: ${x.why}`).join('; ')}`);
    });
  }

  if (even('campaign')) {
    const by = sets.map((s) => of<CampaignPiece>('campaign', s));
    const runs = by.map((ps) => ps.flatMap((p) => p.data.runs));
    const plans = [...new Set(runs.flat().map((r) => r.plan))].sort();
    const wins = (rs: readonly PlanRun[], plan: string): number => rs.filter((r) => r.plan === plan && r.result === 'victory').length;
    const seeds = by[0].length;
    out.push(`${plans.length} winning plans, ${seeds} seeds each.`, '', ...head(['', ...sets]));
    out.push(row(['runs won', ...runs.map((r) => `${r.filter((x) => x.result === 'victory').length} of ${r.length}`)]));
    const mean = (rs: readonly PlanRun[], k: 'minutes' | 'lost' | 'stars'): string => (rs.reduce((s, r) => s + r[k], 0) / rs.length).toFixed(2);
    out.push(row(['units lost a run', ...runs.map((r) => mean(r, 'lost'))]), row(['minutes a run', ...runs.map((r) => mean(r, 'minutes'))]), row(['stars a run', ...runs.map((r) => mean(r, 'stars'))]));
    const moved = plans.filter((p) => runs.some((r) => wins(r, p) !== wins(runs[0], p)));
    out.push('', moved.length === 0 ? 'No plan changes its win count.' : `Plans whose win count changes, of ${seeds}:`);
    if (moved.length > 0) out.push('', ...head(['plan', ...sets]), ...moved.map((p) => row([p, ...runs.map((r) => wins(r, p))])));
    out.push('', 'What became of the missiles, over all those runs:', '', ...head(['missile', 'set', 'landed', 'half fired within', '9 in 10 within', 'too late', 'gone underground', 'stopped by active protection', 'target moved']));
    const fates = by.map((ps) => ps.reduce((sum, p) => addFates(sum, p.data.fates), noFates()));
    for (const c of TRIAL_CLASSES) {
      fates.forEach((f, i) => {
        const x = f[c];
        const n = Math.max(1, x.landed);
        out.push(row([c, sets[i], x.landed, `${rangeAt(x, 0.5)} tiles`, `${rangeAt(x, 0.9)} tiles`, `${((100 * x.tooLate) / n).toFixed(1)}%`, `${((100 * x.under) / n).toFixed(1)}%`, x.stopped, `${(x.movedSum / Math.max(1, x.onTarget)).toFixed(2)} tiles`]));
      });
    }
  }
  const secs = pieces.reduce((s, p) => s + p.seconds, 0);
  out.push('', `${pieces.length} pieces, ${(secs / 60).toFixed(0)} minutes of running, on ${[...new Set(pieces.map((p) => p.machine))].length} machine(s).`);
  return out.join('\n');
}

async function main(): Promise<void> {
  const to = flag('to');
  const one = flag('campaign-child');
  if (one !== undefined && to !== undefined) return campaignChild(Number(one), to);
  if (args.includes('--duels-child') && to !== undefined) return writeFileSync(to, JSON.stringify(DUELS.map((d) => playDuel(d, whole('runs', 400)))));

  if (heldSpeeds().join() !== SETS.today.join()) throw new Error(`missile-speed: tuning.ts holds ${heldSpeeds().join()}, not the "today" of this file; change SETS.today`);
  const known: Record<string, readonly number[]> = { ...SETS };
  for (const t of args.filter((a) => a.startsWith('--trial='))) {
    const [name, speeds = ''] = t.slice('--trial='.length).split(':');
    if (!/^[a-z0-9]+$/.test(name) || known[name] !== undefined) throw new Error(`missile-speed: "${name}" is not a new set's name (small letters and digits)`);
    known[name] = parseSpeeds(speeds);
  }
  const names = (flag('sets') ?? Object.keys(known).join()).split(',');
  for (const n of names) if (known[n] === undefined) throw new Error(`missile-speed: no set "${n}" (${Object.keys(known).join(', ')})`);
  const dir = flag('out');
  if (dir === undefined) throw new Error('missile-speed: --out=<dir> is where the pieces go');
  const out = resolve(TOOLS, dir);
  const part = flag('part');
  if (part === 'table') {
    const files = readdirSync(out).filter((f) => f.endsWith('.json'));
    const pieces = files.map((f) => JSON.parse(readFileSync(join(out, f), 'utf8')) as Piece<unknown>);
    return console.log(table(flag('sets') === undefined ? pieces : pieces.filter((p) => names.includes(p.set))));
  }
  if (part === undefined || !(PARTS as readonly string[]).includes(part)) throw new Error(`missile-speed: --part is one of ${PARTS.join(', ')}, table`);
  await runPart(part as Part, Object.fromEntries(names.map((n) => [n, known[n]])), out);
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 2;
  });
}
