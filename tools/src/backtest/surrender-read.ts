// The surrender reading (GH-3266): how often enemies give up on every mission's winning plan, with the rule on and
// off on the same seeds. REPORT-ONLY. It changes no rule, number or mission.
//
//   PT_SEED=<n> pnpm exec tsx src/backtest/surrender-read.ts run <on|off|chase:<mission>> <out.json>
//   pnpm exec tsx src/backtest/surrender-read.ts chase-report <dir>   (on-<seed>.json and chase-<mission>-<seed>.json)
//   pnpm exec tsx src/backtest/surrender-read.ts report <dir>     (the dir of on-<seed>.json / off-<seed>.json files)
//
// `run` is one campaign on one seed: it plays `playtest.ts` as the plan sweep's child does (every winning plan down
// its own chained ledgers, no controls), watching each run with `SurrenderCounter`. `off` stubs the sim's one enable
// call (`surrenderOff`), so the plans, ledgers and seeds are the same and only the rule is missing.
//
// `chase:<mission>` is the plain plan with one change in that one mission (`Chaser`): a man is sent after each broken
// fighting team. The run ends once that mission's winning plan has played, so everything before it is the plain run.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { Sim, type SimEvent } from '@lions/sim';
import { world } from '@lions/data';
import { missions } from '@lions/data/content';
import { worldMissionIds } from '../../../packages/economy/src';
import { parseWorld } from '../../../packages/app/src/campaign';
import { Chaser, type ChaseTally } from './chase';
import { SurrenderCounter, surrenderOff, type SurrenderCounts } from './surrender-count';
import { isMain } from '../../is-main.mjs';

interface Row {
  id: string;
  result: string;
  stars: number;
  roe: number;
  floor: number;
  counts: SurrenderCounts;
  chase?: ChaseTally;
}

/** The ★★ line: `fail_below + 20`, or 70 where the mission declares no floor (`grade.ts`). */
const starFloor = (id: string): number => {
  const below = (missions as unknown as Record<string, { roe?: { fail_below?: number } }>)[id]?.roe?.fail_below;
  return below === undefined ? 70 : below + 20;
};

async function run(arm: string, out: string): Promise<void> {
  const target = arm.startsWith('chase:') ? arm.slice(6) : undefined;
  if (target !== undefined && !(target in missions)) throw new Error(`no mission ${target}`);
  if (process.env.PT_SEED === undefined) throw new Error('PT_SEED names the seed');
  Object.assign(process.env, { PT_PLAN_CHILD: '1', PT_SWEEP_WORKERS: '0' });
  if (arm === 'off') surrenderOff();
  const events = new WeakMap<Sim, readonly SimEvent[]>();
  const realTick = Sim.prototype.tick;
  Sim.prototype.tick = function tick(this: Sim) {
    const evs = realTick.call(this);
    events.set(this, evs);
    return evs;
  };
  const { tapMissionEvents, runLog } = await import('./playtest-run');
  // A run is one Sim. It is paired with the line it left when the next one starts (as `flowfield-peak.ts` does, and for
  // its reason: `playtest.ts` pops some report-only lines again, so a position in `runLog` names no run).
  const rows: Row[] = [];
  let current: { sim: Sim; id: string; counter: SurrenderCounter; chaser: Chaser | undefined; logAtStart: number } | undefined;
  const write = (): void => writeFileSync(out, JSON.stringify({ arm, seed: Number(process.env.PT_SEED), rows }));
  let runs = 0;
  const close = (): void => {
    if (current === undefined) return;
    const { id, counter, chaser, logAtStart, sim } = current;
    chaser?.stop();
    const grew = runLog.length - logAtStart;
    if (grew > 1) throw new Error(`surrender-read: ${grew} lines for one run of ${id}`);
    if (sim.surrenderEnabled !== (arm !== 'off')) throw new Error(`surrender-read: surrender is ${sim.surrenderEnabled ? 'on' : 'off'} in the ${arm} arm (${id})`);
    runs++;
    if (grew === 0) return;
    const r = runLog[runLog.length - 1];
    if (r.id !== id) throw new Error(`surrender-read: the run is ${id}, its line ${r.id}`);
    // A mission's own winning plan: the line `playtest.ts` grades it by.
    if (r.label !== r.id || r.expect !== 'victory' || rows.some((x) => x.id === r.id)) return;
    rows.push({ id: r.id, result: r.result, stars: r.stars, roe: r.roe, floor: starFloor(r.id), counts: counter.counts(), ...(chaser ? { chase: chaser.tally } : {}) });
    if (r.id === target) {
      write();
      process.exit(0);
    }
  };
  tapMissionEvents((mevs, rt, sim) => {
    if (current?.sim !== sim) {
      close();
      const id = (rt as unknown as { mission: { id: string } }).mission.id;
      const chaser = id === target ? new Chaser(sim) : undefined;
      current = { sim, id, chaser, counter: new SurrenderCounter((e, how, by) => chaser?.routEnded(e, how, by)), logAtStart: runLog.length };
    }
    current.counter.observe(sim, events.get(sim) ?? [], mevs);
    current.chaser?.step(events.get(sim) ?? []);
  });
  await import('./playtest');
  close();
  if (runs === 0 || rows.length === 0) throw new Error('surrender-read: no run was watched');
  if (target !== undefined && !rows.some((r) => r.id === target)) throw new Error(`surrender-read: ${target} never played`);
  write();
  // A plan lost on this seed makes `playtest.ts` set exit 1; for a reading that is a row, not a failure.
  process.exitCode = 0;
}

const median = (v: readonly number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const spread = (v: readonly number[]): string => `${median(v)} (${Math.min(...v)} to ${Math.max(...v)})`;

function report(dir: string): void {
  const read = (arm: string): Map<number, Map<string, Row>> =>
    new Map(
      readdirSync(dir)
        .filter((f) => f.startsWith(`${arm}-`) && f.endsWith('.json'))
        .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as { seed: number; rows: Row[] })
        .map((d) => [d.seed, new Map(d.rows.map((r) => [r.id, r]))]),
    );
  const on = read('on');
  const off = read('off');
  const seeds = [...on.keys()].sort((a, b) => a - b);
  if (seeds.length === 0 || seeds.some((s) => !off.has(s))) throw new Error('every seed needs an on file and an off file');
  const order = worldMissionIds(parseWorld(world));
  const ids = order.filter((id) => seeds.some((s) => on.get(s)!.has(id)));
  const missing = seeds.flatMap((s) => ids.filter((id) => !on.get(s)!.has(id) || !off.get(s)!.has(id)).map((id) => `${id}@${s}`));
  if (missing.length > 0) throw new Error(`rows missing: ${missing.slice(0, 8).join(' ')}`);
  console.log(`seeds ${seeds.length} (${seeds.join(' ')}), missions ${ids.length}`);

  console.log('\n## Totals over all missions, per seed: median (min to max)\n\n| Count | On | Off |\n|---|---|---|');
  const total = (m: Map<number, Map<string, Row>>, f: (r: Row) => number): number[] => seeds.map((s) => ids.reduce((n, id) => n + f(m.get(s)!.get(id)!), 0));
  const keys = Object.keys(on.get(seeds[0])!.get(ids[0])!.counts) as (keyof SurrenderCounts)[];
  for (const k of keys) console.log(`| ${k} | ${spread(total(on, (r) => r.counts[k]))} | ${spread(total(off, (r) => r.counts[k]))} |`);
  console.log(`| plans won | ${spread(total(on, (r) => +(r.result === 'victory')))} | ${spread(total(off, (r) => +(r.result === 'victory')))} |`);
  console.log(`| stars | ${spread(total(on, (r) => r.stars))} | ${spread(total(off, (r) => r.stars))} |`);
  // The sim writes down hostile fire only with the rule on, so the off arm cannot say "fired on": leave the reasons out.
  const world_ = (r: Row): string => JSON.stringify(r, (k, v: unknown) => (/^rally[A-Z]/.test(k) ? undefined : v));
  const differ = seeds.flatMap((s) => ids.filter((id) => world_(on.get(s)!.get(id)!) !== world_(off.get(s)!.get(id)!)));
  console.log(`\nMission-and-seed rows that differ between the arms, rally reasons left out: ${differ.length} of ${seeds.length * ids.length}`);
  const lost = seeds.flatMap((s) => ids.filter((id) => on.get(s)!.get(id)!.result !== 'victory').map((id) => `${id}@${s}`));
  const under = seeds.flatMap((s) => ids.filter((id) => on.get(s)!.get(id)!.result === 'victory' && on.get(s)!.get(id)!.roe < on.get(s)!.get(id)!.floor).map((id) => `${id}@${s}`));
  console.log(`Plans not won (on arm): ${lost.join(' ') || 'none'}`);
  console.log(`Won plans under the ★★ floor (on arm): ${under.join(' ') || 'none'}`);

  console.log('\n## Routs per mission, as the design read them\n\n| Read | Missions with 1 or more | 3 or more | 5 or more | Median routs |\n|---|---|---|---|---|');
  const shape = (s: number): number[] => {
    const v = ids.map((id) => on.get(s)!.get(id)!.counts.routs);
    return [1, 3, 5].map((n) => v.filter((x) => x >= n).length).concat(median(v));
  };
  if (on.has(424242)) console.log(`| seed 424242 (the design's) | ${shape(424242).join(' | ')} |`);
  console.log(`| median over seeds | ${[0, 1, 2, 3].map((i) => median(seeds.map((s) => shape(s)[i]))).join(' | ')} |`);

  console.log('\n## Casualties counted in, as the design did\n\n| Read | Enemy foot | Routs | Rallied |\n|---|---|---|---|');
  const withBodies = (s: number): number[] => {
    const sum = (f: (c: SurrenderCounts) => number): number => ids.reduce((n, id) => n + f(on.get(s)!.get(id)!.counts), 0);
    return [sum((c) => c.enemyFoot + c.casualties), sum((c) => c.routs + c.casualtyRouts), sum((c) => c.rallies + c.casualtyRallies)];
  };
  if (on.has(424242)) console.log(`| seed 424242 | ${withBodies(424242).join(' | ')} |`);
  console.log(`| median over seeds | ${[0, 1, 2].map((i) => median(seeds.map((s) => withBodies(s)[i]))).join(' | ')} |`);
  const pooled = (m: Map<number, Map<string, Row>>, k: keyof SurrenderCounts): number => total(m, (r) => r.counts[k]).reduce((a, b) => a + b, 0);
  console.log(`Casualties' share of all routs, every seed: ${((100 * pooled(on, 'casualtyRouts')) / (pooled(on, 'casualtyRouts') + pooled(on, 'routs'))).toFixed(1)}%`);
  console.log('\nPooled shares of foot routs (all seeds):');
  for (const [name, m] of [['on', on], ['off', off]] as const) {
    const routs = pooled(m, 'routs');
    const pct = (n: number): string => `${((100 * n) / routs).toFixed(1)}%`;
    console.log(`  ${name}: routs ${routs}, rallied ${pct(pooled(m, 'rallies'))}, died routed ${pct(pooled(m, 'routDeaths'))}, surrendered ${pct(pooled(m, 'surrenderClose') + pooled(m, 'surrenderRally'))}, within 2 tiles ${pct(pooled(m, 'within2'))}, within 4 ${pct(pooled(m, 'within4'))}`);
  }

  console.log(`  rallies that were quiet with no man of ours within 4 tiles who could take him: ${pooled(on, 'rallyNoCaptor')} of ${pooled(on, 'rallies')}; fired on: ${pooled(on, 'rallyUnderFire')}; unidentified: ${pooled(on, 'rallyUnidentified')}; cannot surrender: ${pooled(on, 'rallyHeld')}; every condition met: ${pooled(on, 'rallyAllMet')} (off arm: ${pooled(off, 'rallyAllMet')})`);

  console.log('\n## Each mission: median over seeds (min to max)\n\nFighting teams only. "Nobody near" is a rally that was quiet with no man of ours within 4 tiles who could take him.\n');
  console.log('| Mission | Routs | Rallied | Died routed | Surrenders | Nobody near | Seeds with one | Casualty routs | Conduct on | Conduct off | Stars on / off |\n|---|---|---|---|---|---|---|---|---|---|---|');
  const surr = (r: Row): number => r.counts.surrenderClose + r.counts.surrenderRally;
  let firstLikely: string | undefined;
  let chance: string | undefined;
  const never: string[] = [];
  let often = 0;
  for (const id of ids) {
    const a = seeds.map((s) => on.get(s)!.get(id)!);
    const b = seeds.map((s) => off.get(s)!.get(id)!);
    const withOne = a.filter((r) => surr(r) > 0).length;
    const withChance = a.filter((r) => r.counts.rallyNoCaptor > 0).length;
    if (withOne === 0) never.push(id);
    if (firstLikely === undefined && withOne * 2 >= seeds.length) firstLikely = id;
    if (withChance * 2 >= seeds.length) {
      often++;
      chance ??= id;
    }
    const of = (f: (c: SurrenderCounts) => number): string => spread(a.map((r) => f(r.counts)));
    console.log(`| ${id} | ${of((c) => c.routs)} | ${of((c) => c.rallies)} | ${of((c) => c.routDeaths)} | ${spread(a.map(surr))} | ${of((c) => c.rallyNoCaptor)} | ${withChance} | ${of((c) => c.casualtyRouts)} | ${spread(a.map((r) => r.roe))} | ${spread(b.map((r) => r.roe))} | ${median(a.map((r) => r.stars))} / ${median(b.map((r) => r.stars))} |`);
  }
  console.log(`\nMissions with no surrender on any seed: ${never.length} of ${ids.length}`);
  console.log(`First mission in campaign order with a surrender on at least half the seeds: ${firstLikely ?? 'none'}`);
  console.log(`First in campaign order where at least half the seeds have a rally with nobody near: ${chance ?? 'none'} (${often} of ${ids.length} missions reach that)`);
  console.log(`Seeds where a mission's stars differ between the arms: ${seeds.flatMap((s) => ids.filter((id) => on.get(s)!.get(id)!.stars !== off.get(s)!.get(id)!.stars)).length} of ${seeds.length * ids.length}`);

  console.log('\n## The four closest to a star edge\n\n| Mission | ★★ floor | Arm | Conduct | Seeds under the floor | Won | Surrenders | Prisoners killed |\n|---|---|---|---|---|---|---|---|');
  for (const id of ['mina_sahil_2_clearance', 'jurf_nadi_2_foothold', 'bir_tarsha_2_foothold', 'ein_qasab_3_buildup']) {
    for (const [name, m] of [['on', on], ['off', off]] as const) {
      const a = seeds.map((s) => m.get(s)!.get(id)!);
      console.log(`| ${id} | ${a[0].floor} | ${name} | ${spread(a.map((r) => r.roe))} | ${a.filter((r) => r.roe < r.floor).length} | ${a.filter((r) => r.result === 'victory').length} | ${spread(a.map(surr))} | ${a.reduce((n, r) => n + r.counts.prisonersKilled, 0)} |`);
    }
  }
}

function chaseReport(dir: string): void {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  const load = (f: string): { seed: number; rows: Row[] } => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as { seed: number; rows: Row[] };
  const plain = new Map(files.filter((f) => f.startsWith('on-')).map(load).map((d) => [d.seed, new Map(d.rows.map((r) => [r.id, r]))]));
  const chased = new Map<string, Map<number, Row>>();
  for (const f of files.filter((x) => x.startsWith('chase-'))) {
    const d = load(f);
    const r = d.rows.find((x) => x.chase !== undefined);
    if (r === undefined) throw new Error(`${f}: no chased mission`);
    if (!chased.has(r.id)) chased.set(r.id, new Map());
    chased.get(r.id)!.set(d.seed, r);
  }
  const ids = worldMissionIds(parseWorld(world)).filter((id) => chased.has(id));
  const table = (head: string, lines: (id: string, a: Row[], b: Row[]) => string): void => {
    console.log(head);
    for (const id of ids) {
      const seeds = [...chased.get(id)!.keys()].sort((x, y) => x - y);
      const a = seeds.map((s) => chased.get(id)!.get(s)!);
      const b = seeds.map((s) => {
        const r = plain.get(s)?.get(id);
        if (r === undefined) throw new Error(`${id}: no plain run for seed ${s}`);
        return r;
      });
      console.log(lines(id, a, b));
    }
  };
  const sum = (v: number[]): number => v.reduce((a, b) => a + b, 0);
  const of = (a: Row[], f: (t: ChaseTally) => number): number => sum(a.map((r) => f(r.chase!)));
  table('\n## Chased teams, summed over the seeds\n\n| Mission | Seeds | Broke | Chased | No free man within 10 | Surrender at 2 | Surrender at rally | By the man sent | Seeds with a surrender |\n|---|---|---|---|---|---|---|---|---|', (id, a) =>
    `| ${id} | ${a.length} | ${sum(a.map((r) => r.counts.routs))} | ${of(a, (t) => t.chased)} | ${of(a, (t) => t.notChased)} | ${of(a, (t) => t.close)} | ${of(a, (t) => t.atRally)} | ${of(a, (t) => t.takenByChaser)} | ${a.filter((r) => r.counts.surrenderClose + r.counts.surrenderRally > 0).length} |`);
  table('\n## What became of the rest of the chased\n\n| Mission | Rallied: man still too far | Rallied: man pinned | Rallied: man killed | Rallied: fired on | Rallied: not identified | Rallied: cannot surrender | Rallied: all met | Enemy killed first | Still routed at the end |\n|---|---|---|---|---|---|---|---|---|---|', (id, a) =>
    `| ${id} | ${of(a, (t) => t.tooFar)} | ${of(a, (t) => t.chaserPinned)} | ${of(a, (t) => t.chaserDead)} | ${of(a, (t) => t.underFire)} | ${of(a, (t) => t.unidentified)} | ${of(a, (t) => t.held)} | ${of(a, (t) => t.allMet)} | ${of(a, (t) => t.killedFirst)} | ${of(a, (t) => t.stillRouted)} |`);
  table('\n## Against the plain plan: median over seeds (lowest to highest)\n\n| Mission | Our losses, plain | Our losses, chasing | Won, plain / chasing | Conduct, plain | Conduct, chasing | Stars, plain / chasing | Prisoners to rear / killed, chasing |\n|---|---|---|---|---|---|---|---|', (id, a, b) =>
    `| ${id} | ${spread(b.map((r) => r.counts.ourLosses))} | ${spread(a.map((r) => r.counts.ourLosses))} | ${b.filter((r) => r.result === 'victory').length} / ${a.filter((r) => r.result === 'victory').length} | ${spread(b.map((r) => r.roe))} | ${spread(a.map((r) => r.roe))} | ${median(b.map((r) => r.stars))} / ${median(a.map((r) => r.stars))} | ${sum(a.map((r) => r.counts.rear))} / ${sum(a.map((r) => r.counts.prisonersKilled))} |`);
  const routs = ids.flatMap((id) => [...chased.get(id)!.values()].flatMap((r) => r.chase!.routs));
  const mid = (v: number[]): string => (v.length === 0 ? '-' : median(v).toFixed(1));
  console.log('\n## How long a chase lasts and how far it gets (medians over all chased teams)\n\n| End | Teams | Seconds from breaking | Tiles off when sent | Tiles off at the end | Tiles the man walked | His walking speed, t/s | His top speed, t/s |\n|---|---|---|---|---|---|---|---|');
  for (const end of ['close', 'rally', 'tooFar', 'pinned', 'dead', 'died', 'underFire'] as const) {
    const g = routs.filter((r) => r.end === end);
    console.log(`| ${end} | ${g.length} | ${mid(g.map((r) => r.seconds))} | ${mid(g.map((r) => r.from))} | ${mid(g.map((r) => r.to))} | ${mid(g.map((r) => r.walked))} | ${mid(g.filter((r) => r.seconds > 0).map((r) => r.walked / r.seconds))} | ${mid(g.map((r) => r.top))} |`);
  }
  const far = routs.filter((r) => r.end === 'tooFar');
  const within = (d: number): number => far.filter((r) => r.to <= d).length;
  console.log(`\nToo far at the rally: ${far.length}. Within 6 tiles then in ${within(6)}, within 8 in ${within(8)}, within 10 in ${within(10)}.`);
  console.log(`Walked less than half what his top speed allows in the time: ${far.filter((r) => r.walked < (r.top * r.seconds) / 2).length}. Could not have reached 4 tiles even at top speed in a straight line: ${far.filter((r) => r.from - 4 > r.top * r.seconds).length}.`);
  console.log(`Walked at least the gap he had to close (tiles off when sent, less 4) and was still too far: ${far.filter((r) => r.walked >= r.from - 4).length}. Ended further off than he started: ${far.filter((r) => r.to > r.from).length}.`);
}

async function main(): Promise<void> {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'run' && (a === 'on' || a === 'off' || a?.startsWith('chase:')) && b !== undefined) await run(a, b);
  else if (cmd === 'report' && a !== undefined) report(a);
  else if (cmd === 'chase-report' && a !== undefined) chaseReport(a);
  else throw new Error('usage: surrender-read.ts run <on|off|chase:mission> <out.json> | report <dir> | chase-report <dir>');
}

if (isMain(import.meta.url, process.argv[1])) await main();
