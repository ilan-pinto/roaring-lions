// GH-2299 (part of GH-1921): the commander switch census. REPORT-ONLY: it prints a per-seed table and a summary and exits 0 whatever it reads
// (exit 2 is a usage error, or a census it refuses to read: see `tallySwitch`).
//
// What it asks: does one of the slice 1 commander's behaviours (a `CommanderOptions` switch, GH-1391) leave the seat standing with more units than
// the same commander without it, over N seeds rather than the one seed a scenario test names? Each seed is played twice, in the probe's own room
// (`playGame`, commander-probe.ts), on the same cell:
//
//   * ON: the slice 1 commander as the probe plays it (`--commander=slice1`: `createCommander({ scout: false, counter: false })`, so every task the
//     commander switches on by default is on: defend, zones, produce, guard and takeZones). This is the reading GH-1921 took: the switch named is ON here.
//   * OFF: the same, with `{ [switch]: false }`.
//
// The number is the commander seat's OWN LIVING UNITS when the game ends: 40 ticks past the cap (`--cap`, default 9000 ticks, 7.5 sim-minutes, the
// scenario tests' CAP; the probe plays to cap + 40), or earlier if the outcome rule decides it (the probe's `ownUnitsEnd`). "Living" is `alive === 1`,
// so a man who is down still counts, as he does in the probe and the scenario tests this is compared with. Per seed the reading is AHEAD (on stands with more than off),
// LEVEL (the same) or BEHIND (fewer). A seed played in one arm and not the other, a game that errored, or an empty seed set is REFUSED, never read as level.
//
// Only a switch that is ON in slice 1 as shipped can be switched off (`SLICE1_ON_SWITCHES`); scout, counter, retreat, mass and group are already off
// there, so their "off" arm would be the "on" arm. The defaults are GH-1921's cell: wadi_tarfan, the Sarim commander (`--matchup=sarim`: the host
// end plays Sarim) at seat 0, annihilation, against the `rush` baseline. Whether a switch SHOULD help is GH-1391's question; this only counts.
//
//   pnpm commander:census -- --switch=defend --seeds=30 --jobs=8 --out=/tmp/census-defend
//   ... --switch=guard --map=wadi_tarfan --matchup=sarim --seat=0 --baseline=rush --seeds=30 --seed-from=0 --cap=9000
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Matchup, Seat } from '@lions/net';
import type { CommanderOptions } from '../../../packages/app/src/net/computer/commander';
import { BASELINES, configOf, playGame, seedOf, type Baseline, type Cell, type GameRecord } from './commander-probe';
import { isMain } from '../../is-main.mjs';

/**
 * The `CommanderOptions` switches slice 1 plays ON (createCommander's defaults: everything but the slice 2 to 4 opt-ins, which slice 1 leaves off).
 * A switch outside this list is refused: switching off what is already off compares a game with itself.
 */
export const SLICE1_ON_SWITCHES = ['defend', 'guard', 'zones', 'produce', 'takeZones'] as const;
export type Switch = (typeof SLICE1_ON_SWITCHES)[number];

/** The cap GH-1921 and the scenario tests read at: 7.5 sim-minutes. */
export const DEFAULT_CAP_TICKS = 9000;

/** A refusal: the census will not turn this into a reading. The CLI exits 2 on it, and only on it (or a usage error). */
export class CensusRefused extends Error {}

/** `--switch=<name>`: the name, or a refusal saying why. */
export function parseSwitch(name: string | undefined): Switch {
  if (name === undefined || name === '') throw new CensusRefused(`--switch=<name> is required: one of ${SLICE1_ON_SWITCHES.join(', ')}`);
  if (!(SLICE1_ON_SWITCHES as readonly string[]).includes(name)) {
    throw new CensusRefused(`--switch=${name}: not a CommanderOptions switch that slice 1 plays on (${SLICE1_ON_SWITCHES.join(', ')}); scout, counter, retreat, mass and group are already off in slice 1`);
  }
  return name as Switch;
}

/** The options the two arms add to slice 1: nothing for ON, the switch off for OFF. */
export function optionsOf(arm: Arm, sw: Switch): CommanderOptions {
  return arm === 'on' ? {} : { [sw]: false };
}

export type Arm = 'on' | 'off';

/** One game of the census: what the tally reads off a probe record. */
export interface CensusGame {
  seed: number;
  arm: Arm;
  status: GameRecord['status'];
  ownUnits: number;
  winner: GameRecord['winner'];
  by: string;
  ticks: number;
  note?: string;
}

export type Verdict = 'ahead' | 'level' | 'behind';
export interface SeedRow { n: number | null; seed: number; on: CensusGame; off: CensusGame; verdict: Verdict }
export interface Tally { rows: SeedRow[]; ahead: SeedRow[]; level: SeedRow[]; behind: SeedRow[] }

/**
 * Pairs each requested seed's ON and OFF games and reads ON against OFF. Refuses (throws `CensusRefused`) rather than read:
 *   - an empty seed set;
 *   - a requested seed with no ON game or no OFF game (a partial set), or with two of either;
 *   - a game for a seed that was not requested;
 *   - a game that was not played (an error or an unsupported cell would read as 0 units, which is not a reading).
 */
export function tallySwitch(games: readonly CensusGame[], seeds: readonly number[]): Tally {
  if (seeds.length === 0) throw new CensusRefused('no seeds requested: an empty census is not a reading');
  if (new Set(seeds).size !== seeds.length) throw new CensusRefused('a seed is requested twice');
  const by = new Map<number, { on: CensusGame[]; off: CensusGame[] }>();
  for (const s of seeds) by.set(s, { on: [], off: [] });
  for (const g of games) {
    const slot = by.get(g.seed);
    if (slot === undefined) throw new CensusRefused(`a game for seed ${g.seed}, which was not requested`);
    slot[g.arm].push(g);
  }
  const rows: SeedRow[] = [];
  const missing: string[] = [];
  for (const seed of seeds) {
    const slot = by.get(seed) as { on: CensusGame[]; off: CensusGame[] };
    for (const arm of ['on', 'off'] as const) {
      if (slot[arm].length === 0) missing.push(`seed ${seed} has no ${arm} game`);
      else if (slot[arm].length > 1) throw new CensusRefused(`seed ${seed} has ${slot[arm].length} ${arm} games`);
      else if (slot[arm][0].status !== 'played') throw new CensusRefused(`seed ${seed} ${arm}: the game was not played (${slot[arm][0].status}${slot[arm][0].note ? `: ${slot[arm][0].note}` : ''})`);
    }
    if (slot.on.length !== 1 || slot.off.length !== 1) continue;
    const on = slot.on[0];
    const off = slot.off[0];
    const verdict: Verdict = on.ownUnits > off.ownUnits ? 'ahead' : on.ownUnits < off.ownUnits ? 'behind' : 'level';
    const n = (seed - 1000) % 7919 === 0 && seed >= 1000 ? (seed - 1000) / 7919 : null;
    rows.push({ n, seed, on, off, verdict });
  }
  if (missing.length > 0) throw new CensusRefused(`a partial census is not a reading: ${missing.slice(0, 5).join('; ')}${missing.length > 5 ? ` (and ${missing.length - 5} more)` : ''}`);
  return { rows, ahead: rows.filter((r) => r.verdict === 'ahead'), level: rows.filter((r) => r.verdict === 'level'), behind: rows.filter((r) => r.verdict === 'behind') };
}

const label = (r: SeedRow): string => (r.n === null ? String(r.seed) : String(r.n));
const ended = (g: CensusGame): string => `${g.winner}${g.by ? ` (${g.by})` : ''} at ${g.ticks}`;

/** The census as text: what was read, a table a seed a row, and the ahead / level / behind summary. */
export function reportOf(t: Tally, sw: Switch, setting: string): string {
  const head = [
    `commander switch census (GH-2299): ${sw}, ${setting}`,
    `on  = the slice 1 commander as the probe plays it (createCommander defaults with scout and counter off: ${sw} ON)`,
    `off = the same with { ${sw}: false }`,
    'units = the commander seat\'s own living units when the game ends: at the cap (the probe plays 40 ticks past it, so an undecided game reads "undecided at cap + 40") unless the outcome rule decided it earlier',
    '',
    `| seed n | seed | on | ${sw} off | on - off | reading | on ended | off ended |`,
    '|---|---|---|---|---|---|---|---|',
  ];
  const lines = t.rows.map((r) => `| ${r.n ?? '-'} | ${r.seed} | ${r.on.ownUnits} | ${r.off.ownUnits} | ${r.on.ownUnits - r.off.ownUnits} | ${r.verdict} | ${ended(r.on)} | ${ended(r.off)} |`);
  const list = (rs: readonly SeedRow[]): string => (rs.length === 0 ? '' : ` (${rs.map(label).join(', ')})`);
  const summary = `**${sw}** (on against ${sw} off), over ${t.rows.length} seeds: ahead on ${t.ahead.length}${list(t.ahead)}, level on ${t.level.length}${list(t.level)}, behind on ${t.behind.length}${list(t.behind)}.`;
  return [...head, ...lines, '', summary].join('\n');
}

// ---- the CLI -------------------------------------------------------------------------------------------------------------------

function argOf(name: string, argv: readonly string[]): string | undefined {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

function wholeArg(name: string, argv: readonly string[], fallback: number, min: number): number {
  const raw = argOf(name, argv);
  if (raw === undefined) return fallback;
  const v = Number(raw);
  if (!Number.isInteger(v) || v < min) throw new CensusRefused(`--${name}=${raw}: a whole number of at least ${min}`);
  return v;
}

interface Plan { sw: Switch; cell: Cell; seeds: number[]; cap: number; jobs: number; out: string }

function planOf(argv: readonly string[]): Plan {
  const sw = parseSwitch(argOf('switch', argv));
  const baseline = (argOf('baseline', argv) ?? 'rush') as Baseline;
  if (!(BASELINES as readonly string[]).includes(baseline)) throw new CensusRefused(`--baseline=${baseline}: one of ${BASELINES.join(', ')}`);
  const seatRaw = argOf('seat', argv) ?? '0';
  if (seatRaw !== '0' && seatRaw !== '1') throw new CensusRefused(`--seat=${seatRaw}: 0 or 1`);
  const matchup = (argOf('matchup', argv) ?? 'sarim') as Matchup;
  const cell: Cell = { map: argOf('map', argv) ?? 'wadi_tarfan', matchup, winMode: null, commanderSeat: Number(seatRaw) as Seat, baseline };
  const count = wholeArg('seeds', argv, 30, 1);
  const from = wholeArg('seed-from', argv, 0, 0);
  const seeds = Array.from({ length: count }, (_, i) => seedOf(from + i));
  try { configOf(cell, seeds[0]); } catch (e) { throw new CensusRefused(`no room for this cell: ${(e as Error).message}`); }
  return { sw, cell, seeds, cap: wholeArg('cap', argv, DEFAULT_CAP_TICKS, 1), jobs: wholeArg('jobs', argv, 1, 1), out: argOf('out', argv) ?? join(process.env.TMPDIR ?? '/tmp', `commander-switch-census-${sw}`) };
}

/** Plays one arm of one seed. */
export function playArm(cell: Cell, seed: number, arm: Arm, sw: Switch, cap: number): CensusGame {
  const r = playGame(cell, seed, { commander: 'slice1', capTicks: cap, options: optionsOf(arm, sw) });
  return { seed, arm, status: r.status, ownUnits: r.ownUnitsEnd, winner: r.winner, by: r.by, ticks: r.ticks, ...(r.note ? { note: r.note } : {}) };
}

async function main(argv: readonly string[]): Promise<void> {
  const plan = planOf(argv);
  mkdirSync(plan.out, { recursive: true });
  const work = plan.seeds.flatMap((seed) => (['on', 'off'] as const).map((arm) => ({ seed, arm })));
  const shard = argOf('shard', argv);
  if (shard !== undefined) {
    const [i, n] = shard.split('/').map(Number);
    const file = join(plan.out, `games.${i}.jsonl`);
    for (const [k, w] of work.entries()) if (k % n === i) appendFileSync(file, `${JSON.stringify(playArm(plan.cell, w.seed, w.arm, plan.sw, plan.cap))}\n`);
    return;
  }
  // Every shard's file starts empty, so a census never reads a previous run's games (a stale line would be refused as a duplicate anyway).
  for (let i = 0; i < plan.jobs; i++) writeFileSync(join(plan.out, `games.${i}.jsonl`), '');
  const self = fileURLToPath(import.meta.url);
  if (plan.jobs > 1) {
    await Promise.all(Array.from({ length: plan.jobs }, (_, i) => new Promise<void>((resolve, reject) => {
      const p = spawn(process.execPath, [...process.execArgv, self, ...argv.filter((a) => !a.startsWith('--jobs=')), `--shard=${i}/${plan.jobs}`], { stdio: 'inherit' });
      p.on('exit', (code) => (code === 0 ? resolve() : reject(new CensusRefused(`worker ${i} exited ${code}`))));
    })));
  } else {
    const file = join(plan.out, 'games.0.jsonl');
    for (const w of work) appendFileSync(file, `${JSON.stringify(playArm(plan.cell, w.seed, w.arm, plan.sw, plan.cap))}\n`);
  }
  const games: CensusGame[] = [];
  for (let i = 0; i < plan.jobs; i++) {
    for (const l of readFileSync(join(plan.out, `games.${i}.jsonl`), 'utf8').split('\n')) if (l.trim() !== '') games.push(JSON.parse(l) as CensusGame);
  }
  const c = plan.cell;
  const setting = `${c.map}, ${c.matchup} room, commander seat ${c.commanderSeat}, annihilation, against ${c.baseline}, cap ${plan.cap} ticks, seedOf(${(plan.seeds[0] - 1000) / 7919}..${(plan.seeds[plan.seeds.length - 1] - 1000) / 7919})`;
  const report = reportOf(tallySwitch(games, plan.seeds), plan.sw, setting);
  writeFileSync(join(plan.out, 'census.md'), `${report}\n`);
  console.log(report);
}

if (isMain(import.meta.url, process.argv[1])) {
  // A reading of any kind exits 0; only a usage error or a refused census (empty, partial, an unplayed game) exits 2.
  main(process.argv.slice(2)).catch((e) => { console.error(e instanceof CensusRefused ? `commander census: ${e.message}` : e); process.exitCode = 2; });
}
