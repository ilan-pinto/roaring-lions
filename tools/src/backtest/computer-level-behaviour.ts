// GH-2059 (Multiplayer B2): the computer levels' BEHAVIOUR probe. REPORT plus a self-check (exit 1).
//
//   pnpm --filter @lions/tools exec tsx src/backtest/computer-level-behaviour.ts -- [--seeds=6] [--maps=tel_marum,...] [--plan=rush] [--seed-base=89000]
//
// What the ladder (computer-ladder.ts) answers is "does a higher level WIN more". This answers "does a higher level PLAY differently", from the orders
// the computer seat puts in the frame, tapped as they leave its desk (`playMatch`'s `tap`), for every level against one fixed plan, on every map asked for:
//
//   scouting       orders that send ONE unit toward the enemy camp's standoff point: `move`, a single id, ending within `RUSH_HOME_TILES + 1` of the enemy
//                  camp. A level that scouts sends one, once.
//   target choice  of the march's `attackMove` orders (sweep, the whole group), the share that aims at the enemy camp itself (within 2 tiles of it) and
//                  not at something the seat has seen. `camp` aims there always, `contacts` and `weakest` only when nothing is in sight.
//                  Since the group march (GH-1626) the legs are unswept and not counted, so this share reads the slow units, stragglers and defenders
//                  only: it does not separate Easy from Medium (GH-3156). The target itself is asserted in the test beside this file.
//   retreat        `move` orders of two or more units to the seat's own camp (within `RUSH_HOME_TILES` of it): a group pulled home.
//
// THE SELF-CHECK: `identicalLevels` names every pair of levels whose three readings are the same in kind (scouts or not, retreats or not, the camp share
// above or below a half). Two levels that play the same, whatever they withhold, are not three levels, and the run fails. The test colocated with this file
// feeds it the shipped behaviour and a mutation (medium made hard) and watches the second go red.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fx, type Command } from '@lions/sim';
import { COMPUTER_LEVEL_IDS, type ComputerLevelId } from '@lions/data';
import { VERSUS_FAIR_MAPS } from '@lions/net';
import { RUSH_HOME_TILES } from '../../../packages/app/src/net/computer/policy';
import { DEFAULT_CELL_MODE, playMatch, type MatchRun } from './computer-ladder-match';
import { isMain } from '../../is-main.mjs';

export interface Profile {
  level: ComputerLevelId;
  games: number;
  computerWins: number;
  scoutOrders: number;
  marchOrders: number;
  marchAtCamp: number;
  retreatOrders: number;
}

const tileOf = (v: number): number => Math.floor(fx.toNumber(v));

/** One order, read against the two camps of its match: `own` is the computer's camp, `enemy` the human's. Pure. */
export function classify(cmd: Command, own: readonly [number, number], enemy: readonly [number, number]): 'scout' | 'march-camp' | 'march-other' | 'retreat' | null {
  if (cmd.kind === 'move' && 'ids' in cmd && 'x' in cmd && 'y' in cmd) {
    const at: [number, number] = [tileOf(cmd.x), tileOf(cmd.y)];
    if (cmd.ids.length === 1 && Math.hypot(at[0] - enemy[0], at[1] - enemy[1]) <= RUSH_HOME_TILES + 1) return 'scout';
    if (cmd.ids.length >= 2 && Math.hypot(at[0] - own[0], at[1] - own[1]) <= RUSH_HOME_TILES) return 'retreat';
    return null;
  }
  if (cmd.kind === 'attackMove' && 'sweep' in cmd && cmd.sweep === true) {
    const at: [number, number] = [tileOf(cmd.x), tileOf(cmd.y)];
    return Math.hypot(at[0] - enemy[0], at[1] - enemy[1]) <= 2 ? 'march-camp' : 'march-other';
  }
  return null;
}

export function emptyProfile(level: ComputerLevelId): Profile {
  return { level, games: 0, computerWins: 0, scoutOrders: 0, marchOrders: 0, marchAtCamp: 0, retreatOrders: 0 };
}

export function fold(p: Profile, kind: ReturnType<typeof classify>): void {
  if (kind === 'scout') p.scoutOrders++;
  else if (kind === 'retreat') p.retreatOrders++;
  else if (kind === 'march-camp') { p.marchOrders++; p.marchAtCamp++; }
  else if (kind === 'march-other') p.marchOrders++;
}

export const campShare = (p: Profile): number => (p.marchOrders === 0 ? 0 : p.marchAtCamp / p.marchOrders);

/** A level's behaviour in kind: does it scout, does it retreat, does its march mostly aim at the camp. */
export const kindOf = (p: Profile): string => `${p.scoutOrders > 0 ? 'scout' : 'no-scout'}/${p.retreatOrders > 0 ? 'retreat' : 'no-retreat'}/${campShare(p) > 0.5 ? 'camp-march' : 'seen-march'}`;

/** Every pair of levels that play the same in kind. Empty is the pass. */
export function identicalLevels(profiles: readonly Profile[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < profiles.length; i++) {
    for (let j = i + 1; j < profiles.length; j++) {
      if (kindOf(profiles[i]) === kindOf(profiles[j])) out.push(`${profiles[i].level} and ${profiles[j].level} play the same (${kindOf(profiles[i])})`);
    }
  }
  return out;
}

export function playProfiled(map: string, level: ComputerLevelId, plan: 'passive' | 'rush' | 'sensible', seed: number, into: Profile): MatchRun {
  const run = playMatch(map, level, plan, seed, DEFAULT_CELL_MODE, (cmd, _tick, camps) => { fold(into, classify(cmd, camps.own, camps.enemy)); });
  into.games++;
  if (run.verdict === 'computer') into.computerWins++;
  return run;
}

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? undefined : hit.slice(name.length + 3);
}

/** One child per map (the sim is single-threaded): prints one JSON line of profiles per level. */
async function child(map: string, seeds: number, base: number, plan: 'passive' | 'rush' | 'sensible'): Promise<void> {
  const profiles = COMPUTER_LEVEL_IDS.map((l) => emptyProfile(l));
  for (const p of profiles) for (let n = 0; n < seeds; n++) playProfiled(map, p.level, plan, base + n, p);
  process.stdout.write(`${JSON.stringify({ map, profiles })}\n`);
}

async function main(): Promise<void> {
  const plan = (arg('plan') ?? 'rush') as 'passive' | 'rush' | 'sensible';
  const seeds = Number(arg('seeds') ?? 6);
  const base = Number(arg('seed-base') ?? 89000);
  const only = arg('child');
  if (only !== undefined) return child(only, seeds, base, plan);
  const maps = (arg('maps') ?? VERSUS_FAIR_MAPS.join(',')).split(',');
  const jobs = Number(arg('jobs') ?? 2);
  const results: { map: string; profiles: Profile[] }[] = [];
  const queue = [...maps];
  const runOne = (): Promise<void> => new Promise((resolve) => {
    const map = queue.shift();
    if (map === undefined) return resolve();
    const c = spawn('pnpm', ['exec', 'tsx', fileURLToPath(import.meta.url), `--child=${map}`, `--seeds=${seeds}`, `--seed-base=${base}`, `--plan=${plan}`], { stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    c.stdout.on('data', (d: Buffer) => { buf += d.toString(); });
    c.on('close', () => { for (const l of buf.split('\n')) if (l.startsWith('{')) results.push(JSON.parse(l) as { map: string; profiles: Profile[] }); void runOne().then(resolve); });
  });
  await Promise.all(Array.from({ length: jobs }, () => runOne()));
  const pooled = COMPUTER_LEVEL_IDS.map((l) => emptyProfile(l));
  for (const r of results) for (const p of r.profiles) {
    const t = pooled.find((x) => x.level === p.level);
    if (t === undefined) continue;
    for (const k of ['games', 'computerWins', 'scoutOrders', 'marchOrders', 'marchAtCamp', 'retreatOrders'] as const) t[k] += p[k];
  }
  console.log(`computer level behaviour vs ${plan}, ${seeds} seeds a map, maps: ${results.map((r) => r.map).join(', ')}`);
  console.log('level   games  win%   scout-orders  march-orders  camp-share  retreat-orders  kind');
  for (const p of pooled) {
    console.log(`${p.level.padEnd(7)} ${String(p.games).padStart(5)}  ${(100 * p.computerWins / Math.max(1, p.games)).toFixed(0).padStart(3)}%  ${String(p.scoutOrders).padStart(12)}  ${String(p.marchOrders).padStart(12)}  ${campShare(p).toFixed(2).padStart(10)}  ${String(p.retreatOrders).padStart(14)}  ${kindOf(p)}`);
  }
  const same = identicalLevels(pooled);
  for (const s of same) console.error(`FAIL: ${s}`);
  process.exitCode = same.length > 0 ? 1 : 0;
}

if (isMain(import.meta.url, process.argv[1])) void main();
