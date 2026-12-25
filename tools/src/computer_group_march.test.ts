// GH-1626: on Wadi Tarfan Large a Sarim computer's 2.0 tiles/s gun truck outran its 0.7 tiles/s Kornet teams across a 66-tile march and razed a
// passive human camp alone, 35 s in, at every level. Every level now marches as a group (the fast units are walked out at the slowest's pace),
// the looser the harder: Easy in step, Medium 1.15x, Hard 1.5x. One real match per level and matchup, the human passive: how long the camp lasts is
// the whole witness, and it falls Easy > Medium > Hard, none of them at the old 35 s.
import { describe, expect, it } from 'vitest';
import { playMatch } from './backtest/computer-ladder-match';

const SEED = 5000;
const LEVELS = ['easy', 'medium', 'hard'] as const;

describe('GH-1626: the computer marches as a group', () => {
  for (const matchup of ['kdf', 'sarim'] as const) {
    it(`the camp lasts Easy > Medium > Hard against the ${matchup === 'kdf' ? 'Sarim' : 'KDF'} computer, and no level razes it at the old 35 s`, () => {
      const s = LEVELS.map((level) => playMatch('wadi_tarfan_l', level, 'passive', SEED, { matchup, winMode: 'camp' }).ticks / 20);
      expect(s[0], `easy ${s}`).toBeGreaterThan(s[1] + 8);
      expect(s[1], `medium ${s}`).toBeGreaterThan(s[2] + 8);
      expect(s[2], `hard ${s}`).toBeGreaterThan(45);
    }, 120_000);
  }
});
