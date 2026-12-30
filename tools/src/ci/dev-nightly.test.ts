// tools/ci/dev-nightly.mjs and its two workflows: the dev nightly runs the full ci.yml suite on dev and posts one verdict
// line to GH-1378 (the lead, 27 Nov 2026). Every input is a literal; the workflows are read as text.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRANCH, CI_WORKFLOW, VERDICT_ISSUE, decide, failingJobs, minutesBetween, unchangedLine, verdictLine, waitingLine } from '../../ci/dev-nightly.mjs';

const SHA = '65c810fe6aaaabbbbccccddddeeeeffff0000111';
const URL_ = 'https://github.com/ilan-pinto/roaring-lions/actions/runs/1';
const run = (conclusion: string | null, jobs: { name: string; conclusion: string | null }[]) => ({
  sha: SHA,
  createdAt: '2026-11-28T05:41:10Z',
  updatedAt: '2026-11-28T06:38:40Z',
  conclusion,
  url: URL_,
  jobs,
});

describe('the constants', () => {
  it('post to GH-1378, dispatch ci.yml, on dev', () => {
    expect(VERDICT_ISSUE).toBe(1378);
    expect(CI_WORKFLOW).toBe('ci.yml');
    expect(BRANCH).toBe('dev');
  });
});

describe('minutesBetween and failingJobs', () => {
  it('rounds to whole minutes and never goes below zero', () => {
    expect(minutesBetween('2026-11-28T05:41:10Z', '2026-11-28T06:38:40Z')).toBe(58);
    expect(minutesBetween('2026-11-28T06:00:00Z', '2026-11-28T05:00:00Z')).toBe(0);
    expect(minutesBetween('garbage', '2026-11-28T05:00:00Z')).toBe(0);
  });
  it('counts failed, cancelled, timed-out and unfinished jobs; never success or skipped', () => {
    expect(
      failingJobs([
        { name: 'gates', conclusion: 'success' },
        { name: 'version', conclusion: 'skipped' },
        { name: 'visual', conclusion: 'failure' },
        { name: 'determinism (windows-latest)', conclusion: 'timed_out' },
        { name: 'memory', conclusion: 'cancelled' },
        { name: 'changes', conclusion: null },
      ])
    ).toEqual(['changes (unfinished)', 'determinism (windows-latest) (timed_out)', 'memory (cancelled)', 'visual (failure)']);
  });
});

describe('verdictLine', () => {
  it('PASS counts the jobs that ran, not the skipped ones, and keeps the session check\'s shape', () => {
    expect(verdictLine(run('success', [{ name: 'gates', conclusion: 'success' }, { name: 'visual', conclusion: 'success' }, { name: 'version', conclusion: 'skipped' }]))).toBe(
      `Daily dev check 65c810fe6 (2026-11-28 UTC): PASS, 2/2 jobs (58 min): ${URL_}`
    );
  });
  it('FAIL names each job that did not succeed', () => {
    expect(verdictLine(run('failure', [{ name: 'gates', conclusion: 'success' }, { name: 'visual-scenes (1)', conclusion: 'failure' }]))).toBe(
      `Daily dev check 65c810fe6 (2026-11-28 UTC): FAIL: visual-scenes (1) (failure); the others PASS: ${URL_}`
    );
  });
  it('a cancelled run is CANCELLED with no verdict, never a pass', () => {
    expect(verdictLine(run('cancelled', [{ name: 'gates', conclusion: 'cancelled' }]))).toMatch(/: CANCELLED: a newer dev push or a person cancelled this run; /);
  });
  it('a re-run names its attempt, so a second comment is not mistaken for a second night', () => {
    expect(verdictLine({ ...run('success', [{ name: 'gates', conclusion: 'success' }]), attempt: 2 })).toMatch(/^Daily dev check 65c810fe6 \(2026-11-28 UTC\), attempt 2: PASS/);
  });
  it('a run that says success while a job failed is still a FAIL', () => {
    expect(verdictLine(run('success', [{ name: 'gates', conclusion: 'failure' }]))).toMatch(/: FAIL: the run says success but gates \(failure\)/);
  });
  it('a failed run with no failing job listed names how the run ended', () => {
    expect(verdictLine(run('startup_failure', []))).toMatch(/: FAIL: the run ended startup_failure; /);
  });
});

describe('unchangedLine and waitingLine', () => {
  it('name the tip once, the day, and the run', () => {
    expect(unchangedLine(SHA, '2026-11-29', '2026-11-28', URL_)).toBe(`Daily dev check 65c810fe6 (2026-11-29 UTC): unchanged, last PASS 2026-11-28: ${URL_}`);
    expect(waitingLine(SHA, '2026-11-29', URL_)).toBe(
      `Daily dev check 65c810fe6 (2026-11-29 UTC): the tip's CI run is still running, so no nightly run was started over it: ${URL_}`
    );
  });
});

describe('decide (steward review of PR 1871: a dispatch must never cancel the tip\'s own run)', () => {
  const r = (status: string, conclusion: string | null, created_at: string, event = 'workflow_dispatch') => ({ status, conclusion, created_at, event });
  const TODAY = '2026-11-29';
  it('waits while any run of the tip is queued or in progress, even behind a newer completed one', () => {
    expect(decide([r('in_progress', null, '2026-11-29T05:00:00Z')], TODAY).action).toBe('wait');
    expect(decide([r('completed', 'success', '2026-11-29T05:30:00Z'), r('queued', null, '2026-11-29T05:00:00Z')], TODAY).action).toBe('wait');
  });
  it('reports a run that passed today and runs nothing; an earlier day\'s pass is "unchanged"', () => {
    expect(decide([r('completed', 'success', '2026-11-29T04:10:00Z')], TODAY).action).toBe('report');
    expect(decide([r('completed', 'success', '2026-11-27T20:00:00Z')], TODAY).action).toBe('unchanged');
  });
  it('dispatches when the newest run failed or was cancelled, even with an older pass on the same tip', () => {
    expect(decide([r('completed', 'failure', '2026-11-29T04:00:00Z'), r('completed', 'success', '2026-11-28T04:00:00Z')], TODAY).action).toBe('dispatch');
    expect(decide([r('completed', 'cancelled', '2026-11-29T04:00:00Z')], TODAY).action).toBe('dispatch');
  });
  it('dispatches when the tip has no run at all', () => {
    expect(decide([], TODAY)).toEqual({ action: 'dispatch' });
  });
  // GH-2546 cut 2: a dev push no longer runs visual-backends, visual-parity or visual-shots, so a green push run is not the full suite.
  it('dispatches over a push run that passed, today or earlier: only a dispatched run is the full suite', () => {
    expect(decide([r('completed', 'success', '2026-11-29T04:10:00Z', 'push')], TODAY)).toEqual({ action: 'dispatch' });
    expect(decide([r('completed', 'success', '2026-11-27T20:00:00Z', 'push')], TODAY)).toEqual({ action: 'dispatch' });
  });
  it('reads the newest DISPATCHED run past newer push runs, either way', () => {
    const passed = r('completed', 'success', '2026-11-28T06:00:00Z');
    expect(decide([r('completed', 'failure', '2026-11-29T04:00:00Z', 'push'), passed], TODAY)).toEqual({ action: 'unchanged', run: passed });
    expect(decide([r('completed', 'success', '2026-11-29T04:00:00Z', 'push'), r('completed', 'failure', '2026-11-28T06:00:00Z')], TODAY).action).toBe('dispatch');
  });
  it('still waits behind a push run in progress (a dispatch would cancel it)', () => {
    expect(decide([r('in_progress', null, '2026-11-29T05:00:00Z', 'push')], TODAY).action).toBe('wait');
  });
});

const wf = (name: string) => {
  const text = readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), 'utf8');
  return text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
};

describe('dev-nightly.yml', () => {
  const code = wf('dev-nightly.yml');
  it('runs nightly on a schedule, and by hand', () => {
    expect(code).toMatch(/^on:\n {2}schedule:\n {4}- cron: '41 5 \* \* \*'\n {2}workflow_dispatch: \{\}\n/m);
  });
  it('holds only what dispatching and one comment need, and no secret', () => {
    expect(code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1]).toBe('  contents: read\n  actions: write\n  issues: write\n');
    expect(code).not.toMatch(/secrets\./);
    expect(code).toContain('run: node tools/ci/dev-nightly.mjs dispatch');
    expect(code).not.toMatch(/\b(pnpm|npm|npx|yarn)\b/);
  });
});

describe('dev-nightly-verdict.yml', () => {
  const code = wf('dev-nightly-verdict.yml');
  it('wakes when a ci run completes, and acts only on a dispatched run on dev', () => {
    expect(code).toMatch(/^on:\n {2}workflow_run:\n {4}workflows: \[ci\]\n {4}types: \[completed\]\n/m);
    expect(code).toContain("if: github.event.workflow_run.event == 'workflow_dispatch' && github.event.workflow_run.head_branch == 'dev'");
  });
  it('reads, comments, and keeps the run id out of the run block', () => {
    expect(code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1]).toBe('  contents: read\n  actions: read\n  issues: write\n');
    expect(code).toContain('RUN_ID: ${{ github.event.workflow_run.id }}');
    expect(code).toContain('run: node tools/ci/dev-nightly.mjs verdict --run="$RUN_ID"');
    expect(code).not.toMatch(/secrets\./);
  });
});

describe('ci.yml', () => {
  it('can be dispatched (the nightly starts it), and keeps its push and PR triggers', () => {
    const code = wf('ci.yml');
    // GH-2546 round 2: the pull_request trigger lists its types (ready_for_review added), with comments between the keys.
    expect(code).toMatch(/^on:\n {2}push:\n {4}branches: \[main, dev\]\n/m);
    expect(code).toMatch(/^ {2}pull_request:\n {4}types: \[opened, synchronize, reopened, ready_for_review\]\n/m);
    expect(code).toMatch(/^ {2}workflow_dispatch: \{\}\n/m);
  });
  it('is named ci, the name the verdict workflow listens for', () => {
    expect(wf('ci.yml')).toMatch(/^name: ci$/m);
  });
});
