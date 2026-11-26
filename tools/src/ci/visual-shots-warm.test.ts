// visual-shots warms the battlefield's dependency cache before ui:shots (PR 1771 follow-up). Reads ci.yml as text.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

function job(id: string): string {
  const at = ci.indexOf(`\n  ${id}:\n`);
  expect(at, `${id} not in ci.yml`).toBeGreaterThan(0);
  const next = ci.slice(at + 1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  return ci.slice(at, next < 0 ? undefined : at + 1 + next);
}

describe('visual-shots warms the dependency cache first', () => {
  const shots = job('visual-shots');
  const warmAt = shots.indexOf("- name: Warm the battlefield's dependency cache (report-only)");
  const firstShotAt = shots.indexOf('- name: ui:shots -- every shell screen at 1400x900 (report-only)');

  it('runs the warm-up before the first ui:shots step', () => {
    expect(warmAt).toBeGreaterThan(0);
    expect(firstShotAt).toBeGreaterThan(warmAt);
  });

  it("on its own port, never ui:shots' 5176 or the lead's 5177, with its log", () => {
    const step = shots.slice(warmAt, firstShotAt);
    expect(step).toContain('tsx src/ui-review/warm-battlefield.ts --port=5181 --log=${{ github.workspace }}/dev-server-warm.log');
    expect(step).not.toMatch(/--port=517[67]\b/);
    expect(step).toContain('continue-on-error: true');
  });

  it("uploads the warm-up's dev server log, report-only", () => {
    const at = shots.indexOf("- name: Upload the warm-up's dev server log (report-only)");
    expect(at).toBeGreaterThan(firstShotAt);
    const step = shots.slice(at);
    expect(step).toContain('path: dev-server-warm.log');
    expect(step).toContain('if: always()');
    expect(step).toContain('continue-on-error: true');
  });

  it("the job's timeout covers the sum of its step timeouts", () => {
    const jobTimeout = Number(/\n {4}timeout-minutes: (\d+)\n/.exec(shots)?.[1]);
    const steps = [...shots.matchAll(/\n {8}timeout-minutes: (\d+)\n/g)].map((m) => Number(m[1]));
    expect(steps.length).toBeGreaterThan(3);
    expect(jobTimeout).toBeGreaterThanOrEqual(steps.reduce((a, b) => a + b, 0));
  });
});
