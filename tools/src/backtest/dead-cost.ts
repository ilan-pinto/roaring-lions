// What units that are already dead cost the sim, late in a mission (GH-3267). REPORT-ONLY: it runs no browser and
// changes nothing under `packages/sim`.
//
//   pnpm exec tsx src/backtest/dead-cost.ts run <dir> <none|half|full> <rep> [profile]
//   pnpm exec tsx src/backtest/dead-cost.ts report <dir>
//   pnpm exec tsx src/backtest/dead-cost.ts validate
//
// The control. A dead unit cannot be taken out of a live world without rewriting every column and every id, so the
// cost is measured the other way round: the same world with `k` MORE dead rows (`padDead`), which changes nothing about
// any unit (`unitsOf` is compared; a man wounded during the window becomes a new entity `k` rows further on, so the
// whole-world hash differs for where he is kept and nothing else). The cost of one dead row is the difference over `k`,
// and the world "with the
// dead left out of the count" is today's time less that cost times the dead it has. `validate` checks the method on a
// constructed world where leaving the dead out IS possible, because they were spawned after the living.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { Sim, fx } from '@lions/sim';
import { SW_CAPTOR, SW_GUNNER } from '../../../packages/sim/src/runtime-surrender-world.test-helper';
import { census, padDead, unitsOf } from './dead-slots';
import { isMain } from '../../is-main.mjs';

const WINDOW = 4000;
const WARM = 500;
/** Rows kept free above the padding, for men wounded during the window: a full sim would have nowhere to put them. */
const RESERVE = 32;
const PADS = ['none', 'half', 'full'] as const;
type Pad = (typeof PADS)[number];

interface Mark {
  spawned: number;
  alive: number;
}
interface Timing {
  id: string;
  spawned: number;
  alive: number;
  aliveAfter: number;
  k: number;
  ms: number;
  /** Units that came into being during the window, and a digest of every unit's state at its end. */
  later: number;
  units: string;
  steps?: Record<string, number>;
}
interface Out {
  pad: Pad;
  load: number;
  rows: { id: string; marks: Mark[]; end: Mark; minutes: number }[];
  timings: Timing[];
}

/** Self time per step of the tick: wraps every `step*` method and `selectTarget`. A profile, for shares only. */
function profiler(): { totals: Record<string, number>; on: { value: boolean } } {
  const totals: Record<string, number> = {};
  const on = { value: false };
  const stack: number[] = [];
  const proto = Sim.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  for (const name of Object.getOwnPropertyNames(proto).filter((n) => /^step[A-Z]/.test(n) || n === 'selectTarget')) {
    const real = proto[name];
    proto[name] = function timed(this: unknown, ...args: unknown[]) {
      if (!on.value) return real.apply(this, args);
      stack.push(0);
      const t = performance.now();
      const out = real.apply(this, args);
      const all = performance.now() - t;
      totals[name] = (totals[name] ?? 0) + all - (stack.pop() as number);
      if (stack.length > 0) stack[stack.length - 1] += all;
      return out;
    };
  }
  return { totals, on };
}

async function run(dir: string, pad: Pad, rep: string, profile: boolean): Promise<void> {
  Object.assign(process.env, { PT_PLAN_CHILD: '1', PT_SWEEP_WORKERS: '0', PT_SEED: '424242' });
  const prof = profile ? profiler() : undefined;
  const { tapMissionEvents, runLog } = await import('./playtest-run');
  const kept: { id: string; marks: Mark[]; sim: Sim }[] = [];
  let current: { id: string; marks: Mark[]; sim: Sim; logAtStart: number } | undefined;
  const close = (): void => {
    if (current === undefined || runLog.length === current.logAtStart) return;
    const r = runLog[runLog.length - 1];
    if (r.id !== current.id) throw new Error(`dead-cost: the run is ${current.id}, its line ${r.id}`);
    if (r.label !== r.id || r.expect !== 'victory' || kept.some((x) => x.id === r.id)) return;
    kept.push(current);
  };
  tapMissionEvents((_evs, rt, sim) => {
    if (current?.sim !== sim) {
      close();
      current = { sim, id: (rt as unknown as { mission: { id: string } }).mission.id, marks: [], logAtStart: runLog.length };
    }
    if (sim.tickCount % 1200 === 0) current.marks.push(census(sim));
  });
  await import('./playtest');
  close();
  tapMissionEvents(undefined);
  const rows = kept.map((k) => ({ id: k.id, marks: k.marks, end: census(k.sim), minutes: k.sim.tickCount / 1200 }));
  const dead = (r: { end: Mark }): number => r.end.spawned - r.end.alive;
  const five = [...rows].sort((a, b) => dead(b) - dead(a) || a.id.localeCompare(b.id)).slice(0, 5);
  const timings: Timing[] = [];
  for (const { id } of five) {
    const sim = kept.find((k) => k.id === id)!.sim;
    for (let t = 0; t < WARM; t++) sim.tick();
    const start = census(sim);
    const room = 256 - start.spawned - RESERVE;
    const k = pad === 'none' ? 0 : pad === 'half' ? Math.floor(room / 2) : room;
    const unpad = padDead(sim, k);
    if (prof) {
      for (const name of Object.keys(prof.totals)) delete prof.totals[name];
      prof.on.value = true;
    }
    const t0 = performance.now();
    for (let t = 0; t < WINDOW; t++) sim.tick();
    const ms = (performance.now() - t0) / WINDOW;
    if (prof) prof.on.value = false;
    const after = census(sim);
    const units = createHash('sha1').update(unitsOf(sim, start.spawned, k)).digest('hex');
    unpad();
    timings.push({
      id,
      spawned: start.spawned,
      alive: start.alive,
      aliveAfter: after.alive,
      k,
      ms,
      later: after.spawned - start.spawned - k,
      units,
      ...(prof ? { steps: Object.fromEntries(Object.entries(prof.totals).map(([n, v]) => [n, v / WINDOW])) } : {}),
    });
  }
  const out: Out = { pad, load: loadavg()[0], rows, timings };
  writeFileSync(`${dir}/${profile ? 'prof' : 'time'}-${pad}-${rep}.json`, JSON.stringify(out));
  process.exitCode = 0;
}

const median = (v: readonly number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const us = (ms: number): string => (ms * 1000).toFixed(1);

function report(dir: string): void {
  const load = (kind: 'time' | 'prof', pad: Pad): Out[] =>
    readdirSync(dir)
      .filter((f) => f.startsWith(`${kind}-${pad}-`))
      .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as Out);
  const time = Object.fromEntries(PADS.map((p) => [p, load('time', p)])) as Record<Pad, Out[]>;
  const prof = { none: load('prof', 'none'), full: load('prof', 'full') };
  if (PADS.some((p) => time[p].length < 3) || prof.none.length < 1 || prof.full.length < 1) throw new Error('three timing runs of each padding, and a profile of none and full');
  const all = [...PADS.flatMap((p) => time[p]), ...prof.none, ...prof.full];
  const base = time.none[0];
  // Padding must not have touched the living, and every run must have been the same campaign.
  for (const o of all) {
    if (JSON.stringify(o.rows) !== JSON.stringify(base.rows)) throw new Error('two runs counted different campaigns');
    for (const t of o.timings) {
      const b = base.timings.find((x) => x.id === t.id);
      if (b === undefined || b.units !== t.units || b.later !== t.later) throw new Error(`${t.id}: the units differ under padding ${o.pad}`);
    }
  }
  console.log(`runs ${time.none.length} a padding; cores ${cpus().length}; load at each run's end ${Math.min(...all.map((o) => o.load)).toFixed(1)} to ${Math.max(...all.map((o) => o.load)).toFixed(1)}; every unit the same across all paddings; spawned during the window: ${base.timings.map((t) => `${t.id} ${t.later}`).join(', ')}`);

  console.log('\n## Units spawned / alive, at each minute and at the end\n');
  console.log('| Mission | Each minute | End | Dead at end | Minutes |\n|---|---|---|---|---|');
  for (const r of base.rows) console.log(`| ${r.id} | ${r.marks.map((m) => `${m.spawned}/${m.alive}`).join(' ')} | ${r.end.spawned}/${r.end.alive} | ${r.end.spawned - r.end.alive} | ${r.minutes.toFixed(1)} |`);

  console.log('\n## Time per tick at the end of the five with the most dead (µs, median of runs, lowest to highest)\n');
  console.log('| Mission | Dead | Alive over the window | As it is | Padded half (rows) | Padded full (rows) | Per dead row, ns: half / full | Dead cost, µs | Without the dead, µs | Share |\n|---|---|---|---|---|---|---|---|---|---|');
  const of = (p: Pad, id: string): number[] => time[p].map((o) => o.timings.find((t) => t.id === id)!.ms);
  const cell = (v: number[]): string => `${us(median(v))} (${us(Math.min(...v))} to ${us(Math.max(...v))})`;
  for (const t of base.timings) {
    const dead = t.spawned - t.alive;
    const k = (p: Pad): number => time[p][0].timings.find((x) => x.id === t.id)!.k;
    const t0 = median(of('none', t.id));
    const per = (p: Pad): number => (median(of(p, t.id)) - t0) / k(p);
    const cost = per('full') * dead;
    console.log(`| ${t.id} | ${dead} | ${t.alive} to ${t.aliveAfter} | ${cell(of('none', t.id))} | ${cell(of('half', t.id))} (${k('half')}) | ${cell(of('full', t.id))} (${k('full')}) | ${(per('half') * 1e6).toFixed(1)} / ${(per('full') * 1e6).toFixed(1)} | ${us(cost)} | ${us(t0 - cost)} | ${((100 * cost) / t0).toFixed(1)}% |`);
  }

  console.log('\n## Where the padded rows are paid for (profile, self time, summed over the five)\n');
  const stepSum = (outs: Out[]): Record<string, number> => {
    const names = new Set(outs.flatMap((o) => o.timings.flatMap((t) => Object.keys(t.steps ?? {}))));
    return Object.fromEntries([...names].map((n) => [n, median(outs.map((o) => o.timings.reduce((a, t) => a + (t.steps?.[n] ?? 0), 0)))]));
  };
  const a = stepSum(prof.none);
  const b = stepSum(prof.full);
  const delta = Object.keys(b).map((n) => [n, b[n] - (a[n] ?? 0), a[n] ?? 0] as const).sort((x, y) => y[1] - x[1]);
  const total = delta.reduce((s, d) => s + Math.max(0, d[1]), 0);
  console.log(`| Step | Added by the padding, µs | Share of what was added | Its time as it is, µs |\n|---|---|---|---|`);
  for (const [n, d, t0] of delta.slice(0, 8)) console.log(`| ${n} | ${us(d)} | ${((100 * d) / total).toFixed(1)}% | ${us(t0)} |`);
}

/** The method against the truth: the dead are spawned AFTER the living, so a world without them is the same world. */
function validate(): void {
  const LIVING = 75;
  const build = (dead: number, mixed: boolean): Sim => {
    const sim = new Sim({ seed: 0x3267, width: 64, height: 64, capacity: 512 });
    const gun = sim.addUnitType({ ...SW_GUNNER, id: 'dc_gun', hull: { ...SW_GUNNER.hull, hp: 30000 } });
    const man = sim.addUnitType(SW_CAPTOR);
    const corpse = (i: number): void => sim.debugKill(sim.spawn(man, i % 2, fx.from(58 + (i % 4)), fx.from(58 + ((i >> 2) % 4))));
    let made = 0;
    for (let i = 0; i < LIVING * 2; i++) {
      sim.spawn(gun, i % 2, fx.from((i % 2 ? 26 : 18) + Math.floor(i / 50)), fx.from(2 + (Math.floor(i / 2) % 25) * 2));
      if (mixed) for (; made < Math.floor(((i + 1) * dead) / (LIVING * 2)); made++) corpse(made);
    }
    for (; made < dead; made++) corpse(made);
    return sim;
  };
  const time = (sim: Sim, pad: number): { ms: number; alive: number; living: string } => {
    for (let t = 0; t < WARM; t++) sim.tick();
    const unpad = padDead(sim, pad);
    const t0 = performance.now();
    for (let t = 0; t < 2000; t++) sim.tick();
    const ms = (performance.now() - t0) / 2000;
    unpad();
    const st = sim.state;
    const living = Array.from({ length: LIVING * 2 }, (_, i) => `${st.alive[i]},${st.posX[i]},${st.posY[i]},${st.hp[i]}`).join(';');
    return { ms, alive: census(sim).alive, living };
  };
  const cases: { name: string; dead: number; pad: number; mixed: boolean }[] = [
    { name: 'left out: 150 living, no dead', dead: 0, pad: 0, mixed: false },
    { name: '150 real dead, after the living', dead: 150, pad: 0, mixed: false },
    { name: '150 padded rows', dead: 0, pad: 150, mixed: false },
    { name: '150 real dead, mixed among the living', dead: 150, pad: 0, mixed: true },
    { name: '300 real dead, after the living', dead: 300, pad: 0, mixed: false },
    { name: '300 padded rows', dead: 0, pad: 300, mixed: false },
  ];
  time(build(150, false), 0);
  const got = cases.map(() => [] as ReturnType<typeof time>[]);
  for (let rep = 0; rep < 3; rep++) for (let i = 0; i < cases.length; i++) {
    const c = cases[(i + rep * 2) % cases.length];
    got[cases.indexOf(c)].push(time(build(c.dead, c.mixed), c.pad));
  }
  console.log(`load ${loadavg()[0].toFixed(1)}; 2000 ticks, three runs a case\n| Case | µs a tick | Alive after | Living as in "left out" |\n|---|---|---|---|`);
  for (let i = 0; i < cases.length; i++) {
    const v = got[i].map((g) => g.ms);
    console.log(`| ${cases[i].name} | ${us(median(v))} (${us(Math.min(...v))} to ${us(Math.max(...v))}) | ${got[i][0].alive} | ${cases[i].mixed ? 'ids differ' : got[i][0].living === got[0][0].living ? 'yes' : 'NO'} |`);
  }
}

async function main(): Promise<void> {
  const [cmd, a, b, c, d] = process.argv.slice(2);
  if (cmd === 'run' && a !== undefined && PADS.includes(b as Pad) && c !== undefined) await run(a, b as Pad, c, d === 'profile');
  else if (cmd === 'report' && a !== undefined) report(a);
  else if (cmd === 'validate') validate();
  else throw new Error('usage: dead-cost.ts run <dir> <none|half|full> <rep> [profile] | report <dir> | validate');
}

if (isMain(import.meta.url, process.argv[1])) await main();
