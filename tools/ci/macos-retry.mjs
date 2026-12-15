// GH-2193 (the lead, 14 Dec 2026, option 1): re-run `determinism (macos-latest)` when GitHub never gave it a runner.
//
// macOS arm64 capacity is short. Six times from 1 to 11 Dec the leg was cancelled after 15 to 25 minutes in the queue with no
// runner, no step run and GitHub's annotation "The job was not acquired by Runner of type hosted even after multiple attempts".
// The merge gate reads the leg as not green, so a person had to re-run it (four hours on 9 Dec). This module decides, for one
// completed `ci` run, whether to re-run that ONE job, and does it. It never re-runs a job whose steps ran, a superseded run (a
// newer push to the same branch landed: the `dev-push` and `pr-N` concurrency groups cancel those, and the cancel is correct),
// any other job, a main push (re-running a job re-runs its dependents, and `version`, which cuts a release on main, needs the
// determinism legs), a run from a fork, a run already at attempt MAX_RETRIES + 1, or (GH-2259) a run where another REQUIRED job
// ended failed: the merge gate is red whatever the macOS leg does, so the retry would spend a macOS runner, the short resource, for
// nothing. A failed job the gate does not require (visual-parity, visual-backends) does not stop it: the gate still waits on the leg.
//
// `decide` is pure and takes literals (tools/src/ci/macos-retry.test.ts). `main` reads the run, its jobs, the job's annotations
// and the branch's newer runs from the API, and POSTs one job re-run. Node built-ins and the repository's own gatekeeper module
// only (the workflow checks the repository out), so the workflow needs no install.
// Workflow: .github/workflows/ci-macos-retry.yml, which runs from the DEFAULT branch's copy (workflow_run).
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { REQUIRED_RUNS, SKIPPABLE_RUNS } from '../factory/gatekeeper.mjs';

/** The workflow whose runs are read: its `name:` and its path. */
export const CI_NAME = 'ci';
export const CI_PATH = '.github/workflows/ci.yml';
/** The one job this ever re-runs. */
export const TARGET_JOB = 'determinism (macos-latest)';
/** Re-runs per run: attempt 1 and attempt 2 may be retried, attempt 3 is final. */
export const MAX_RETRIES = 2;
/** GitHub's annotation on a job no hosted runner picked up. */
export const NOT_ACQUIRED = /was not acquired by Runner/;
/** GH-2259: the jobs the merge gate requires, from the gatekeeper's one list (required, plus the two it lets skip). */
export const REQUIRED_JOBS = [...REQUIRED_RUNS, ...SKIPPABLE_RUNS];
/** GH-2259: the job conclusions that make a required job red whatever the macOS leg does. `cancelled` and `skipped` are not among them. */
export const FAILED_CONCLUSIONS = ['failure', 'timed_out'];
/** GitHub's annotation on a job a concurrency group cancelled for a newer run. */
export const SUPERSEDED_NOTE = /higher priority waiting request/;
/** Waits before the 2nd and 3rd try of an API call that failed with a retryable status. */
export const BACKOFF_MS = [10_000, 30_000];

/** A status worth trying again: a 5xx, or the 403/409 GitHub can answer while a run is still finishing. Pure. */
export function retryableStatus(status) {
  return status >= 500 || status === 403 || status === 409;
}

/** The branch whose pushes may be retried. A pull request run may be retried from any branch of this repository. */
export const PUSH_BRANCH = 'dev';

/**
 * @typedef {{ id: number, name: string, path: string, event: string, head_branch: string, run_attempt: number,
 *   created_at: string, repository: string, head_repository: string }} RunLite
 * @typedef {{ id: number, name: string, conclusion: string | null, runner_id: number | null, steps: readonly unknown[] }} JobLite
 * @typedef {{ id: number, created_at: string }} SiblingRun
 */

/** True when a `ci` run of the same branch and event was created after this one (it superseded this run). Pure. */
export function newerRunExists(run, siblings) {
  const at = Date.parse(run.created_at);
  return siblings.some((s) => s.id !== run.id && Date.parse(s.created_at) > at);
}

/**
 * Whether to re-run the macOS determinism leg of one completed `ci` run. Pure.
 * @param {{ run: RunLite, jobs: readonly JobLite[], annotations: readonly string[], superseded: boolean }} input
 *   `jobs` is the run's latest attempt of each job; `annotations` the messages on the target job's check run;
 *   `superseded` is `newerRunExists` over the branch's `ci` runs of the same event.
 * @returns {{ action: 'rerun', jobId: number, reason: string } | { action: 'skip', reason: string }}
 */
export function decide({ run, jobs, annotations, superseded }) {
  const skip = (reason) => ({ action: 'skip', reason });
  if (run.name !== CI_NAME || run.path !== CI_PATH) return skip('not the ci workflow');
  if (run.head_repository !== run.repository) return skip('a fork run');
  const pushLike = run.event === 'push' || run.event === 'workflow_dispatch';
  if (!(run.event === 'pull_request' || (pushLike && run.head_branch === PUSH_BRANCH))) {
    return skip(`event ${run.event} on ${run.head_branch} is not retried (dev pushes and pull requests only)`);
  }
  if (run.run_attempt > MAX_RETRIES) return skip(`attempt ${run.run_attempt}: the cap of ${MAX_RETRIES} retries is spent`);
  const job = jobs.find((j) => j.name === TARGET_JOB);
  if (!job) return skip(`no ${TARGET_JOB} job in this run`);
  if (job.conclusion !== 'cancelled') return skip(`${TARGET_JOB} concluded ${job.conclusion}, not cancelled`);
  if (job.steps.length > 0 || (job.runner_id ?? 0) !== 0) return skip(`${TARGET_JOB} had a runner and ran steps`);
  if (annotations.some((a) => SUPERSEDED_NOTE.test(a))) return skip('superseded: a concurrency group cancelled it for a newer run');
  if (superseded) return skip('superseded: a newer run of this branch exists');
  if (!annotations.some((a) => NOT_ACQUIRED.test(a))) return skip('no "not acquired by Runner" annotation');
  // The target itself is `cancelled` by this line (checked above), so a filter over the required jobs sees the others alone.
  const failed = jobs.filter((j) => REQUIRED_JOBS.includes(j.name) && FAILED_CONCLUSIONS.includes(j.conclusion ?? '')).map((j) => j.name).sort();
  if (failed.length > 0) return skip(`another required job ended failed (${failed.join(', ')}): the run is red whatever ${TARGET_JOB} does`);
  return { action: 'rerun', jobId: job.id, reason: `${TARGET_JOB} was never acquired by a runner (attempt ${run.run_attempt})` };
}

async function github(method, path) {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY are required');
  const url = path.startsWith('/repos/') ? `https://api.github.com${path}` : `https://api.github.com/repos/${repo}${path}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method,
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' },
    });
    if (res.ok) return res.status === 201 || res.status === 204 ? null : res.json();
    const text = await res.text();
    if (attempt >= BACKOFF_MS.length || !retryableStatus(res.status)) throw new Error(`${method} ${path}: HTTP ${res.status} ${text}`);
    console.log(`macos-retry: ${method} ${path}: HTTP ${res.status}, trying again in ${BACKOFF_MS[attempt] / 1000} s`);
    await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt]));
  }
}

/** Nobody watches this workflow, so a lost retry is written where the run page shows it. */
function summary(line) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

async function main(runId) {
  if (!/^\d+$/.test(String(runId))) throw new Error('--run=<numeric run id> is required');
  const r = await github('GET', `/actions/runs/${runId}`);
  const run = {
    id: r.id,
    name: r.name,
    path: r.path,
    event: r.event,
    head_branch: r.head_branch,
    run_attempt: r.run_attempt,
    created_at: r.created_at,
    repository: r.repository?.full_name,
    head_repository: r.head_repository?.full_name,
  };
  const jobs = (await github('GET', `/actions/runs/${runId}/jobs?filter=latest&per_page=100`)).jobs.map((j) => ({
    id: j.id,
    name: j.name,
    conclusion: j.conclusion,
    runner_id: j.runner_id,
    steps: j.steps ?? [],
  }));
  const target = jobs.find((j) => j.name === TARGET_JOB);
  const annotations = target ? (await github('GET', `/check-runs/${target.id}/annotations?per_page=50`)).map((a) => a.message ?? '') : [];
  const branch = encodeURIComponent(run.head_branch ?? '');
  const siblings = (await github('GET', `/actions/workflows/ci.yml/runs?branch=${branch}&event=${run.event}&per_page=10`)).workflow_runs;
  const decision = decide({ run, jobs, annotations, superseded: newerRunExists(run, siblings) });
  console.log(`macos-retry: run ${run.id} attempt ${run.run_attempt}: ${decision.action}: ${decision.reason}`);
  if (decision.action !== 'rerun') return;
  try {
    await github('POST', `/actions/jobs/${decision.jobId}/rerun`);
    summary(`Re-ran ${TARGET_JOB} (job ${decision.jobId}) of ci run ${run.id}, attempt ${run.run_attempt}.`);
  } catch (err) {
    summary(`**The re-run of ${TARGET_JOB} (job ${decision.jobId}) of ci run ${run.id} failed:** ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const runId = process.argv.slice(2).find((a) => a.startsWith('--run='))?.slice('--run='.length);
  main(runId).catch((err) => {
    console.error(`macos-retry: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
