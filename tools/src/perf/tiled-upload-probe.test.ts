import { describe, expect, it } from 'vitest';
import { probeDelta, quantile } from './tiled-upload-probe';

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
