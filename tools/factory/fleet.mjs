// The code factory's fleet-supervisor DRY RUN: REPORT ONLY (docs/superpowers/specs/2026-11-24-code-factory-design.md).
//
// Two questions: which workers are doing nothing useful (failed, disconnected, blocked a long time, or idle while holding an issue), and which
// pull requests into dev have been green for a long time and not merged. It never sends a message, merges, or labels anything. Session state
// is not readable from GitHub Actions, so there is no workflow: the PM or the supervisor session exports its session listing and runs this.
//
//   node tools/factory/fleet.mjs --workers=<path.json> [--green-min=60] [--idle-min=60] [--blocked-min=30]
//
// workers.json is an array of { name, status_bucket, updated_at, connection_status?, needs_action?, holds_issue? }. With GITHUB_TOKEN and
// GITHUB_REPOSITORY the open PRs into dev, their check runs and their ci.yml runs are read too; without them only the workers are
// reported. A green PR whose latest ci.yml run is a re-run (attempt 2 or later) is said to be one (GH-2408): report only.
//
// Node built-ins only (fetch is global in Node 22), plus gatekeeper.mjs's hold rules.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BLOCKING_LABELS, TITLE_HOLDS } from './gatekeeper.mjs';

export const DEFAULTS = { blockedMin: 30, idleMin: 60, greenMin: 60 };
const MIN_MS = 60_000;
const GREEN_CONCLUSIONS = new Set(['success', 'skipped', 'neutral']);

/**
 * The PRs the steward must not auto-merge, as reasons. Marked, never dropped. The title rule and the blocking labels are
 * the gatekeeper's own (`TITLE_HOLDS`, `BLOCKING_LABELS`), read from gatekeeper.mjs rather than copied (GH-2407).
 * @param {{ title?: string, labels?: string[], user?: string, base?: string }} pr
 * @returns {string[]}
 */
export function holdReasons(pr) {
  const reasons = [];
  for (const h of TITLE_HOLDS) if (h.re.test(pr.title ?? '')) reasons.push(`title says ${h.says}`);
  for (const l of pr.labels ?? []) if (BLOCKING_LABELS.includes(l)) reasons.push(`label ${l}`);
  if (pr.user === 'github-actions[bot]') reasons.push('bot author');
  if (pr.base === 'main') reasons.push('promotion PR (base main)');
  return reasons;
}

/**
 * When a PR's checks all went green, as ms, or null when it is not green. An empty list of check runs is NOT green.
 * @param {{ status?: string, conclusion?: string | null, completed_at?: string | null }[]} checks
 * @returns {number | null}
 */
export function greenSince(checks) {
  if (!Array.isArray(checks) || checks.length === 0) return null;
  let newest = -Infinity;
  for (const c of checks) {
    if (c.status !== 'completed' || !GREEN_CONCLUSIONS.has(c.conclusion ?? '')) return null;
    const t = Date.parse(c.completed_at ?? '');
    if (!Number.isFinite(t)) return null;
    if (t > newest) newest = t;
  }
  return newest;
}

/**
 * The ci.yml run that speaks for a PR's head: the newest `pull_request` run of that sha by creation time, or null.
 * @param {{ head_sha?: string, event?: string, created_at?: string, run_attempt?: number }[]} runs
 * @param {string | undefined} headSha
 */
export function latestCiRun(runs, headSha) {
  if (!headSha || !Array.isArray(runs)) return null;
  let best = null;
  for (const r of runs) {
    if (r.head_sha !== headSha || r.event !== 'pull_request') continue;
    const t = Date.parse(r.created_at ?? '');
    if (!Number.isFinite(t)) continue;
    if (best === null || t > best.t) best = { t, r };
  }
  return best === null ? null : best.r;
}

/**
 * GH-2408: the attempt number when the PR's latest ci.yml run is a re-run (attempt 2 or later), else null. A re-run of
 * a pull_request workflow reuses its first attempt's merge commit, so its green says nothing about dev as it is now.
 * @param {{ head_sha?: string, event?: string, created_at?: string, run_attempt?: number }[]} runs
 * @param {string | undefined} headSha
 * @returns {number | null}
 */
export function rerunAttempt(runs, headSha) {
  const run = latestCiRun(runs, headSha);
  const n = run?.run_attempt;
  return typeof n === 'number' && n >= 2 ? n : null;
}

/**
 * A worker's flag, with its reason, or null.
 * @returns {string | null}
 */
export function workerFlag(w, nowMs, opts = {}) {
  const blockedMin = opts.blockedMin ?? DEFAULTS.blockedMin;
  const idleMin = opts.idleMin ?? DEFAULTS.idleMin;
  const ageMin = Math.floor((nowMs - Date.parse(w.updated_at)) / MIN_MS);
  if (w.status_bucket === 'failed') return 'failed: its last turn errored';
  if (w.connection_status === 'disconnected') return 'disconnected: its worker died and it is doing no work';
  if (w.status_bucket === 'blocked' && ageMin > blockedMin) {
    return `blocked for ${ageMin} minutes (limit ${blockedMin})${w.needs_action ? `; needs: ${w.needs_action}` : ''}`;
  }
  if ((w.status_bucket === 'completed' || w.status_bucket === 'review_ready') && w.holds_issue && ageMin > idleMin) {
    return `idle for ${ageMin} minutes (limit ${idleMin}) while holding ${w.holds_issue}`;
  }
  return null;
}

/**
 * @param {{ workers: any[], prs: any[], nowMs: number, opts?: { blockedMin?: number, idleMin?: number, greenMin?: number } }} input
 *   a pr is { number, title, draft, user, labels: string[], base, head_sha, created_at, checks: [{ status, conclusion, completed_at }],
 *   ciRuns?: [{ head_sha, event, created_at, run_attempt }] } (its ci.yml runs; absent or empty reads as no re-run)
 * @returns {{ idleWorkers: { name: string, reason: string }[], greenUnmergedPrs: { number: number, title: string, greenSince: string, greenMinutes: number, holds: string[], rerunAttempt: number | null }[], markdown: string }}
 */
export function fleetReport({ workers, prs, nowMs, opts = {} }) {
  const greenMin = opts.greenMin ?? DEFAULTS.greenMin;
  const idleWorkers = [];
  for (const w of workers) {
    const reason = workerFlag(w, nowMs, opts);
    if (reason) idleWorkers.push({ name: w.name, reason });
  }
  const greenUnmergedPrs = [];
  for (const pr of prs) {
    if (pr.draft) continue;
    const since = greenSince(pr.checks);
    if (since === null) continue;
    const minutes = Math.floor((nowMs - since) / MIN_MS);
    if (minutes <= greenMin) continue;
    greenUnmergedPrs.push({ number: pr.number, title: pr.title, greenSince: new Date(since).toISOString(), greenMinutes: minutes, holds: holdReasons(pr), rerunAttempt: rerunAttempt(pr.ciRuns ?? [], pr.head_sha) });
  }
  const md = ['# Fleet report (dry run: nothing was sent, merged or labelled)', ''];
  md.push(`## Workers to look at (${idleWorkers.length} of ${workers.length})`, '');
  if (idleWorkers.length === 0) md.push('None.');
  for (const w of idleWorkers) md.push(`- ${w.name}: ${w.reason}`);
  md.push('', `## Green pull requests not merged (${greenUnmergedPrs.length} of ${prs.length} open)`, '');
  if (greenUnmergedPrs.length === 0) md.push('None.');
  for (const p of greenUnmergedPrs) {
    const hold = p.holds.length > 0 ? ` DO NOT AUTO-MERGE (${p.holds.join('; ')})` : '';
    const rerun = p.rerunAttempt === null ? '' : ` Green on a re-run, attempt ${p.rerunAttempt}: a re-run tests the old merge ref, not today's dev; push an empty commit to test against today's dev.`;
    md.push(`- PR ${p.number} "${p.title}": green for ${p.greenMinutes} minutes (since ${p.greenSince}).${rerun}${hold}`);
  }
  return { idleWorkers, greenUnmergedPrs, markdown: `${md.join('\n')}\n` };
}

async function github(path, token) {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' },
  });
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

/**
 * GH-2408: a PR head's ci.yml runs, in the fields rerunAttempt reads. Best effort: a 5xx, a 404 or a rate limit on one
 * PR reads as no runs (that PR is reported as before), never an abort of the whole report.
 * @param {(path: string) => Promise<any>} get
 * @param {string} repo
 * @param {string} sha
 * @returns {Promise<{ head_sha?: string, event?: string, created_at?: string, run_attempt?: number }[]>}
 */
export async function ciRunsOf(get, repo, sha) {
  try {
    const runs = (await get(`/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`)).workflow_runs ?? [];
    return runs.map((r) => ({ head_sha: r.head_sha, event: r.event, created_at: r.created_at, run_attempt: r.run_attempt }));
  } catch {
    return [];
  }
}

async function openPrs(repo, token) {
  const list = await github(`/repos/${repo}/pulls?state=open&per_page=100`, token);
  const out = [];
  for (const p of list) {
    const checks = (await github(`/repos/${repo}/commits/${p.head.sha}/check-runs?per_page=100`, token)).check_runs ?? [];
    // GH-2408: the ci.yml runs of this head, for their run_attempt (a re-run tests the old merge ref).
    const ciRuns = await ciRunsOf((path) => github(path, token), repo, p.head.sha);
    out.push({
      number: p.number,
      title: p.title,
      draft: Boolean(p.draft),
      user: p.user?.login,
      labels: (p.labels ?? []).map((l) => l.name),
      base: p.base?.ref,
      head_sha: p.head.sha,
      created_at: p.created_at,
      checks,
      ciRuns,
    });
  }
  // The brief names PRs into dev; the promotion PR (base main) is read too so that it is marked, not dropped.
  return out.filter((p) => p.base === 'dev' || p.base === 'main');
}

function numberFlag(argv, name, fallback) {
  const a = argv.find((x) => x.startsWith(`--${name}=`));
  const n = a ? Number(a.slice(name.length + 3)) : fallback;
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a number of minutes`);
  return n;
}

async function main(argv) {
  const workersPath = argv.find((a) => a.startsWith('--workers='))?.slice('--workers='.length);
  const workers = workersPath ? JSON.parse(readFileSync(workersPath, 'utf8')) : [];
  if (!Array.isArray(workers)) throw new Error('the workers file must hold an array');
  const opts = { greenMin: numberFlag(argv, 'green-min', DEFAULTS.greenMin), idleMin: numberFlag(argv, 'idle-min', DEFAULTS.idleMin), blockedMin: numberFlag(argv, 'blocked-min', DEFAULTS.blockedMin) };
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const prs = token && repo ? await openPrs(repo, token) : [];
  process.stdout.write(fleetReport({ workers, prs, nowMs: Date.now(), opts }).markdown);
  if (!token || !repo) console.log('fleet: no GITHUB_TOKEN/GITHUB_REPOSITORY, so no pull request was read (workers only).');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`fleet: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
