// The CI watchdog, stage 1 (comment only). Fixtures are literals; every expected value is written out by hand.
import { describe, expect, it } from 'vitest';
import { classifyRun, fetchAllCommentBodies, isSuperseded, markerOf, planComments, targetKey } from '../../factory/ci-watch.mjs';
import type { WatchEntry, WatchJob, WatchRun } from '../../factory/ci-watch.mjs';

const NOW = Date.parse('2026-11-24T12:00:00Z');

const stuckRun: WatchRun = {
  id: 101,
  head_branch: 'feat/x',
  status: 'in_progress',
  created_at: '2026-11-24T10:00:00Z',
  run_started_at: '2026-11-24T10:00:00Z',
  html_url: 'https://github.com/o/r/actions/runs/101',
  pull_requests: [{ number: 7 }],
};
// Newest finished step is 11:20, 40 minutes before NOW.
const stuckJobs: WatchJob[] = [
  {
    name: 'gates',
    status: 'in_progress',
    started_at: '2026-11-24T10:01:00Z',
    steps: [
      { name: 'Set up job', status: 'completed', completed_at: '2026-11-24T10:01:30Z' },
      { name: 'pnpm test', status: 'completed', completed_at: '2026-11-24T11:20:00Z' },
      { name: 'pnpm test:determinism', status: 'in_progress', completed_at: null },
    ],
  },
];
const cancelledRun: WatchRun = {
  id: 202,
  head_branch: 'feat/y',
  status: 'completed',
  conclusion: 'cancelled',
  created_at: '2026-11-24T09:00:00Z',
  html_url: 'https://github.com/o/r/actions/runs/202',
  pull_requests: [],
};
const cancelledJobs: WatchJob[] = [
  { name: 'gates', conclusion: 'success' },
  { name: 'determinism-macos', conclusion: 'cancelled' },
];

describe('classifyRun', () => {
  it('calls a run with no finished step for 40 minutes stuck, and names the step in progress', () => {
    const v = classifyRun(stuckRun, stuckJobs, NOW);
    expect(v.kind).toBe('stuck');
    expect(v.detail).toContain('"pnpm test:determinism" in job "gates"');
    expect(v.detail).toContain('40 minutes');
  });

  it('is healthy at exactly the limit and stuck one minute past it', () => {
    const at = (min: number) => Date.parse('2026-11-24T11:20:00Z') + min * 60_000;
    expect(classifyRun(stuckRun, stuckJobs, at(25)).kind).toBe('healthy');
    expect(classifyRun(stuckRun, stuckJobs, at(26)).kind).toBe('stuck');
    expect(classifyRun(stuckRun, stuckJobs, at(10), { noProgressMin: 5 }).kind).toBe('stuck');
  });

  it('measures from the job start, then the run start, when no step has finished', () => {
    const jobs: WatchJob[] = [{ name: 'gates', started_at: '2026-11-24T11:50:00Z', steps: [{ name: 'a', status: 'in_progress', completed_at: null }] }];
    expect(classifyRun(stuckRun, jobs, NOW).kind).toBe('healthy');
    expect(classifyRun(stuckRun, [], NOW).kind).toBe('stuck'); // run_started_at is two hours back
  });

  it('calls a queued run too long after 15 minutes and not before', () => {
    const q: WatchRun = { ...stuckRun, status: 'queued', created_at: '2026-11-24T11:45:00Z' };
    expect(classifyRun(q, [], NOW).kind).toBe('healthy');
    expect(classifyRun(q, [], NOW + 60_000).kind).toBe('queued-too-long');
  });

  it('calls a cancelled job with no failed job runner-cancelled and names it', () => {
    const v = classifyRun(cancelledRun, cancelledJobs, NOW);
    expect(v.kind).toBe('runner-cancelled');
    expect(v.detail).toContain('"determinism-macos"');
  });

  it('does not call a run red from a real job failure runner-cancelled', () => {
    const failed: WatchRun = { ...cancelledRun, conclusion: 'failure' };
    const jobs: WatchJob[] = [
      { name: 'gates-test (2)', conclusion: 'failure' },
      { name: 'gates', conclusion: 'failure' },
      { name: 'determinism-macos', conclusion: 'cancelled' },
    ];
    expect(classifyRun(failed, jobs, NOW).kind).toBe('healthy');
    expect(classifyRun(failed, [{ name: 'gates-playtest', conclusion: 'timed_out' }, { name: 'm', conclusion: 'cancelled' }], NOW).kind).toBe('healthy');
  });

  it('sees a lost runner in a visual scene shard through the visual aggregate it fails', () => {
    const failed: WatchRun = { ...cancelledRun, conclusion: 'failure' };
    const jobs: WatchJob[] = [
      { name: 'visual-scenes (1)', conclusion: 'success' },
      { name: 'visual-scenes (2)', conclusion: 'cancelled' },
      { name: 'visual', conclusion: 'failure' },
      { name: 'gates', conclusion: 'success' },
    ];
    expect(classifyRun(failed, jobs, NOW)).toEqual({ kind: 'runner-cancelled', detail: 'no job failed, but 1 was cancelled: "visual-scenes (2)"' });
  });

  it('sees a lost runner in a gates slice through the aggregate failure it causes (PR 1767)', () => {
    const failed: WatchRun = { ...cancelledRun, conclusion: 'failure' };
    const jobs: WatchJob[] = [
      { name: 'gates-static', conclusion: 'success' },
      { name: 'gates-test (3)', conclusion: 'cancelled' },
      { name: 'gates', conclusion: 'failure' },
    ];
    const v = classifyRun(failed, jobs, NOW);
    expect(v.kind).toBe('runner-cancelled');
    expect(v.detail).toBe('no job failed, but 1 was cancelled: "gates-test (3)"');
  });

  it('the aggregate list names exactly the jobs in ci.yml that only aggregate', async () => {
    const { readFileSync } = await import('node:fs');
    const { AGGREGATE_JOBS } = await import('../../factory/ci-watch.mjs');
    const yml = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const aggregates = [...yml.matchAll(/\n {2}([a-z][a-z0-9-]*):\n(?:(?! {2}[a-z]).*\n)*? {4}if: (?:always\(\)|\$\{\{ !cancelled\(\) \|\| [^\n]*\}\})\n(?:(?! {2}[a-z]).*\n)*? {8}run: node tools\/ci\/[a-z]+-aggregate\.mjs check/g)].map((m) => m[1]);
    expect(aggregates).toEqual(['gates', 'visual']);
    expect(AGGREGATE_JOBS).toEqual(aggregates);
  });

  it('ignores main and a superseded run whatever their state', () => {
    expect(classifyRun({ ...stuckRun, head_branch: 'main' }, stuckJobs, NOW).kind).toBe('ignored');
    expect(classifyRun(stuckRun, stuckJobs, NOW, { supersededByNewerRun: true }).kind).toBe('ignored');
  });

  it('calls a green run healthy', () => {
    expect(classifyRun({ ...cancelledRun, conclusion: 'success' }, cancelledJobs, NOW).kind).toBe('healthy');
  });
});

describe('planComments', () => {
  const entry = (run: WatchRun, jobs: WatchJob[], supersededByNewerRun = false): WatchEntry => ({ run, jobs, supersededByNewerRun });

  it('gives a stuck run exactly one comment, on its pull request, led by the marker', () => {
    const plan = planComments([entry(stuckRun, stuckJobs)], {}, NOW);
    expect(plan).toHaveLength(1);
    expect(plan[0]?.target).toEqual({ kind: 'pr', number: 7 });
    expect(plan[0]?.marker).toBe('<!-- factory-ci-watch:run=101:kind=stuck -->');
    expect(plan[0]?.body.startsWith('<!-- factory-ci-watch:run=101:kind=stuck -->')).toBe(true);
    expect(plan[0]?.body).toContain('https://github.com/o/r/actions/runs/101');
    expect(plan[0]?.body).toContain('only comments; it never cancels or re-runs (Q14)');
  });

  it('targets a run with no pull request at the summary, and never at an issue', () => {
    const plan = planComments([entry(cancelledRun, cancelledJobs)], {}, NOW);
    expect(plan).toHaveLength(1);
    expect(plan[0]?.target).toEqual({ kind: 'summary' });
    expect(plan[0]?.marker).toBe('<!-- factory-ci-watch:run=202:kind=runner-cancelled -->');
  });

  it('never targets an issue, whatever options it is handed', () => {
    const plan = planComments([entry(cancelledRun, cancelledJobs), entry(stuckRun, stuckJobs)], {}, NOW, { boardIssue: 55 } as never);
    expect(plan.map((c) => c.target.kind).filter((k) => k !== 'pr' && k !== 'summary')).toEqual([]);
    expect(plan.map((c) => c.target.kind)).toEqual(['summary', 'pr']);
  });

  it('gives a healthy run, a main run and a superseded run no comment', () => {
    const healthy = entry({ ...cancelledRun, conclusion: 'success' }, cancelledJobs);
    const main = entry({ ...stuckRun, head_branch: 'main' }, stuckJobs);
    const superseded = entry(stuckRun, stuckJobs, true);
    expect(planComments([healthy], {}, NOW)).toEqual([]);
    expect(planComments([main], {}, NOW)).toEqual([]);
    expect(planComments([superseded], {}, NOW)).toEqual([]);
  });

  it('files the same finding once: its marker already on the target gives no comment', () => {
    const existing = { 'pr:7': ['an older note', `${markerOf(101, 'stuck')}\nCI watchdog: ...`] };
    expect(planComments([entry(stuckRun, stuckJobs)], existing, NOW)).toEqual([]);
    // a marker on another target, or for another kind, does not suppress it
    expect(planComments([entry(stuckRun, stuckJobs)], { 'pr:8': [markerOf(101, 'stuck')] }, NOW)).toHaveLength(1);
    expect(planComments([entry(stuckRun, stuckJobs)], { 'pr:7': [markerOf(101, 'queued-too-long')] }, NOW)).toHaveLength(1);
  });

  it('keys targets', () => {
    expect(targetKey({ kind: 'pr', number: 7 })).toBe('pr:7');
    expect(targetKey({ kind: 'summary' })).toBe('summary');
  });
});

describe('fetchAllCommentBodies', () => {
  const comment = (i: number, body = `c${i}`) => ({ body });
  it('reads page 2, so a marker beyond the first 100 comments is found and not posted twice', async () => {
    const marker = markerOf(77, 'stuck');
    const pages: Record<number, { body: string }[]> = {
      1: Array.from({ length: 100 }, (_, i) => comment(i)),
      2: [comment(0, `${marker}\nCI watchdog: run 77`), comment(1)],
    };
    const asked: string[] = [];
    const bodies = await fetchAllCommentBodies(async (p) => { asked.push(p); return pages[Number(/&page=(\d+)/.exec(p)?.[1])] ?? []; }, 'o/r', 9);
    expect(asked).toEqual(['/repos/o/r/issues/9/comments?per_page=100&page=1', '/repos/o/r/issues/9/comments?per_page=100&page=2']);
    expect(bodies).toHaveLength(102);
    const run = { id: 77, head_branch: 'feat/x', status: 'in_progress', created_at: '2026-11-24T09:00:00Z', run_started_at: '2026-11-24T09:00:00Z', pull_requests: [{ number: 9 }] };
    const entries = [{ run, jobs: [] }];
    const now = Date.parse('2026-11-24T12:00:00Z');
    expect(planComments(entries, { 'pr:9': bodies }, now)).toEqual([]);
    expect(planComments(entries, { 'pr:9': bodies.slice(0, 100) }, now)).toHaveLength(1);
  });
  it('stops after a short page and returns an empty thread as []', async () => {
    let n = 0;
    expect(await fetchAllCommentBodies(async () => { n++; return []; }, 'o/r', 1)).toEqual([]);
    expect(n).toBe(1);
  });
});

describe('isSuperseded', () => {
  const r = (id: number, branch: string, at: string) => ({ id, head_branch: branch, status: 'completed', created_at: at });
  it('is true only for a newer run of the same branch', () => {
    const runs = [r(1, 'a', '2026-11-24T09:00:00Z'), r(2, 'a', '2026-11-24T10:00:00Z'), r(3, 'b', '2026-11-24T11:00:00Z')];
    expect([isSuperseded(runs[0], runs), isSuperseded(runs[1], runs), isSuperseded(runs[2], runs)]).toEqual([true, false, false]);
  });
});
