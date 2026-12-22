// The pacing governor (design S0, Q5, Q7, Q17). Literal fixtures: the week below ends Wednesday 2026-12-02 11:00Z, so it
// starts Wednesday 2026-11-25 11:00Z. Halfway is 2026-11-28 23:00Z (3.5 days in), where expectedPct is exactly 50.
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { nextResetMs, paceDecision } from '../../factory/pace.mjs';
import { fileURLToPath } from 'node:url';

const RESET = Date.parse('2026-12-02T11:00:00Z');
const HALF = Date.parse('2026-11-28T23:00:00Z'); // expected 50
const CLI = fileURLToPath(new URL('../../factory/pace.mjs', import.meta.url));
const run = (...args: string[]) => spawnSync('node', [CLI, ...args], { encoding: 'utf8' });

describe('paceDecision', () => {
  it('stops everything at exactly 90, and not at 89.99', () => {
    expect(paceDecision({ usedPct: 90, nowMs: HALF, resetMs: RESET })).toEqual({ decision: 'stop-all', builders: 0 });
    expect(paceDecision({ usedPct: 89.99, nowMs: HALF, resetMs: RESET }).decision).toBe('no-new-opus');
  });

  it('stops Opus only above 5 points ahead', () => {
    expect(paceDecision({ usedPct: 55, nowMs: HALF, resetMs: RESET })).toEqual({ decision: 'ok', builders: 7 });
    expect(paceDecision({ usedPct: 55.01, nowMs: HALF, resetMs: RESET })).toEqual({ decision: 'no-new-opus', builders: 1 });
  });

  it('caps builders at 7 on, behind or ahead of pace (the lead, 15 Dec), 1 without Opus, 0 stopped', () => {
    expect(paceDecision({ usedPct: 50, nowMs: HALF, resetMs: RESET }).builders).toBe(7);
    expect(paceDecision({ usedPct: 10, nowMs: HALF, resetMs: RESET }).builders).toBe(7);
    expect(paceDecision({ usedPct: 51, nowMs: HALF, resetMs: RESET }).builders).toBe(7);
    expect(paceDecision({ usedPct: 60, nowMs: HALF, resetMs: RESET }).builders).toBe(1);
    expect(paceDecision({ usedPct: 95, nowMs: HALF, resetMs: RESET }).builders).toBe(0);
  });

  it('honours custom limits', () => {
    expect(paceDecision({ usedPct: 52, nowMs: HALF, resetMs: RESET, opusAheadLimit: 1 }).decision).toBe('no-new-opus');
    expect(paceDecision({ usedPct: 70, nowMs: HALF, resetMs: RESET, hardStopPct: 70 }).decision).toBe('stop-all');
  });

  it('throws on bad input', () => {
    expect(() => paceDecision({ usedPct: -1, nowMs: HALF, resetMs: RESET })).toThrow(/usedPct/);
    expect(() => paceDecision({ usedPct: 100.5, nowMs: HALF, resetMs: RESET })).toThrow(/usedPct/);
    expect(() => paceDecision({ usedPct: Number.NaN, nowMs: HALF, resetMs: RESET })).toThrow(/usedPct/);
    expect(() => paceDecision({ usedPct: Infinity, nowMs: HALF, resetMs: RESET })).toThrow(/usedPct/);
    expect(() => paceDecision({ usedPct: '5' as unknown as number, nowMs: HALF, resetMs: RESET })).toThrow(/usedPct/);
    expect(() => paceDecision({ usedPct: 5, nowMs: RESET + 1, resetMs: RESET })).toThrow(/7 days/);
  });
});

describe('nextResetMs', () => {
  it('is the same Wednesday before 11:00Z, and the next one at or after it', () => {
    expect(nextResetMs(Date.parse('2026-11-25T10:59:59Z'))).toBe(Date.parse('2026-11-25T11:00:00Z'));
    expect(nextResetMs(Date.parse('2026-11-25T11:00:00Z'))).toBe(Date.parse('2026-11-25T11:00:00Z'));
    expect(nextResetMs(Date.parse('2026-11-25T11:00:01Z'))).toBe(Date.parse('2026-12-02T11:00:00Z'));
  });

  it('finds the coming Wednesday from other days, across a month end', () => {
    expect(nextResetMs(Date.parse('2026-11-26T00:00:00Z'))).toBe(Date.parse('2026-12-02T11:00:00Z')); // Thursday
    expect(nextResetMs(Date.parse('2026-12-01T23:00:00Z'))).toBe(Date.parse('2026-12-02T11:00:00Z')); // Tuesday
  });
});

describe('the CLI', () => {
  it('prints only the decision and the cap, whatever the reading', () => {
    const r = run('--used=63.7', '--now=2026-11-28T23:00:00Z', '--reset=2026-12-02T11:00:00Z');
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('pace: no-new-opus; builders: 1\n');
    for (const used of ['0', '12.5', '55', '77.77', '90', '100']) {
      const out = run(`--used=${used}`, '--now=2026-11-28T23:00:00Z', '--reset=2026-12-02T11:00:00Z').stdout;
      expect(out).toMatch(/^pace: (ok|no-new-opus|stop-all); builders: [0-7]\n$/);
    }
  });

  it('defaults now and reset, and writes nothing to stderr on success', () => {
    const r = run('--used=0');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^pace: (ok|no-new-opus|stop-all); builders: [0-7]\n$/);
    expect(r.stderr).toBe('');
  });

  it('exits 2 without a reading, and never echoes a bad one', () => {
    const none = run();
    expect(none.status).toBe(2);
    expect(none.stderr).toContain('usage reading required (the PM passes it privately)');
    const bad = run('--used=123456', '--now=2026-11-28T23:00:00Z', '--reset=2026-12-02T11:00:00Z');
    expect(bad.status).toBe(1);
    expect(bad.stdout + bad.stderr).not.toContain('123456');
  });
});
