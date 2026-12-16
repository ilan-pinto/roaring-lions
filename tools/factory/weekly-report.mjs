// The code factory's weekly CI report (docs/superpowers/specs/2026-11-24-code-factory-design.md): five metrics over the last --days (7).
//
//   1. Green-to-merge p90: PRs merged into dev; minutes from the newest check-run completed_at on the merged head sha to merged_at.
//   2. CI hours per merged PR: sum of completed ci.yml run durations (run_started_at to updated_at), divided by the merged PRs. The runs are
//      read one UTC day at a time (fetchCiRuns): GitHub answers at most 1,000 results for a filtered list, so a day that reaches that cap
//      (a total_count over it, or a full 10th page, since GitHub may clamp the count) would be counted short. Such a day makes metrics 2 and 5 say "no data" and name the cap, never print the low figure (GH-2447).
//   3. Open lead items: open issues and PRs labelled factory:awaiting-ruling, and open PRs whose title starts HOLD FOR LEAD.
//   4. The main red share: NOT computed here. tools/src/ci/main-red-share.ts owns it (TypeScript, `gh`); the workflow runs it and passes its
//      one line in with --main-red-line="...". Without the line the metric reads "no data".
//   5. Stuck runs: completed ci.yml runs with a job that timed_out, plus runs classifyRun (./ci-watch.mjs) calls runner-cancelled.
//
//   node tools/factory/weekly-report.mjs [--days=7] [--main-red-line="..."]    # prints markdown; reads GitHub only with a token
//
// It only reads and prints (the workflow posts). A metric with nothing to measure says "no data", never 0.
//
// Node built-ins only (fetch is global in Node 22).

import { fileURLToPath } from 'node:url';
import { classifyRun, isSuperseded } from './ci-watch.mjs';

const MIN_MS = 60_000;
const HOUR_MS = 3_600_000;

/**
 * p90 by the NEAREST-RANK definition: sort ascending, take the value at rank ceil(0.9 * n) (1-based). For n = 10 that is the 9th value; for
 * n = 1 it is the only value. No interpolation, so the answer is always one of the measured values.
 * @param {number[]} values
 * @returns {number | null} null for an empty list
 */
export function p90(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(0.9 * sorted.length) - 1] ?? null;
}

/**
 * Metric 1. A merged PR with no check run (or none with a completed_at) has no green moment and is left out, not counted as 0.
 * @param {{ merged_at: string, checks: { completed_at?: string | null }[] }[]} prs merged PRs already filtered to the window
 * @returns {{ p90Min: number, n: number } | null}
 */
export function greenToMerge(prs) {
  const minutes = [];
  for (const pr of prs) {
    const times = (pr.checks ?? []).map((c) => Date.parse(c.completed_at ?? '')).filter((t) => Number.isFinite(t));
    if (times.length === 0) continue;
    minutes.push(Math.max(0, (Date.parse(pr.merged_at) - Math.max(...times)) / MIN_MS));
  }
  const v = p90(minutes);
  return v === null ? null : { p90Min: v, n: minutes.length };
}

/**
 * Metric 2. Only completed runs count; no merged PR means no ratio.
 * @param {{ status: string, run_started_at?: string | null, updated_at: string }[]} runs
 * @param {number} mergedCount
 * @returns {{ hours: number, perPr: number, merged: number } | null}
 */
export function ciHoursPerMergedPr(runs, mergedCount) {
  if (mergedCount === 0) return null;
  let ms = 0;
  for (const r of runs) {
    if (r.status !== 'completed') continue;
    const d = Date.parse(r.updated_at) - Date.parse(r.run_started_at ?? '');
    if (Number.isFinite(d) && d > 0) ms += d;
  }
  return { hours: ms / HOUR_MS, perPr: ms / HOUR_MS / mergedCount, merged: mergedCount };
}

/**
 * Metric 3. Items are open issues and PRs ({ number, title, labels: string[], is_pr }); duplicates by number are counted once.
 * @returns {{ number: number, title: string, is_pr: boolean }[]}
 */
export function openLeadItems(items) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const waiting = (it.labels ?? []).includes('factory:awaiting-ruling');
    const held = it.is_pr && (it.title ?? '').startsWith('HOLD FOR LEAD');
    if ((waiting || held) && !seen.has(it.number)) {
      seen.add(it.number);
      out.push({ number: it.number, title: it.title, is_pr: Boolean(it.is_pr) });
    }
  }
  return out;
}

/**
 * Metric 5. Entries are completed ci.yml runs in the window with their jobs (jobs of a red or cancelled run; a green run needs none).
 * @param {{ run: any, jobs: any[], supersededByNewerRun?: boolean }[]} entries a run a newer run of its branch superseded is a normal concurrency cancel and never counts
 * @param {number} nowMs
 * @returns {{ count: number, timedOut: number, runnerCancelled: number, ids: number[] } | null} null when there is no run in the window
 */
export function stuckRuns(entries, nowMs) {
  if (entries.length === 0) return null;
  let timedOut = 0;
  let runnerCancelled = 0;
  const ids = [];
  for (const { run, jobs, supersededByNewerRun } of entries) {
    if (run.status !== 'completed') continue;
    const t = jobs.some((j) => j.conclusion === 'timed_out');
    const c = classifyRun(run, jobs, nowMs, { supersededByNewerRun: Boolean(supersededByNewerRun) }).kind === 'runner-cancelled';
    if (t) timedOut++;
    if (c) runnerCancelled++;
    if (t || c) ids.push(run.id);
  }
  return { count: ids.length, timedOut, runnerCancelled, ids };
}

const fmt = (n) => (Math.round(n * 10) / 10).toString();

/** The no-data text for a day the cap cut short. */
const capNote = (cap) =>
  `no data (${cap.day} reached GitHub's ${FILTERED_QUERY_CAP.toLocaleString('en-US')}-result cap for a filtered list (total_count ${cap.total}), so the count would be short).`;

/**
 * Markdown with one line per metric. Each says what it measures and its filter; an undefined metric says "no data".
 * @param {{ days: number, greenToMerge: { p90Min: number, n: number } | null, ciHours: { hours: number, perPr: number, merged: number } | null,
 *   leadItems: { number: number, title: string, is_pr: boolean }[], mainRedLine: string | null, stuck: { count: number, timedOut: number, runnerCancelled: number, ids: number[] } | null,
 *   ciRunsOverCap?: { day: string, total: number } | null }} m
 */
export function renderReport(m) {
  const d = m.days;
  const g = m.greenToMerge;
  const c = m.ciHours;
  const s = m.stuck;
  // A day over the filtered-list cap was read short: metrics 2 and 5 come from that read, so neither prints a figure (GH-2447).
  const cap = m.ciRunsOverCap;
  const capped = cap ? capNote(cap) : null;
  const lines = [`# Factory CI report, last ${d} days`, ''];
  lines.push(
    `1. Green-to-merge p90 (minutes from the newest check-run completion on the merged head to the merge; PRs merged into dev in the last ${d} days; nearest-rank): ` +
      (g ? `${fmt(g.p90Min)} minutes over ${g.n} PRs.` : 'no data.'),
  );
  lines.push(
    `2. CI hours per merged PR (completed ci.yml runs created in the last ${d} days, run_started_at to updated_at, divided by PRs merged into dev): ` +
      (capped ?? (c ? `${fmt(c.perPr)} hours (${fmt(c.hours)} hours over ${c.merged} PRs).` : 'no data.')),
  );
  const items = m.leadItems.map((i) => `${i.is_pr ? 'PR' : 'issue'} ${i.number}`).join(', ');
  lines.push(`3. Open lead items (open issues and PRs labelled factory:awaiting-ruling, plus open PRs titled HOLD FOR LEAD): ${m.leadItems.length}${items ? ` (${items})` : ''}.`);
  lines.push(`4. Main red share (tools/src/ci/main-red-share.ts, push runs of ci on main): ${m.mainRedLine ? m.mainRedLine : 'no data.'}`);
  lines.push(
    `5. Stuck runs (completed ci.yml runs in the last ${d} days with a timed-out job, or classed runner-cancelled): ` +
      (capped ?? (s ? `${s.count} (${s.timedOut} timed out, ${s.runnerCancelled} runner-cancelled${s.ids.length ? `; runs ${s.ids.join(', ')}` : ''}).` : 'no data.')),
  );
  return `${lines.join('\n')}\n`;
}

/**
 * The statuses GitHub answers during a passing outage, worth another try: the first scheduled run (3 Dec, run 47134277936) died two
 * minutes in on ONE 502 from a run's jobs list, so no weekly report and no main red share line was written (GH-1409). Never a 4xx.
 */
export const RETRY_STATUSES = [500, 502, 503, 504];

/** Each try's deadline, headers and body together: a stalled connection fails within the retries, never by waiting out the 15-minute job. */
export const FETCH_TIMEOUT_MS = 60_000;

/**
 * One GET from the GitHub API, tried up to `tries` times: a status in RETRY_STATUSES, a fetch that throws (a dropped connection), or a try
 * that runs past `timeoutMs` (an AbortSignal on the fetch, so it also cuts a body that stalls after the headers) waits `backoffMs * attempt`
 * and tries again; any other failure throws at once, and the last retryable one throws with its try count.
 * Worst case with the defaults: three 60 s deadlines and 5 s + 10 s of waits, about 3.3 min a request, inside the job's 15 minutes.
 * @param {string} path
 * @param {string} token
 * @param {{ tries?: number, backoffMs?: number, timeoutMs?: number, fetchImpl?: typeof fetch, sleep?: (ms: number) => Promise<void> }} [opts]
 */
export async function github(
  path,
  token,
  { tries = 3, backoffMs = 5000, timeoutMs = FETCH_TIMEOUT_MS, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {},
) {
  for (let attempt = 1; ; attempt++) {
    const last = attempt >= tries;
    const after = attempt > 1 ? ` (after ${attempt} tries)` : '';
    /** @type {{ ok: true, value: any } | { ok: false, status: number, body: string }} */
    let got;
    try {
      const res = await fetchImpl(`https://api.github.com${path}`, {
        headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      // The body is read inside the try, under the same signal: a stall there is a failed try too.
      got = res.ok ? { ok: true, value: await res.json() } : { ok: false, status: res.status, body: await res.text() };
    } catch (err) {
      if (last) throw new Error(`GET ${path}: ${err instanceof Error ? err.message : String(err)}${after}`, { cause: err });
      await sleep(backoffMs * attempt);
      continue;
    }
    if (got.ok) return got.value;
    if (last || !RETRY_STATUSES.includes(got.status)) throw new Error(`GET ${path}: HTTP ${got.status} ${got.body}${after}`);
    await sleep(backoffMs * attempt);
  }
}

/**
 * Pages of a list, newest page first as the caller's sort puts them. Stops at a short page, at maxPages, or when `stop(batch)` says the
 * page already reached the edge of the window (so a long history is never read past it).
 * @param {(path: string) => Promise<any>} getJson injected fetcher
 */
export async function collectPages(getJson, path, pick, { maxPages = 10, stop } = {}) {
  const all = [];
  for (let page = 1; page <= maxPages; page++) {
    const batch = pick(await getJson(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`));
    all.push(...batch);
    if (batch.length < 100 || (stop && stop(batch))) break;
  }
  return all;
}

const pages = (path, token, pick, opts) => collectPages((p) => github(p, token), path, pick, opts);

/** GitHub answers at most this many results for a filtered list (`status`, `created` are filters), however many pages are asked for. */
export const FILTERED_QUERY_CAP = 1000;

const DAY_MS = 24 * HOUR_MS;

/**
 * The UTC dates from the day of `sinceMs` to the day of `untilMs`, inclusive. A copy of tools/src/ci/main-red-share.ts's `utcDays` (that
 * file is TypeScript run through tsx; this one is plain Node), kept to the same contract.
 * @returns {string[]}
 */
export function utcDays(sinceMs, untilMs) {
  const days = [];
  for (let t = Date.parse(new Date(sinceMs).toISOString().slice(0, 10)); t <= untilMs; t += DAY_MS) days.push(new Date(t).toISOString().slice(0, 10));
  return days;
}

const isoSeconds = (ms) => `${new Date(ms).toISOString().slice(0, 19)}Z`;

/**
 * The completed ci.yml runs created from `sinceMs` to `untilMs`, ONE QUERY PER UTC DAY, a page of 100 at a time: a filtered list returns at
 * most FILTERED_QUERY_CAP results and more pages cannot reach past it, so a week in one query would silently read only its newest 1,000.
 * A day REACHES the cap when its first page reports a `total_count` over it, or when its last reachable page (the 10th of 100) comes
 * back full: GitHub may clamp `total_count` to 1,000 on a capped query, and a full 10th page cannot be told from a day of 1,001 or more.
 * Such a day stops the read and comes back as `overCap` (with page 1's `total_count`): the caller prints no figure.
 * @param {(path: string) => Promise<any>} getJson injected fetcher (the REST GET)
 * @param {string} repo
 * @returns {Promise<{ runs: any[], overCap: { day: string, total: number } | null }>}
 */
export async function fetchCiRuns(getJson, repo, sinceMs, untilMs) {
  const runs = [];
  const seen = new Set();
  for (const day of utcDays(sinceMs, untilMs)) {
    // The day's range, clipped to the window at both ends: a run created while the report runs is outside it and cannot shift a page.
    const from = Math.max(Date.parse(`${day}T00:00:00Z`), sinceMs);
    const to = Math.min(Date.parse(`${day}T23:59:59Z`), untilMs);
    const range = encodeURIComponent(`${isoSeconds(from)}..${isoSeconds(to)}`);
    const lastPage = FILTERED_QUERY_CAP / 100;
    let total = 0;
    for (let page = 1; page <= lastPage; page++) {
      const doc = await getJson(`/repos/${repo}/actions/workflows/ci.yml/runs?status=completed&created=${range}&per_page=100&page=${page}`);
      if (page === 1) total = doc?.total_count ?? 0;
      if (page === 1 && total > FILTERED_QUERY_CAP) return { runs: [], overCap: { day, total } };
      const batch = doc?.workflow_runs ?? [];
      if (page === lastPage && batch.length >= 100) return { runs: [], overCap: { day, total } };
      for (const r of batch) {
        if (r.id !== undefined) {
          if (seen.has(r.id)) continue;
          seen.add(r.id);
        }
        runs.push(r);
      }
      if (batch.length < 100) break;
    }
  }
  return { runs, overCap: null };
}

async function gather(repo, token, days, nowMs) {
  const sinceMs = nowMs - days * 24 * HOUR_MS;
  // Merged PRs: closed PRs into dev, newest update first, until one is older than the window.
  // Sorted by updated desc, and merged_at <= updated_at, so a page whose OLDEST PR was updated before the window holds nothing later in it.
  const closed = await pages(`/repos/${repo}/pulls?state=closed&base=dev&sort=updated&direction=desc`, token, (x) => x, {
    stop: (batch) => Date.parse(batch[batch.length - 1]?.updated_at ?? '') < sinceMs,
  });
  const merged = [];
  for (const p of closed) {
    if (!p.merged_at || Date.parse(p.merged_at) < sinceMs) continue;
    const checks = (await github(`/repos/${repo}/commits/${p.head.sha}/check-runs?per_page=100`, token)).check_runs ?? [];
    merged.push({ merged_at: p.merged_at, checks });
  }
  const { runs, overCap } = await fetchCiRuns((p) => github(p, token), repo, sinceMs, nowMs);
  const entries = [];
  for (const run of runs) {
    const wantsJobs = run.conclusion === 'failure' || run.conclusion === 'cancelled' || run.conclusion === 'timed_out';
    const jobs = wantsJobs ? ((await github(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`, token)).jobs ?? []) : [];
    entries.push({ run, jobs, supersededByNewerRun: isSuperseded(run, runs) });
  }
  const labelled = await pages(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent('factory:awaiting-ruling')}`, token, (x) => x);
  const prs = await pages(`/repos/${repo}/pulls?state=open`, token, (x) => x);
  const items = [
    ...labelled.map((i) => ({ number: i.number, title: i.title, labels: (i.labels ?? []).map((l) => l.name), is_pr: Boolean(i.pull_request) })),
    ...prs.map((p) => ({ number: p.number, title: p.title, labels: (p.labels ?? []).map((l) => l.name), is_pr: true })),
  ];
  return { merged, runs, overCap, entries, items };
}

async function main(argv) {
  const arg = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const days = Number(arg('days') ?? '7');
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error('--days must be a whole number from 1 to 90');
  const mainRedLine = arg('main-red-line')?.trim() || null;
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    console.log('factory-weekly-report: no GITHUB_TOKEN/GITHUB_REPOSITORY, so nothing was read.');
    return;
  }
  const nowMs = Date.now();
  const { merged, runs, overCap, entries, items } = await gather(repo, token, days, nowMs);
  process.stdout.write(
    renderReport({
      days,
      greenToMerge: greenToMerge(merged),
      ciHours: overCap ? null : ciHoursPerMergedPr(runs, merged.length),
      leadItems: openLeadItems(items),
      mainRedLine,
      stuck: overCap ? null : stuckRuns(entries, nowMs),
      ciRunsOverCap: overCap,
    }),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`factory-weekly-report: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
