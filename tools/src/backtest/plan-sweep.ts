// The winning plans, held on thirty seeds rather than one.
//
// `passive-sweep.ts` holds the no-orders controls on PR #533's seed set. The winning plans need the
// same, and for the same reason: a plan written against seed 424242 is a plan for that seed. PR
// #539 measured 15 of 36 winning plans missing on some of seeds 1..29, seven of them broken by
// #537 (a player's attack-move stops where it is sent), so the plans were re-scripted and this
// keeps them honest.
//
// A control can be re-run anywhere from its id alone (its plan is `() => {}`); a winning plan is a
// closure in `playtest.ts`, and its ledger is the output of the plans before it ON THE SAME SEED.
// So a seed here is a whole campaign: one child process per seed runs `playtest.ts` itself with
// `PT_SEED=<seed>` and `PT_PLAN_CHILD=1`, which runs every winning plan down its own chained
// ledgers, skips the controls and the max-tier replay, and sends back what each run did and
// whether the unlock gates opened where `playtest.ts` pins them. The children start before the
// ladder and run beside it; `drainPlanSweeps()` at the end prints one line per winning plan, with
// seed 424242 taken from this process's own runs.
//
// A miss (a defeat, or a run STUCK at the 20-minute cap) sets exit 1 (bar the two plans that carry a pinned set of lost seeds, GH-1360 S5b, `sweep-rate-bound.ts`), and so does a gate that does
// not open on time, or opens early, on any seed's own ladder.
//
// `PT_PLAN_SWEEP=0` turns the whole sweep off (seed 424242 alone, as before #539).
// `PT_PLAN_WORKERS=<n>` caps the children run at once (default: `passive-sweep.ts`'s count).

import { fork, type ChildProcess } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { outcomeName, runLog, type RunRecord } from './playtest-run';
import { isPinnedOnly } from './pinned-only';
import { writeFileSync, mkdirSync } from 'node:fs';
import { minWinSeconds, world } from '@lions/data';
import { missions } from '@lions/data/content';
import { worldMissionIds } from '../../../packages/economy/src';
import { parseWorld } from '../../../packages/app/src/campaign';
import { fastestWins, limitHeadroom, MIN_WIN_DIVISOR, type WinTime } from './time-limit';
import { POSTURE_SEEDS, SWEEP_SEEDS } from './passive-sweep';
import type { PostureId } from '@lions/data';
import {
  allSeedsCell,
  judgedCell,
  LADDER_VARIANTS,
  monotoneCell,
  postureClockFailures,
  postureLimit,
  postureVerdict,
  readingOf,
  unjudgedExemptions,
  wrongWay,
  type LadderCell,
  type Rate,
  type Variant,
} from './posture-ladder';
import { challengeMissionIds } from '@lions/data';
import { challengeLine, challengePlanVerdict, GATED_CHALLENGE_PLANS, isChallengePlan, tallyChallenge } from './challenge-reading';
import { sweepVerdict } from './sweep-rate-bound';
import { recordWinTimes } from './win-times';

/** True inside a seed's child process. */
export const PLAN_CHILD = process.env.PT_PLAN_CHILD === '1';

/** One unlock gate's two checks on one seed's ladder. */
export interface GateRecord {
  gate: string;
  /** Open at the mission `playtest.ts` pins it to open after. */
  open: boolean;
  /** Still closed one mission earlier. */
  closed: boolean;
}

interface ChildReply {
  seed: number;
  /** GH-1394: the posture the child played (`PT_POSTURE`), and whether its plans used the relief (`PT_RELIEF_JOIN`). */
  posture: PostureId;
  relief: boolean;
  /** GH-1395: the child played the pilot missions with their challenge amendments on (`PT_CHALLENGE`). */
  challenge: boolean;
  runs: RunRecord[];
  gates: GateRecord[];
}

/** One child: a seed, at a posture. Standard is the existing sweep; Easier and Harder are GH-1394's ladder. */
interface Job {
  seed: number;
  posture: PostureId;
  relief: boolean;
  /** GH-1395: the report-only challenge reading (Standard, pilot missions amended). */
  challenge: boolean;
}

const replies = new Map<number, ChildReply>();
const failedSeeds = new Map<number, string>();
/** GH-1394: the posture children's replies and failures, keyed `posture:seed`. Standard's stay in the two above. */
const postureReplies = new Map<string, ChildReply>();
const postureFailed = new Map<string, string>();
/** GH-1395: the challenge children's replies and failures, keyed by seed. */
const challengeReplies = new Map<number, ChildReply>();
const challengeFailed = new Map<number, string>();
const variantKey = (posture: PostureId, relief: boolean): string => `${posture}${relief ? '+relief' : ''}`;
const jobKey = (j: Job): string => `${variantKey(j.posture, j.relief)}:${j.seed}`;
let pending = 0;
let onIdle: (() => void) | undefined;

function poolSize(): number {
  const env = process.env.PT_PLAN_WORKERS;
  if (env !== undefined && env !== '') return Math.max(1, Math.floor(Number(env)) || 1);
  return Math.max(1, Math.min(8, availableParallelism() - 1));
}

function launch(job: Job, queue: Job[]): void {
  const { seed, posture, relief, challenge } = job;
  const path = fileURLToPath(new URL('./playtest.ts', import.meta.url));
  // `silent`: a child's own lines (run lines, the pinned 424242 numbers it does not meet) are not
  // this report. What it ran comes back as a message; its stderr is kept for a crash.
  const child: ChildProcess = fork(path, [], {
    execArgv: process.execArgv,
    env: { ...process.env, PT_SEED: String(seed), PT_PLAN_CHILD: '1', PT_SWEEP_WORKERS: '0', PT_POSTURE: posture, PT_RELIEF_JOIN: relief ? '1' : '0', PT_CHALLENGE: challenge ? '1' : '0' },
    serialization: 'advanced',
    silent: true,
  });
  let err = '';
  child.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
  child.stdout?.resume();
  child.on('message', (msg: ChildReply) => {
    if (msg.challenge) challengeReplies.set(msg.seed, msg);
    else if (msg.posture === 'standard') replies.set(msg.seed, msg);
    else postureReplies.set(jobKey(msg), msg);
  });
  // `close`, not `exit`: it comes after the IPC channel and stdio are drained, so a report the
  // child sent just before exiting has already arrived.
  child.on('close', (code) => {
    if (challenge ? !challengeReplies.has(seed) : posture === 'standard' ? !replies.has(seed) : !postureReplies.has(jobKey(job))) {
      // Node's own trailer ("Node.js v25...") is the last stderr line; the error is the line naming it.
      const lines = err.trim().split('\n');
      const why = lines.find((l) => /Error|FAILED/.test(l)) ?? lines.pop() ?? '';
      const text = `child exited (code ${code}) without a report${why ? `: ${why.trim()}` : ''}`;
      if (challenge) challengeFailed.set(seed, text);
      else if (posture === 'standard') failedSeeds.set(seed, text);
      else postureFailed.set(jobKey(job), text);
    }
    pending--;
    const next = queue.shift();
    if (next !== undefined) {
      pending++;
      launch(next, queue);
    } else if (pending === 0) onIdle?.();
  });
}

/** Starts one child per seed after the first (which is this process's own run). */
export function startPlanSweep(seeds: readonly number[] = SWEEP_SEEDS): void {
  if (PLAN_CHILD || process.env.PT_PLAN_SWEEP === '0') return;
  // GH-1394: Easier and Harder run as children too, on every posture seed (424242 included: this process plays
  // Standard), after the Standard seeds in the queue.
  // GH-1395: then the report-only challenge reading, at Standard, on the posture seeds.
  const queue: Job[] = [
    ...seeds.slice(1).map((seed) => ({ seed, posture: 'standard' as const, relief: false, challenge: false })),
    ...LADDER_VARIANTS.flatMap((v) => POSTURE_SEEDS.map((seed) => ({ seed, posture: v.posture, relief: v.relief, challenge: false }))),
    ...POSTURE_SEEDS.map((seed) => ({ seed, posture: 'standard' as const, relief: false, challenge: true })),
  ];
  for (let w = 0; w < poolSize() && queue.length > 0; w++) {
    const job = queue.shift() as Job;
    pending++;
    launch(job, queue);
  }
}

/** In a child: hands what it ran back to the parent. */
export function reportToParent(gates: GateRecord[]): void {
  if (!PLAN_CHILD || !process.send) return;
  const posture = (process.env.PT_POSTURE || 'standard') as PostureId;
  process.send({ seed: Number(process.env.PT_SEED), posture, relief: process.env.PT_RELIEF_JOIN === '1', challenge: process.env.PT_CHALLENGE === '1', runs: runLog, gates } satisfies ChildReply);
}

/** #540: one line per mission with a winning plan, and exit 1 if a limit sits too close to a win. */
function reportLimitHeadroom(runSets: Iterable<readonly RunRecord[]>): void {
  const wins: WinTime[] = [];
  for (const runs of runSets) {
    for (const r of runs) if (r.result === 'victory') wins.push({ id: r.id, label: r.label, seconds: r.minutes * 60 });
  }
  const limits = missions as Record<string, { time_limit_s?: number } | undefined>;
  const { lines, failures } = limitHeadroom(wins, (id) => limits[id]?.time_limit_s);
  for (const l of lines) console.log(l);
  for (const f of failures) console.error(f);
  if (failures.length > 0) process.exitCode = 1;
}

/**
 * GH-1075 A2: the win floor. `--min-win` writes `data/accounts/min_win_seconds.json` as floor(fastest win / 4) per world
 * mission; with or without it, every committed floor must sit at or below a quarter of the fastest win this run saw.
 */
function reportMinWin(runSets: Iterable<readonly RunRecord[]>, seeds: number): void {
  const wins: WinTime[] = [];
  for (const runs of runSets) {
    for (const r of runs) if (r.result === 'victory') wins.push({ id: r.id, label: r.label, seconds: r.minutes * 60 });
  }
  const fastest = fastestWins(wins);
  const ids = worldMissionIds(parseWorld(world));
  if (process.argv.includes('--min-win')) {
    if (process.env.PT_PLAN_SWEEP === '0') {
      console.error('min_win_seconds: FAILED — --min-win needs the 30-seed sweep (PT_PLAN_SWEEP=0 is on); one seed would write too high a floor');
      process.exitCode = 1;
      return;
    }
    if (failedSeeds.size > 0) {
      // A seed that never reported may hold the fastest win, so the floors from the others could sit too high.
      console.error(`min_win_seconds: FAILED — ${failedSeeds.size} seed(s) failed (${[...failedSeeds.keys()].join(', ')}); a partial sweep could write too high a floor`);
      process.exitCode = 1;
      return;
    }
    const out: Record<string, number> = {};
    for (const id of ids) {
      const f = fastest.get(id);
      if (f === undefined) {
        console.error(`min_win_seconds: ${id} FAILED — no winning run to take a floor from`);
        process.exitCode = 1;
        return;
      }
      out[id] = Math.floor(f.seconds / MIN_WIN_DIVISOR);
    }
    const dir = fileURLToPath(new URL('../../../data/accounts/', import.meta.url));
    mkdirSync(dir, { recursive: true });
    writeFileSync(dir + 'min_win_seconds.json', JSON.stringify({ min_win_seconds: out }, null, 2) + '\n');
    console.log(`min_win_seconds: wrote ${ids.length} floors to data/accounts/min_win_seconds.json`);
    return; // `minWinSeconds` below is the import from before the write; the next run checks the new file
  }
  let clean = 0;
  for (const id of ids) {
    const f = fastest.get(id);
    const floor = (minWinSeconds as Readonly<Record<string, number>>)[id];
    if (f === undefined || floor === undefined) {
      console.error(`min_win_seconds: ${id} FAILED — ${f === undefined ? 'no winning run' : 'no floor in the file'}`);
      process.exitCode = 1;
      continue;
    }
    if (floor * MIN_WIN_DIVISOR > f.seconds) {
      console.error(`min_win_seconds: ${id} floor ${floor} s is above a quarter of the fastest win (${f.seconds.toFixed(0)} s)`);
      process.exitCode = 1;
    } else clean++;
  }
  console.log(`min_win_seconds: ${clean} of ${ids.length} floors at or below a quarter of the fastest win over ${seeds} seeds`);
}

/**
 * Waits for every seed, then prints one line per winning plan and one per unlock gate.
 *
 * A winning plan must win on every seed, and every gate must open after the mission `playtest.ts`
 * pins it to and stay closed one mission earlier, on every seed's own ladder: a miss of either is
 * red. Each seed's ladder is its own campaign (its stars come from its own runs), so this is the
 * question "would a player who plays these plans on any of these seeds unlock the unit when the
 * campaign says", not a re-reading of the 424242 numbers.
 */
export async function drainPlanSweeps(
  seeds: readonly number[],
  gates424242: GateRecord[]
): Promise<ReadonlyMap<number, readonly RunRecord[]>> {
  if (PLAN_CHILD) return new Map();
  if (process.env.PT_PLAN_SWEEP === '0') {
    reportLimitHeadroom([runLog]);
    reportMinWin([runLog], 1);
    const only = new Map([[seeds[0], runLog.slice()]]);
    if (recordWinTimes(process.argv, seeds, only, [], true)) process.exitCode = 1;
    // GH-1395 slice 2: on the one seed, the challenge plans must still beat their challenge.
    reportChallengePlans([seeds[0]], only, runLog.filter((r) => r.expect === 'victory').map((r) => r.label));
    return only;
  }
  if (pending > 0) await new Promise<void>((resolve) => (onIdle = resolve));
  const bySeed = new Map<number, RunRecord[]>([[seeds[0], runLog.slice()]]);
  for (const [seed, r] of replies) bySeed.set(seed, r.runs);
  const labels = runLog.filter((r) => r.expect === 'victory' && !isPinnedOnly(r.label)).map((r) => r.label);
  let held = 0;
  for (const label of labels) {
    const missed: string[] = [];
    const missedSeeds: number[] = [];
    let slowest = 0;
    for (const seed of seeds) {
      const r = bySeed.get(seed)?.find((x) => x.label === label);
      if (!r) {
        missed.push(`${seed} (${failedSeeds.get(seed) ?? 'no run'})`);
        missedSeeds.push(seed);
        continue;
      }
      if (r.result !== 'victory') {
        missed.push(`${seed} (${outcomeName(r.result, r.stuck).toLowerCase()})`);
        missedSeeds.push(seed);
      } else slowest = Math.max(slowest, r.minutes);
    }
    // GH-1360 S5b: two plans are held to a PINNED SET of lost seeds (sweep-rate-bound.ts), every other plan to every seed.
    const verdict = sweepVerdict(label, missedSeeds, seeds);
    if (missed.length === 0) held++;
    if (!verdict.ok) process.exitCode = 1;
    console.log(
      `${label}: VICTORY on ${seeds.length - missed.length}/${seeds.length} seeds, slowest ${slowest.toFixed(1)} min` +
        (missed.length ? ` -- missed on ${missed.join(', ')}` : '')
    );
    if (verdict.failure !== undefined) console.error(verdict.failure);
  }
  console.log(`plan sweep: ${held} of ${labels.length} winning plans win on all ${seeds.length} seeds`);
  reportChallengePlans(seeds, bySeed, labels);
  for (const g of gates424242) {
    let open = 0;
    let closed = 0;
    for (const seed of seeds) {
      const rec = seed === seeds[0] ? g : replies.get(seed)?.gates.find((x) => x.gate === g.gate);
      if (rec?.open) open++;
      if (rec?.closed) closed++;
    }
    console.log(`gate ${g.gate} across seeds: OPEN on time on ${open}/${seeds.length}, CLOSED until then on ${closed}/${seeds.length}`);
    if (open !== seeds.length || closed !== seeds.length) {
      console.error(`gate ${g.gate}: FAILED — does not open where it is pinned on every seed`);
      process.exitCode = 1;
    }
  }
  reportLimitHeadroom(bySeed.values());
  reportMinWin(bySeed.values(), seeds.length);
  // GH-3335: `--win-times` writes the record of how long each winning plan takes (report only; `win-times.ts`).
  if (recordWinTimes(process.argv, seeds, bySeed, [...failedSeeds.keys()], false)) process.exitCode = 1;
  // GH-1395 slice 2: a challenge plan is judged on its challenge's own terms at Standard (above), not on the posture
  // ladder or the report-only reading, whose children never play it.
  const plain = labels.filter((l) => !isChallengePlan(l));
  reportPostures(seeds, bySeed, plain);
  reportChallenges(plain);
  return bySeed;
}

/**
 * GH-1395 slice 2 (C6/C7, design §8), GATED: every challenge plan (`challenge-reading.ts`) must win AND beat its challenge
 * on every sweep seed. The list is pinned (`GATED_CHALLENGE_PLANS`), so a plan that stops running is a miss on every seed,
 * never a loop over nothing; a challenge-plan label the list does not name is refused.
 */
function reportChallengePlans(seeds: readonly number[], bySeed: ReadonlyMap<number, readonly RunRecord[]>, labels: readonly string[]): void {
  const found = labels.filter(isChallengePlan);
  for (const label of found) {
    if (!GATED_CHALLENGE_PLANS.includes(label)) {
      console.error(`challenge plan ${label}: FAILED — not in GATED_CHALLENGE_PLANS (challenge-reading.ts)`);
      process.exitCode = 1;
    }
  }
  let held = 0;
  for (const label of GATED_CHALLENGE_PLANS) {
    const v = challengePlanVerdict(seeds.map((seed) => ({ seed, run: bySeed.get(seed)?.find((x) => x.label === label) })));
    console.log(`${label}: challenge BEATEN on ${v.beaten}/${seeds.length} seeds` + (v.missed.length ? ` -- missed on ${v.missed.join(', ')}` : ''));
    if (v.beaten === seeds.length) held++;
    else {
      console.error(`${label}: FAILED — the challenge plan does not beat its challenge on every seed`);
      process.exitCode = 1;
    }
  }
  console.log(`challenge plans: ${held} of ${GATED_CHALLENGE_PLANS.length} beat their challenge on all ${seeds.length} seeds`);
}

/**
 * GH-1395 slice 1, REPORT-ONLY (`challenge-reading.ts`): on every pilot mission, how the existing winning plan fares with
 * the challenge's amendments on, and how often its win beats the challenge. Sets no exit code.
 */
function reportChallenges(labels: readonly string[]): void {
  if (POSTURE_SEEDS.length === 0) {
    console.log('challenge reading: off (PT_POSTURE_SEEDS=0)');
    return;
  }
  let lines = 0;
  for (const label of labels) {
    const id = runLog.find((r) => r.label === label)?.id;
    if (id === undefined || !challengeMissionIds.includes(id)) continue;
    const runs = POSTURE_SEEDS.map((seed) => challengeReplies.get(seed)?.runs.find((x) => x.label === label));
    console.log(challengeLine(label, id, tallyChallenge(runs), POSTURE_SEEDS.length));
    lines++;
  }
  for (const [seed, why] of challengeFailed) console.log(`challenge reading: seed ${seed} ${why} (report only)`);
  console.log(`challenge reading: ${lines} winning plan(s) on the ${challengeMissionIds.length} pilot missions, ${POSTURE_SEEDS.length} seeds, report only`);
}

/**
 * GH-1394 (design §8, D13): the ladder at Easier and Harder. Every winning plan must win on every posture seed with the
 * #540 margin to the posture's own limit, at Easier both with the relief left standing and with the plans using it
 * (`LADDER_VARIANTS`); its win rate must be monotone (each Easier reading >= Standard >= Harder); and the clock
 * validator must be clean at every posture. The cells in `POSTURE_REPORT_ONLY` (GH-1761) print without failing unless one
 * reads worse than its accepted figure (GH-3220), and one that passes at a depth it holds for is a stale exemption, red (`postureVerdict`). Report-only: each reading against Standard on the same seeds, per mission
 * (`wrongWay`). The passive half is `passive-sweep.ts`'s (`... (no orders, easier)`).
 */
function reportPostures(seeds: readonly number[], bySeed: ReadonlyMap<number, readonly RunRecord[]>, labels: readonly string[]): void {
  const clock = postureClockFailures();
  for (const f of clock) console.error(`posture clock: FAILED — ${f}`);
  console.log(`posture clock: ${clock.length === 0 ? 'clean' : `${clock.length} failure(s)`} at every posture under the overlaid rule (D6/D13)`);
  if (clock.length > 0) process.exitCode = 1;
  if (POSTURE_SEEDS.length === 0) {
    console.log('posture ladder: off (PT_POSTURE_SEEDS=0)');
    return;
  }
  const stdRate = (label: string): Rate => {
    const r = { wins: 0, seeds: 0 };
    for (const seed of seeds) {
      r.seeds++;
      if (bySeed.get(seed)?.find((x) => x.label === label)?.result === 'victory') r.wins++;
    }
    return r;
  };
  const rates = new Map<string, Rate>(); // `${variant.key}|${label}`
  // GH-1761: every all-seeds and monotone cell goes through `postureVerdict`, so a report-only entry at its figure
  // prints without failing, and a worse reading or a stale entry fails; `judged` lets `unjudgedExemptions` catch an entry whose cell never ran.
  const judged = new Set<string>();
  const judge = (cell: LadderCell): boolean => {
    judged.add(judgedCell(cell.plan, cell.variant, cell.check));
    const v = postureVerdict(cell);
    if (v.line !== undefined) (v.red ? console.error : console.log)(v.line);
    if (v.red) process.exitCode = 1;
    return cell.failure === undefined;
  };
  for (const v of LADDER_VARIANTS) {
    let held = 0;
    const wins: WinTime[] = [];
    for (const label of labels) {
      const missed: string[] = [];
      let slowest = 0;
      const r: Rate = { wins: 0, seeds: 0 };
      rates.set(`${v.key}|${label}`, r);
      for (const seed of POSTURE_SEEDS) {
        const key = `${v.key}:${seed}`;
        const run = postureReplies.get(key)?.runs.find((x) => x.label === label);
        r.seeds++;
        if (!run) {
          missed.push(`${seed} (${postureFailed.get(key) ?? 'no run'})`);
          continue;
        }
        if (run.result !== 'victory') {
          missed.push(`${seed} (${outcomeName(run.result, run.stuck).toLowerCase()})`);
          continue;
        }
        r.wins++;
        slowest = Math.max(slowest, run.minutes);
        wins.push({ id: run.id, label: `${run.label}, ${v.key}, seed ${seed}`, seconds: run.minutes * 60 });
      }
      console.log(
        `${label} [${v.key}]: VICTORY on ${POSTURE_SEEDS.length - missed.length}/${POSTURE_SEEDS.length} seeds, slowest ${slowest.toFixed(1)} min` +
          (missed.length ? ` -- missed on ${missed.join(', ')}` : '')
      );
      if (judge(allSeedsCell(label, v.key, r))) held++;
    }
    console.log(`posture ${v.key}: ${held} of ${labels.length} winning plans win on all ${POSTURE_SEEDS.length} seeds`);
    const { lines, failures } = limitHeadroom(wins, (id) => postureLimit(id, v.posture));
    for (const l of lines) console.log(`[${v.key}] ${l}`);
    for (const f of failures) console.error(`[${v.key}] ${f}`);
    if (failures.length > 0) process.exitCode = 1;
  }
  let monotone = 0;
  const easiers = LADDER_VARIANTS.filter((v) => v.posture === 'easier');
  const harder = LADDER_VARIANTS.find((v) => v.posture === 'harder') as Variant;
  for (const label of labels) {
    let ok = true;
    for (const e of easiers) {
      const cell = monotoneCell(label, e.key, {
        easier: rates.get(`${e.key}|${label}`) as Rate,
        standard: stdRate(label),
        harder: rates.get(`${harder.key}|${label}`) as Rate,
      });
      if (!judge(cell)) ok = false;
    }
    if (ok) monotone++;
  }
  for (const f of unjudgedExemptions(judged)) {
    console.error(f);
    process.exitCode = 1;
  }
  console.log(`posture monotone: ${monotone} of ${labels.length} winning plans win no less often at Easier (both readings) than Standard, nor at Standard than Harder`);
  // REPORT-ONLY: each reading against Standard on the same seeds, for the mission itself.
  let flagged = 0;
  for (const label of labels) {
    const std = readingOf(
      POSTURE_SEEDS.flatMap((seed) => bySeed.get(seed)?.filter((x) => x.label === label) ?? []),
      POSTURE_SEEDS.length
    );
    for (const v of LADDER_VARIANTS) {
      const p = readingOf(
        POSTURE_SEEDS.flatMap((seed) => postureReplies.get(`${v.key}:${seed}`)?.runs.filter((x) => x.label === label) ?? []),
        POSTURE_SEEDS.length
      );
      const why = wrongWay(v.posture, p, std);
      const fmt = (r: typeof p) => `${r.wins}/${r.seeds} wins, median ${Number.isFinite(r.medianMin) ? r.medianMin.toFixed(2) : '-'} min, lost ${Number.isFinite(r.meanLost) ? r.meanLost.toFixed(1) : '-'}`;
      console.log(`posture vs standard ${label} [${v.key}]: ${fmt(p)} | standard ${fmt(std)}${why ? ` -- ${v.posture === 'easier' ? 'HARDER' : 'EASIER'} than Standard here: ${why} (report only)` : ''}`);
      if (why) flagged++;
    }
  }
  console.log(`posture vs standard: ${flagged} reading(s) point the wrong way for the mission itself (report only; same ${POSTURE_SEEDS.length} seeds)`);
}
