// GH-2377: the tunnel-scan reading's pure summary, on literal samples. Every expected value is typed out.
import { describe, expect, it } from 'vitest';
import { scanStats } from './tunnel-scan-cost';

describe('scanStats (GH-2377)', () => {
  it('mean, nearest-rank p95 and share, in microseconds, from per-tick milliseconds', () => {
    // 20 ticks, the scan taking 0.001..0.020 ms (shuffled), the tick 1 ms each.
    const scan = [0.007, 0.02, 0.001, 0.013, 0.004, 0.019, 0.01, 0.002, 0.016, 0.005, 0.011, 0.018, 0.003, 0.014, 0.006, 0.017, 0.008, 0.012, 0.009, 0.015];
    const tick = Array.from({ length: 20 }, () => 1);
    const s = scanStats(scan, tick);
    expect(s.meanUs).toBeCloseTo(10.5, 9); // (1 + ... + 20) / 20 us
    expect(s.p95Us).toBeCloseTo(19, 9); // the 19th smallest of 20, not the largest
    expect(s.share).toBeCloseTo(0.0105, 12); // 0.21 ms of 20 ms
  });

  it('the p95 of a small sample is its nearest rank (3 of 3 is the largest); a share is over the ticks, not the scans', () => {
    const s = scanStats([0.1, 0.3, 0.2], [2, 1, 1]);
    expect(s.meanUs).toBeCloseTo(200, 9);
    expect(s.p95Us).toBeCloseTo(300, 9);
    expect(s.share).toBeCloseTo(0.15, 12); // 0.6 of 4
  });

  it('nearest rank at n = 12 is the 12th smallest (ceil(11.4)), not the 11th (Math.round(11.4) would give it)', () => {
    const s = scanStats([0.005, 0.001, 0.009, 0.012, 0.003, 0.011, 0.01, 0.007, 0.002, 0.008, 0.004, 0.006], Array.from({ length: 12 }, () => 1));
    expect(s.p95Us).toBeCloseTo(12, 9);
  });

  it('refuses samples that do not pair up with the ticks', () => {
    expect(() => scanStats([], [])).toThrow();
    expect(() => scanStats([0.1], [1, 1])).toThrow();
  });
});
