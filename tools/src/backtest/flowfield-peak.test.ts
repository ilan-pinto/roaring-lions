// GH-2378: the flow-field peak tracker, on literal series. Every expected value is typed out.
import { describe, expect, it } from 'vitest';
import { notePeak, peakOf } from './flowfield-peak';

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
