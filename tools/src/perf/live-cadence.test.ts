// GH-2064: the cadence statistics, against literal oracles (never values recomputed from the code under test).
import { describe, expect, it } from 'vitest';
import { pct, windowStats, workStats } from './live-cadence';

describe('live-cadence windowStats', () => {
  it('a vsync-bound window: ten frames 16.7 ms apart, two ticks every six frames', () => {
    const t = [0, 16.7, 33.4, 50.1, 66.8, 83.5, 100.2, 116.9, 133.6, 150.3, 167];
    const ticks = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0];
    const s = windowStats(t, ticks, []);
    expect(s.frames).toBe(10);
    expect(s.p50).toBeCloseTo(16.7, 6);
    expect(s.p95).toBeCloseTo(16.7, 6);
    expect(s.over20).toBe(0);
    expect(s.fps).toBeCloseTo(59.88, 2); // 10 intervals over 167 ms
    expect(s.simRate).toBeCloseTo(0.898, 3); // 3 ticks in 0.167 s is 17.96 Hz against 20
  });

  it('a window with one dropped frame in five reads it in the p95 and the share over 20 and 25 ms, not the p50', () => {
    // intervals 16.7 x 8, then 33.4 x 2: the 20 intervals below are that pattern twice
    const iv = [16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 33.4, 33.4, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 33.4, 33.4];
    const t = [0];
    for (const d of iv) t.push((t[t.length - 1] as number) + d);
    const s = windowStats(t, new Array(t.length).fill(0), [80, 120]);
    expect(s.frames).toBe(20);
    expect(s.p50).toBeCloseTo(16.7, 6);
    expect(s.p95).toBeCloseTo(33.4, 6);
    expect(s.over20).toBeCloseTo(0.2, 9);
    expect(s.over25).toBeCloseTo(0.2, 9);
    expect(s.over34).toBe(0);
    expect(s.max).toBeCloseTo(33.4, 6);
    expect(s.longTasks).toBe(2);
    expect(s.longMax).toBe(120);
  });

  it('pct is the value at floor(p% of n), clamped to the last', () => {
    const s = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(pct(s, 50)).toBe(6);
    expect(pct(s, 95)).toBe(10);
    expect(pct(s, 0)).toBe(1);
    expect(pct([], 50)).toBeNaN();
  });

  it('workStats: frame() time over every frame, tick time only over the frames that ran a tick', () => {
    const draw = [4, 5, 6, 7, 8, 9, 10, 11, 12, 30];
    const tickMs = [0, 2.5, 0, 0, 3.5, 0, 0, 1.5, 0, 0];
    const ticks = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0];
    const w = workStats(draw, tickMs, ticks);
    expect(w.drawP50).toBe(9);
    expect(w.drawP95).toBe(30);
    expect(w.tickP50).toBe(2.5); // sorted [1.5, 2.5, 3.5]: a per-frame median would read 0
    expect(w.tickP95).toBe(3.5);
  });
});
