/**
 * GH-1962 follow-up: the pure parts of `dust-coverage.ts` (the caps, the verdicts, the age rule, the self-check). Every oracle is a literal.
 */
import { describe, expect, it } from 'vitest';
import { AGES_MS, CAPS, classBlastRefusal, foldInstrumentFailure, FALSIFIED_CEILING_PCT, STAGE_TICK, ageRefusal, capVerdict, pctOf, readingLine, selfCheckFailures, stageTickRefusal, type Reading } from './dust-coverage';

describe('the air strike\'s caps: the lead\'s raised limits (1 Dec 2026, GH-1962: "raised to match the photo"), set from RL Old Mac\'s runs', () => {
  it('literals', () => {
    expect(CAPS.air_strike).toEqual([
      { ageMs: 1000, maxPct: 8 },
      { ageMs: 2000, maxPct: 8 },
      { ageMs: 4000, maxPct: 3.4 },
    ]);
    expect(CAPS.mortar_barrage).toEqual([]);
    // GH-2327: the 155 round's GH-1197 design value, at most 3% at 1 s.
    expect(CAPS.howitzer_155).toEqual([{ ageMs: 1000, maxPct: 3 }]);
  });
  it('every capped age is one the ladder reads', () => {
    for (const c of [...CAPS.air_strike, ...CAPS.howitzer_155]) expect(AGES_MS).toContain(c.ageMs);
  });
});

describe('capVerdict', () => {
  it('at the cap is under, strictly above is OVER', () => {
    expect(capVerdict('air_strike', 1000, 8)).toBe('under');
    expect(capVerdict('air_strike', 1000, 8.01)).toBe('OVER');
    expect(capVerdict('air_strike', 2000, 8)).toBe('under');
    expect(capVerdict('air_strike', 2000, 8.01)).toBe('OVER');
    expect(capVerdict('air_strike', 4000, 3.4)).toBe('under');
    expect(capVerdict('air_strike', 4000, 3.41)).toBe('OVER');
    // RL Old Mac's readings on Metal (identical across 3 runs): PR 1965's head 7.62 / 7.65 / 3.16 is under, with margin over run noise.
    expect(capVerdict('air_strike', 1000, 7.62)).toBe('under');
    expect(capVerdict('air_strike', 2000, 7.65)).toBe('under');
    expect(capVerdict('air_strike', 4000, 3.16)).toBe('under');
    // Dev's own 2.23% at 4 s was over the design's 2% and is under the raised cap.
    expect(capVerdict('air_strike', 4000, 2.23)).toBe('under');
  });
  it('the 155: at 3% is under, above is OVER, and only the 1 s rung is capped', () => {
    expect(capVerdict('howitzer_155', 1000, 3)).toBe('under');
    expect(capVerdict('howitzer_155', 1000, 3.01)).toBe('OVER');
    expect(capVerdict('howitzer_155', 2000, 99)).toBe('no cap');
  });
  it('an age with no cap, or a subject with none, is "no cap"', () => {
    expect(capVerdict('air_strike', 8000, 99)).toBe('no cap');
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
  const base: Reading = { subject: 'air_strike', ageMs: 4000, actualAgeMs: 4008, fire: true, over: 41_000, any: 60_000, pct: 3.16, width: 1440, height: 900, verdict: 'under' };
  it('a capped, judged row names its cap and verdict', () => {
    expect(readingLine(base)).toContain('(cap 3.4%: under)');
  });
  it('the smoke-only row at the same age is not judged and prints no cap', () => {
    const line = readingLine({ ...base, fire: false, verdict: 'no cap' });
    expect(line).not.toContain('cap');
    expect(line).toContain('smoke    ');
  });
  it('the 155 row names its 3% cap', () => {
    expect(readingLine({ ...base, subject: 'howitzer_155', ageMs: 1000, actualAgeMs: 1008, pct: 4.2, verdict: 'OVER' })).toContain('(cap 3%: OVER)');
  });
  it('an age with no cap prints none', () => {
    expect(readingLine({ ...base, ageMs: 8000, verdict: 'no cap' })).not.toContain('(cap');
  });
});

describe('the self-check: a gate that cannot fail is refused', () => {
  it('a clear scene and a falsified strike under the ceiling pass', () => {
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: 0 }, { pct: 0 }, { over: 0 })).toEqual([]);
  });
  it('dust on the clean scene fails it, and so does a falsified strike that still reads', () => {
    expect(selfCheckFailures({ over: 0, any: 12 }, { pct: 0 }, { pct: 0 }, { over: 0 })).toHaveLength(1);
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: FALSIFIED_CEILING_PCT }, { pct: 0 }, { over: 0 })).toHaveLength(1);
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: 4 }, { pct: 0 }, { over: 0 })[0]).toMatch(/could not have seen the dust/);
  });
  it('a falsified 155 that still reads, or was never photographed, fails the self-check', () => {
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: 0 }, { pct: FALSIFIED_CEILING_PCT }, { over: 0 })).toHaveLength(1);
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: 0 }, { pct: 2.5 }, { over: 0 })[0]).toMatch(/155 round still reads 2.5%/);
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: 0 }, null, { over: 0 })[0]).toMatch(/falsified 155/);
  });
  it('a photograph never taken is a failure, never a pass', () => {
    expect(selfCheckFailures(null, { pct: 0 }, { pct: 0 }, { over: 0 })).toHaveLength(1);
    expect(selfCheckFailures({ over: 0, any: 0 }, null, { pct: 0 }, { over: 0 })).toHaveLength(1);
  });
});

describe('classBlastRefusal: the 155 must have landed as its class blast', () => {
  it('a new heavy_artillery recipe passes', () => {
    expect(classBlastRefusal(['mortar:1'], ['mortar:1', 'heavy_artillery:2.4'], 'heavy_artillery')).toBeNull();
  });
  it('no new recipe of the class is a refusal that names what it saw', () => {
    expect(classBlastRefusal(['mortar:1'], ['mortar:1'], 'heavy_artillery')).toMatch(/never ran.*\[mortar:1\]/);
    expect(classBlastRefusal([], [], 'heavy_artillery')).toMatch(/never ran/);
    // a recipe that was already there proves nothing about this round
    expect(classBlastRefusal(['heavy_artillery:2.4'], ['heavy_artillery:2.4'], 'heavy_artillery')).not.toBeNull();
    // another class's recipe is not the class
    expect(classBlastRefusal([], ['mortar:1'], 'heavy_artillery')).not.toBeNull();
  });
});

describe('the 155\'s own clean reading, just before it fires', () => {
  it('over 0 passes; leftover dust over 0.3 or a missing photograph fails', () => {
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: 0 }, { pct: 0 }, { over: 0 })).toEqual([]);
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: 0 }, { pct: 0 }, { over: 120 })[0]).toMatch(/120 px over 0.3 just before the 155/);
    expect(selfCheckFailures({ over: 0, any: 0 }, { pct: 0 }, { pct: 0 }, null)[0]).toMatch(/not photographed clean/);
  });
});

describe('foldInstrumentFailure', () => {
  it('no failure, no instrument failure: exit 0', () => {
    expect(foldInstrumentFailure([], null)).toEqual({ failures: [], exit: 0 });
  });
  it('a failed self-check alone is exit 1', () => {
    expect(foldInstrumentFailure(['x'], null)).toEqual({ failures: ['x'], exit: 1 });
  });
  it('a 155 instrument failure is exit 2, listed after the self-check failures it caused', () => {
    expect(foldInstrumentFailure(['x'], '155 staging failed: boom')).toEqual({ failures: ['x', '155 staging failed: boom'], exit: 2 });
    expect(foldInstrumentFailure([], '155 staging failed: boom').exit).toBe(2);
  });
});

describe('GH-2385: every staging starts on one sim tick, or the run is refused', () => {
  it('the stage tick is 4: the tick the air strike\'s caps were read on (PR 1965, RL Old Mac)', () => {
    expect(STAGE_TICK).toBe(4);
  });
  it('a freeze at or before the stage tick may be stepped up to it', () => {
    expect(stageTickRefusal(0, 4)).toBeNull();
    expect(stageTickRefusal(3, 4)).toBeNull();
    expect(stageTickRefusal(4, 4)).toBeNull();
  });
  it('a freeze past the stage tick is refused: the sim cannot step back, so every call would land on another crater', () => {
    expect(stageTickRefusal(5, 4)).toMatch(/froze at tick 5, past the stage tick 4/);
    expect(stageTickRefusal(4, 3)).toMatch(/froze at tick 4, past the stage tick 3/);
  });
  it('a tick that is not a count is refused, never stepped from', () => {
    expect(stageTickRefusal(-1, 4)).not.toBeNull();
    expect(stageTickRefusal(Number.NaN, 4)).not.toBeNull();
    expect(stageTickRefusal(3.5, 4)).not.toBeNull();
  });
});
