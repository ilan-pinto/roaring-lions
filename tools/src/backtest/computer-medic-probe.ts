// The computer-match medic probe (GH-3508 slice 2): does the KDF medic at the start move who wins KDF against Sarim?
//
//   pnpm --filter @lions/tools exec tsx src/backtest/computer-medic-probe.ts -- [--seeds=8] [--seed-base=350800] [--jobs=2]
//       [--levels=hard] [--maps=tel_marum,…] [--out=<json>]
//   … -- --from=<json>      print the tables again from a saved run's games; nothing is played
//
// REPORT ONLY: it tunes nothing and gates nothing. Computer against computer on every open KDF-v-Sarim computer cell (both
// ways round: the computer plays Sarim against a KDF stand-in, or KDF against a Sarim stand-in; annihilation and, where the
// cell is open, camp). ONE MATCH is the shipped offline match: `offlineMatch` writes the config and arms the computer, which
// keeps its own medic back as shipped; the stand-in on the human seat is the shipped commander with the same level's
// behaviour. Arms a seed:
//
//   without   `medic` taken off the config's seats, which is today's match
//   held      the match as shipped: no medic is ever given an order, the computer's or the stand-in's, so it stays behind the
//             force and goes to the wounded by itself
//   marched   only where the human seat is KDF: the stand-in orders the player's medic forward with its force, as a player
//             who sends everything would
//
// A real player will do better than either: they can walk the medic up to a wounded man and back again.
//
// It prints no table whose games are not all there, no game whose world did not field what its arm says, and no game whose
// medic was ordered when the arm says it stays back or never ordered when the arm says it marches (exit 1).
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { matchCapTicksOf, type MatchConfig, type Matchup, type WinMode } from '@lions/net';
import type { ComputerLevelId } from '@lions/data';
import { buildMatchWorld, matchTick } from '../../../packages/app/src/net/match-world';
import { offlineMatch, HUMAN_SEAT } from '../../../packages/app/src/net/offline-match';
import { OPEN_COMPUTER_CELLS } from '../../../packages/app/src/net/computer/open-cells';
import { runFrames, seatWorldFor } from '../../../packages/app/src/net/frame-step';
import { decideOnHashTick, goalsOf, productionOf, type LocalDecision } from '../../../packages/app/src/net/outcome';
import { ComputerSeat } from '../../../packages/app/src/net/computer/computer-seat';
import { createCommander } from '../../../packages/app/src/net/computer/commander';
import { commanderOptionsOf } from '../../../packages/app/src/net/computer/level-behaviour';
import { isMain } from '../../is-main.mjs';
import { PairTransport, type SeatLike } from './commander-probe';

export const SEED_BASE = 350800;
export const ARMS = ['without', 'held', 'marched'] as const;
export type Arm = (typeof ARMS)[number];
const MEDIC = 'inf_medic_squad';

export interface Cell { map: string; matchup: Exclude<Matchup, 'mirror'>; winMode: WinMode | null }

/** The arms a cell is played in: `marched` is a second reading of the PLAYER's medic, so only where the human seat is KDF. */
export const armsOf = (cell: Pick<Cell, 'matchup'>): readonly Arm[] => (cell.matchup === 'kdf' ? ARMS : ['without', 'held']);

/** Every open computer cell that sets KDF against Sarim. */
export function kdfSarimCells(maps: readonly string[] | null = null): Cell[] {
  const out: Cell[] = [];
  for (const o of OPEN_COMPUTER_CELLS) {
    if (o.matchup === 'mirror' || (maps !== null && !maps.includes(o.map))) continue;
    for (const winMode of o.winModes) out.push({ map: o.map, matchup: o.matchup, winMode });
  }
  return out;
}

export interface Run extends Cell {
  level: ComputerLevelId;
  arm: Arm;
  seed: number;
  winner: 'kdf' | 'sarim' | 'draw';
  by: string;
  ticks: number;
  /** Medic teams the built world fielded at tick 0, and how many were alive at the end. */
  fielded: number;
  alive: number;
  /** Orders either seat gave that named a medic team. */
  ordered: number;
  /** Wounded KDF men the medic treated (`woundStabilised`), and those who went back into their squads (`woundRejoined`). */
  treated: number;
  rejoined: number;
}

/** The config `offlineMatch` writes, with the medic taken off both seats for the `without` arm. */
export function armConfig(config: MatchConfig, arm: Arm): MatchConfig {
  if (arm !== 'without') return config;
  return { ...config, seats: config.seats.map((s) => ({ ...s, medic: undefined })) as unknown as MatchConfig['seats'] };
}

export function play(cell: Cell, level: ComputerLevelId, arm: Arm, seed: number): Run {
  const armed = offlineMatch({ ...cell, ...(cell.winMode === null ? { winMode: undefined } : { winMode: cell.winMode }), callsign: 'Probe', computerName: 'Computer', build: 'probe+0', seed, level });
  const config = armConfig(armed.config, arm);
  const world = buildMatchWorld(config);
  const sim = world.sim;
  const kdfSide = world.factions[0] === 'kdf' ? 0 : 1;
  const medics = (livingOnly: boolean): number => {
    let n = 0;
    for (let i = 0; i < sim.entityCount; i++) {
      if (sim.unitTypes[sim.state.typeIdx[i]].id === MEDIC && (!livingOnly || sim.state.alive[i] === 1)) n++;
    }
    return n;
  };
  const fielded = medics(false);
  // The stand-in: the shipped commander on the human seat, with the behaviour of the computer's own level. In the `marched` arm it
  // is told not to keep its medic back. The computer's seat is `offlineMatch`'s own, untouched.
  const inner = new ComputerSeat({ seat: HUMAN_SEAT, side: config.seats[HUMAN_SEAT].side, commander: createCommander({ ...commanderOptionsOf(level), ...(arm === 'marched' ? { holdRescue: false } : {}) }) });
  let ordered = 0;
  const isMedic = (i: number): boolean => sim.unitTypes[sim.state.typeIdx[i]].id === MEDIC;
  const seatOf = (s: Pick<ComputerSeat, 'attach' | 'decidesAt' | 'commandsFor'>): SeatLike => ({
    attach: (w) => { s.attach(w); },
    decidesAt: (t) => s.decidesAt(t),
    commandsFor: (tick) => {
      const out = s.commandsFor(tick);
      for (const { cmd } of out) if ('ids' in cmd && Array.isArray(cmd.ids) && cmd.ids.some(isMedic)) ordered++;
      return out;
    },
  });
  const transport = new PairTransport([seatOf(inner), seatOf(armed.computer)], () => {});
  transport.attach(world);
  const cap = matchCapTicksOf(config);
  let decided: LocalDecision | null = null;
  let treated = 0;
  let rejoined = 0;
  const step = {
    transport, sim, seatWorld: seatWorldFor(config, sim), config,
    runTick: () => {
      for (const e of matchTick(world).sim) {
        if (e.kind === 'woundStabilised' && sim.state.side[e.entity] === kdfSide) treated++;
        if (e.kind === 'woundRejoined' && sim.state.side[e.squad] === kdfSide) rejoined++;
      }
    },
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
  let winner: Run['winner'] = 'draw';
  if (d !== null && d.result.kind !== 'draw' && 'side' in d.result) winner = d.result.side === kdfSide ? 'kdf' : 'sarim';
  return { map: cell.map, matchup: cell.matchup, winMode: cell.winMode, level, arm, seed, winner, by: d === null ? 'none' : String(d.result.by), ticks: sim.tickCount, fielded, alive: medics(true), ordered, treated, rejoined };
}

export const runKey = (r: Pick<Run, 'map' | 'matchup' | 'winMode' | 'level' | 'arm' | 'seed'>): string => `${r.map}|${r.matchup}|${r.winMode ?? 'annihilation'}|${r.level}|${r.arm}|${r.seed}`;

/** What stops the set being a reading: a game not played, one played twice, or a world that did not field its arm. */
export function shortfalls(cells: readonly Cell[], levels: readonly ComputerLevelId[], seeds: number, base: number, runs: readonly Run[]): string[] {
  const seen = new Map<string, number>();
  for (const r of runs) seen.set(runKey(r), (seen.get(runKey(r)) ?? 0) + 1);
  const asked: string[] = [];
  for (const c of cells) for (const level of levels) for (const arm of armsOf(c)) for (let n = 0; n < seeds; n++) asked.push(runKey({ ...c, level, arm, seed: base + n }));
  const out: string[] = [];
  const missing = asked.filter((k) => !seen.has(k));
  if (missing.length > 0) out.push(`${missing.length} of ${asked.length} game(s) not played, first ${missing[0]}`);
  const twice = [...seen].filter(([, n]) => n > 1);
  if (twice.length > 0) out.push(`${twice.length} game(s) played more than once, first ${twice[0][0]}`);
  const wrong = runs.filter((r) => r.fielded !== (r.arm === 'without' ? 0 : 1));
  if (wrong.length > 0) out.push(`${wrong.length} game(s) did not field their arm, first ${runKey(wrong[0])}: ${wrong[0].fielded} medic team(s)`);
  const moved = runs.filter((r) => (r.arm === 'marched' ? r.ordered === 0 : r.ordered !== 0));
  if (moved.length > 0) out.push(`${moved.length} game(s) did not handle the medic as their arm says, first ${runKey(moved[0])}: ${moved[0].ordered} order(s) naming it`);
  return out;
}

export type MedicArm = Exclude<Arm, 'without'>;

export interface Line {
  games: number;
  /** KDF wins and draws, without the medic and in the medic arm. */
  without: { kdf: number; draws: number };
  medic: { kdf: number; draws: number };
  /** Of the same seed in both arms: games the medic turned into a KDF win, and away from one. */
  gained: number;
  lost: number;
}

/** KDF's share of the decided games, in percent. */
export const share = (a: { kdf: number; draws: number }, games: number): number => (games === a.draws ? 0 : (100 * a.kdf) / (games - a.draws));

export function lineOf(runs: readonly Run[], arm: MedicArm): Line {
  const line: Line = { games: 0, without: { kdf: 0, draws: 0 }, medic: { kdf: 0, draws: 0 }, gained: 0, lost: 0 };
  const plain = new Map(runs.filter((r) => r.arm === 'without').map((r) => [runKey({ ...r, arm }), r]));
  for (const r of runs) {
    if (r.arm !== arm) continue;
    const was = plain.get(runKey(r));
    if (was === undefined) continue;
    line.games++;
    if (was.winner === 'kdf') line.without.kdf++;
    if (was.winner === 'draw') line.without.draws++;
    if (r.winner === 'kdf') line.medic.kdf++;
    if (r.winner === 'draw') line.medic.draws++;
    if (r.winner === 'kdf' && was.winner !== 'kdf') line.gained++;
    if (r.winner !== 'kdf' && was.winner === 'kdf') line.lost++;
  }
  return line;
}

function row(label: string, runs: readonly Run[], arm: MedicArm): string {
  const l = lineOf(runs, arm);
  const a = share(l.without, l.games);
  const b = share(l.medic, l.games);
  const mine = runs.filter((r) => r.arm === arm);
  const mean = (f: (r: Run) => number): string => (mine.length === 0 ? '-' : (mine.reduce((s, r) => s + f(r), 0) / mine.length).toFixed(2));
  return `| ${label} | ${l.games} | ${a.toFixed(1)}% | ${b.toFixed(1)}% | ${b - a >= 0 ? '+' : ''}${(b - a).toFixed(1)} | +${l.gained} / -${l.lost} | ${l.without.draws} / ${l.medic.draws} | ${mean((r) => r.treated)} | ${mean((r) => r.rejoined)} | ${mean((r) => r.alive)} |`;
}

const HEADINGS: Record<MedicArm, string> = {
  held: '## As shipped: no medic is ordered (the computer keeps its own back; the stand-in does the same with the player\'s)',
  marched: '## The stand-in sends the player\'s medic forward with its force (games where the player is KDF; the computer is Sarim there and has none)',
};

export function tables(runs: readonly Run[]): string {
  const head = ['| | games an arm | KDF share without | with the medic | change, points | seeds turned to / from KDF | draws | treated per game | men back per game | medic alive at end |', '|---|---|---|---|---|---|---|---|---|---|'];
  const who = (r: Run): string => (r.matchup === 'kdf' ? "player's KDF" : "computer's KDF");
  const detail = (r: Run): string => `${r.map}, ${who(r)}, ${r.winMode ?? 'annihilation'}`;
  const out: string[] = ['A real player will do better than either reading below: they can walk the medic up to a wounded man and back again.', ''];
  for (const arm of ['held', 'marched'] as const) {
    const mine = new Set(runs.filter((r) => r.arm === arm).map((r) => runKey({ ...r, arm: 'without' })));
    // The games of this arm and the same seeds without the medic.
    const set = runs.filter((r) => r.arm === arm || (r.arm === 'without' && mine.has(runKey(r))));
    if (mine.size === 0) continue;
    out.push(HEADINGS[arm], '', 'By map, every open goal:', '', ...head);
    for (const map of [...new Set(set.map((r) => r.map))].sort()) out.push(row(map, set.filter((r) => r.map === map), arm));
    for (const side of [...new Set(set.map(who))].sort()) out.push(row(`ALL, ${side}`, set.filter((r) => who(r) === side), arm));
    out.push(row('ALL', set, arm), '');
    out.push('By map, who plays KDF, and goal:', '', ...head);
    for (const key of [...new Set(set.map(detail))].sort()) out.push(row(key, set.filter((r) => detail(r) === key), arm));
    out.push('');
  }
  return out.join('\n');
}

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? undefined : hit.slice(name.length + 3);
}

function runCell(cell: Cell, levels: string, seeds: number, base: number): Promise<Run[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), '--worker', `--map=${cell.map}`, `--matchup=${cell.matchup}`, `--mode=${cell.winMode ?? 'annihilation'}`, `--levels=${levels}`, `--seeds=${seeds}`, `--seed-base=${base}`], { stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    const runs: Run[] = [];
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line.startsWith('{')) runs.push(JSON.parse(line) as Run);
      }
    });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve(runs) : reject(new Error(`${cell.map} ${cell.matchup}: worker exited ${code}`))));
  });
}

async function main(): Promise<void> {
  const from = arg('from');
  const saved = from === undefined ? null : (JSON.parse(readFileSync(from, 'utf8')) as { seeds: number; base: number; levels: ComputerLevelId[]; maps: string[] | null; runs: Run[] });
  const seeds = saved?.seeds ?? Number(arg('seeds') ?? 8);
  const base = saved?.base ?? Number(arg('seed-base') ?? SEED_BASE);
  const levels = saved?.levels ?? ((arg('levels') ?? 'hard').split(',') as ComputerLevelId[]);
  const maps = saved !== null ? saved.maps : (arg('maps')?.split(',') ?? null);
  if (process.argv.includes('--worker')) {
    const mode = arg('mode');
    const cell: Cell = { map: arg('map') as string, matchup: arg('matchup') as Cell['matchup'], winMode: mode === 'annihilation' ? null : (mode as WinMode) };
    for (const level of levels) for (const a of armsOf(cell)) for (let n = 0; n < seeds; n++) process.stdout.write(`${JSON.stringify(play(cell, level, a, base + n))}\n`);
    return;
  }
  const cells = kdfSarimCells(maps);
  if (cells.length === 0 || !Number.isInteger(seeds) || seeds < 1 || levels.some((l) => !['easy', 'medium', 'hard'].includes(l))) {
    process.stderr.write('computer medic probe: refused. No cell, no seed, or a level that is not easy, medium or hard.\n');
    process.exitCode = 2;
    return;
  }
  const t0 = Date.now();
  let runs: Run[] = saved?.runs ?? [];
  if (saved === null) {
    const queue = [...cells];
    await Promise.all(Array.from({ length: Math.min(Math.max(1, Number(arg('jobs') ?? 2)), queue.length) }, async () => {
      for (let cell = queue.shift(); cell !== undefined; cell = queue.shift()) {
        const got = await runCell(cell, levels.join(','), seeds, base);
        process.stderr.write(`${cell.map} ${cell.matchup} ${cell.winMode ?? 'annihilation'}: ${got.length} games, ${((Date.now() - t0) / 1000).toFixed(0)} s in\n`);
        runs.push(...got);
      }
    }));
    runs = runs.sort((a, b) => runKey(a).localeCompare(runKey(b)));
    const json = arg('out');
    if (json !== undefined) writeFileSync(json, `${JSON.stringify({ seeds, base, levels, maps, runs })}\n`);
  }
  process.stdout.write(`computer medic probe (GH-3508): ${cells.length} cell(s), level(s) ${levels.join(', ')}, seeds ${base} to ${base + seeds - 1}, ${runs.length} games\n\n`);
  const gaps = shortfalls(cells, levels, seeds, base, runs);
  if (gaps.length > 0) {
    process.stdout.write(`NOT A READING: the set is incomplete.\n${gaps.join('\n')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${tables(runs)}\n`);
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
    process.exitCode = 2;
  });
}
