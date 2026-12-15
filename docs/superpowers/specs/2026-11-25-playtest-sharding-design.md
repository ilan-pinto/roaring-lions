# Sharding `pnpm playtest` across CI jobs (design note, no build)

Status: proposal, 25 Nov 2026. Nothing here is built. It answers the question asked after the `gates` split
(PR 1767): `gates-playtest` is now the CI critical path at 26.3 min, so what would it take to split it, what is the
risk, and what would it gain?

## 1. What the script is today

`tools/src/backtest/playtest.ts` is one 4,683-line top-level script. It is NOT one long serial walk, which is the
point this note turns on. It already has two layers:

1. **The parent's own ladder, serial, in-process.** It runs every town's missions on seed 424242 in campaign order,
   each mission's ledger feeding the next (`led0` → `led1` → …, `wh1` → `wh2` → …). After the towns, it runs
   probes that are also serial: the bought-unit probes (`boughtProbe`), the technical probes (`technicalProbe`), the
   max-tier replays (`maxTierProbes` × branch) and the bought-track checks. Several blocks save `process.exitCode`,
   run a sub-check and restore it.
2. **Seed sweeps, already parallel, as child processes.** `plan-sweep.ts` forks one child per seed (`PT_SEED`,
   `PT_PLAN_CHILD=1`). Each child is a whole campaign: it re-runs every winning plan down its own chained ledgers. The
   seeds are `SWEEP_SEEDS` (424242 and 1..29, 30 in all) at the standard posture, the challenge plans on the same 30,
   and the posture ladder (GH-1394) on `POSTURE_SEEDS` (the first 8) for each posture variant. `passive-sweep.ts`
   forks the no-orders controls the same way. Both pools run at most `min(8, availableParallelism() - 1)` children
   at once (`PT_PLAN_WORKERS`, `PT_SWEEP_WORKERS` override it).

On `ubuntu-latest` (4 vCPU; this container also reads `nproc` 4) that pool is **3 children at a time**. So the 25
minutes are mostly a CPU-bound fan-out that already exists, plus the parent's serial ladder and probes.

**The verdicts that read across seeds** (they are why a naive split would be wrong):

- every winning plan must win on **every** seed (`drainPlanSweeps`: "VICTORY on n/30 seeds");
- the time-limit headroom (`limitHeadroom`): the slowest 30-seed win against each mission's `time_limit_s`, with
  the 120 s and 20% margin CLAUDE.md names;
- `--min-win` refuses to write a floor from one seed;
- every unlock gate opens on time and stays closed until then, **on every seed's ladder**;
- the posture ladder's monotone checks (`monotoneFailure`, `postureClockFailures`) compare variants of the same
  seed;
- the challenge plans must beat their challenge on every seed (`GATED_CHALLENGE_PLANS`).

A shard that sees 10 of the 30 seeds would compute every one of these over 10 seeds, and pass where the full run
fails. That is the falsification casebook's "it measured a team and not its members", and it is the main risk below.

## 2. The proposal: shard the seeds, not the script

The fan-out is already per seed and the children are independent, so sharding means **running the existing children
on more runners**. The script itself is not restructured.

1. **`PT_SEED_SHARD=k/N`.** The parent of shard k forks only its share of the sweep jobs: every job whose position in
   the full job list is congruent to k mod N. The list is the same deterministic list it builds today (standard,
   challenge and posture jobs, plus the passive controls), so the union over k is exactly today's set. Round-robin
   over the list, not over seeds, balances the posture variants too.
2. **Each shard writes its replies.** Each `ChildReply` (seed, posture, relief, challenge, `runs`, `gates`) is
   written to `playtest-replies-<k>-of-<N>.json`, and passive replies the same way. They are plain data today; the
   `advanced` IPC serialisation they ride on must be checked to hold nothing JSON cannot carry. A child that exits
   without a report fails its shard, exactly as it fails the run today.
3. **The parent's serial ladder runs once**, in a shard of its own (`PT_SEED_SHARD=0/N`, no sweep children). It also
   writes its 424242 run log, because `drainPlanSweeps` takes seed 424242 "from this process's own runs".
4. **One verdict job** (`gates-playtest`, keeping the name the `gates` aggregate needs) downloads every reply file
   and runs the SAME drain functions over them: `drainPlanSweeps`, `drainPassiveSweeps`, the posture and challenge
   readings, `limitHeadroom`. It runs no simulation. It refuses, red, unless it holds exactly the expected job set:
   every (seed, posture, relief, challenge) of the full list once, and the 424242 log. That is the same guard the
   `gates` aggregate puts on test shards (a count per shard, all agreeing on N), applied to jobs.

The verdict code moves from "called after the children finish in this process" to "called on replies loaded from
files". That is the only change to how anything is judged, and it is a change to where the inputs come from, not to
the functions that judge them.

## 3. The serial part, and what N buys

The parent's serial work is the Amdahl floor. It is **not measured**: the comment in ci.yml that says the playtest
"finishes in ~3s" predates the sweeps and is stale. Step 0 below measures it.

Rough expectation, to be replaced by the measurement:

| Layout | Children at once | Sweep part | Wall time (+ ~3 min setup) |
|---|---|---|---|
| today, 1 job | 3 | ~22 min (assumed) | 26.3 min (measured, run 45580898754) |
| 3 sweep shards + the serial shard | 9 | ~7.5 min | the larger of the serial shard and ~10.5 min |
| 6 sweep shards + the serial shard | 18 | ~3.7 min | likely set by the serial shard |

If the serial shard is under about 8 minutes, three sweep shards bring `gates` down to the next slowest slice,
`gates-meshes` at about 17 min: a gain of roughly 9 minutes on every PR. Beyond that, the serial probes would need
the same treatment (they are independent of each other, but each one re-runs missions), which is a bigger change.

**Cost:** each shard repeats about 3 min of setup (no Python here), so 3 shards add about 9 runner-minutes to the
gate, and 6 add about 18. This is the same wall-time-for-runner-minutes trade the `gates` and `visual` splits make.

**The alternative with no code change:** a larger runner. The pool size follows `availableParallelism()`, so an
8-vCPU runner gives 7 children instead of 3, about 2.3x on the sweep part, with no new verdict code and no
cross-seed risk. Larger GitHub runners are billed per minute at a higher rate and are an account setting, so that
is the lead's call, not a PR.

## 4. Risks

| Risk | Why it matters | Guard |
|---|---|---|
| A cross-seed verdict computed over a subset | every one of §1's verdicts would pass on fewer seeds (vacuous green) | the verdict job refuses unless it holds the exact expected job set; falsified by dropping one reply file and watching it go red |
| A shard plan that drops or doubles a job | same as above, but upstream | the k mod N partition is a pure function with a test that the union over k is the full list and the shards are disjoint |
| The verdict moved, and changed | the drain functions read in-process Maps today | the acceptance test: on one commit, the unsharded run's verdict lines and the sharded verdict job's lines are byte-identical (sorted where order is not part of the meaning) |
| Reply serialisation loses data | `advanced` IPC carries types JSON does not | check `RunRecord` and `GateRecord` field by field; a round-trip test |
| `--min-win` and floor writers | they need the full sweep | they stay unsharded: the verdict job refuses `--min-win`, as `PT_PLAN_SWEEP=0` does today |
| Determinism | none expected: each child's seed and code are the same wherever it runs | the byte-identical acceptance test above covers it |

The sim is not touched, and no invariant is involved: this is tooling and CI around `@lions/sim`, not in it.

## 5. What it would take

0. **Measure first (half a day):** time the parent's serial part on CI by itself (`PT_PLAN_SWEEP=0` and the passive
   sweep's own switch), and print the sweep's per-job durations. If the serial part is above about 12 min, stop
   here: sharding the sweeps would buy little, and the larger runner is the better first move.
1. **The partition and the reply files (1 day):** `PT_SEED_SHARD`, the job-list partition and its union test, the
   reply writer, the round-trip test.
2. **The verdict job (1 to 2 days):** load the replies, refuse an incomplete set, run the drain functions; the
   byte-identical acceptance run against an unsharded run on one commit; a falsification for each guard (drop a
   reply, double a reply, a shard of the wrong N).
3. **ci.yml (half a day):** a `gates-playtest-sweep` matrix and a `gates-playtest` verdict job behind it, so the
   `gates` aggregate's slice list keeps its name; the job-timeouts floors.

**About 3 to 4 days in all**, risk class R7 (tools/src/backtest and ci.yml), reviewed by the steward. The measured
gain is unknown until step 0; the expected gain is about 9 minutes of wall time per PR.

## 6. Recommendation

Do step 0 first: it is cheap and it decides everything. If the serial part is small, build steps 1 to 3 with
three sweep shards. If it is large, take the larger runner to the lead as a trade first: it needs no code and has
no cross-seed risk.
