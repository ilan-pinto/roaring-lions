import { describe, expect, it } from 'vitest';
import { formatLongFrames, longFrames, LONG_FRAME_MS } from './long-frames';

describe('longFrames (GH-2215)', () => {
  it('names the one frame over the threshold that a p95 of 90 samples hides, and the programs it compiled', () => {
    // 89 frames at 30 ms and one of 212 ms: the p95 (index 85 of the sorted 90) reads 30, and this must not.
    const samples = Array.from({ length: 90 }, (_, i) => (i === 41 ? 212 : 30));
    // The count before frame 41 (index 41) and after it (index 42) differ by 2; index 43 holds a third value, so reading any index
    // but i and i + 1 (`programs[i + 2]`, say) reports the wrong count.
    const programs = Array.from({ length: 91 }, (_, i) => (i <= 41 ? 57 : i === 42 ? 59 : 64));
    expect(longFrames('synced', samples, programs)).toEqual([{ phase: 'synced', index: 41, ms: 212, newPrograms: 2 }]);
  });

  it('reports no new program for a long frame that compiled nothing', () => {
    expect(longFrames('render', [10, 150, 10], [5, 5, 5, 5])).toEqual([{ phase: 'render', index: 1, ms: 150, newPrograms: 0 }]);
  });

  it('is strict at the threshold and empty for a clean window', () => {
    expect(longFrames('synced', [LONG_FRAME_MS, 56, 30], [1, 1, 1, 1])).toEqual([]);
    expect(longFrames('synced', [LONG_FRAME_MS + 0.1], [1, 1])).toHaveLength(1);
  });

  it('reads a missing program count as no new program, never as NaN', () => {
    expect(longFrames('synced', [300], [])).toEqual([{ phase: 'synced', index: 0, ms: 300, newPrograms: 0 }]);
  });

  it('prints one line either way', () => {
    expect(formatLongFrames([])).toBe(`none over ${LONG_FRAME_MS} ms`);
    expect(
      formatLongFrames([
        { phase: 'synced', index: 3, ms: 212.44, newPrograms: 2 },
        { phase: 'render', index: 0, ms: 128, newPrograms: 1 },
        { phase: 'render', index: 7, ms: 101, newPrograms: 0 },
      ])
    ).toBe('synced#3 212.4 ms (+2 programs), render#0 128.0 ms (+1 program), render#7 101.0 ms (no new program)');
  });
});
