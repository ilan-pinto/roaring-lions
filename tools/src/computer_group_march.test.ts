// GH-1626: on Wadi Tarfan Large a Sarim computer's 2.0 tiles/s gun truck outran its 0.7 tiles/s Kornet teams across a 66-tile march and razed a
// passive human camp alone, 35 s in, at every level. Easy and Medium now march as a group (the fast units hold at home until the slowest could be
// on its way); Hard marches as it always did. One real match, the human passive, per level: how long the camp lasts is the whole witness.
import { describe, expect, it } from 'vitest';
import { playMatch } from './backtest/computer-ladder-match';

const CELL = { matchup: 'kdf', winMode: 'camp' } as const;
const SEED = 5000;
const seconds = (ticks: number): number => ticks / 20;

describe('GH-1626: the computer marches as a group on Easy and Medium', () => {
  const fell = (level: 'easy' | 'medium' | 'hard'): { by: string; s: number; verdict: string } => {
    const r = playMatch('wadi_tarfan_l', level, 'passive', SEED, CELL);
    return { by: r.by, s: seconds(r.ticks), verdict: r.verdict };
  };

  it('Hard still sends the gun truck alone: the camp falls at about 35 s', () => {
    const h = fell('hard');
    expect(h.s).toBeGreaterThan(30);
    expect(h.s).toBeLessThan(45);
  });

  it('Easy and Medium hold the fast units back: the camp outlasts Hard by at least a minute', () => {
    const h = fell('hard').s;
    for (const level of ['easy', 'medium'] as const) {
      const r = fell(level);
      expect(r.s, `${level} fell at ${r.s} s`).toBeGreaterThan(h + 60);
    }
  }, 120_000);
}, 120_000);
