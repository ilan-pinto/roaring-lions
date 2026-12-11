// GH-2168: a report-only job must never be able to mark the run "cancelled". A job that hits its OWN `timeout-minutes` ends
// `cancelled`, and job-level `continue-on-error` does not cover a cancel, so the whole run reads cancelled. visual-parity did that
// five times on dev pushes between 9 and 11 Dec (runs 48402531033, 48440974153, 48592408754, 48680262052, 48715024549, each at
// exactly its 55 min, inside the legacy arm), and every one was re-run by hand, about an hour each, with the merge chain held.
//
// A step that hits its own `timeout-minutes` FAILS instead, which is a failure `continue-on-error` does cover. So for every ci.yml
// job that is report-only at job level (`continue-on-error: true` at four spaces), this pins:
//  - every step carries its own integer `timeout-minutes`;
//  - the job's `timeout-minutes` is above the SUM of its steps' plus SETUP_HEADROOM_MINUTES for the runner's "Set up job" and post
//    steps, so the job limit is never the one that fires;
//  - the long step (the legacy arm) carries step-level `continue-on-error`, so the report and the upload after it still run.
// The jobs are FOUND by parsing, not listed, so a new job-level report-only job is held to the same rule the day it lands; a
// literal pins today's set so an empty find cannot pass vacuously.
//
// The parser is line based, like job-timeouts.test.ts: a job is a two-space key under `jobs:`, its own fields sit at four spaces,
// a step starts at six spaces with `- `, and a step's own keys sit at eight.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const CI = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

/** Minutes the runner spends outside the listed steps ("Set up job", post steps, "Complete job"); measured under 1 min a job. */
const SETUP_HEADROOM_MINUTES = 5;

interface Job {
  readonly name: string;
  readonly lines: readonly string[];
}

/** Every job of ci.yml with its lines, from its `  <name>:` header to the next two-space key. */
function jobsOf(text: string): Job[] {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  const out: { name: string; lines: string[] }[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const name = /^ {2}([A-Za-z0-9_-]+):\s*(#.*)?$/.exec(line)?.[1];
    if (name) out.push({ name, lines: [] });
    else if (out.length > 0) out[out.length - 1].lines.push(line);
  }
  return out;
}

/** Each step of a job as its lines (comments between steps ride with the step above them). */
function stepsOf(lines: readonly string[]): string[][] {
  const out: string[][] = [];
  for (const l of lines) {
    if (l.startsWith('      - ')) out.push([l]);
    else if (out.length > 0 && !/^ {4}\S/.test(l)) out[out.length - 1].push(l);
  }
  return out;
}

/** A step's own `timeout-minutes` (eight spaces, or on its `- ` line), or null. */
function stepTimeout(step: readonly string[]): number | null {
  for (const l of step) {
    const m = /^ {6}[- ] timeout-minutes:\s*(\d+)\s*(#.*)?$/.exec(l) ?? /^ {8}timeout-minutes:\s*(\d+)\s*(#.*)?$/.exec(l);
    if (m) return Number(m[1]);
  }
  return null;
}

const stepName = (step: readonly string[]): string =>
  /name:\s*(.*)$/.exec(step.find((l) => /^ {6}- name:| {8}name:/.test(l)) ?? '')?.[1] ?? step[0].trim();
const jobContinues = (job: Job): boolean => job.lines.some((l) => /^ {4}continue-on-error: true\s*(#.*)?$/.test(l));
const jobTimeout = (job: Job): number | null => {
  const m = job.lines.map((l) => /^ {4}timeout-minutes:\s*(\d+)\s*(#.*)?$/.exec(l)).find(Boolean);
  return m ? Number(m[1]) : null;
};

const reportOnly = jobsOf(CI).filter(jobContinues);

describe('a job-level report-only job cannot cancel the run by its own timeout (GH-2168)', () => {
  it('finds exactly the report-only jobs ci.yml has today', () => {
    expect(reportOnly.map((j) => j.name)).toEqual(['visual-parity']);
  });

  for (const job of reportOnly) {
    const steps = stepsOf(job.lines);

    it(`${job.name}: every step carries its own timeout-minutes`, () => {
      expect(steps.length).toBeGreaterThan(5);
      expect(steps.filter((s) => stepTimeout(s) === null).map(stepName)).toEqual([]);
    });

    it(`${job.name}: the job limit is above the sum of the step limits plus ${SETUP_HEADROOM_MINUTES} min`, () => {
      const sum = steps.reduce((a, s) => a + (stepTimeout(s) ?? 0), 0);
      const limit = jobTimeout(job);
      expect(limit).not.toBeNull();
      expect(limit ?? 0).toBeGreaterThanOrEqual(sum + SETUP_HEADROOM_MINUTES);
    });
  }

  it('visual-parity: the legacy arm fails softly, so the report and the upload after it still run', () => {
    const steps = stepsOf(reportOnly.find((j) => j.name === 'visual-parity')?.lines ?? []);
    const at = steps.findIndex((s) => stepName(s) === 'Legacy-matched arm (--match-node)');
    expect(at).toBeGreaterThan(-1);
    expect(steps[at]).toContain('        continue-on-error: true');
    expect(steps[at]).toContain('        id: arm');
    const report = steps.find((s) => stepName(s) === 'Parity report') ?? [];
    expect(report.some((l) => /^ {8}if:/.test(l)), 'the report must run after a soft failure: no if: on it').toBe(false);
    expect(report.join('\n')).toContain('${{ steps.arm.outcome }}');
    expect(steps.findIndex((s) => stepName(s) === 'Parity report')).toBeGreaterThan(at);
  });
});
