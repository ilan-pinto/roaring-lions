// GH-2168: the report-only jobs leave pull request runs. On 8 Dec dev's push run 48109602143 took 4h20m because every one of its jobs
// waited in the shared queue behind about 20 PR runs; visual-shots, both visual-backends arms and visual-parity are report-only (nothing
// they read can fail a PR), so a PR run no longer queues them. GH-2546 cut 2 (16 Dec) moved them off dev pushes as well (about 136 of a
// dev push's 330 job-minutes): the nightly's dispatch, a main push and a manual dispatch keep them.
//
// Two halves, both pinned here:
//  1. ci.yml: each job's job-level `if:` is read out and EVALUATED (GitHub's `==`/`!=`/`&&`/`||` as JavaScript's) over every event the
//     literals name. visual-parity keeps `!cancelled()`, so it must also name the event: after a skipped `needs`, `!cancelled()` alone
//     would still run it on a PR.
//  2. The merge side reads a SKIPPED check as green: the gatekeeper's `checksVerdict` (tools/factory/gatekeeper.mjs, the copy main runs is
//     the same file) is fed a green PR's runs with these three skipped and must say ok, and none of them is a `needs` of the required
//     aggregates `gates` and `visual`. If either ever stops holding, the skip blocks every PR, and this file is red first.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checksVerdict } from '../../factory/gatekeeper.mjs';

const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

/** The text of one top-level job of ci.yml. */
function job(id: string): string {
  const at = ci.indexOf(`\n  ${id}:\n`);
  expect(at, `${id} not in ci.yml`).toBeGreaterThan(0);
  const next = ci.slice(at + 1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  return ci.slice(at, next < 0 ? undefined : at + 1 + next);
}

/** The job-level `if:` expression (the text inside `${{ }}`, or the bare expression), or null. */
function condition(id: string): string | null {
  const m = /\n {4}if: (.+)\n/.exec(job(id));
  if (!m) return null;
  const whole = /^\$\{\{(.*)\}\}$/.exec(m[1].trim());
  return (whole ? whole[1] : m[1]).trim();
}

interface Ctx {
  event_name: string;
  ref: string;
}
/** Evaluate with `cancelled()` as the run's state; `always()` and `success()` true. */
function evaluate(expr: string, github: Ctx, cancelled: boolean): boolean {
  const js = expr.replace(/ == /g, ' === ').replace(/ != /g, ' !== ');
  return Boolean(new Function('github', 'cancelled', 'always', 'success', `return (${js});`)(github, () => cancelled, () => true, () => !cancelled));
}

const prRun: Ctx = { event_name: 'pull_request', ref: 'refs/pull/2168/merge' };
const OFF: Record<string, Ctx> = {
  'a pull request run': prRun,
  'a pull request into main (the promotion)': { event_name: 'pull_request', ref: 'refs/pull/2200/merge' },
  'a dev push (GH-2546 cut 2)': { event_name: 'push', ref: 'refs/heads/dev' },
};
const KEEP: Record<string, Ctx> = {
  "the nightly's dispatch": { event_name: 'workflow_dispatch', ref: 'refs/heads/dev' },
  'a main push': { event_name: 'push', ref: 'refs/heads/main' },
  'a manual dispatch on a PR branch': { event_name: 'workflow_dispatch', ref: 'refs/heads/claude/some-render-pr' },
};

const OFF_PRS = ['visual-shots', 'visual-backends', 'visual-parity'] as const;

describe.each(OFF_PRS)('ci.yml `%s` runs on the nightly, main and a dispatch only (GH-2168, GH-2546)', (id) => {
  const expr = condition(id);
  it('has a job-level condition', () => {
    expect(expr).not.toBeNull();
  });
  it.each(Object.keys(OFF))('is false on %s, cancelled or not', (name) => {
    if (!expr) throw new Error('no condition');
    expect(evaluate(expr, OFF[name], false)).toBe(false);
    expect(evaluate(expr, OFF[name], true)).toBe(false);
  });
  it.each(Object.keys(KEEP))('is true on %s', (name) => {
    if (!expr) throw new Error('no condition');
    expect(evaluate(expr, KEEP[name], false)).toBe(true);
  });
});

describe('the jobs keep their own shape', () => {
  it('visual-parity still steps aside on a cancel and still needs visual-backends', () => {
    const expr = condition('visual-parity');
    if (!expr) throw new Error('no condition');
    expect(expr).toContain('!cancelled()');
    expect(evaluate(expr, KEEP['a main push'], true)).toBe(false);
    expect(job('visual-parity')).toContain('\n    needs: visual-backends\n');
  });
  it('visual-backends keeps both arms (the skip is the whole job, never one arm)', () => {
    expect(job('visual-backends')).toMatch(/\n {8}arm: \[webgl2, webgpu\]\n/);
  });
});

describe('a skipped report-only job blocks no merge', () => {
  const GREEN_PR = [
    { name: 'gates', status: 'completed', conclusion: 'success' },
    { name: 'memory', status: 'completed', conclusion: 'success' },
    { name: 'visual', status: 'completed', conclusion: 'success' },
    { name: 'determinism (ubuntu-latest)', status: 'completed', conclusion: 'success' },
    { name: 'determinism (macos-latest)', status: 'completed', conclusion: 'skipped' },
    { name: 'determinism (windows-latest)', status: 'completed', conclusion: 'skipped' },
  ];
  it('the gatekeeper reads the three as green when they are skipped', () => {
    const skipped = OFF_PRS.map((name) => ({ name, status: 'completed', conclusion: 'skipped' }));
    expect(checksVerdict([...GREEN_PR, ...skipped])).toEqual({ ok: true, reasons: [] });
  });
  it('and the fixture is not vacuous: one of them FAILING is refused', () => {
    expect(checksVerdict([...GREEN_PR, { name: 'visual-shots', status: 'completed', conclusion: 'failure' }]).ok).toBe(false);
  });
  it.each(['gates', 'visual'])('the required aggregate `%s` does not need any of them', (id) => {
    const needs = /\n {4}needs: \[([^\]]*)\]\n/.exec(job(id))?.[1] ?? '';
    expect(needs).not.toBe('');
    for (const name of OFF_PRS) expect(needs.split(',').map((s) => s.trim()), name).not.toContain(name);
  });
});
