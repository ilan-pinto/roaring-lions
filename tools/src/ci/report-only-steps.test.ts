// A REPORT-ONLY job must end with a `success` check run whatever its tool finds, because the gatekeeper reads CHECK RUNS and needs every
// one on the head completed and green. That is done with step-level `continue-on-error` on EVERY step (setup included): a job-level
// `continue-on-error` can leave the job's check run `failure` in the Checks API even though the workflow passes. This pins `visual-shots`
// (the only job the visual split added that is report-only). The parser is line based, like job-timeouts.test.ts: a job is a two-space
// key under `jobs:`, its own fields sit at four spaces, a step starts at six spaces with `- `, and a step's own keys sit at eight.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const CI = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

/** The lines of one job, from its `  <name>:` header to the next two-space key. */
function jobLines(text: string, job: string): string[] {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === `  ${job}:`);
  if (start < 0) return [];
  const end = lines.findIndex((l, i) => i > start && /^ {2}[A-Za-z0-9_-]+:/.test(l));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

/** Each step of a job as its lines (comments between steps ride with the step above them). */
function stepsOf(lines: string[]): string[][] {
  const out: string[][] = [];
  for (const l of lines) {
    if (l.startsWith('      - ')) out.push([l]);
    else if (out.length > 0) out[out.length - 1].push(l);
  }
  return out;
}

/** Does this step carry its own `continue-on-error: true` (eight spaces: a step key, not a `with:` value)? */
const stepContinues = (step: string[]): boolean => step.some((l) => /^ {8}continue-on-error: true\s*$/.test(l));
const REPORT_ONLY_JOBS = ['visual-shots'] as const;

describe('report-only jobs end green: step-level continue-on-error on every step, none on the job', () => {
  for (const job of REPORT_ONLY_JOBS) {
    const lines = jobLines(CI, job);
    it(`${job} exists and has steps`, () => {
      expect(lines.length).toBeGreaterThan(0);
      expect(stepsOf(lines).length).toBeGreaterThan(5);
    });
    it(`${job}: every step has continue-on-error: true`, () => {
      const loose = stepsOf(lines).filter((s) => !stepContinues(s)).map((s) => s[0].trim());
      expect(loose).toEqual([]);
    });
    it(`${job}: no job-level continue-on-error (it can leave the check run red)`, () => {
      expect(lines.filter((l) => /^ {4}continue-on-error:/.test(l))).toEqual([]);
    });
  }
});
