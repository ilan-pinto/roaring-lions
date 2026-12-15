// The weekly CI report. Literal fixtures; every expected value is written out by hand, never computed by the module under test.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FETCH_TIMEOUT_MS, FILTERED_QUERY_CAP, ciHoursPerMergedPr, collectPages, fetchCiRuns, github, greenToMerge, openLeadItems, p90, renderReport, stuckRuns, utcDays } from '../../factory/weekly-report.mjs';
import type { ReportMetrics } from '../../factory/weekly-report.mjs';

const NOW = Date.parse('2026-11-24T12:00:00Z');

describe('p90 (nearest rank: the value at rank ceil(0.9 n) of the sorted list)', () => {
  it('takes the 9th of 10 and ignores input order', () => {
    expect(p90([10, 1, 5, 3, 2, 4, 9, 8, 7, 6])).toBe(9);
  });
  it('takes the 10th of 11, and the 1st of 1', () => {
    expect(p90([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 100])).toBe(10);
    expect(p90([42])).toBe(42);
  });
  it('takes the 2nd of 2 (rank ceil(1.8) = 2) and the 5th of 5', () => {
    expect(p90([7, 3])).toBe(7);
    expect(p90([1, 2, 3, 4, 50])).toBe(50);
  });
  it('is null for an empty list, not 0', () => {
    expect(p90([])).toBeNull();
  });
});

describe('greenToMerge', () => {
  it('measures from the NEWEST check completion to the merge, over several PRs', () => {
    const prs = [
      { merged_at: '2026-11-24T10:10:00Z', checks: [{ completed_at: '2026-11-24T10:00:00Z' }, { completed_at: '2026-11-24T09:00:00Z' }] }, // 10
      { merged_at: '2026-11-24T11:00:00Z', checks: [{ completed_at: '2026-11-24T10:00:00Z' }] }, // 60
    ];
    expect(greenToMerge(prs)).toEqual({ p90Min: 60, n: 2 });
  });
  it('leaves out a PR with no check runs instead of counting it as 0', () => {
    const prs = [
      { merged_at: '2026-11-24T10:30:00Z', checks: [{ completed_at: '2026-11-24T10:00:00Z' }] }, // 30
      { merged_at: '2026-11-24T10:30:00Z', checks: [] },
    ];
    expect(greenToMerge(prs)).toEqual({ p90Min: 30, n: 1 });
  });
  it('is null with no PR to measure', () => {
    expect(greenToMerge([])).toBeNull();
    expect(greenToMerge([{ merged_at: '2026-11-24T10:30:00Z', checks: [] }])).toBeNull();
  });
});

describe('ciHoursPerMergedPr', () => {
  const runs = [
    { status: 'completed', run_started_at: '2026-11-24T08:00:00Z', updated_at: '2026-11-24T09:00:00Z' }, // 1 h
    { status: 'completed', run_started_at: '2026-11-24T08:00:00Z', updated_at: '2026-11-24T09:30:00Z' }, // 1.5 h
    { status: 'in_progress', run_started_at: '2026-11-24T08:00:00Z', updated_at: '2026-11-24T11:00:00Z' }, // not counted
  ];
  it('sums completed durations and divides by the merged PRs', () => {
    expect(ciHoursPerMergedPr(runs, 5)).toEqual({ hours: 2.5, perPr: 0.5, merged: 5 });
  });
  it('is null with no merged PR', () => {
    expect(ciHoursPerMergedPr(runs, 0)).toBeNull();
  });
});

describe('openLeadItems', () => {
  it('takes the labelled issue and PR and the HOLD FOR LEAD PR, once each', () => {
    const items = [
      { number: 1, title: 'a ruling', labels: ['factory:awaiting-ruling'], is_pr: false },
      { number: 2, title: 'HOLD FOR LEAD: promote', labels: [], is_pr: true },
      { number: 2, title: 'HOLD FOR LEAD: promote', labels: ['factory:awaiting-ruling'], is_pr: true },
      { number: 3, title: 'plain', labels: ['area:ui'], is_pr: true },
      { number: 4, title: 'HOLD FOR LEAD in an issue', labels: [], is_pr: false },
    ];
    expect(openLeadItems(items)).toEqual([
      { number: 1, title: 'a ruling', is_pr: false },
      { number: 2, title: 'HOLD FOR LEAD: promote', is_pr: true },
    ]);
  });
  it('is an empty list, a real zero, when nothing waits', () => {
    expect(openLeadItems([])).toEqual([]);
  });
});

describe('stuckRuns', () => {
  const done = (id: number, conclusion: string) => ({ id, status: 'completed', conclusion, head_branch: 'feat/x', created_at: '2026-11-24T09:00:00Z', updated_at: '2026-11-24T10:00:00Z' });
  it('counts a timed-out run and a runner-cancelled run, not a plain red or a green one', () => {
    const entries = [
      { run: done(1, 'failure'), jobs: [{ conclusion: 'timed_out' }] },
      { run: done(2, 'cancelled'), jobs: [{ conclusion: 'success' }, { conclusion: 'cancelled' }], supersededByNewerRun: false },
      { run: done(3, 'failure'), jobs: [{ conclusion: 'failure' }, { conclusion: 'cancelled' }] },
      { run: done(4, 'success'), jobs: [] },
    ];
    expect(stuckRuns(entries, NOW)).toEqual({ count: 2, timedOut: 1, runnerCancelled: 1, ids: [1, 2] });
  });
  it('does not count a cancelled run that a newer run of its branch superseded (a concurrency cancel)', () => {
    const entries = [
      { run: done(2, 'cancelled'), jobs: [{ conclusion: 'cancelled' }], supersededByNewerRun: true },
      { run: done(5, 'cancelled'), jobs: [{ conclusion: 'cancelled' }], supersededByNewerRun: false },
    ];
    expect(stuckRuns(entries, NOW)).toEqual({ count: 1, timedOut: 0, runnerCancelled: 1, ids: [5] });
  });
  it('is a real zero with runs but none stuck, and null with no run at all', () => {
    expect(stuckRuns([{ run: done(4, 'success'), jobs: [] }], NOW)).toEqual({ count: 0, timedOut: 0, runnerCancelled: 0, ids: [] });
    expect(stuckRuns([], NOW)).toBeNull();
  });
});

describe('renderReport', () => {
  const full: ReportMetrics = {
    days: 7,
    greenToMerge: { p90Min: 42.46, n: 9 },
    ciHours: { hours: 12, perPr: 1.333, merged: 9 },
    leadItems: [{ number: 5, title: 't', is_pr: true }],
    mainRedLine: 'CI red share on main, 7 days to 2026-11-24: 2 of 31 finished `ci` runs red (6.5%; target under 3%, over).',
    stuck: { count: 2, timedOut: 1, runnerCancelled: 1, ids: [1, 2] },
  };
  it('has one line per metric, numbered 1 to 5, with its value', () => {
    const lines = renderReport(full).split('\n').filter((l) => /^\d\. /.test(l));
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain('42.5 minutes over 9 PRs');
    expect(lines[0]).toContain('nearest-rank');
    expect(lines[1]).toContain('1.3 hours (12 hours over 9 PRs)');
    expect(lines[2]).toContain('1 (PR 5)');
    expect(lines[3]).toContain('2 of 31 finished');
    expect(lines[4]).toContain('2 (1 timed out, 1 runner-cancelled; runs 1, 2)');
  });
  it('says "no data" for each undefined metric, never 0', () => {
    const empty = renderReport({ days: 7, greenToMerge: null, ciHours: null, leadItems: [], mainRedLine: null, stuck: null });
    const lines = empty.split('\n').filter((l) => /^\d\. /.test(l));
    expect(lines).toHaveLength(5);
    for (const i of [0, 1, 3, 4]) expect(lines[i]).toMatch(/no data\.$/);
    expect(lines[2]).toContain(': 0.'); // a count of lead items is a real zero
    expect(empty).not.toMatch(/: 0 (minutes|hours)/);
  });
});

describe('CI hours: one query per UTC day, and a day over the 1,000-run cap prints no figure (GH-2447)', () => {
  // The window: 2026-11-22T06:00Z to 2026-11-24T12:00Z, three UTC days.
  const SINCE = Date.parse('2026-11-22T06:00:00Z');
  const UNTIL = Date.parse('2026-11-24T12:00:00Z');
  /** A completed run of `hours` that started at 08:00 on `day`. */
  const r = (id: number, day: string, hours: number) => ({
    id, status: 'completed', conclusion: 'success', head_branch: 'dev', created_at: `${day}T08:00:00Z`,
    run_started_at: `${day}T08:00:00Z`, updated_at: new Date(Date.parse(`${day}T08:00:00Z`) + hours * 3_600_000).toISOString(),
  });
  /** A literal page per (day, page): the injected getJson answers from it by the request's created range and page number. */
  const serve = (pages: Record<string, { total_count: number; workflow_runs: unknown[] }>, seen: string[]) => async (path: string) => {
    seen.push(path);
    const created = decodeURIComponent(/[?&]created=([^&]+)/.exec(path)?.[1] ?? '');
    const page = /[?&]page=(\d+)/.exec(path)?.[1];
    const doc = pages[`${created.slice(0, 10)}#${page}`];
    if (!doc) throw new Error(`no literal page for ${created} page ${page}`);
    return doc;
  };
  const line2 = (text: string): string => text.split('\n').filter((l) => /^\d\. /.test(l))[1] ?? '';
  const line5 = (text: string): string => text.split('\n').filter((l) => /^\d\. /.test(l))[4] ?? '';
  const base: ReportMetrics = { days: 3, greenToMerge: null, ciHours: null, leadItems: [], mainRedLine: null, stuck: null };

  it('asks for completed ci.yml runs one UTC day at a time, each range clipped to the window', async () => {
    const seen: string[] = [];
    const empty = { total_count: 0, workflow_runs: [] };
    await fetchCiRuns(serve({ '2026-11-22#1': empty, '2026-11-23#1': empty, '2026-11-24#1': empty }, seen), 'o/r', SINCE, UNTIL);
    expect(seen.map((p) => decodeURIComponent(p))).toEqual([
      '/repos/o/r/actions/workflows/ci.yml/runs?status=completed&created=2026-11-22T06:00:00Z..2026-11-22T23:59:59Z&per_page=100&page=1',
      '/repos/o/r/actions/workflows/ci.yml/runs?status=completed&created=2026-11-23T00:00:00Z..2026-11-23T23:59:59Z&per_page=100&page=1',
      '/repos/o/r/actions/workflows/ci.yml/runs?status=completed&created=2026-11-24T00:00:00Z..2026-11-24T12:00:00Z&per_page=100&page=1',
    ]);
    expect(utcDays(SINCE, UNTIL)).toEqual(['2026-11-22', '2026-11-23', '2026-11-24']);
  });

  it('days under the cap sum as before: 1 + 100 x 0.01 + 2 + 0.5 = 4.5 hours over 9 PRs, a run on two pages read once', async () => {
    const hundred = Array.from({ length: 100 }, (_, i) => r(1000 + i, '2026-11-23', 0.01));
    const got = await fetchCiRuns(serve({
      '2026-11-22#1': { total_count: 1, workflow_runs: [r(1, '2026-11-22', 1)] },
      // A full first page, then a second page that repeats one run of the first (a new run shifted the offsets).
      '2026-11-23#1': { total_count: 101, workflow_runs: hundred },
      '2026-11-23#2': { total_count: 101, workflow_runs: [r(1099, '2026-11-23', 0.01), r(2, '2026-11-23', 2)] },
      '2026-11-24#1': { total_count: 1, workflow_runs: [r(3, '2026-11-24', 0.5)] },
    }, []), 'o/r', SINCE, UNTIL);
    expect(got.overCap).toBeNull();
    expect(got.runs).toHaveLength(103);
    // 1 + 100 * 0.01 + 2 + 0.5 = 4.5 hours over 9 PRs.
    const c = ciHoursPerMergedPr(got.runs, 9);
    expect(c?.merged).toBe(9);
    expect(c?.hours).toBeCloseTo(4.5, 9);
    expect(c?.perPr).toBeCloseTo(0.5, 9);
    expect(line2(renderReport({ ...base, ciHours: c, ciRunsOverCap: got.overCap }))).toMatch(/: 0\.5 hours \(4\.5 hours over 9 PRs\)\.$/);
  });

  it('a day with total_count 1500 stops the read and yields the no-data line naming the cap, for metric 2 and metric 5', async () => {
    const seen: string[] = [];
    const got = await fetchCiRuns(serve({
      '2026-11-22#1': { total_count: 1, workflow_runs: [r(1, '2026-11-22', 1)] },
      '2026-11-23#1': { total_count: 1500, workflow_runs: Array.from({ length: 100 }, (_, i) => r(100 + i, '2026-11-23', 1)) },
    }, seen), 'o/r', SINCE, UNTIL);
    expect(got).toStrictEqual({ runs: [], overCap: { day: '2026-11-23', total: 1500 } });
    expect(seen).toHaveLength(2); // the capped day's first page is the last request
    expect(FILTERED_QUERY_CAP).toBe(1000);
    const text = renderReport({ ...base, ciRunsOverCap: got.overCap });
    const want = "no data (2026-11-23 reached GitHub's 1,000-result cap for a filtered list (total_count 1500), so the count would be short).";
    expect(line2(text).endsWith(`: ${want}`)).toBe(true);
    expect(line5(text).endsWith(`: ${want}`)).toBe(true);
    // Even handed a figure, a capped report prints none.
    const handed = renderReport({ ...base, ciHours: { hours: 9, perPr: 1, merged: 9 }, stuck: { count: 1, timedOut: 1, runnerCancelled: 0, ids: [7] }, ciRunsOverCap: got.overCap });
    expect(line2(handed).endsWith(`: ${want}`)).toBe(true);
    expect(line5(handed).endsWith(`: ${want}`)).toBe(true);
  });

  /** A day of `n` runs served 100 to a page, each page reporting `total` (GitHub may clamp it to 1,000). */
  const dayOf = (n: number, total: number): Record<string, { total_count: number; workflow_runs: unknown[] }> => {
    const pages: Record<string, { total_count: number; workflow_runs: unknown[] }> = {
      '2026-11-22#1': { total_count: 0, workflow_runs: [] },
      '2026-11-24#1': { total_count: 0, workflow_runs: [] },
    };
    for (let p = 1; p <= Math.max(1, Math.ceil(n / 100)); p++) {
      const rows = Math.min(100, n - (p - 1) * 100);
      pages[`2026-11-23#${p}`] = { total_count: total, workflow_runs: Array.from({ length: rows }, (_, i) => r(p * 1000 + i, '2026-11-23', 0.001)) };
    }
    return pages;
  };

  it('a day whose total_count is clamped to 1,000 but whose 10th page is full counts as over the cap: GitHub cannot show the 1,001st', async () => {
    const seen: string[] = [];
    const got = await fetchCiRuns(serve(dayOf(1000, 1000), seen), 'o/r', SINCE, UNTIL);
    expect(got).toStrictEqual({ runs: [], overCap: { day: '2026-11-23', total: 1000 } });
    // 1 page for the first day, 10 for the capped day; no 11th page and no third day.
    expect(seen).toHaveLength(11);
    expect(line2(renderReport({ ...base, ciRunsOverCap: got.overCap }))).toBe(
      "2. CI hours per merged PR (completed ci.yml runs created in the last 3 days, run_started_at to updated_at, divided by PRs merged into dev): " +
        "no data (2026-11-23 reached GitHub's 1,000-result cap for a filtered list (total_count 1000), so the count would be short).",
    );
  });

  it('999 runs on a day, the 10th page short, is read in full', async () => {
    const got = await fetchCiRuns(serve(dayOf(999, 999), []), 'o/r', SINCE, UNTIL);
    expect(got.overCap).toBeNull();
    expect(got.runs).toHaveLength(999);
  });
});

describe('collectPages stops at the window edge', () => {
  const page = (n: number, updated: string) => Array.from({ length: 100 }, (_, i) => ({ number: n * 1000 + i, updated_at: updated }));
  it('reads no page past one whose oldest PR is already older than the window', async () => {
    const seen: string[] = [];
    const docs: Record<number, unknown[]> = { 1: page(1, '2026-11-23T00:00:00Z'), 2: page(2, '2026-11-01T00:00:00Z'), 3: page(3, '2026-10-01T00:00:00Z') };
    const since = Date.parse('2026-11-17T12:00:00Z');
    const got = await collectPages(async (p: string) => { seen.push(p); return docs[Number(/&page=(\d+)/.exec(p)?.[1])]; }, '/x?state=closed', (d) => d as { updated_at: string }[], {
      stop: (b) => Date.parse(b[b.length - 1].updated_at) < since,
    });
    expect(seen).toHaveLength(2);
    expect(got).toHaveLength(200);
  });
  it('reads every page up to maxPages without a stop', async () => {
    let n = 0;
    await collectPages(async () => { n++; return page(1, '2026-11-23T00:00:00Z'); }, '/x', (d) => d as unknown[], { maxPages: 3 });
    expect(n).toBe(3);
  });
});

describe('github() rides out a passing GitHub outage (GH-1409: the 3 Dec run died on one 502)', () => {
  /** A fetch that answers each call from `plan` in turn: a status, or 'drop' for a connection that throws. Records calls and sleeps. */
  function fake(plan: (number | 'drop')[]) {
    const calls: string[] = [];
    const sleeps: number[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      const step = plan[calls.length - 1];
      if (step === 'drop') throw new TypeError('fetch failed');
      return { ok: step >= 200 && step < 300, status: step, text: async () => '{"message":"Server Error"}', json: async () => ({ answered: calls.length }) };
    }) as unknown as typeof fetch;
    return { calls, sleeps, opts: { fetchImpl, sleep: async (ms: number) => void sleeps.push(ms) } };
  }

  it('a 502 then a 200: the second answer, after one 5 s wait', async () => {
    const f = fake([502, 200]);
    await expect(github('/repos/o/r/actions/runs/1/jobs', 't', f.opts)).resolves.toEqual({ answered: 2 });
    expect(f.calls).toEqual(['https://api.github.com/repos/o/r/actions/runs/1/jobs', 'https://api.github.com/repos/o/r/actions/runs/1/jobs']);
    expect(f.sleeps).toEqual([5000]);
  });

  it('a dropped connection, a 503, then a 200: the third answer, after 5 s and 10 s', async () => {
    const f = fake(['drop', 503, 200]);
    await expect(github('/x', 't', f.opts)).resolves.toEqual({ answered: 3 });
    expect(f.sleeps).toEqual([5000, 10000]);
  });

  it('three 502s: throws after the third, naming the status and the tries', async () => {
    const f = fake([502, 502, 502, 200]);
    await expect(github('/x', 't', f.opts)).rejects.toThrow('GET /x: HTTP 502 {"message":"Server Error"} (after 3 tries)');
    expect(f.calls.length).toBe(3);
    expect(f.sleeps).toEqual([5000, 10000]);
  });

  it('a 404 or a 403 is not an outage: it throws at once, with no wait', async () => {
    for (const status of [404, 403]) {
      const f = fake([status, 200]);
      await expect(github('/x', 't', f.opts)).rejects.toThrow(`GET /x: HTTP ${status} `);
      expect([f.calls.length, f.sleeps.length]).toEqual([1, 0]);
    }
  });

  it('every fetch carries an abort signal: a stalled connection is cut and retried, then the 200 answers', async () => {
    // A fetch that never answers unless its signal aborts; with no signal it would hold the job for its full 15 minutes.
    let n = 0;
    const sleeps: number[] = [];
    const fetchImpl = ((_url: string, init?: { signal?: AbortSignal }) => {
      n++;
      if (n >= 2) return Promise.resolve({ ok: true, status: 200, text: async () => '', json: async () => ({ answered: n }) });
      const signal = init?.signal;
      // Without a signal the stall would hold the job; answering a 400 (never retried) makes that red at once rather than a 5 s test timeout.
      if (!signal) return Promise.resolve({ ok: false, status: 400, text: async () => 'no abort signal: this connection would stall the job', json: async () => ({}) });
      return new Promise((_r, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)));
    }) as unknown as typeof fetch;
    await expect(github('/x', 't', { fetchImpl, sleep: async (ms: number) => void sleeps.push(ms), timeoutMs: 20 })).resolves.toEqual({ answered: 2 });
    expect(sleeps).toEqual([5000]);
  });

  it('a body that stalls after the headers is cut by the same signal and retried', async () => {
    let n = 0;
    const fetchImpl = ((_url: string, init?: { signal?: AbortSignal }) => {
      n++;
      const signal = init?.signal;
      const stalled = () =>
        signal ? new Promise((_r, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error))) : new Promise(() => {});
      return Promise.resolve({ ok: true, status: 200, text: async () => '', json: n === 1 ? stalled : async () => ({ answered: n }) });
    }) as unknown as typeof fetch;
    await expect(github('/x', 't', { fetchImpl, sleep: async () => {}, timeoutMs: 20 })).resolves.toEqual({ answered: 2 });
  });

  it('three stalls fail loudly within the retries, naming the tries', async () => {
    const fetchImpl = ((_url: string, init?: { signal?: AbortSignal }) => {
      const signal = init?.signal;
      if (!signal) return Promise.resolve({ ok: false, status: 400, text: async () => 'no abort signal: this connection would stall the job', json: async () => ({}) });
      return new Promise((_r, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)));
    }) as unknown as typeof fetch;
    await expect(github('/x', 't', { fetchImpl, sleep: async () => {}, timeoutMs: 20 })).rejects.toThrow(/^GET \/x: .*\(after 3 tries\)$/);
  });

  it('the default deadline is 60 s a try', () => {
    expect(FETCH_TIMEOUT_MS).toBe(60_000);
  });

  it('a 200 first time: one call, no wait', async () => {
    const f = fake([200]);
    await expect(github('/x', 't', f.opts)).resolves.toEqual({ answered: 1 });
    expect([f.calls.length, f.sleeps.length]).toEqual([1, 0]);
  });
});

describe('factory-weekly-report.yml: the token reaches only the steps that need it', () => {
  const yml = readFileSync(new URL('../../../.github/workflows/factory-weekly-report.yml', import.meta.url), 'utf8');
  const jobEnv = yml.slice(yml.indexOf('\n    runs-on:'), yml.indexOf('\n    steps:\n'));
  const steps = yml.slice(yml.indexOf('\n    steps:\n')).split(/\n {6}- /).slice(1);
  const step = (needle: string) => steps.find((x) => x.includes(needle)) ?? '';
  it('has no token at the job level, and none on the install step', () => {
    expect(jobEnv).not.toContain('env:');
    expect(jobEnv).not.toMatch(/TOKEN/);
    expect(step('pnpm install')).not.toBe('');
    expect(step('pnpm install')).not.toMatch(/TOKEN/);
  });
  it('gives the red share and the build their own token, and the upload none', () => {
    expect(step('main-red-share.ts')).toMatch(/GH_TOKEN: \$\{\{ github\.token \}\}/);
    expect(step('weekly-report.mjs')).toMatch(/GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
    expect(step('upload-artifact')).not.toMatch(/TOKEN/);
    expect(step('upload-artifact')).toContain('if: always()');
    expect(step('upload-artifact')).toContain('retention-days: 7');
    expect(yml).not.toContain('gh issue comment');
    expect(yml).not.toMatch(/issues: write/);
  });
});
