// GH-10 S5: the repair probe's own checks. These ask whether the INSTRUMENT can see what it claims to (a repair rate, a hit every 8 s,
// the three arms of row (d)), never whether the sim's numbers are good: the probe is report-only and has no band, and nothing here
// pins a time or a win rate. One seed a row, so the file stays cheap. A red here says the probe's PREMISE is gone (a row no longer
// sets up what it claims to measure), never that a repair number is wrong: re-read the probe before touching the sim.
import { describe, expect, it } from 'vitest';
import { bay, demoWith, urbanRepair } from './repair-probes';

describe('the repair probe sees a repair rate (the slice\'s falsification: a mutated rate moves row (a))', () => {
  const shipped = bay(1000, 'a');
  it('row (a) reaches sound, armed, the ceiling and done inside five minutes, after three steps', () => {
    for (const k of ['soundS', 'armedS', 'ceilingS', 'doneS'] as const) expect(shipped[k], `instrument premise: row (a) reaches ${k}`).not.toBeNull();
    expect(shipped.steps, 'instrument premise: row (a) counts its three steps (stuck -> slowed, gear, gun)').toBe(3);
  });
  it('a slower component clock moves armed and done later; a faster hp rate moves the ceiling earlier', () => {
    const slow = bay(1000, 'a', demoWith({ component_s: 60 }));
    expect(slow.armedS ?? Infinity).toBeGreaterThan(shipped.armedS ?? 0);
    expect(slow.doneS ?? Infinity).toBeGreaterThan(shipped.doneS ?? 0);
    const fast = bay(1000, 'a', demoWith({ hp_per_s: 0.02 }));
    expect(fast.ceilingS ?? Infinity).toBeLessThan(shipped.ceilingS ?? 0);
  });
  it('row (a0), the same hull with nobody ordered onto it, is not row (a): the repairer is what the row measures', () => {
    const alone = bay(1000, 'a0');
    expect(alone.doneS).toBeNull();
    expect(alone.armedS).toBeNull();
    expect(alone.hpGain).toBeLessThan(shipped.hpGain);
  });
});

describe('the harasser of rows (b) and (c) lands its hits', () => {
  for (const row of ['b', 'c', 'b2', 'c2'] as const) {
    it(`row (${row}): a hit about every 8 s for five minutes (at least 30, no gap over 30 s, a component step's length)`, () => {
      const r = bay(1000, row);
      expect(r.hits, 'instrument premise: the harasser lands its hits').toBeGreaterThanOrEqual(30);
      expect(r.maxGapS, 'instrument premise: no gap as long as a step').toBeLessThanOrEqual(30);
    });
  }
  it('rows (b2) and (c2) start slowed, not stuck, so the job\'s own GEAR clock is the one under fire', () => {
    for (const row of ['b2', 'c2'] as const) {
      const r = bay(1000, row);
      expect(r.soundS, `instrument premise: row (${row}) is never sound under fire`).toBeNull();
      expect(r.bestClock, `instrument premise: row (${row}) runs a clock at all`).toBeGreaterThan(0);
      expect(r.bestStep, `instrument premise: row (${row})'s clock under fire is the job's GEAR step`).toBe(2);
    }
    for (const row of ['b', 'c'] as const) {
      expect(bay(1000, row).bestStep, `instrument premise: row (${row})'s clock under fire is the crew's STUCK fix`).toBe(1);
    }
  });
});

describe('row (d): the two arms are what they say', () => {
  it('without the order the Lavi goes in as it started; with it, with nothing out and at the job\'s ceiling', () => {
    const none = urbanRepair(0, 'none');
    const rep = urbanRepair(0, 'repair');
    expect(none.outAt120, 'instrument premise: unrepaired, still slowed and gun-out').toBe(2);
    expect(rep.outAt120, 'instrument premise: repaired, nothing out').toBe(0);
    expect(rep.hpAt120, 'instrument premise: repaired to the 0.85 ceiling').toBeCloseTo(0.85, 2);
    expect(none.hpAt120, 'instrument premise: unrepaired, under the ceiling').toBeLessThan(0.85);
    expect(none.riflesLost + rep.riflesLost, 'instrument premise: the rifle squads are counted').toBeGreaterThan(0);
  }, 120000);
});
