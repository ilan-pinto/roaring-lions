// The code factory's CI watchdog, stage 1: COMMENT ONLY (docs/superpowers/specs/2026-11-24-code-factory-design.md, Q14).
//
// Every 20 minutes it looks at the runs of ci.yml and names three kinds of trouble: a run that is `stuck` (in progress, but no step has
// finished for `noProgressMin` minutes), one `queued-too-long`, and one `runner-cancelled` (the run failed or was cancelled, no job failed
// or timed out, and a job was cancelled: a lost runner, not a red test). It posts ONE comment per finding, on the run's pull request, else
// on that PR, else in the job summary and ci-watch.md (never an issue: no public board, lead 25 Nov). It never cancels and never re-runs anything, and it never acts on main (main's run carries
// the release step). A run that a newer run of the same branch superseded is a normal concurrency cancel and is ignored.
//
//   node tools/factory/ci-watch.mjs            # dry run: print the findings, change nothing (the default without a token)
//   node tools/factory/ci-watch.mjs --apply    # post the comments (needs GITHUB_TOKEN and GITHUB_REPOSITORY; the workflow)
//
// Node built-ins only (fetch is global in Node 22), so the workflow needs no `pnpm install`.

import { appendFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const DEFAULTS = { noProgressMin: 25, queuedMin: 15 };
const MIN_MS = 60_000;

/** Latest ISO time among the values, as ms, or null when there is none. */
function newest(values) {
  let best = null;
  for (const v of values) {
    const t = v ? Date.parse(v) : NaN;
    if (Number.isFinite(t) && (best === null || t > best)) best = t;
  }
  return best;
}

/**
 * What is the matter with one run, if anything.
 * @param {any} run a workflow run object (REST)
 * @param {any[]} jobs its jobs, each with steps
 * @param {number} nowMs
 * @param {{ noProgressMin?: number, queuedMin?: number, supersededByNewerRun?: boolean }} [opts]
 * @returns {{ kind: 'ignored' | 'healthy' | 'stuck' | 'queued-too-long' | 'runner-cancelled', detail: string }}
 */
/** Jobs that only aggregate other jobs' results (ci.yml's `gates` and `visual`). Pinned against ci.yml by ci-watch.test.ts. */
export const AGGREGATE_JOBS = ['gates', 'visual'];

export function classifyRun(run, jobs, nowMs, opts = {}) {
  const noProgressMin = opts.noProgressMin ?? DEFAULTS.noProgressMin;
  const queuedMin = opts.queuedMin ?? DEFAULTS.queuedMin;
  if (run.head_branch === 'main') return { kind: 'ignored', detail: 'main is never acted on' };
  if (opts.supersededByNewerRun) return { kind: 'ignored', detail: 'a newer run of this branch superseded it' };
  if (run.status === 'in_progress') {
    const steps = jobs.flatMap((j) => j.steps ?? []);
    const since =
      newest(steps.map((s) => s.completed_at)) ?? newest(jobs.map((j) => j.started_at)) ?? newest([run.run_started_at]) ?? Date.parse(run.created_at);
    const idle = (nowMs - since) / MIN_MS;
    if (idle > noProgressMin) {
      const running = [];
      for (const j of jobs) for (const s of j.steps ?? []) if (s.status === 'in_progress') running.push(`"${s.name}" in job "${j.name}"`);
      const where = running.length > 0 ? `in progress: ${running.join(', ')}` : 'no step is marked in progress';
      return { kind: 'stuck', detail: `no step has finished for ${Math.floor(idle)} minutes (limit ${noProgressMin}); ${where}` };
    }
    return { kind: 'healthy', detail: 'in progress and moving' };
  }
  if (run.status === 'queued') {
    const waited = (nowMs - Date.parse(run.created_at)) / MIN_MS;
    if (waited > queuedMin) return { kind: 'queued-too-long', detail: `queued for ${Math.floor(waited)} minutes (limit ${queuedMin})` };
    return { kind: 'healthy', detail: 'queued, within the limit' };
  }
  if (run.status === 'completed' && (run.conclusion === 'failure' || run.conclusion === 'cancelled')) {
    // An aggregate (`gates`, `visual`) fails whenever a slice it needs did not succeed, a lost runner's cancel included, so its
    // failure is never evidence of a red test: a red test is read from the slices (gates-*, visual-*), never the aggregate. A
    // cancel is a cancel wherever it is.
    const slices = jobs.filter((j) => !AGGREGATE_JOBS.includes(j.name));
    const real = slices.some((j) => j.conclusion === 'failure' || j.conclusion === 'timed_out');
    const cancelled = jobs.filter((j) => j.conclusion === 'cancelled');
    if (!real && cancelled.length > 0) {
      return { kind: 'runner-cancelled', detail: `no job failed, but ${cancelled.length} was cancelled: ${cancelled.map((j) => `"${j.name}"`).join(', ')}` };
    }
  }
  return { kind: 'healthy', detail: 'nothing wrong' };
}

/** True when another run of the same branch was created after this one: a normal concurrency cancel, not trouble. */
export function isSuperseded(run, runs) {
  return runs.some((o) => o.id !== run.id && o.head_branch === run.head_branch && Date.parse(o.created_at) > Date.parse(run.created_at));
}

/**
 * Every comment body on an issue or PR, ALL pages. The dedupe reads these, so a marker on page 2 must be seen (a first-100-only read
 * posted the same finding again every 20 minutes on a busy PR). We page rather than use `since=`: `since` filters by update time,
 * and an edited old comment would still need the marker found among the rest; paging reads exactly the set the marker can be in.
 * @param {(path: string) => Promise<any[]>} getJson injected fetcher (the REST GET)
 * @param {string} repo
 * @param {number} number
 * @param {number} [maxPages] a safety stop; a thread this long is read in full up to maxPages * 100 comments
 * @returns {Promise<string[]>}
 */
export async function fetchAllCommentBodies(getJson, repo, number, maxPages = 50) {
  const bodies = [];
  for (let page = 1; page <= maxPages; page++) {
    const batch = await getJson(`/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`);
    bodies.push(...batch.map((x) => x.body ?? ''));
    if (batch.length < 100) break;
  }
  return bodies;
}

/** The key under which a target's existing markers are filed. */
export function targetKey(target) {
  return target.kind === 'summary' ? 'summary' : `${target.kind}:${target.number}`;
}

export function markerOf(runId, kind) {
  return `<!-- factory-ci-watch:run=${runId}:kind=${kind} -->`;
}

const WHAT = {
  stuck: 'is stuck: it is still in progress, but no step has finished for a long time',
  'queued-too-long': 'has been waiting in the queue for too long',
  'runner-cancelled': 'ended with a cancelled job and no failed one, which usually means a runner was lost, not that a test went red',
};

/**
 * One comment per run that is not healthy and not ignored, unless its marker is already filed under its target.
 * @param {{ run: any, jobs: any[], supersededByNewerRun?: boolean }[]} entries
 * @param {Record<string, string[]>} existingMarkersByTarget target key -> the markers (or whole comment bodies) already there
 * @param {number} nowMs
 * @param {{ noProgressMin?: number, queuedMin?: number }} [opts]
 * @returns {{ target: { kind: 'pr' | 'summary', number?: number }, marker: string, body: string }[]}
 */
export function planComments(entries, existingMarkersByTarget, nowMs, opts = {}) {
  const out = [];
  for (const { run, jobs, supersededByNewerRun } of entries) {
    const { kind, detail } = classifyRun(run, jobs, nowMs, { ...opts, supersededByNewerRun });
    if (kind === 'healthy' || kind === 'ignored') continue;
    const pr = run.pull_requests?.[0]?.number;
    const target = pr ? { kind: 'pr', number: pr } : { kind: 'summary' };
    const marker = markerOf(run.id, kind);
    if ((existingMarkersByTarget[targetKey(target)] ?? []).some((m) => m.includes(marker))) continue;
    const body = [
      marker,
      `CI watchdog: run ${run.id} of ci.yml on \`${run.head_branch}\` ${WHAT[kind]}.`,
      '',
      `${detail}.`,
      '',
      `Run: ${run.html_url}`,
      '',
      'Stage 1: this watchdog only comments; it never cancels or re-runs (Q14).',
    ].join('\n');
    out.push({ target, marker, body });
  }
  return out;
}

async function github(method, path, token, body) {
  const res = await fetch(`https://api.github.com${path}`, {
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

async function runsWhere(repo, token, query) {
  const doc = await github('GET', `/repos/${repo}/actions/workflows/ci.yml/runs?per_page=100&${query}`, token);
  return doc.workflow_runs ?? [];
}

async function main(argv) {
  const apply = argv.includes('--apply');
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    console.log('factory-ci-watch: no GITHUB_TOKEN/GITHUB_REPOSITORY, so nothing was read or changed.');
    if (apply) process.exit(1);
    return;
  }
  const nowMs = Date.now();
  const since = new Date(nowMs - 24 * 3600_000).toISOString();
  const seen = new Map();
  for (const q of ['status=in_progress', 'status=queued', `status=completed&created=%3E%3D${encodeURIComponent(since)}`]) {
    for (const r of await runsWhere(repo, token, q)) seen.set(r.id, r);
  }
  const runs = [...seen.values()];
  const entries = [];
  for (const run of runs) {
    const wantsJobs = run.status === 'in_progress' || (run.status === 'completed' && (run.conclusion === 'failure' || run.conclusion === 'cancelled'));
    const jobs = wantsJobs ? ((await github('GET', `/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`, token)).jobs ?? []) : [];
    const supersededByNewerRun = isSuperseded(run, runs);
    entries.push({ run, jobs, supersededByNewerRun });
  }
  // Markers already filed, per target, read only for targets that a finding could land on.
  const opts = {};
  const existing = {};
  for (const c of planComments(entries, {}, nowMs, opts)) {
    const key = targetKey(c.target);
    if (c.target.kind === 'summary' || existing[key]) continue;
    existing[key] = await fetchAllCommentBodies((path) => github('GET', path, token), repo, c.target.number);
  }
  const plan = planComments(entries, existing, nowMs, opts);
  const lines = [`factory-ci-watch: ${runs.length} runs read, ${plan.length} new finding(s)${apply ? '' : ' (dry run; pass --apply to comment)'}.`];
  for (const c of plan) {
    const where = c.target.kind === 'summary' ? 'summary only' : `${c.target.kind} ${c.target.number}`;
    lines.push(`- ${where}: ${c.body.split('\n')[1]}`);
  }
  const summary = lines.join('\n');
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  // every summary-target finding, in full, for the artifact the PM reads (the file is always written, so the upload has something)
  const findings = plan.filter((c) => c.target.kind === 'summary').map((c) => c.body);
  // Only in Actions (where the artifact step uploads it) or with --apply: a local dry run leaves no stray file behind.
  if (process.env.GITHUB_ACTIONS === 'true' || apply) {
    writeFileSync('ci-watch.md', findings.length ? `${findings.join('\n\n---\n\n')}\n` : `${summary}\n`);
  }
  if (!apply) return;
  for (const c of plan) {
    if (c.target.kind === 'summary') continue;
    await github('POST', `/repos/${repo}/issues/${c.target.number}/comments`, token, { body: c.body });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`factory-ci-watch: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
