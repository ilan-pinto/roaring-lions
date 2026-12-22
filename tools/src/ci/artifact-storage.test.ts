// GH-2546 (storage): the repository held about 99 GB of artifacts over 5,264 of them on 16 Dec 2026, and the Actions cache was
// evicting. The two heaviest visual uploads now leave a GREEN pull request alone (on a PR they upload only when a step failed; a
// push or dispatch still uploads every time), and the report-only ui:shots and parity artifacts keep one day. The desktop tarball's
// pin is in desktop-workflow.test.ts. Each upload is still `continue-on-error`: it never votes.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

/** The text of the step named `name` (it must be unique in ci.yml), up to the next step or job. */
function step(name: string): string {
  const head = `\n      - name: ${name}\n`;
  expect(ci.split(head).length - 1, `steps named ${name}`).toBe(1);
  const at = ci.indexOf(head);
  const next = ci.slice(at + 1).search(/\n( {6}- | {2}[A-Za-z0-9_-]+:\n| {6}#)/);
  return ci.slice(at, next < 0 ? undefined : at + 1 + next);
}

/** The step whose upload is named `artifact` (unique), found by its `name:` under `with:`. */
function upload(artifact: string): string {
  const at = ci.indexOf(`\n          name: ${artifact}\n`);
  expect(at, artifact).toBeGreaterThan(0);
  const start = ci.lastIndexOf('\n      - ', at);
  const next = ci.slice(at + 1).search(/\n( {6}- | {2}[A-Za-z0-9_-]+:\n| {6}#)/);
  return ci.slice(start, next < 0 ? undefined : at + 1 + next);
}

/** GitHub's `if:` over a step's run state and event, with `!=`/`==` as JavaScript's. */
function evaluate(expr: string, event: string, state: 'success' | 'failure' | 'cancelled'): boolean {
  const js = expr.replace(/ == /g, ' === ').replace(/ != /g, ' !== ');
  return Boolean(
    new Function('github', 'always', 'failure', 'success', 'cancelled', `return (${js});`)(
      { event_name: event },
      () => true,
      () => state === 'failure',
      () => state === 'success',
      () => state === 'cancelled',
    ),
  );
}
const condition = (text: string) => /\n {8}if: \$\{\{ (.+) \}\}\n/.exec(text)?.[1] ?? '';

describe.each([
  ['visual-baseline-output', 'Upload captures and diffs', 'visual-baseline-output-${{ matrix.shard }}'],
  ['visual-backend-output', null, 'visual-backend-output-${{ matrix.arm }}'],
] as const)('`%s` leaves a green pull request alone', (_label, stepName, artifact) => {
  const text = stepName ? step(stepName) : upload(artifact);
  const expr = condition(text);
  it('is the upload of that artifact, and never votes', () => {
    expect(text).toContain(`\n          name: ${artifact}\n`);
    expect(text).toContain('\n        continue-on-error: true\n');
  });
  it('a pull request uploads only after a failed step, and not after a cancel', () => {
    expect(evaluate(expr, 'pull_request', 'success')).toBe(false);
    expect(evaluate(expr, 'pull_request', 'cancelled')).toBe(false);
    expect(evaluate(expr, 'pull_request', 'failure')).toBe(true);
  });
  it.each(['push', 'workflow_dispatch'])('a %s uploads whatever happened, so a green run\'s frames stay reachable', (event) => {
    expect(evaluate(expr, event, 'success')).toBe(true);
    expect(evaluate(expr, event, 'failure')).toBe(true);
    expect(evaluate(expr, event, 'cancelled')).toBe(true);
  });
});

describe.each(['visual-parity-legacy-matched', 'ui-shots', 'ui-shots-diag'])('`%s` keeps one day', (artifact) => {
  it('retention-days: 1, still continue-on-error', () => {
    const text = upload(artifact);
    expect(text).toMatch(/\n {10}retention-days: 1(?:\n|$)/);
    expect(text).toContain('\n        continue-on-error: true\n');
  });
});

describe('the ui:shots contact sheet keeps one day too', () => {
  it('retention-days: 1', () => {
    const text = step('Upload the contact sheet (opens in the browser)');
    expect(text).toContain('path: ui-shots-index.html');
    expect(text).toMatch(/\n {10}retention-days: 1(?:\n|$)/);
  });
});
