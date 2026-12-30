// GH-3332 (part of GH-1396): which scripted moments fire over nobody? A REPORT over every shipped mission's winning
// plan, on the sweep seeds. It edits no mission, plan or sim file, exits 0 whatever it finds, and is not in CI.
//
//   tools/node_modules/.bin/tsx tools/src/backtest/empty_triggers.ts [--seeds=30] [--seed=424242]
//
// A MOMENT is a trigger the player reads (a `label` or a `say`) that orders a group (`commit`, `withdraw_to`,
// `dismount`, `abduct`, `remove`), or a wave that carries a group or a `say`. It is EMPTY on a seed when the order
// reaches nobody: the group has not arrived, is all dead, is buried, stands outside the trigger's zone, or (for a
// dismount) carries nobody. The group is counted at the instant the runtime latches the moment, before its order runs.
//
// One child process a seed (`empty_triggers_child.ts`) runs `playtest.ts` as the plan sweep's seed child does, so the
// plans and their chained ledgers are the shipped ones; only the runs labelled with the mission's own id, expected to
// win, are read. The watching is by wrapping `MissionRuntime` and `Sim` methods in that process: nothing is changed
// in what they do.
import { fork, type ChildProcess } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { MissionRuntime, Sim, TICKS_PER_SECOND, type MissionJson, type SimEvent } from '@lions/sim';
import { isMain } from '../../is-main.mjs';

export type Why = '' | 'not arrived' | 'all dead' | 'buried' | 'outside the zone' | 'nobody aboard';

export interface Firing {
  mission: string;
  /** The trigger id, or `wave N` (1-based, as authored). */
  moment: string;
  label: string;
  kind: string;
  group: string;
  /** Which `run()` of the process it belongs to (`watch`'s `runIndex`). */
  run: number;
  second: number;
  /** Bodies the group has ever had, alive now, and the ones the order reaches. */
  members: number;
  alive: number;
  reached: number;
  why: Why;
  /** Rounds those alive at the moment fired afterwards, and whether any of them left its tile by half a tile or more. */
  shots: number;
  moved: boolean;
  /** Seconds of the run left to see that in: a mission that ends on the moment leaves nothing to watch. */
  watched: number;
}

export interface Watch {
  firings(): Firing[];
  restore(): void;
}

type Trigger = NonNullable<MissionJson['triggers']>[number];
type Wave = NonNullable<NonNullable<MissionJson['enemy']>['waves']>[number];

/** The private state this reads. A rename in the runtime throws here rather than reading nothing. */
interface Internals {
  sim: Sim;
  mission: MissionJson;
  groups: Map<string, number[]>;
  firedTriggers: boolean[];
  spawnedWaves: boolean[];
  zone(name: string): readonly number[] | undefined;
  spawnPlacement(...args: unknown[]): number[];
  stepWaves(...args: unknown[]): void;
  start(): void;
}

interface Tracked {
  firing: Firing;
  ids: Map<number, [number, number]>;
}

const HALF_TILE = 1 << 15;
const ACTS_ON_A_GROUP = new Set(['commit', 'withdraw_to', 'dismount', 'abduct', 'remove']);

/** Watches every runtime started from now until `restore()`. `runIndex` names the run a runtime belongs to. */
export function watch(runIndex: () => number): Watch {
  const runtime = MissionRuntime.prototype as unknown as Internals;
  const sim = Sim.prototype;
  const real = { start: runtime.start, stepWaves: runtime.stepWaves, spawnPlacement: runtime.spawnPlacement, tick: sim.tick };
  for (const [name, f] of Object.entries(real)) if (typeof f !== 'function') throw new Error(`empty_triggers: no method "${name}" to watch`);

  const firings: Firing[] = [];
  const tracked = new WeakMap<Sim, Tracked[]>();
  /** The wave being spawned by the runtime whose `stepWaves` is on the stack. */
  let spawning: { at: number; bodies: number[] } | undefined;

  const track = (world: Sim, firing: Firing, ids: readonly number[]): void => {
    firings.push(firing);
    const st = world.state;
    const list = tracked.get(world) ?? [];
    list.push({ firing, ids: new Map(ids.map((i) => [i, [st.posX[i], st.posY[i]]])) });
    tracked.set(world, list);
  };

  const triggerFired = (rt: Internals, at: number, run: number): void => {
    const t: Trigger = (rt.mission.triggers as Trigger[])[at];
    const group = t.do.group;
    if (group === undefined || !ACTS_ON_A_GROUP.has(t.do.kind) || (t.label === undefined && t.say === undefined)) return;
    const st = rt.sim.state;
    const members = rt.groups.get(group) ?? [];
    const alive = members.filter((i) => st.alive[i] === 1);
    const surface = alive.filter((i) => t.do.kind === 'remove' || st.tunnelIn[i] < 0);
    const zone = (t.do.kind === 'commit' || t.do.kind === 'withdraw_to' || t.do.kind === 'remove') && t.do.zone !== undefined ? rt.zone(t.do.zone) : undefined;
    const inZone = surface.filter((i) => {
      if (zone === undefined) return true;
      const x = st.posX[i] >> 16;
      const y = st.posY[i] >> 16;
      return x >= zone[0] && x < zone[0] + zone[2] && y >= zone[1] && y < zone[1] + zone[3];
    });
    const reached = t.do.kind === 'dismount' ? inZone.filter((i) => rt.sim.passengerCount(i) > 0) : inZone;
    const why: Why =
      reached.length > 0 ? '' : members.length === 0 ? 'not arrived' : alive.length === 0 ? 'all dead' : surface.length === 0 ? 'buried' : inZone.length === 0 ? 'outside the zone' : 'nobody aboard';
    track(rt.sim, {
      mission: rt.mission.id, moment: t.id ?? `trigger_${at}`, label: t.label ?? t.say?.text ?? '', kind: t.do.kind, group, run,
      second: Math.round(rt.sim.tickCount / TICKS_PER_SECOND), members: members.length, alive: alive.length, reached: reached.length, why, shots: 0, moved: false, watched: 0,
    }, alive);
  };

  runtime.start = function (this: Internals): void {
    real.start.call(this);
    if (!Array.isArray(this.firedTriggers) || !Array.isArray(this.spawnedWaves) || !(this.groups instanceof Map)) {
      throw new Error('empty_triggers: the mission runtime no longer keeps firedTriggers, spawnedWaves and groups');
    }
    const run = runIndex();
    const latch = (list: boolean[], on: (at: number) => void): boolean[] =>
      new Proxy(list, {
        set: (target, key, value) => {
          if (value === true) on(Number(key));
          return Reflect.set(target, key, value);
        },
      });
    this.firedTriggers = latch(this.firedTriggers, (at) => triggerFired(this, at, run));
    this.spawnedWaves = latch(this.spawnedWaves, (at) => {
      finishWave(this, run);
      spawning = { at, bodies: [] };
    });
  };

  const finishWave = (rt: Internals, run: number): void => {
    if (spawning === undefined) return;
    const { at, bodies } = spawning;
    spawning = undefined;
    const w: Wave = (rt.mission.enemy?.waves as Wave[])[at];
    const groups = [...new Set(w.units.flatMap((u) => (u.group === undefined ? [] : [u.group])))];
    if (groups.length === 0 && w.say === undefined) return;
    const authored = w.units.reduce((n, u) => n + u.count, 0);
    track(rt.sim, {
      mission: rt.mission.id, moment: `wave ${at + 1}`, label: w.say?.text ?? '', kind: 'wave', group: groups.join('+'), run,
      second: Math.round(rt.sim.tickCount / TICKS_PER_SECOND), members: authored, alive: bodies.length, reached: bodies.length,
      why: bodies.length > 0 ? '' : 'not arrived', shots: 0, moved: false, watched: 0,
    }, bodies);
  };

  runtime.stepWaves = function (this: Internals, ...args: unknown[]): void {
    const run = runIndex();
    real.stepWaves.apply(this, args);
    finishWave(this, run);
  };
  runtime.spawnPlacement = function (this: Internals, ...args: unknown[]): number[] {
    const ids = real.spawnPlacement.apply(this, args);
    spawning?.bodies.push(...ids);
    return ids;
  };

  sim.tick = function (this: Sim): SimEvent[] {
    const events = real.tick.call(this);
    const list = tracked.get(this);
    if (list === undefined) return events;
    const st = this.state;
    for (const { firing, ids } of list) {
      firing.watched = Math.round(this.tickCount / TICKS_PER_SECOND) - firing.second;
      for (const e of events) if (e.kind === 'fire' && ids.has(e.shooter)) firing.shots++;
      if (firing.moved) continue;
      for (const [i, [x, y]] of ids) {
        if (Math.abs(st.posX[i] - x) >= HALF_TILE || Math.abs(st.posY[i] - y) >= HALF_TILE) {
          firing.moved = true;
          break;
        }
      }
    }
    return events;
  };

  return {
    firings: () => firings,
    restore: () => {
      runtime.start = real.start;
      runtime.stepWaves = real.stepWaves;
      runtime.spawnPlacement = real.spawnPlacement;
      sim.tick = real.tick;
    },
  };
}

export interface SeedReading {
  seed: number;
  firings: Firing[];
  /** Mission id -> whether its winning plan won on this seed. */
  won: Record<string, boolean>;
}

/** A moment as a mission authors it, so one that never fired still has a row. */
export interface Authored {
  moment: string;
  label: string;
  kind: string;
  group: string;
}

export function authoredMoments(m: MissionJson): Authored[] {
  const triggers = (m.triggers ?? []).flatMap((t, at) =>
    t.do.group !== undefined && ACTS_ON_A_GROUP.has(t.do.kind) && (t.label !== undefined || t.say !== undefined)
      ? [{ moment: t.id ?? `trigger_${at}`, label: t.label ?? t.say?.text ?? '', kind: t.do.kind as string, group: t.do.group }]
      : []
  );
  const waves = (m.enemy?.waves ?? []).flatMap((w, at) => {
    const groups = [...new Set(w.units.flatMap((u) => (u.group === undefined ? [] : [u.group])))];
    return groups.length === 0 && w.say === undefined ? [] : [{ moment: `wave ${at + 1}`, label: w.say?.text ?? '', kind: 'wave', group: groups.join('+') }];
  });
  return [...triggers, ...waves];
}

const range = (v: readonly number[]): string => (v.length === 0 ? '-' : Math.min(...v) === Math.max(...v) ? `${v[0]}` : `${Math.min(...v)}-${Math.max(...v)}`);
const cell = (text: string): string => (text.length > 48 ? `${text.slice(0, 45)}...` : text).replaceAll('|', '/');

interface Row {
  empty: number;
  text: string;
}

/** `authored` is mission id -> its moments; a moment seen in a run but not listed there is added from the firing. */
export function report(seeds: readonly SeedReading[], authored: Readonly<Record<string, readonly Authored[]>>): string {
  const rows: Row[] = [];
  const lost: string[] = [];
  const unrun = Object.keys(authored).filter((id) => authored[id].length > 0 && !seeds.some((s) => id in s.won)).sort();
  const ran = [...new Set(seeds.flatMap((s) => Object.keys(s.won)))].sort();
  for (const mission of ran) {
    const played = seeds.filter((s) => mission in s.won);
    const losers = played.filter((s) => !s.won[mission]).map((s) => s.seed);
    if (losers.length > 0) lost.push(`${mission} on seed ${losers.join(', ')}`);
    const moments = new Map((authored[mission] ?? []).map((a) => [a.moment, a]));
    for (const s of played) {
      for (const f of s.firings) if (f.mission === mission && !moments.has(f.moment)) moments.set(f.moment, f);
    }
    for (const a of moments.values()) {
      const fired = played.flatMap((s) => s.firings.filter((f) => f.mission === mission && f.moment === a.moment).slice(0, 1));
      const empty = fired.filter((f) => f.reached === 0);
      const live = fired.filter((f) => f.reached > 0);
      const whys = [...new Set(empty.map((f) => f.why))].map((w) => `${w} ${empty.filter((f) => f.why === w).length}`).join(', ');
      rows.push({
        empty: empty.length,
        text: `| ${mission} | ${a.moment} | ${a.kind} | ${a.group || '-'} | ${cell(a.label) || '-'} | ${fired.length}/${played.length} | ${range(fired.map((f) => f.second))} | ${range(fired.map((f) => f.alive))} | ${empty.length}/${fired.length}${whys ? ` (${whys})` : ''} | ${live.filter((f) => f.moved).length}/${live.length} | ${live.filter((f) => f.shots > 0).length}/${live.length} | ${range(live.map((f) => f.watched))} |`,
      });
    }
  }
  const bad = rows.filter((r) => r.empty > 0).sort((a, b) => b.empty - a.empty);
  const head = [
    '| mission | moment | kind | group | the player reads | fired (seeds) | second | alive then | empty (of fired) | then moved | then fired a round | seconds left to see it |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  return [
    `${seeds.length} seed(s), ${ran.length} missions with a winning plan run. ${bad.length} of ${rows.length} moments reach nobody on at least one seed.`,
    `Winning plans that lost on some seed: ${lost.join(', ') || 'none'}.`,
    `Missions with a moment and no winning plan run here: ${unrun.join(', ') || 'none'}.`,
    '',
    '## Empty on one or more seeds',
    '',
    ...head,
    ...bad.map((r) => r.text),
    '',
    '## The rest',
    '',
    ...head,
    ...rows.filter((r) => r.empty === 0).map((r) => r.text),
    '',
  ].join('\n');
}

function playSeed(seed: number): Promise<SeedReading> {
  const path = fileURLToPath(new URL('./empty_triggers_child.ts', import.meta.url));
  const env = { ...process.env, PT_SEED: String(seed), PT_PLAN_CHILD: '1', PT_SWEEP_WORKERS: '0', PT_POSTURE: 'standard', PT_RELIEF_JOIN: '0', PT_CHALLENGE: '0' };
  return new Promise((resolve, reject) => {
    const child: ChildProcess = fork(path, [], { execArgv: process.execArgv, env, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let errors = '';
    let reading: SeedReading | undefined;
    child.stderr?.on('data', (d) => (errors = (errors + String(d)).slice(-4000)));
    // The harness sends the plan sweep's own record on the same channel; only the tagged message is this report's.
    child.on('message', (msg: { emptyTriggers?: SeedReading }) => {
      if (msg.emptyTriggers) reading = msg.emptyTriggers;
    });
    child.on('error', reject);
    child.on('close', (code) => (reading ? resolve(reading) : reject(new Error(`seed ${seed}: no reading (exit ${code})\n${errors}`))));
  });
}

async function main(): Promise<void> {
  const { SWEEP_SEEDS } = await import('./passive-sweep');
  const { missions } = await import('@lions/data/content');
  const flag = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const one = flag('seed');
  const seeds = one !== undefined ? [Number(one)] : SWEEP_SEEDS.slice(0, Number(flag('seeds') ?? SWEEP_SEEDS.length));
  const readings: SeedReading[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < seeds.length) {
      const at = next++;
      readings[at] = await playSeed(seeds[at]);
      process.stderr.write(`seed ${seeds[at]} read\n`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), seeds.length) }, worker));
  const authored = Object.fromEntries(Object.entries(missions).map(([id, m]) => [id, authoredMoments(m as unknown as MissionJson)]));
  console.log(report(readings, authored));
}

if (isMain(import.meta.url, process.argv[1])) await main();
