// GH-10 S5: the repair probe's own checks. These ask whether the INSTRUMENT can see what it claims to (a repair rate, a hit every 8 s,
// the three arms of row (d)), never whether the sim's numbers are good: the probe is report-only and has no band, and nothing here
// pins a time or a win rate. One seed a row, so the file stays cheap.
import { describe, expect, it } from 'vitest';
import { bay, demoWith, urbanRepair } from './repair-probes';

describe('the repair probe sees a repair rate (the slice\'s falsification: a mutated rate moves row (a))', () => {
  const shipped = bay(1000, 'a');
  it('row (a) reaches sound, armed, the ceiling and done inside five minutes, after three steps', () => {
    for (const k of ['soundS', 'armedS', 'ceilingS', 'doneS'] as const) expect(shipped[k], k).not.toBeNull();
    expect(shipped.steps).toBe(3); // stuck -> slowed, gear, gun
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
  for (const row of ['b', 'c'] as const) {
    it(`row (${row}): a hit about every 8 s for five minutes (at least 30, no gap over 30 s, a component step's length)`, () => {
      const r = bay(1000, row);
      expect(r.hits).toBeGreaterThanOrEqual(30);
      expect(r.maxGapS).toBeLessThanOrEqual(30);
    });
  }
});

describe('row (d): the three arms are what they say', () => {
  it('without the order the Lavi goes in hurt; with it, at the 0.85 ceiling and with nothing out; at ceiling 1.0, whole', () => {
    const none = urbanRepair(0, 'none');
    const rep = urbanRepair(0, 'repair');
    const cap1 = urbanRepair(0, 'cap1');
    expect(none.outAt120).toBe(2); // slowed and gun-out, as it started
    expect(rep.outAt120).toBe(0);
    expect(cap1.outAt120).toBe(0);
    expect(rep.hpAt120).toBeCloseTo(0.85, 2);
    expect(cap1.hpAt120).toBeCloseTo(1, 2);
    expect(none.hpAt120).toBeLessThan(0.85);
  }, 120000);
});
