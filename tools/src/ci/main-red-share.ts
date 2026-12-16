// GH-1409 part 2: the share of RED `ci` runs on main over the last N days, for the weekly ledger line.
//
//   npx tsx tools/src/ci/main-red-share.ts [--days=7] [--repo=owner/name] [--now=2026-11-15T12:00:00Z]
//
// Reads the workflow's runs through `gh api` (REST; GraphQL is not used), one query per UTC day (a filtered query is capped at 1,000 results), counts the runs that FINISHED on main, and prints one line:
//
//   CI red share on main, 7 days to 2026-11-15: 2 of 31 finished `ci` runs red (6.5%; target under 3%, over).
//
// What counts. A run is RED when its conclusion is `failure` or `timed_out`, GREEN when it is `success`. A `cancelled` or `skipped` run is
// neither (a superseded push is not a verdict), and a run still in progress has no conclusion yet. The share is red / (red + green).
// The window is the runs CREATED in the last N days. Pushes to main only (`event=push`): a pull request's red run is not main's.
//
// This is a REPORT. It writes nothing, gates nothing, and the rule that a red main blocks merges is not here (that is the lead's call,
// GH-1378). Exit codes: 0 the line was printed; 2 usage, or `gh` failed after its retries (ghWithRetry; the reason is on stderr).
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export interface WorkflowRun {
  /** The run's id: a run seen twice (a new run shifting a page's offsets) is counted once. */
  readonly id?: number;
  readonly status: string | null;
  readonly conclusion: string | null;
  /** ISO 8601. */
  readonly created_at: string;
  readonly head_branch?: string | null;
  readonly event?: string | null;
}

export interface RedShare {
  readonly red: number;
  readonly green: number;
  /** Cancelled, skipped or unfinished runs in the window: seen, not counted. */
  readonly ignored: number;
  /** red / (red + green), or null when no run finished in the window. */
  readonly share: number | null;
}

/** The target the issue sets: under 3% of finished runs red. */
export const RED_SHARE_TARGET = 0.03;

const DAY_MS = 86_400_000;

/** Counts the runs of `branch` pushes created inside the `days` before `nowMs`. */
export function redShare(runs: readonly WorkflowRun[], nowMs: number, days: number, branch = 'main'): RedShare {
  let red = 0;
  let green = 0;
  let ignored = 0;
  for (const r of runs) {
    if (r.head_branch !== undefined && r.head_branch !== null && r.head_branch !== branch) continue;
    if (r.event !== undefined && r.event !== null && r.event !== 'push') continue;
    const at = Date.parse(r.created_at);
    if (!Number.isFinite(at) || at < nowMs - days * DAY_MS || at > nowMs) continue;
    if (r.status !== 'completed') ignored++;
    else if (r.conclusion === 'failure' || r.conclusion === 'timed_out') red++;
    else if (r.conclusion === 'success') green++;
    else ignored++;
  }
  const done = red + green;
  return { red, green, ignored, share: done === 0 ? null : red / done };
}

/** The ledger line. */
export function ledgerLine(r: RedShare, nowMs: number, days: number): string {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const head = `CI red share on main, ${days} days to ${day}:`;
  if (r.share === null) return `${head} no finished \`ci\` run in the window (${r.ignored} cancelled or unfinished).`;
  const pct = (r.share * 100).toFixed(1);
  const verdict = r.share < RED_SHARE_TARGET ? 'inside' : 'over';
  return `${head} ${r.red} of ${r.red + r.green} finished \`ci\` runs red (${pct}%; target under ${RED_SHARE_TARGET * 100}%, ${verdict}).`;
}

/** Each `gh` call's deadline: a stalled connection fails within the retries, never by waiting out the weekly report's 15-minute job. */
export const GH_CALL_TIMEOUT_MS = 60_000;

function ghOnce(args: readonly string[]): string {
  // A page of 100 full run objects is several MB; the `--jq` below trims it, and the buffer is sized for a page that is not trimmed.
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, timeout: GH_CALL_TIMEOUT_MS });
}

/** What `gh api` puts on stderr for a passing outage: a 5xx ("gh: Server Error (HTTP 502)") or a connection that dropped or stalled. */
const TRANSIENT_GH = /\(HTTP 5\d\d\)|error connecting to|connection reset|connection refused|i\/o timeout|TLS handshake timeout|context deadline exceeded|unexpected EOF/i;

/** True for a failure worth another try: a 5xx, a dropped connection, or a call past GH_CALL_TIMEOUT_MS. Never a 4xx, bad auth or a missing `gh`. */
export function isTransientGhFailure(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const { code, stderr } = e as { code?: unknown; stderr?: unknown };
  if (code === 'ETIMEDOUT') return true;
  return typeof stderr === 'string' && TRANSIENT_GH.test(stderr);
}

/** `sleep` with no event loop to wait on: `gh` runs synchronously here. */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export interface GhRetryOptions {
  readonly tries?: number;
  readonly backoffMs?: number;
  readonly exec?: (args: readonly string[]) => string;
  readonly sleep?: (ms: number) => void;
}

/**
 * `gh` with the weekly report's policy (GH-1409; its first run died on ONE 502): up to `tries` calls, waiting `backoffMs * attempt` after a
 * transient failure (isTransientGhFailure); any other failure throws at once, and the last transient one throws with its try count.
 * Worst case with the defaults: three 60 s deadlines and 5 s + 10 s of waits, about 3.3 min a call.
 */
export function ghWithRetry(args: readonly string[], { tries = 3, backoffMs = 5000, exec = ghOnce, sleep = sleepSync }: GhRetryOptions = {}): string {
  for (let attempt = 1; ; attempt++) {
    try {
      return exec(args);
    } catch (e) {
      if (!isTransientGhFailure(e)) throw e;
      if (attempt >= tries) throw new Error(`${e instanceof Error ? e.message : String(e)} (after ${attempt} tries)`, { cause: e });
      sleep(backoffMs * attempt);
    }
  }
}

/** GitHub answers at most this many results for a filtered query (`branch`, `event`, `created` are filters), however many pages are asked for. */
export const FILTERED_QUERY_CAP = 1000;

/** The UTC dates from the day of `sinceMs` to the day of `untilMs`, inclusive. */
export function utcDays(sinceMs: number, untilMs: number): string[] {
  const days: string[] = [];
  for (let t = Date.parse(new Date(sinceMs).toISOString().slice(0, 10)); t <= untilMs; t += DAY_MS) days.push(new Date(t).toISOString().slice(0, 10));
  return days;
}

/**
 * Every `ci.yml` push run on main created from the day of `sinceMs` to the day of `untilMs`. One query per UTC DAY, a page of 100 at a time:
 * a filtered query returns at most 1,000 results (`FILTERED_QUERY_CAP`) and more pages cannot reach past it, so a wide window in one query
 * would silently count only its newest runs. A day whose `total_count` is over the cap throws, so a share is never computed from part of a day.
 */
export function fetchRuns(repo: string, sinceMs: number, untilMs: number, run: (args: readonly string[]) => string = ghWithRetry): WorkflowRun[] {
  const out: WorkflowRun[] = [];
  const seen = new Set<number>();
  for (const day of utcDays(sinceMs, untilMs)) {
    // Each day's range ends at the earlier of the day's last second and `untilMs`, so a run created while the report is running is outside
    // it and cannot shift a page's offsets; the id set below is the second lock.
    const dayEnd = Date.parse(`${day}T23:59:59Z`);
    const range = `${day}T00:00:00Z..${new Date(Math.min(dayEnd, untilMs)).toISOString().slice(0, 19)}Z`;
    // A day under the cap fits in 10 pages of 100; the 11th is the guard against a source that never returns a short page.
    for (let page = 1; page <= FILTERED_QUERY_CAP / 100 + 1; page++) {
      const body = run([
        'api', '-X', 'GET', `repos/${repo}/actions/workflows/ci.yml/runs`,
        '-f', 'branch=main', '-f', 'event=push', '-f', `created=${range}`, '-f', 'per_page=100', '-f', `page=${page}`,
        '--jq', '{total_count, workflow_runs: [.workflow_runs[] | {id, status, conclusion, created_at, head_branch, event}]}',
      ]);
      const parsed = JSON.parse(body) as { total_count?: number; workflow_runs?: WorkflowRun[] };
      if (page === 1 && (parsed.total_count ?? 0) > FILTERED_QUERY_CAP) {
        throw new Error(`${day}: ${parsed.total_count} runs, over GitHub's ${FILTERED_QUERY_CAP}-result cap for a filtered query; the share cannot be computed from part of a day`);
      }
      const runs = parsed.workflow_runs ?? [];
      for (const r of runs) {
        if (r.id !== undefined) {
          if (seen.has(r.id)) continue;
          seen.add(r.id);
        }
        out.push(r);
      }
      if (runs.length < 100) break;
    }
  }
  return out;
}

function repoFromRemote(): string {
  const env = process.env.GITHUB_REPOSITORY;
  if (env) return env;
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  const m = /github\.com[:/]([^/]+\/[^/.]+)(?:\.git)?$/.exec(url);
  if (!m?.[1]) throw new Error(`cannot read owner/name from the origin URL "${url}"; pass --repo=owner/name`);
  return m[1];
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;

/** An ISO 8601 date or date-time to epoch ms, or null: the grammar must match AND the calendar date and clock must exist (no 2026-02-30, no hour 25). `Date.parse` alone also takes "Sun, 15 Nov 2026" and rolls impossible dates. */
export function parseIso(s: string): number | null {
  const m = ISO.exec(s);
  if (m === null) return null;
  const mo = Number(m[2]);
  // A day past the month's end (30 February) or a month 13 rolls into another month, so the month no longer reads back; `Date.parse` rejects an hour, minute or second out of range itself.
  if (new Date(Date.UTC(Number(m[1]), mo - 1, Number(m[3]))).getUTCMonth() !== mo - 1) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

export interface Options {
  readonly days: number;
  readonly now: string | undefined;
  readonly repo: string | undefined;
}

/** `--days=N`, `--now=ISO`, `--repo=owner/name`: each needs `=value`. Anything else (a bare `--now`, `--days 30`, an unknown flag) is refused, never defaulted. */
export function parseArgs(argv: readonly string[]): Options | string {
  const seen: Record<string, string> = {};
  for (const a of argv) {
    const m = /^--(days|now|repo)=(.+)$/.exec(a);
    if (m?.[1] === undefined || m[2] === undefined) return `unknown or incomplete option "${a}" (use --days=N, --now=ISO, --repo=owner/name)`;
    seen[m[1]] = m[2];
  }
  const days = Number(seen.days ?? '7');
  if (!Number.isInteger(days) || days < 1 || days > 90) return '--days must be a whole number from 1 to 90';
  if (seen.now !== undefined && parseIso(seen.now) === null) return '--now is not an ISO 8601 date-time (2026-11-15T12:00:00Z)';
  return { days, now: seen.now, repo: seen.repo };
}

function main(argv: readonly string[]): number {
  const opts = parseArgs(argv);
  if (typeof opts === 'string') {
    console.error(`[main-red-share] ${opts}`);
    return 2;
  }
  const { days } = opts;
  const nowMs = opts.now === undefined ? Date.now() : (parseIso(opts.now) as number);
  try {
    const repo = opts.repo ?? repoFromRemote();
    const runs = fetchRuns(repo, nowMs - days * DAY_MS, nowMs);
    console.log(ledgerLine(redShare(runs, nowMs, days), nowMs, days));
    return 0;
  } catch (e) {
    console.error(`[main-red-share] ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
