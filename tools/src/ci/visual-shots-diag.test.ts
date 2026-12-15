// visual-shots records a diagnosis of its own walk (PR 1815): the first ui:shots step runs with --diag, a step prints the recording
// into the run summary, and the raw files are uploaded. Reads ci.yml as text.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

function job(id: string): string {
  const at = ci.indexOf(`\n  ${id}:\n`);
  expect(at, `${id} not in ci.yml`).toBeGreaterThan(0);
  const next = ci.slice(at + 1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  return ci.slice(at, next < 0 ? undefined : at + 1 + next);
}

describe('visual-shots records a diagnosis of its walk', () => {
  const shots = job('visual-shots');
  const DIR = '${{ github.workspace }}/ui-shots-diag';
  const firstShotAt = shots.indexOf('- name: ui:shots -- every shell screen at 1400x900 (report-only)');
  const summaryAt = shots.indexOf('- name: Summarise the ui:shots diagnosis (report-only)');
  const uploadAt = shots.indexOf('- name: Upload the ui:shots diagnosis (report-only)');

  it('the first walk records into the diagnosis directory', () => {
    expect(firstShotAt).toBeGreaterThan(0);
    const step = shots.slice(firstShotAt, summaryAt);
    expect(step).toContain(`pnpm ui:shots -- --port=5176 --res=1400x900 --out=ui-shots-output --diag=${DIR}\n`);
  });

  it('prints the recording into the run summary after the walk, whatever the walk did', () => {
    expect(summaryAt).toBeGreaterThan(firstShotAt);
    const step = shots.slice(summaryAt, shots.indexOf('- name:', summaryAt + 1));
    expect(step).toContain('if: always()');
    expect(step).toContain('continue-on-error: true');
    expect(step).toContain(`tsx src/ui-review/shots-diag.ts --summary=${DIR} >> "$GITHUB_STEP_SUMMARY"`);
  });

  it('uploads the raw recording, report-only', () => {
    expect(uploadAt).toBeGreaterThan(summaryAt);
    const step = shots.slice(uploadAt);
    expect(step).toContain('name: ui-shots-diag');
    expect(step).toContain('path: ui-shots-diag');
    expect(step).toContain('if: always()');
    expect(step).toContain('continue-on-error: true');
  });

  it('the retired warm-up is gone', () => {
    expect(shots).not.toContain('warm-battlefield');
    expect(shots).not.toContain('dev-server-warm.log');
  });

  it("the job's timeout covers the sum of its step timeouts", () => {
    const jobTimeout = Number(/\n {4}timeout-minutes: (\d+)\n/.exec(shots)?.[1]);
    const steps = [...shots.matchAll(/\n {8}timeout-minutes: (\d+)\n/g)].map((m) => Number(m[1]));
    expect(steps.length).toBeGreaterThan(3);
    expect(jobTimeout).toBeGreaterThanOrEqual(steps.reduce((a, b) => a + b, 0));
  });
});
