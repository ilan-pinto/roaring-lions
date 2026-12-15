// GH-2378 (report-only): the most flow fields any shipped mission holds at once, against the pool cap (`MAX_FLOW_FIELDS`, 128).
// scaling-debts.md says no shipped mission has been measured to reach it; this measures it.
//
//   npx tsx src/backtest/flowfield-peak.ts [--seed=424242]     (in tools/)
//
// It runs `playtest.ts` itself, the winning plans down their own chained ledgers on one seed, as a plan-sweep seed child does
// (`PT_PLAN_CHILD=1`: no passive controls, no max-tier replay, no child processes), with a per-tick tap (`tapMissionEvents`) that
// reads `sim.flowFieldCount` after every tick. A run's peak is the largest count it held and the FIRST tick it held it. Nothing in
// playtest.ts or the sim changes: the tap is the hook the probes already use, and with no tap installed playtest runs as before.
// `sim.flowFieldCount` is the pool's length, and the pool never shrinks (`fields` only grows, then reuses), so the last tick's
// count is the run's peak too; the tick is the reading this adds.
//
// The table opens with a `== flowfield-peak` line, after playtest's own output: one row per run (mission, plan label, seed),
// sorted by peak, highest first.
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import type { Sim } from '@lions/sim';
import { MAX_FLOW_FIELDS } from '../../../packages/sim/src/sim';

export interface Peak {
  /** The most fields held at once; 0 for an empty series. */
  peak: number;
  /** The first tick that held it; -1 for an empty series. */
  tick: number;
}

/** One sample into a running peak: a count strictly above the peak so far moves it, and an equal one does not (the FIRST tick wins). */
export function notePeak(p: Peak, count: number, tick: number): Peak {
  return count > p.peak || p.tick < 0 ? { peak: count, tick } : p;
}

/** The peak of a series of per-tick counts, `counts[i]` read after tick `firstTick + i`. */
export function peakOf(counts: readonly number[], firstTick = 1): Peak {
  let p: Peak = { peak: 0, tick: -1 };
  for (let i = 0; i < counts.length; i++) p = notePeak(p, counts[i], firstTick + i);
  return p;
}

const argOf = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

async function main(): Promise<void> {
  const seed = Number(argOf('seed') ?? '424242');
  if (!Number.isInteger(seed)) throw new Error(`--seed must be an integer, got ${argOf('seed')}`);
  process.env.PT_SEED = String(seed);
  process.env.PT_PLAN_CHILD = '1';
  // The reading is the standard posture, no relief join, no challenge: a variable left in the shell must not change it unseen.
  for (const v of ['PT_POSTURE', 'PT_RELIEF_JOIN', 'PT_CHALLENGE']) delete process.env[v];
  const { tapMissionEvents, runLog } = await import('./playtest-run');
  // A run is one Sim. When the next Sim ticks (or playtest ends), the run before it has finished: `run()` pushed its record, and a
  // report-only caller may already have popped it again (playtest.ts's three Ein Qasab entries after Wadi Halam V). So a run is
  // paired with the record it left, if `runLog` grew by one while it ran, and its own mission id (the runtime's) must match; a run
  // that left none is kept as an unlogged row, never dropped and never given another run's label.
  type Row = Peak & { id: string; label: string; result: string };
  const rows: Row[] = [];
  let current: Sim | undefined;
  let currentId = '';
  let logAtStart = 0;
  let p: Peak = { peak: 0, tick: -1 };
  const close = (): void => {
    if (current === undefined) return;
    const grew = runLog.length - logAtStart;
    if (grew > 1) throw new Error(`flowfield-peak: ${grew} records for one tapped run of ${currentId}; the pairing is lost`);
    const r = grew === 1 ? runLog[runLog.length - 1] : undefined;
    if (r !== undefined && r.id !== currentId) throw new Error(`flowfield-peak: the tapped run is ${currentId}, its record ${r.id}; the pairing is lost`);
    rows.push({ id: currentId, label: r?.label ?? '(report only: not in runLog)', result: r === undefined ? '-' : r.stuck ? 'stuck' : r.result, ...p });
  };
  tapMissionEvents((_evs, rt, sim) => {
    if (sim !== current) {
      close();
      current = sim;
      currentId = (rt as unknown as { mission: { id: string } }).mission.id;
      logAtStart = runLog.length;
      p = { peak: 0, tick: -1 };
    }
    p = notePeak(p, sim.flowFieldCount, sim.tickCount);
  });
  await import('./playtest');
  close();
  tapMissionEvents(undefined);
  // playtest.ts's own gates print FAILED and set exit 1 here: some need the passive controls and sweeps a seed child skips (banking,
  // forward camp), and some are pins written for seed 424242 (the credit ladder) that another seed misses. They are the plan
  // sweep's and the ladder's business, not this reading's: only this tool's own refusals fail it. A plan that lost or stuck shows in
  // the result column and is counted under the table.
  process.exitCode = 0;
  rows.sort((a, b) => b.peak - a.peak || a.id.localeCompare(b.id) || a.label.localeCompare(b.label));
  console.log('');
  console.log('(Any FAILED line above is a playtest.ts gate: some need the controls and sweeps a seed child skips, some are seed-424242 pins. This reading does not judge them.)');
  console.log(`== flowfield-peak (GH-2378): seed ${seed}, ${rows.length} runs, the pool cap MAX_FLOW_FIELDS = ${MAX_FLOW_FIELDS}`);
  console.log('| peak | first tick (s) | mission | plan | result |');
  console.log('|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.peak} | ${r.tick} (${(r.tick / 20).toFixed(1)}) | ${r.id} | ${r.label} | ${r.result} |`);
  const top = rows[0];
  console.log(`Unlogged (report-only) runs: ${rows.filter((r) => r.result === '-').length}.`);
  const notWon = rows.filter((r) => r.result !== 'victory' && r.result !== '-');
  console.log(`Runs that did not end in a victory: ${notWon.length}${notWon.length > 0 ? ` (${notWon.map((r) => `${r.id} "${r.label}": ${r.result}`).join('; ')})` : ''}.`);
  if (top !== undefined) console.log(`Highest: ${top.peak} of ${MAX_FLOW_FIELDS} (${((top.peak / MAX_FLOW_FIELDS) * 100).toFixed(0)}%), ${top.id} ("${top.label}"), seed ${seed}, first at tick ${top.tick}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
