// The dev nightly (the lead, 27 Nov 2026): the daily regression check of dev's tip, on GitHub Actions instead of a cloud
// session's scheduled task. It runs the FULL `ci.yml` suite on dev, exactly what every PR runs (gates, visual,
// determinism on Linux, macOS and Windows, memory), and posts one verdict line to GH-1378, as the session's check did.
//
//   node tools/ci/dev-nightly.mjs dispatch            # .github/workflows/dev-nightly.yml, on its schedule
//   node tools/ci/dev-nightly.mjs verdict --run=<id>  # .github/workflows/dev-nightly-verdict.yml, when that run completes
//
// dispatch: decide from the ci.yml runs dev's tip already has (`decide`, steward review of PR 1871): one still running
//   means wait and dispatch nothing (a dispatch shares the `dev-push` concurrency group and would CANCEL it); a newest
//   completed DISPATCHED run that passed is reported as the verdict (no redundant full suite); a newest dispatched run that
//   failed or was cancelled, or none at all, means dispatch ci.yml on dev (`workflow_dispatch`, which a run token may start).
//   Only a dispatched run counts (GH-2546 cut 2): a dev push no longer runs visual-backends, visual-parity or visual-shots,
//   so a green push run is not the full suite and the nightly dispatches over it.
// verdict: read the dispatched run's jobs and post PASS, or FAIL with the jobs that did not succeed. A run a newer dev
//   push cancelled (they share ci.yml's `dev-push` concurrency group) is reported as superseded, never as a pass.
//
// Needs GITHUB_TOKEN and GITHUB_REPOSITORY. Node built-ins only, so neither workflow needs `pnpm install`.

import { fileURLToPath } from 'node:url';

export const VERDICT_ISSUE = 1378;
export const CI_WORKFLOW = 'ci.yml';
export const BRANCH = 'dev';
const FOOTER = '\n\n---\n_Posted by the dev nightly (`.github/workflows/dev-nightly.yml`)._';

/** The date part of an ISO time, `YYYY-MM-DD`. Pure. */
const dayOf = (iso) => String(iso).slice(0, 10);

/** Whole minutes between two ISO times, at least 0. Pure. */
export function minutesBetween(startIso, endIso) {
  const ms = Date.parse(endIso) - Date.parse(startIso);
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms / 60000) : 0;
}

/**
 * The jobs that count against the verdict: those that ended in anything but success or skipped (a skipped job, such as
 * main's `version` on a dev run, is not a failure). Sorted by name. Pure.
 * @param {readonly {name: string, conclusion: string | null}[]} jobs
 */
export function failingJobs(jobs) {
  return jobs
    .filter((j) => j.conclusion !== 'success' && j.conclusion !== 'skipped')
    .map((j) => `${j.name} (${j.conclusion ?? 'unfinished'})`)
    .sort();
}

/**
 * The one verdict line for GH-1378, the same shape the session's daily check posted. Pure.
 * @param {{sha: string, createdAt: string, updatedAt: string, conclusion: string | null, url: string, jobs: readonly {name: string, conclusion: string | null}[]}} run
 */
export function verdictLine(run) {
  const head = `Daily dev check ${run.sha.slice(0, 9)} (${dayOf(run.createdAt)} UTC)${run.attempt && run.attempt > 1 ? `, attempt ${run.attempt}` : ''}`;
  const ran = run.jobs.filter((j) => j.conclusion !== 'skipped').length;
  const mins = minutesBetween(run.createdAt, run.updatedAt);
  if (run.conclusion === 'success') {
    const bad = failingJobs(run.jobs);
    if (bad.length === 0) return `${head}: PASS, ${ran}/${ran} jobs (${mins} min): ${run.url}`;
    return `${head}: FAIL: the run says success but ${bad.join(', ')}: ${run.url}`;
  }
  if (run.conclusion === 'cancelled') return `${head}: CANCELLED: a newer dev push or a person cancelled this run; no verdict from it: ${run.url}`;
  const bad = failingJobs(run.jobs);
  return `${head}: FAIL: ${bad.length ? bad.join(', ') : `the run ended ${run.conclusion ?? 'unfinished'}`}; the others PASS: ${run.url}`;
}

/** The line for a night when dev has not moved since a run that passed on an earlier day. Pure. */
export function unchangedLine(sha, today, lastPassDay, lastPassUrl) {
  return `Daily dev check ${sha.slice(0, 9)} (${today} UTC): unchanged, last PASS ${lastPassDay}: ${lastPassUrl}`;
}

/** The line for a night when the tip's own run is still going, so nothing is dispatched over it. Pure. */
export function waitingLine(sha, today, url) {
  return `Daily dev check ${sha.slice(0, 9)} (${today} UTC): the tip's CI run is still running, so no nightly run was started over it: ${url}`;
}

/**
 * What tonight's nightly does, from the ci.yml runs dev's tip already has (any event), newest first. Pure.
 * Only a `workflow_dispatch` run is the full suite (GH-2546 cut 2: a dev push skips visual-backends, visual-parity and
 * visual-shots), so the three verdict cases read the newest DISPATCHED run and ignore push runs.
 *   wait      any run is queued or in progress (dispatching would cancel it: they share the dev-push group);
 *   report    the newest dispatched run passed today: post its verdict, run nothing;
 *   unchanged the newest dispatched run passed on an earlier day: dev has not moved;
 *   dispatch  the newest dispatched run failed or was cancelled, or the tip has none: run the full suite.
 * @param {readonly {status: string, conclusion: string | null, created_at: string, event?: string}[]} runs
 * @param {string} today YYYY-MM-DD
 * @returns {{action: 'wait' | 'report' | 'unchanged' | 'dispatch', run?: any}}
 */
export function decide(runs, today) {
  const live = runs.find((r) => r.status !== 'completed');
  if (live) return { action: 'wait', run: live };
  const newest = runs.find((r) => r.event === 'workflow_dispatch');
  if (!newest || newest.conclusion !== 'success') return { action: 'dispatch' };
  return { action: dayOf(newest.created_at) === today ? 'report' : 'unchanged', run: newest };
}

async function github(method, path, body) {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY are required');
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

const post = (line) => github('POST', `/issues/${VERDICT_ISSUE}/comments`, { body: `${line}${FOOTER}` });

async function jobsOf(runId) {
  const jobs = [];
  for (let page = 1; ; page++) {
    const batch = (await github('GET', `/actions/runs/${runId}/jobs?filter=latest&per_page=100&page=${page}`)).jobs;
    jobs.push(...batch.map((j) => ({ name: j.name, conclusion: j.conclusion })));
    if (batch.length < 100) return jobs;
  }
}

const lineOf = async (run) =>
  verdictLine({
    sha: run.head_sha,
    createdAt: run.created_at,
    updatedAt: run.updated_at,
    conclusion: run.conclusion,
    url: run.html_url,
    attempt: run.run_attempt,
    jobs: await jobsOf(run.id),
  });

async function dispatch() {
  const tip = (await github('GET', `/branches/${BRANCH}`)).commit.sha;
  const today = dayOf(new Date().toISOString());
  const runs = (await github('GET', `/actions/workflows/${CI_WORKFLOW}/runs?branch=${BRANCH}&head_sha=${tip}&per_page=20`)).workflow_runs;
  const { action, run } = decide(runs, today);
  if (action === 'dispatch') {
    await github('POST', `/actions/workflows/${CI_WORKFLOW}/dispatches`, { ref: BRANCH });
    console.log(`dev-nightly: dispatched ${CI_WORKFLOW} on ${BRANCH} at ${tip.slice(0, 9)}; the verdict workflow posts the result on GH-${VERDICT_ISSUE}.`);
    return;
  }
  const line =
    action === 'wait' ? waitingLine(tip, today, run.html_url) : action === 'unchanged' ? unchangedLine(tip, today, dayOf(run.created_at), run.html_url) : await lineOf(run);
  console.log(line);
  await post(line);
}

async function verdict(runId) {
  if (!/^\d+$/.test(String(runId))) throw new Error('--run=<numeric run id> is required');
  const line = await lineOf(await github('GET', `/actions/runs/${runId}`));
  console.log(line);
  await post(line);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...rest] = process.argv.slice(2);
  const run = rest.find((a) => a.startsWith('--run='))?.slice('--run='.length);
  (cmd === 'dispatch' ? dispatch() : cmd === 'verdict' ? verdict(run) : Promise.reject(new Error('usage: dev-nightly.mjs dispatch | verdict --run=<id>'))).catch(
    (err) => {
      console.error(`dev-nightly: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
  );
}
