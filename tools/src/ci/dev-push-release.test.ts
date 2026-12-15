// GH-2108: a dev push run that a newer dev push cancels must release the `dev-push` concurrency group at once.
//
// What GitHub does (measured on a throwaway branch, 8 Dec 2026, run 47992844197 superseded by 47992949279): a concurrency cancel cancels the jobs
// that are running or waiting, but a job whose `if` still holds after the cancel (`always()`) RUNS, and the run does not complete until it has. The
// newer run stays `pending` until then: the old run's `slice` was cancelled at 05:16:31, its `if: always()` job ran 05:16:34 to 05:17:38, the run
// completed at 05:17:39 and only then did the new run start. A job whose `if` is false after the cancel (`!cancelled()`) ends `cancelled` in 0 s
// (05:16:31 to 05:16:31). On 6 Dec the `gates` and `visual` aggregates were `if: always()` and waited behind about 20 queued PR jobs for a runner:
// run 47640989065 held run 47650242836 for one to two hours.
//
// So the two aggregates carry a condition that is false ONLY for a cancelled dev run. These pins read it out of ci.yml and EVALUATE it (GitHub's
// `||` returns an operand, as JavaScript's does) over every case the literals name. What is protected on the other side: a pull request and a main
// push keep `always()`'s behaviour, so a cancelled PR run still runs its aggregate, which reads the cancelled slices from `needs` and is red.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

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
/** Evaluate with `cancelled()` as the run's state, and `always()` true. */
function evaluate(expr: string, github: Ctx, cancelled: boolean): boolean {
  const js = expr.replace(/ == /g, ' === ').replace(/ != /g, ' !== ');
  return Boolean(new Function('github', 'cancelled', 'always', `return (${js});`)(github, () => cancelled, () => true));
}

const prRun: Ctx = { event_name: 'pull_request', ref: 'refs/pull/2108/merge' };
const devPush: Ctx = { event_name: 'push', ref: 'refs/heads/dev' };
const devNightly: Ctx = { event_name: 'workflow_dispatch', ref: 'refs/heads/dev' };
const mainPush: Ctx = { event_name: 'push', ref: 'refs/heads/main' };
const otherPush: Ctx = { event_name: 'push', ref: 'refs/heads/claude/some-branch' };

describe.each(['gates', 'visual'])('ci.yml `%s` aggregate and the dev-push group', (id) => {
  const expr = condition(id);

  it('has a job-level condition', () => {
    expect(expr).not.toBeNull();
  });

  it('is false for a CANCELLED dev run, a push and the nightly\'s dispatch alike, so the group is released', () => {
    if (!expr) throw new Error('no condition');
    expect(evaluate(expr, devPush, true)).toBe(false);
    expect(evaluate(expr, devNightly, true)).toBe(false);
  });

  it('runs after a cancel on a pull request, on main and on any other branch, so the result stays red there', () => {
    if (!expr) throw new Error('no condition');
    expect(evaluate(expr, prRun, true)).toBe(true);
    expect(evaluate(expr, mainPush, true)).toBe(true);
    expect(evaluate(expr, otherPush, true)).toBe(true);
  });

  it('runs on every run that is NOT cancelled, whatever its slices did: a failed or skipped slice is read from `needs`', () => {
    if (!expr) throw new Error('no condition');
    for (const ctx of [prRun, devPush, devNightly, mainPush, otherPush]) expect(evaluate(expr, ctx, false)).toBe(true);
  });

  it('names a status function, so GitHub does not AND an implicit `success()` onto it', () => {
    expect(expr).toMatch(/cancelled\(\)/);
  });
});

describe('ci.yml: nothing else holds a cancelled run open', () => {
  it('no top-level job keeps a bare `if: always()`: a cancelled run would wait on it for a runner', () => {
    const ids = [...ci.matchAll(/\n {2}([A-Za-z0-9_-]+):\n(?= {4}(?:needs|runs-on|if|name|strategy|timeout)[^\n]*\n)/g)].map((m) => m[1]);
    const holders = ids.filter((id) => {
      const c = condition(id);
      return c !== null && /always\(\)/.test(c);
    });
    expect(holders).toEqual([]);
  });
});
