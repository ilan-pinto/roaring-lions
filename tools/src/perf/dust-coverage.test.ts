/**
 * GH-1962 follow-up: the pure parts of `dust-coverage.ts` (the caps, the verdicts, the age rule, the self-check). Every oracle is a literal.
 */
import { describe, expect, it } from 'vitest';
import { AGES_MS, CAPS, FALSIFIED_CEILING_PCT, ageRefusal, capVerdict, pctOf, readingLine, selfCheckFailures, type Reading } from './dust-coverage';

describe('the caps are the design\'s (section 4): an air strike at most 6% at 1 s and 2% at 4 s', () => {
  it('literals', () => {
    expect(CAPS.air_strike).toEqual([
      { ageMs: 1000, maxPct: 6 },
      { ageMs: 4000, maxPct: 2 },
    ]);
    expect(CAPS.mortar_barrage).toEqual([]);
  });
  it('every capped age is one the ladder reads', () => {
    for (const c of CAPS.air_strike) expect(AGES_MS).toContain(c.ageMs);
  });
});

describe('capVerdict', () => {
  it('at the cap is under, strictly above is OVER', () => {
    expect(capVerdict('air_strike', 1000, 6)).toBe('under');
    expect(capVerdict('air_strike', 1000, 6.01)).toBe('OVER');
    expect(capVerdict('air_strike', 4000, 2)).toBe('under');
    expect(capVerdict('air_strike', 4000, 2.35)).toBe('OVER');
  });
  it('an age with no cap, or a subject with none, is "no cap"', () => {
    expect(capVerdict('air_strike', 2000, 99)).toBe('no cap');
    expect(capVerdict('mortar_barrage', 1000, 99)).toBe('no cap');
  });
});

describe('pctOf', () => {
  it('a 6% reading on the cap screen: 77,760 px of 1440x900 is 6.00', () => {
    expect(pctOf(77_760, 1440, 900)).toBe(6);
    expect(pctOf(25_920, 1440, 900)).toBe(2);
    expect(pctOf(0, 1440, 900)).toBe(0);
  });
});

describe('the age rule: the FX clock is read, not assumed', () => {
  it('a reading before its rung, or more than a frame and a bit past it, is refused', () => {
    expect(ageRefusal(1000, 1008)).toBeNull();
    expect(ageRefusal(1000, 1000)).toBeNull();
    expect(ageRefusal(1000, 1040)).toBeNull();
    expect(ageRefusal(1000, 999)).toMatch(/before the 1000 ms rung/);
    expect(ageRefusal(1000, 1041)).toMatch(/past the 1000 ms rung/);
  });
});

describe('readingLine', () => {
  const base: Reading = { subject: 'air_strike', ageMs: 4000, actualAgeMs: 4008, fire: true, over: 28_000, any: 40_000, pct: 2.16, width: 1440, height: 900, verdict: 'OVER' };
  it('a capped, judged row names its cap and verdict', () => {
    expect(readingLine(base)).toContain('(cap 2%: OVER)');
  });
  it('the smoke-only row at the same age is not judged and prints no cap', () => {
    const line = readingLine({ ...base, fire: false, verdict: 'no cap' });
    expect(line).not.toContain('cap');
    expect(line).toContain('smoke    ');
  });
  it('an age with no cap prints none', () => {
    expect(readingLine({ ...base, ageMs: 2000, verdict: 'no cap' })).not.toContain('(cap');
  });
});

describe('the self-check: a gate that cannot fail is refused', () => {
  it('a clear scene and a falsified strike under the ceiling pass', () => {
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: 0 })).toEqual([]);
  });
  it('dust on the clean scene fails it, and so does a falsified strike that still reads', () => {
    expect(selfCheckFailures({ over: 0, any: 12 }, { pct: 0 })).toHaveLength(1);
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: FALSIFIED_CEILING_PCT })).toHaveLength(1);
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: 4 })[0]).toMatch(/could not have seen the dust/);
  });
  it('a photograph never taken is a failure, never a pass', () => {
    expect(selfCheckFailures(null, { pct: 0 })).toHaveLength(1);
    expect(selfCheckFailures({ over: 0, any: 0 }, null)).toHaveLength(1);
  });
});
