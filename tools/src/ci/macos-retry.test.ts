// GH-2193: tools/ci/macos-retry.mjs and its workflow. Every fixture is a literal, shaped from the API's answers for real runs:
// 48352537049 (9 Dec, dev push, the macOS leg not acquired three attempts in a row, green on the fourth: runner_id 0, no step,
// the annotation below) and 47885767288 (7 Dec, a dev push superseded by a newer one: the same empty job, but GitHub's
// concurrency annotation instead). The workflow is read as text off disk, so the text tested is the text CI runs.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BACKOFF_MS, CI_NAME, CI_PATH, MAX_RETRIES, REQUIRED_JOBS, TARGET_JOB, decide, newerRunExists, retryableStatus } from '../../ci/macos-retry.mjs';

const NOT_ACQUIRED_MSG = 'The job was not acquired by Runner of type hosted even after multiple attempts';
const CAPACITY_MSG = 'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.';
const SUPERSEDED_MSG = 'Canceling since a higher priority waiting request for ci-dev-push exists';

const RUN = {
  id: 48352537049,
  name: 'ci',
  path: '.github/workflows/ci.yml',
  event: 'push',
  head_branch: 'dev',
  run_attempt: 1,
  created_at: '2026-12-09T16:42:57Z',
  repository: 'ilan-pinto/roaring-lions',
  head_repository: 'ilan-pinto/roaring-lions',
};
const MAC_NOT_ACQUIRED = { id: 148476793152, name: 'determinism (macos-latest)', conclusion: 'cancelled', runner_id: 0, steps: [] };
const ELEVEN_STEPS = Array.from({ length: 11 }, (_, i) => ({ number: i + 1 }));
const WINDOWS_GREEN = { id: 148476793165, name: 'determinism (windows-latest)', conclusion: 'success', runner_id: 1000051505, steps: ELEVEN_STEPS };
const UBUNTU_GREEN = { id: 148476793314, name: 'determinism (ubuntu-latest)', conclusion: 'success', runner_id: 1000051504, steps: ELEVEN_STEPS };
const JOBS = [MAC_NOT_ACQUIRED, WINDOWS_GREEN, UBUNTU_GREEN];
const ANNOTATIONS = [NOT_ACQUIRED_MSG, CAPACITY_MSG];

const base = { run: RUN, jobs: JOBS, annotations: ANNOTATIONS, superseded: false };

describe('the constants', () => {
  it('read the ci workflow, retry one job, at most twice', () => {
    expect(CI_NAME).toBe('ci');
    expect(CI_PATH).toBe('.github/workflows/ci.yml');
    expect(TARGET_JOB).toBe('determinism (macos-latest)');
    expect(MAX_RETRIES).toBe(2);
  });
});

describe('decide', () => {
  it('re-runs the macOS leg GitHub never acquired (9 Dec, attempt 1), and names that job alone', () => {
    expect(decide(base)).toEqual({ action: 'rerun', jobId: 148476793152, reason: expect.stringContaining('never acquired') });
  });

  it('re-runs on a pull request run and on the dispatched dev nightly too', () => {
    expect(decide({ ...base, run: { ...RUN, event: 'pull_request', head_branch: 'claude/gh9999-x' } }).action).toBe('rerun');
    expect(decide({ ...base, run: { ...RUN, event: 'workflow_dispatch' } }).action).toBe('rerun');
  });

  it('retries attempts 1 and 2, never attempt 3 (the cap)', () => {
    expect(decide({ ...base, run: { ...RUN, run_attempt: 2 } }).action).toBe('rerun');
    expect(decide({ ...base, run: { ...RUN, run_attempt: 3 } })).toEqual({ action: 'skip', reason: expect.stringContaining('cap') });
    expect(decide({ ...base, run: { ...RUN, run_attempt: 4 } }).action).toBe('skip');
  });

  it('never a superseded run: by GitHub concurrency annotation (7 Dec), or by a newer run of the branch', () => {
    expect(decide({ ...base, annotations: [SUPERSEDED_MSG, CAPACITY_MSG] })).toEqual({ action: 'skip', reason: expect.stringContaining('superseded') });
    expect(decide({ ...base, annotations: [NOT_ACQUIRED_MSG, SUPERSEDED_MSG] }).action).toBe('skip');
    expect(decide({ ...base, superseded: true })).toEqual({ action: 'skip', reason: expect.stringContaining('superseded') });
  });

  it('never a job whose steps ran, or that had a runner', () => {
    const ran = { ...MAC_NOT_ACQUIRED, steps: ELEVEN_STEPS, runner_id: 1000055183 };
    expect(decide({ ...base, jobs: [ran, WINDOWS_GREEN, UBUNTU_GREEN] })).toEqual({ action: 'skip', reason: expect.stringContaining('ran steps') });
    expect(decide({ ...base, jobs: [{ ...MAC_NOT_ACQUIRED, steps: [{ number: 1 }] }] }).action).toBe('skip');
    expect(decide({ ...base, jobs: [{ ...MAC_NOT_ACQUIRED, runner_id: 1000055183 }] }).action).toBe('skip');
  });

  it('never a leg that failed or timed out, and nothing without the "not acquired" annotation', () => {
    expect(decide({ ...base, jobs: [{ ...MAC_NOT_ACQUIRED, conclusion: 'failure' }] }).action).toBe('skip');
    expect(decide({ ...base, jobs: [{ ...MAC_NOT_ACQUIRED, conclusion: 'timed_out' }] }).action).toBe('skip');
    expect(decide({ ...base, annotations: [CAPACITY_MSG] })).toEqual({ action: 'skip', reason: expect.stringContaining('not acquired') });
    expect(decide({ ...base, annotations: [] }).action).toBe('skip');
  });

  it('never any other job, even one cancelled with no runner and the same annotation', () => {
    const otherNotAcquired = { ...MAC_NOT_ACQUIRED, id: 1, name: 'determinism (windows-latest)' };
    const visual = { ...MAC_NOT_ACQUIRED, id: 2, name: 'visual' };
    expect(decide({ ...base, jobs: [otherNotAcquired, visual, UBUNTU_GREEN] })).toEqual({ action: 'skip', reason: expect.stringContaining('no determinism (macos-latest)') });
    // With the macOS leg among them, the id returned is the macOS leg's, never a neighbour's.
    expect(decide({ ...base, jobs: [otherNotAcquired, visual, MAC_NOT_ACQUIRED] })).toMatchObject({ action: 'rerun', jobId: 148476793152 });
  });

  // GH-2259: the run is red whatever the macOS leg does, so a retry spends a macOS runner (the short resource) for nothing.
  it('never when another job of the run ended failed or timed out, and the reason names it; a cancelled or skipped neighbour does not count', () => {
    const VISUAL_FAILED = { id: 148476793400, name: 'visual', conclusion: 'failure', runner_id: 1000051506, steps: ELEVEN_STEPS };
    const GATES_TIMED_OUT = { id: 148476793401, name: 'gates', conclusion: 'timed_out', runner_id: 1000051507, steps: ELEVEN_STEPS };
    expect(decide({ ...base, jobs: [MAC_NOT_ACQUIRED, WINDOWS_GREEN, VISUAL_FAILED] })).toEqual({
      action: 'skip',
      reason: 'another required job ended failed (visual): the run is red whatever determinism (macos-latest) does',
    });
    expect(decide({ ...base, jobs: [MAC_NOT_ACQUIRED, VISUAL_FAILED, GATES_TIMED_OUT, UBUNTU_GREEN] })).toEqual({
      action: 'skip',
      reason: 'another required job ended failed (gates, visual): the run is red whatever determinism (macos-latest) does',
    });
    // The other two determinism legs and memory are required too.
    for (const name of ['determinism (ubuntu-latest)', 'determinism (windows-latest)', 'memory']) {
      expect(decide({ ...base, jobs: [MAC_NOT_ACQUIRED, { ...VISUAL_FAILED, name }] }).action, name).toBe('skip');
    }
    const VISUAL_CANCELLED = { ...VISUAL_FAILED, conclusion: 'cancelled' };
    const VERSION_SKIPPED = { id: 148476793402, name: 'version', conclusion: 'skipped', runner_id: 0, steps: [] };
    expect(decide({ ...base, jobs: [MAC_NOT_ACQUIRED, VISUAL_CANCELLED, VERSION_SKIPPED, UBUNTU_GREEN] })).toMatchObject({ action: 'rerun', jobId: 148476793152 });
    // The cap is unchanged: it still decides first.
    expect(decide({ ...base, run: { ...RUN, run_attempt: 3 }, jobs: [MAC_NOT_ACQUIRED, VISUAL_FAILED] }).reason).toContain('cap');
  });

  // GH-2259, the steward's should-fix: only a REQUIRED job's failure makes the merge gate red. A red non-required job (visual-parity,
  // visual-backends) leaves the gate green on the six required jobs, which then waits forever on a macOS leg nobody retried.
  it('still retries when only non-required jobs failed (visual-parity, visual-backends): the merge gate needs the macOS leg', () => {
    const PARITY_FAILED = { id: 148476793410, name: 'visual-parity', conclusion: 'failure', runner_id: 1000051510, steps: ELEVEN_STEPS };
    const BACKENDS_TIMED_OUT = { id: 148476793411, name: 'visual-backends', conclusion: 'timed_out', runner_id: 1000051511, steps: ELEVEN_STEPS };
    expect(decide({ ...base, jobs: [MAC_NOT_ACQUIRED, WINDOWS_GREEN, UBUNTU_GREEN, PARITY_FAILED, BACKENDS_TIMED_OUT] })).toMatchObject({
      action: 'rerun',
      jobId: 148476793152,
    });
  });

  it('reads the required jobs from the gatekeeper (one list): the six, the macOS leg among them', () => {
    expect([...REQUIRED_JOBS].sort()).toEqual([
      'determinism (macos-latest)', 'determinism (ubuntu-latest)', 'determinism (windows-latest)', 'gates', 'memory', 'visual',
    ]);
  });

  it('never a main push (re-running a job re-runs its dependents, and `version` needs the determinism legs), another branch, or a fork', () => {
    expect(decide({ ...base, run: { ...RUN, head_branch: 'main' } }).action).toBe('skip');
    expect(decide({ ...base, run: { ...RUN, event: 'workflow_dispatch', head_branch: 'main' } }).action).toBe('skip');
    expect(decide({ ...base, run: { ...RUN, event: 'schedule' } }).action).toBe('skip');
    expect(decide({ ...base, run: { ...RUN, event: 'pull_request', head_repository: 'someone/roaring-lions' } })).toEqual({ action: 'skip', reason: 'a fork run' });
  });

  it('never another workflow', () => {
    expect(decide({ ...base, run: { ...RUN, name: 'visual-baseline', path: '.github/workflows/visual-baseline.yml' } }).action).toBe('skip');
    expect(decide({ ...base, run: { ...RUN, path: '.github/workflows/other.yml' } }).action).toBe('skip');
  });
});

describe('newerRunExists', () => {
  it('is true only for another run of the branch created after this one', () => {
    expect(newerRunExists(RUN, [{ id: RUN.id, created_at: RUN.created_at }])).toBe(false);
    expect(newerRunExists(RUN, [{ id: 48300000000, created_at: '2026-12-09T15:00:00Z' }, { id: RUN.id, created_at: RUN.created_at }])).toBe(false);
    expect(newerRunExists(RUN, [{ id: 48360000000, created_at: '2026-12-09T17:01:00Z' }, { id: RUN.id, created_at: RUN.created_at }])).toBe(true);
    expect(newerRunExists(RUN, [])).toBe(false);
  });
});

describe('API retries', () => {
  it('tries a 5xx, 403 or 409 again, twice, after 10 s then 30 s; never a 404 or 422', () => {
    expect(BACKOFF_MS).toEqual([10_000, 30_000]);
    for (const st of [500, 502, 503, 403, 409]) expect(retryableStatus(st)).toBe(true);
    for (const st of [400, 401, 404, 422]) expect(retryableStatus(st)).toBe(false);
  });
});

describe('the workflow', () => {
  const text = readFileSync(new URL('../../../.github/workflows/ci-macos-retry.yml', import.meta.url), 'utf8');
  const block = (key: string) => {
    const lines = text.split('\n');
    const at = lines.findIndex((l) => l === `${key}:`);
    const out: string[] = [];
    for (const l of lines.slice(at + 1)) {
      if (/^\S/.test(l)) break;
      if (l.trim() && !l.trim().startsWith('#')) out.push(l.trim());
    }
    return out;
  };

  it('listens to completed ci runs only', () => {
    expect(block('on')).toEqual(['workflow_run:', 'workflows: [ci]', 'types: [completed]']);
  });

  it('holds actions: write and nothing broader: checks and contents read, every other scope none', () => {
    expect(block('permissions')).toEqual(['contents: read', 'actions: write', 'checks: read']);
    expect(text.match(/permissions:/g)).toHaveLength(1); // no job widens it
    expect(text).not.toMatch(/write-all|secrets\./);
  });

  it('runs the tested script for the triggering run, with no install', () => {
    expect(text).toContain('node tools/ci/macos-retry.mjs --run="$RUN_ID"');
    expect(text).toContain('RUN_ID: ${{ github.event.workflow_run.id }}');
    expect(text).not.toMatch(/^\s*(- )?run:.*\b(pnpm|npm|npx)\b/m);
    expect(text).not.toMatch(/pnpm\/action-setup/);
  });
});
