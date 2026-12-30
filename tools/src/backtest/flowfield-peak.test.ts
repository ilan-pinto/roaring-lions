// GH-2378: the flow-field peak tracker, on literal series. Every expected value is typed out.
import { describe, expect, it } from 'vitest';
import { notePeak, peakOf, rebuildSummary } from './flowfield-peak';

describe('peakOf (GH-2378)', () => {
  it('peak 9 at tick 40: the first tick to hold the largest count, not a later tick that holds it again', () => {
    // ticks 1..39 climb 0 -> 8, tick 40 reaches 9, it falls back and holds 9 again at tick 50.
    const counts = [
      0, 0, 1, 1, 1, 2, 2, 2, 2, 3,
      3, 3, 3, 3, 4, 4, 4, 4, 4, 4,
      5, 5, 5, 5, 5, 6, 6, 6, 6, 6,
      7, 7, 7, 7, 8, 8, 8, 8, 8, 9,
      7, 7, 7, 7, 7, 7, 7, 7, 7, 9,
    ];
    expect(peakOf(counts)).toEqual({ peak: 9, tick: 40 });
    expect(peakOf(counts, 101)).toEqual({ peak: 9, tick: 140 }); // read from tick 101 on
  });

  it('an empty series has no peak; an all-zero one peaks at 0 on its first tick', () => {
    expect(peakOf([])).toEqual({ peak: 0, tick: -1 });
    expect(peakOf([0, 0, 0])).toEqual({ peak: 0, tick: 1 });
  });

  it('notePeak moves only on a strictly higher count', () => {
    expect(notePeak({ peak: 4, tick: 7 }, 4, 9)).toEqual({ peak: 4, tick: 7 });
    expect(notePeak({ peak: 4, tick: 7 }, 5, 9)).toEqual({ peak: 5, tick: 9 });
    expect(notePeak({ peak: 4, tick: 7 }, 3, 9)).toEqual({ peak: 4, tick: 7 });
  });
});

describe('rebuildSummary (GH-2432)', () => {
  it('count, median, and how many inside 20 and 100 ticks (1 s and 5 s), from literal delays', () => {
    expect(rebuildSummary([120, 3, 20, 21, 100, 101])).toEqual({ n: 6, median: 60.5, within1s: 2, within5s: 4 });
    expect(rebuildSummary([7, 400, 2])).toEqual({ n: 3, median: 7, within1s: 2, within5s: 2 });
    expect(rebuildSummary([])).toEqual({ n: 0, median: null, within1s: 0, within5s: 0 });
  });
});
