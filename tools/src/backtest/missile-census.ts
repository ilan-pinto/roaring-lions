// GH-3281 (missile resupply slice S1): how many missiles each missile team fires in the campaign. REPORT-ONLY: not wired into CI,
// `pnpm test` or `pnpm playtest`. Design: docs/superpowers/specs/2026-12-28-missile-resupply-design.md, section 2.
//
// It runs `playtest.ts` itself, one child process a seed, as a plan-sweep seed child does (`PT_PLAN_CHILD=1`: the winning plans down
// their own chained ledgers, no passive controls, no max-tier replay), and listens: `Sim.prototype.tick` is wrapped for the `fire`
// events, and `tapMissionEvents` says which Sim is a mission run. No sim or harness file changes. A run counts when it is a mission's
// own winning plan (`expect` 'victory', labelled with the mission id), won or lost, once a mission a seed.
//
// With no flag it counts the SHIPPED data: since GH-3285 that is a stock of 4, the last 2 saved, refilled at a supply point.
// `--unlimited` counts the campaign as it was before that: no stock and no supply point.
// `--stock=N` gives each of the four teams' missile weapon a `magazine` of N (the sim's own finite stores, GH-3016) in the child,
// before the plans run; the shipped data is not written. Nothing refills it and no team holds any back, so this is the design's plain
// "stock N, both sides" trial. A team that fires more than its stock fails the run.
//
//   pnpm missiles:census                      30 seeds (424242 and 1 to 29), 4 processes
//   pnpm missiles:census -- --unlimited       the same with missiles that never run out
//   pnpm missiles:census -- --stock=4         the same with a stock of 4
//   pnpm missiles:census -- --seeds=1         the first N seeds (a look, not the design's reading)
//   pnpm missiles:census -- --jobs=8          processes at once
//   pnpm missiles:census -- --json=<file>     also write every run and team row

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sim, SimEvent } from '@lions/sim';
import { structures, units } from '@lions/data';
import { isMain } from '../../is-main.mjs';
import { withoutSupply } from '../../../packages/app/src/net/versus-roster';
import { SWEEP_SEEDS } from './passive-sweep';

/** The repo root: a relative `--json` is read from here. */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** The missile teams the design looked at (section 2.1 and 4). Helicopters, jets, guns and rockets are not teams. */
export const MISSILE_TEAMS = ['at_team', 'atgm_cell', 'manpad_team', 'at_nlos_team'] as const;
export type MissileTeam = (typeof MISSILE_TEAMS)[number];
const isMissileTeam = (id: string): id is MissileTeam => (MISSILE_TEAMS as readonly string[]).includes(id);
/** The `type` of the weapons that are counted and stocked. */
const MISSILE_WEAPON = 'atgm';

export const TARGET_CLASSES = ['men', 'vehicle', 'building', 'aircraft'] as const;
export type TargetClass = (typeof TARGET_CLASSES)[number];

/** What a missile went at: no target unit is a building; aircraft before wheels, since a drone defaults to wheeled. A ground robot
 *  (the recon dog, which walks: `wheeled` false) is a vehicle and not a man on foot, as the design counted it. */
export function targetClassOf(target: { isAir: boolean; wheeled: boolean; role: string } | undefined): TargetClass {
  if (target === undefined) return 'building';
  if (target.isAir) return 'aircraft';
  return target.wheeled || target.role === 'drone' ? 'vehicle' : 'men';
}

export type Shots = Record<TargetClass, number>;
const noShots = (): Shots => ({ men: 0, vehicle: 0, building: 0, aircraft: 0 });
export const shotsOf = (s: Shots): number => s.men + s.vehicle + s.building + s.aircraft;

export interface TeamRow {
  unit: string;
  shots: Shots;
}

export interface RunRow {
  mission: string;
  seed: number;
  result: string;
  stars: number;
  /** Starting-force bodies lost. */
  lost: number;
  teams: TeamRow[];
}

/** Listens to every Sim's `fire` events from outside, per shooter, until `restore`. */
export function watchMissiles(simProto: object): { of: (sim: Sim) => ReadonlyMap<number, Shots>; restore: () => void } {
  const proto = simProto as { tick: (this: Sim) => SimEvent[] };
  const original = proto.tick;
  const fired = new WeakMap<Sim, Map<number, Shots>>();
  proto.tick = function (this: Sim): SimEvent[] {
    const events = original.call(this);
    for (const e of events) {
      if (e.kind !== 'fire') continue;
      const type = this.unitTypes[this.state.typeIdx[e.shooter]];
      if (!isMissileTeam(type.id) || !type.weapons.some((w) => w.id === e.weaponId)) continue;
      let shooters = fired.get(this);
      if (shooters === undefined) fired.set(this, (shooters = new Map()));
      let shots = shooters.get(e.shooter);
      if (shots === undefined) shooters.set(e.shooter, (shots = noShots()));
      shots[targetClassOf(e.target < 0 ? undefined : this.unitTypes[this.state.typeIdx[e.target]])]++;
    }
    return events;
  };
  return { of: (sim) => fired.get(sim) ?? new Map(), restore: () => void (proto.tick = original) };
}

/** Every missile team that was ever in `sim`, fired or not. */
export function teamsOf(sim: Sim, shots: ReadonlyMap<number, Shots>): TeamRow[] {
  const out: TeamRow[] = [];
  for (let i = 0; i < sim.entityCount; i++) {
    const unit = sim.unitTypes[sim.state.typeIdx[i]].id;
    if (isMissileTeam(unit)) out.push({ unit, shots: shots.get(i) ?? noShots() });
  }
  return out;
}

/** A trial's missiles: a plain stock of N, or `Infinity` for no limit. Absent is the shipped data. */
export type Stock = number | undefined;

/** `all` with a `magazine` of `stock` on each missile team's missile weapon (none at all for `Infinity`), nothing saved (`hold_last`) and no
 *  unit handing out rounds. A new object: `all` is not changed. */
export function withStock<T extends Record<MissileTeam, { weapons: readonly { type: string }[] }>>(all: T, stock: number): T {
  const out = Object.fromEntries(Object.entries(all).map(([id, u]) => [id, withoutSupply(u as object)])) as T;
  for (const id of MISSILE_TEAMS) {
    const unit = all[id];
    if (!unit.weapons.some((w) => w.type === MISSILE_WEAPON)) throw new Error(`missile-census: ${id} has no missile weapon to stock`);
    out[id] = { ...unit, weapons: unit.weapons.map((w) => (w.type === MISSILE_WEAPON ? plainStock(w, stock) : w)) };
  }
  return out;
}

/** One weapon with a stock of `stock`, or none for `Infinity`, and nothing saved of it. */
function plainStock<W extends object>(w: W, stock: number): W {
  const out = { ...w } as { magazine?: number; hold_last?: number };
  delete out.magazine;
  delete out.hold_last;
  return (stock === Infinity ? out : { ...out, magazine: stock }) as W;
}

/** The indices of the runs that count: a mission's own winning plan, the first time each mission has one. */
export function countedRuns(log: readonly { id: string; label: string; expect: string }[]): number[] {
  const seen = new Set<string>();
  const out: number[] = [];
  log.forEach((r, i) => {
    if (r.expect !== 'victory' || r.label !== r.id || seen.has(r.id)) return;
    seen.add(r.id);
    out.push(i);
  });
  return out;
}

export function checkStock(runs: readonly RunRow[], stock: number): void {
  for (const r of runs) {
    for (const t of r.teams) {
      if (shotsOf(t.shots) > stock) throw new Error(`missile-census: ${r.mission}, seed ${r.seed}: ${t.unit} fired ${shotsOf(t.shots)} with a stock of ${stock}`);
    }
  }
}

export interface TeamStats {
  seen: number;
  neverPct: number;
  mean: number;
  most: number;
  /** Share of teams (percent) that fired at least this many. */
  atLeast: { 3: number; 4: number; 5: number; 7: number };
  /** Missions the team appears in. */
  missions: number;
  /** Missions whose busiest such team fired 4 or more on at least half of that mission's seeds. */
  missionsBusiest4: number;
}

export function teamStats(runs: readonly RunRow[], unit: MissileTeam): TeamStats {
  const counts: number[] = [];
  const byMission = new Map<string, { seeds: number; busy: number; present: boolean }>();
  for (const r of runs) {
    const mine = r.teams.filter((t) => t.unit === unit).map((t) => shotsOf(t.shots));
    counts.push(...mine);
    const m = byMission.get(r.mission) ?? { seeds: 0, busy: 0, present: false };
    m.seeds++;
    if (mine.length > 0) m.present = true;
    if (mine.some((n) => n >= 4)) m.busy++;
    byMission.set(r.mission, m);
  }
  const share = (test: (n: number) => boolean): number => (counts.length === 0 ? 0 : (100 * counts.filter(test).length) / counts.length);
  const missions = [...byMission.values()].filter((m) => m.present);
  return {
    seen: counts.length,
    neverPct: share((n) => n === 0),
    mean: counts.length === 0 ? 0 : counts.reduce((s, n) => s + n, 0) / counts.length,
    most: counts.reduce((a, b) => Math.max(a, b), 0),
    atLeast: { 3: share((n) => n >= 3), 4: share((n) => n >= 4), 5: share((n) => n >= 5), 7: share((n) => n >= 7) },
    missions: missions.length,
    missionsBusiest4: missions.filter((m) => m.busy * 2 >= m.seeds).length,
  };
}

/** One team type's missiles by what they went at, in percent. */
export function targetShares(runs: readonly RunRow[], unit: MissileTeam): { total: number } & Shots {
  const sum = noShots();
  for (const r of runs) for (const t of r.teams) if (t.unit === unit) for (const c of TARGET_CLASSES) sum[c] += t.shots[c];
  const total = shotsOf(sum);
  const pct = noShots();
  if (total > 0) for (const c of TARGET_CLASSES) pct[c] = (100 * sum[c]) / total;
  return { total, ...pct };
}

export function outcomesOf(runs: readonly RunRow[]): { runs: number; lostRuns: number; unitsLost: number; vehicleShots: Record<MissileTeam, number> } {
  const vehicleShots = { at_team: 0, atgm_cell: 0, manpad_team: 0, at_nlos_team: 0 };
  for (const r of runs) for (const t of r.teams) if (isMissileTeam(t.unit)) vehicleShots[t.unit] += t.shots.vehicle;
  for (const u of MISSILE_TEAMS) vehicleShots[u] = runs.length === 0 ? 0 : vehicleShots[u] / runs.length;
  return {
    runs: runs.length,
    lostRuns: runs.filter((r) => r.result !== 'victory').length,
    unitsLost: runs.length === 0 ? 0 : runs.reduce((s, r) => s + r.lost, 0) / runs.length,
    vehicleShots,
  };
}

const num = (x: number, places = 1): string => x.toFixed(places);
const pct = (x: number): string => `${x.toFixed(x > 0 && x < 1 ? 1 : 0)}%`;

/** The tables: by team (2.1), by target (2.2), by mission, and what became of the runs. */
export function report(runs: readonly RunRow[], stock: number | undefined, seeds: number): string {
  const missions = [...new Set(runs.map((r) => r.mission))].sort();
  const lines = [
    `== missile census (GH-3281): ${missions.length} missions, ${seeds} seed(s), ${runs.length} runs, ${stock === undefined ? 'the shipped stock' : stock === Infinity ? 'no limit' : `stock ${stock}, no resupply`}`,
    '',
    '| Team | Teams seen | Never fired | Mean | Most by one team | Fired 3 or more | 4 or more | 5 or more | 7 or more | Missions | Busiest fired 4+ in half the seeds |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const u of MISSILE_TEAMS) {
    const s = teamStats(runs, u);
    lines.push(`| \`${u}\` | ${s.seen} | ${pct(s.neverPct)} | ${num(s.mean)} | ${s.most} | ${pct(s.atLeast[3])} | ${pct(s.atLeast[4])} | ${pct(s.atLeast[5])} | ${pct(s.atLeast[7])} | ${s.missions} | ${s.missionsBusiest4} |`);
  }
  lines.push('', '| Team | Missiles | Men on foot | Vehicles | Buildings | Aircraft and drones | Missiles at vehicles, a run |', '|---|---:|---:|---:|---:|---:|---:|');
  const out = outcomesOf(runs);
  for (const u of MISSILE_TEAMS) {
    const t = targetShares(runs, u);
    lines.push(`| \`${u}\` | ${t.total} | ${pct(t.men)} | ${pct(t.vehicle)} | ${pct(t.building)} | ${pct(t.aircraft)} | ${num(out.vehicleShots[u], 2)} |`);
  }
  if (stock !== undefined && stock !== Infinity) {
    const empty = MISSILE_TEAMS.flatMap((u) => {
      const mine = runs.flatMap((r) => r.teams.filter((t) => t.unit === u));
      return mine.length === 0 ? [] : [`\`${u}\` ${pct((100 * mine.filter((t) => shotsOf(t.shots) >= stock).length) / mine.length)}`];
    });
    lines.push('', `Teams that used their whole stock: ${empty.join(', ')}.`);
  }
  lines.push('', `Runs lost: ${out.lostRuns} of ${out.runs}. Starting-force units lost a run: ${num(out.unitsLost, 2)}.`, '');
  lines.push('By mission (teams a run; missiles a team, mean / most):', '', `| Mission | ${MISSILE_TEAMS.map((u) => `\`${u}\``).join(' | ')} |`, `|---|${MISSILE_TEAMS.map(() => '---').join('|')}|`);
  for (const m of missions) {
    const mine = runs.filter((r) => r.mission === m);
    const cells = MISSILE_TEAMS.map((u) => {
      const s = teamStats(mine, u);
      return s.seen === 0 ? '' : `${num(s.seen / mine.length)}; ${num(s.mean)} / ${s.most}`;
    });
    lines.push(`| ${m} | ${cells.join(' | ')} |`);
  }
  return lines.join('\n');
}

const flag = (args: readonly string[], name: string): string | undefined => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

export function whole(args: readonly string[], name: string, fallback: number): number;
export function whole(args: readonly string[], name: string): number | undefined;
export function whole(args: readonly string[], name: string, fallback?: number): number | undefined {
  const text = flag(args, name);
  if (text === undefined) return fallback;
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1) throw new Error(`missile-census: --${name} takes a whole number from 1`);
  return n;
}

/** The index in `log` of the record a tapped run of `id` left, which ended at `endTick`: the log held `logAtStart` records when it
 *  began. Undefined when it left none. Refuses when the record cannot be that run's. */
export function pairedRecord(log: readonly { id: string; endTick: number }[], logAtStart: number, id: string, endTick: number): number | undefined {
  const grew = log.length - logAtStart;
  if (grew > 1) throw new Error(`missile-census: ${grew} records for one tapped run of ${id}; the pairing is lost`);
  if (grew !== 1) return undefined;
  const r = log[log.length - 1];
  if (r.id !== id) throw new Error(`missile-census: the tapped run is ${id}, its record ${r.id}; the pairing is lost`);
  if (r.endTick !== endTick) throw new Error(`missile-census: ${id} ended at tick ${endTick}, its record at ${r.endTick}; the pairing is lost`);
  return log.length - 1;
}

/** A seed that counted nothing, or a different number of missions, is a reading nobody made. */
export function checkSeedCounts(each: readonly number[]): void {
  if (each.some((n) => n === 0 || n !== each[0])) throw new Error(`missile-census: the seeds counted ${each.join(', ')} missions; they should all count the same`);
}

/** What the flags ask for: `--unlimited`, `--stock=N`, or neither (the shipped data). */
export function stockOf(args: readonly string[]): Stock {
  const n = whole(args, 'stock');
  if (!args.includes('--unlimited')) return n;
  if (n !== undefined) throw new Error('missile-census: --unlimited and --stock are two different trials; give one');
  return Infinity;
}

/** One seed, in this process: the env is read when `playtest-run` is imported, so one seed a process. */
async function child(seed: number, stock: number | undefined, to: string): Promise<void> {
  Object.assign(process.env, { PT_SEED: String(seed), PT_PLAN_CHILD: '1', PT_SWEEP_WORKERS: '0', PT_RELIEF_JOIN: '0', PT_CHALLENGE: '0' });
  delete process.env.PT_POSTURE;
  // The harness registers `Object.values(units)`, the very object imported here, so the trial stock is put on its entries.
  if (stock !== undefined) {
    Object.assign(units, withStock(units, stock));
    const types = structures as Record<string, object>;
    for (const id of Object.keys(types)) types[id] = withoutSupply(types[id]);
  }
  const { Sim } = await import('@lions/sim');
  const watch = watchMissiles(Sim.prototype);
  const { tapMissionEvents, runLog } = await import('./playtest-run');
  // A run is one Sim, paired with the record it left in `runLog` as `flowfield-peak.ts` pairs them.
  const tapped: { id: string; record: number; teams: TeamRow[] }[] = [];
  let current: InstanceType<typeof Sim> | undefined;
  let currentId = '';
  let logAtStart = 0;
  const close = (): void => {
    if (current === undefined) return;
    const record = pairedRecord(runLog, logAtStart, currentId, current.tickCount);
    if (record !== undefined) tapped.push({ id: currentId, record, teams: teamsOf(current, watch.of(current)) });
  };
  // The records as they were when each run closed: playtest.ts takes some report-only ones back off `runLog`.
  const records: { id: string; label: string; expect: string; result: string; stars: number; lost: number; teams: TeamRow[] }[] = [];
  const keep = (): void => {
    close();
    const last = tapped.pop();
    if (last === undefined) return;
    const r = runLog[last.record];
    records.push({ id: r.id, label: r.label, expect: r.expect, result: r.result, stars: r.stars, lost: r.lost, teams: last.teams });
  };
  tapMissionEvents((_evs, rt, sim) => {
    if (sim === current) return;
    keep();
    current = sim;
    currentId = (rt as unknown as { mission: { id: string } }).mission.id;
    logAtStart = runLog.length;
  });
  await import('./playtest');
  keep();
  tapMissionEvents(undefined);
  watch.restore();
  const runs: RunRow[] = countedRuns(records).map((i) => {
    const r = records[i];
    return { mission: r.id, seed, result: r.result, stars: r.stars, lost: r.lost, teams: r.teams };
  });
  writeFileSync(to, JSON.stringify(runs));
  // playtest.ts's own gates set exit 1 for things a seed child skips and for seed-424242 pins; only this tool's refusals fail it.
  process.exitCode = 0;
}

function runChild(seed: number, stock: number | undefined, to: string): Promise<RunRow[]> {
  const args = [fileURLToPath(import.meta.url), `--child=${seed}`, `--out=${to}`, ...(stock === undefined ? [] : [stock === Infinity ? '--unlimited' : `--stock=${stock}`])];
  return new Promise((done, fail) => {
    const c = spawn(process.execPath, [...process.execArgv, ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    c.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    c.on('error', fail);
    c.on('close', (code) => {
      if (code !== 0) return fail(new Error(`missile-census: seed ${seed} exited ${code}: ${err.trim().split('\n').slice(-6).join('\n')}`));
      done(JSON.parse(readFileSync(to, 'utf8')) as RunRow[]);
    });
  });
}

export async function main(args: readonly string[]): Promise<void> {
  const stock = stockOf(args);
  const one = flag(args, 'child');
  if (one !== undefined) return child(Number(one), stock, flag(args, 'out') as string);

  const seeds = SWEEP_SEEDS.slice(0, whole(args, 'seeds', SWEEP_SEEDS.length));
  const jobs = whole(args, 'jobs', 4);
  const dir = mkdtempSync(join(tmpdir(), 'missile-census-'));
  const bySeed = new Map<number, RunRow[]>();
  const queue = [...seeds];
  const started = Date.now();
  try {
    await Promise.all(
      Array.from({ length: Math.min(jobs, queue.length) }, async () => {
        for (let seed = queue.shift(); seed !== undefined; seed = queue.shift()) bySeed.set(seed, await runChild(seed, stock, join(dir, `${seed}.json`)));
      }),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const runs = seeds.flatMap((s) => bySeed.get(s) ?? []);
  checkSeedCounts(seeds.map((s) => bySeed.get(s)?.length ?? 0));
  if (stock !== undefined) checkStock(runs, stock);
  console.error(`${seeds.length} seed(s) on ${jobs} processes in ${Math.round((Date.now() - started) / 1000)} s`);
  console.log(report(runs, stock, seeds.length));
  const json = flag(args, 'json');
  if (json !== undefined) writeFileSync(resolve(ROOT, json), `${JSON.stringify({ stock: stock === undefined ? 'shipped' : stock === Infinity ? 'unlimited' : stock, seeds, runs })}\n`);
}

if (isMain(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 2;
  });
}
