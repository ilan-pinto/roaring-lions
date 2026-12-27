import { describe, expect, it } from 'vitest';
import { probeDelta, quantile, threeRefusal } from './tiled-upload-probe';

describe('tiled-upload-probe arithmetic', () => {
  it('reads a quantile by nearest rank, and the worst of a short list at p95', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => 20 - i); // 20..1, unsorted on purpose
    expect(quantile(twenty, 0.5)).toBe(10);
    expect(quantile(twenty, 0.95)).toBe(19);
    expect(quantile(twenty, 1)).toBe(20);
    expect(quantile([7, 3, 5], 0.95)).toBe(7);
    expect(quantile([4], 0.5)).toBe(4);
  });

  it('separates a difference at the top level from one at the low level, and counts a missing point as different', () => {
    const whole = [[10, 20, 30], [40, 50, 60], [100, 100, 100]];
    expect(probeDelta(whole, whole)).toEqual({ top: 0, low: 0 });
    expect(probeDelta(whole, [[10, 20, 30], [40, 59, 60], [100, 100, 100]])).toEqual({ top: 9, low: 0 });
    expect(probeDelta(whole, [[10, 20, 30], [40, 50, 60], [100, 93, 100]])).toEqual({ top: 0, low: 7 });
    expect(probeDelta(whole, [[10, 20, 30]]).top).toBe(Infinity);
  });
});

describe('tiled-upload-probe --three refusal', () => {
  const good = {
    levels: [{ level: 0, maxDelta: 0, lit: 9000 }, { level: 4, maxDelta: 1, lit: 9000 }],
    hook: [[1, 1], [1, 1]] as [number, number][],
    stepMs: [Array<number>(17).fill(3), Array<number>(17).fill(3)],
  };
  it('passes a run whose levels match to 1 of 255, whose hook ran once each, in the same number of steps', () => {
    expect(threeRefusal(good)).toBeNull();
  });
  it('refuses a level off by 2, a level that read nothing, and a run that compared nothing', () => {
    expect(threeRefusal({ ...good, levels: [{ level: 0, maxDelta: 0, lit: 9000 }, { level: 4, maxDelta: 2, lit: 9000 }] })).toMatch(/level 4 .* off .* by 2 of 255/);
    expect(threeRefusal({ ...good, levels: [{ level: 0, maxDelta: 0, lit: 0 }] })).toMatch(/level 0 read nothing/);
    expect(threeRefusal({ ...good, levels: [] })).toMatch(/no level was compared/);
  });
  it('refuses a hook that ran twice or not at all, and repetitions of different lengths', () => {
    expect(threeRefusal({ ...good, hook: [[1, 1], [1, 2]] })).toMatch(/1 time\(s\) for the whole upload and 2 for the tiled one/);
    expect(threeRefusal({ ...good, hook: [[1, 0]] })).toMatch(/and 0 for the tiled one/);
    expect(threeRefusal({ ...good, stepMs: [Array<number>(17).fill(3), Array<number>(16).fill(3)] })).toMatch(/different numbers of steps/);
  });
});
