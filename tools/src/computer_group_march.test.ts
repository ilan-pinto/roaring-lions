// GH-1626: on Wadi Tarfan Large a Sarim computer's 2.0 tiles/s gun truck outran its 0.7 tiles/s Kornet teams across a 66-tile march and razed a
// passive human camp alone, 35 s in, at every level. Every level now marches as a group (the fast units are walked out at the slowest's pace),
// the looser the harder: Easy in step, Medium 1.15x, Hard 1.5x. The human is passive, so how long the camp lasts is the whole witness, and it falls
// Easy > Medium > Hard, none of them at the old 35 s.
// (The numbers below were read with Medium at 1.3, before GH-3156 lowered it.)
//
// WHY A MEAN. One seed cannot carry this. Against the KDF computer one seed's Medium-over-Hard lead spreads by nearly as much as the lead is, and
// the one-seed test this replaces (seed 5000, "each level 8 s ahead of the next") held on 106 of dev's 200 seeds: a coin. Any change that moves a
// hull re-tosses every seed (the two Sarim tables of GH-2990 moved the per-seed lead by a spread of 12 s and its mean by 0.9), so that test went
// red and green with changes that had nothing to do with the levels. Each lead below is the mean over a block of seeds, paired by seed.
//
// TWO KINDS OF LEAD. A level is a force (`data/computer/levels.json` withholds units from the lower levels) and a behaviour (`LEVEL_BEHAVIOUR`).
// "As shipped" compares two levels whole. "Behaviour alone" plays ONE level's force twice, once with its own row and once with the row of the
// level below it (`playMatch`'s `plays`), so the force cancels and so does much of the seed's luck: for Hard its spread is 3.2 s against the shipped lead's 8.5.
// It is the read that goes red, on every block, when a level is given the numbers of the one below it; the shipped read alone would not, because
// the larger force still leads (on seeds 6000-6199 the KDF computer's Hard leads by 10.2 s as shipped: 5.7 s is its row and 4.5 s its extra Lavi).
//
// THE NUMBERS, all from dev at 586b5549c, seconds; "sd" is the spread of ONE seed's lead:
//
//   computer  lead                                            mean    sd    read from
//   KDF       Easy over Medium, as shipped                    21.7    8.0   400 seeds, 5000-5199 and 6000-6199
//   KDF       Medium over Hard, as shipped                    10.7    8.5   400 seeds
//   KDF       Easy's row over Medium's, on Medium's force     15.0    6.2   200 seeds, 6000-6199
//   KDF       Medium's row over Hard's, on Hard's force        5.7    3.2   200 seeds
//   Sarim     Easy over Medium, as shipped                    24.8    1.0   200 seeds, 6000-6199
//   Sarim     Medium over Hard, as shipped                    31.0    0.9   200 seeds
//   Sarim     Easy's row over Medium's, on Medium's force     17.1    0.7   60 seeds, 6000-6059
//   Sarim     Medium's row over Hard's, on Hard's force       -1.1    0.4   60 seeds: NOT a lead, so not read here (below)
//
// THE LINE AND THE BLOCK. The line a lead must clear is HALF of dev's (`marginOf`). A block of n seeds reads a lead with a standard error of
// sd / sqrt(n), and n is the smallest block that puts the line `Z` (3) standard errors from each side (`seedsFor`): from dev's own lead, so a
// re-toss of dev fails that ONE lead about 1 time in 740, and from no lead at all, so a lead that is gone passes about 1 time in 740. For the KDF computer's
// Medium over Hard as shipped that is ceil((3 * 8.5 / 5.35)^2) = 23 seeds, a standard error of 1.77 s: a lead that has fallen to 2.4 s (under a
// quarter of dev's) is still caught 19 times in 20, and one at exactly half is a coin. The block starts at seed 7000, outside every seed the
// numbers were read from.
//
// A RED HERE IS NOT YET A VERDICT. The KDF room reads four leads at once, so a re-toss of dev fails SOME line more often than one line's 1 in
// 740: about 1 time in 130, by resampling dev's own seeds 6000-6199 in blocks (Medium over Hard as shipped is the weakest, 1 in 290). After a
// change that moves hulls and was not meant to touch the levels, read the red lead over 200 seeds before changing a level or a line; a lead near
// dev's mean over 200 seeds is a re-toss, and the remedy is then a larger block (`Z`), not a lower line.
//
// WHAT THIS DOES NOT HOLD. Hard's force. Give the KDF computer's Hard Medium's force and leave its row, and the shipped lead falls to about its
// row's 5.7 s against a line of 5.35: this test stays green on the block (watched). The force is `levels.json`'s, which has its own gate.
//
// NOT READ: the Sarim computer's Hard behaviour. On Hard's force its camp falls 1.1 s LATER with Hard's row than with Medium's; that room's 31 s
// Hard lead is its four extra Kornet cells and nothing else. That is the commander's to settle (GH-1626), not a line this test can hold.
import { describe, expect, it } from 'vitest';
import { playMatch } from './backtest/computer-ladder-match';

type Level = 'easy' | 'medium' | 'hard';

/** One lead as dev reads it: the mean over its seeds and the spread of a single seed's lead, in seconds. */
interface Lead {
  readonly mean: number;
  readonly sd: number;
}

/** Standard errors between the line and each of: dev's own lead, and no lead. */
const Z = 3;
/** A mean is never read off fewer seeds than this, however little a lead spreads. */
const MIN_SEEDS = 3;
const BLOCK_FIRST_SEED = 7000;
/** No level may raze the camp this early: the solo gun truck did it in 35 s. */
const SOLO_RAID_S = 45;

/** The line the mean lead over a block must clear: half of dev's. */
const marginOf = (lead: Lead): number => lead.mean / 2;
/** The smallest block that puts `marginOf` at least `Z` standard errors from dev's lead and from zero. */
const seedsFor = (lead: Lead): number => Math.max(MIN_SEEDS, Math.ceil(((Z * lead.sd) / marginOf(lead)) ** 2));

interface Room {
  /** The human's faction; the computer plays the other. */
  readonly matchup: 'sarim' | 'kdf';
  readonly computer: string;
  readonly easyOverMedium: Lead;
  readonly mediumOverHard: Lead;
  /** Medium's force: Easy's row against Medium's own. */
  readonly easyRowOverMedium: Lead;
  /** Hard's force: Medium's row against Hard's own. `null`: dev has no such lead (the header's last paragraph). */
  readonly mediumRowOverHard: Lead | null;
}

const ROOMS: readonly Room[] = [
  { matchup: 'sarim', computer: 'KDF', easyOverMedium: { mean: 21.7, sd: 8.0 }, mediumOverHard: { mean: 10.7, sd: 8.5 }, easyRowOverMedium: { mean: 15.0, sd: 6.2 }, mediumRowOverHard: { mean: 5.7, sd: 3.2 } },
  { matchup: 'kdf', computer: 'Sarim', easyOverMedium: { mean: 24.8, sd: 1.0 }, mediumOverHard: { mean: 31.0, sd: 0.9 }, easyRowOverMedium: { mean: 17.1, sd: 0.7 }, mediumRowOverHard: null },
];

const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
/** The mean over the first `n` seeds of `longer[k] - sooner[k]`. */
const leadOf = (longer: readonly number[], sooner: readonly number[], n: number): number => mean(Array.from({ length: n }, (_, k) => longer[k] - sooner[k]));

describe('GH-1626: the computer marches as a group', () => {
  it('the lines and block sizes are what the calculation gives, on literals', () => {
    // An oracle on round numbers: half of 10 is 5, and (3 * 5 / 5)^2 = 9, so 9 seeds; with a spread of 6, (3 * 6 / 5)^2 = 12.96, so 13.
    expect(marginOf({ mean: 10, sd: 5 })).toBe(5);
    expect(seedsFor({ mean: 10, sd: 5 })).toBe(9);
    expect(seedsFor({ mean: 10, sd: 6 })).toBe(13);
    // A lead that barely spreads still gets the floor.
    expect(seedsFor({ mean: 30, sd: 1 })).toBe(3);
    // A mean of differences, by seed, over the first n only.
    expect(leadOf([10, 20, 99], [4, 10, 0], 2)).toBe(8);
    // The shipped rooms, so nobody halves a block or moves a line without the spread allowing it.
    expect(ROOMS.map((r) => [r.computer, seedsFor(r.easyOverMedium), seedsFor(r.mediumOverHard), seedsFor(r.easyRowOverMedium), r.mediumRowOverHard && seedsFor(r.mediumRowOverHard)])).toEqual([
      ['KDF', 5, 23, 7, 12],
      ['Sarim', 3, 3, 3, null],
    ]);
    expect(ROOMS.map((r) => [marginOf(r.easyOverMedium), marginOf(r.mediumOverHard), marginOf(r.easyRowOverMedium), r.mediumRowOverHard && marginOf(r.mediumRowOverHard)])).toEqual([
      [10.85, 5.35, 7.5, 2.85],
      [12.4, 15.5, 8.55, null],
    ]);
  });

  for (const room of ROOMS) {
    it(`against the ${room.computer} computer the camp lasts Easy > Medium > Hard on the mean of a block of seeds, as shipped and by behaviour alone, and no level razes it at the old 35 s`, () => {
      const seconds = (level: Level, n: number, plays?: Level): number[] =>
        Array.from({ length: n }, (_, k) => playMatch('wadi_tarfan_l', level, 'passive', BLOCK_FIRST_SEED + k, { matchup: room.matchup, winMode: 'camp' }, undefined, plays).ticks / 20);
      const nEasy = seedsFor(room.easyOverMedium);
      const nHard = seedsFor(room.mediumOverHard);
      const nEasyRow = seedsFor(room.easyRowOverMedium);
      const nMediumRow = room.mediumRowOverHard === null ? 0 : seedsFor(room.mediumRowOverHard);
      const easy = seconds('easy', nEasy);
      const medium = seconds('medium', Math.max(nEasy, nHard, nEasyRow));
      const hard = seconds('hard', Math.max(nHard, nMediumRow));
      const mediumForceEasyRow = seconds('medium', nEasyRow, 'easy');
      const hardForceMediumRow = seconds('hard', nMediumRow, 'medium');
      const said = `seeds from ${BLOCK_FIRST_SEED}; easy ${easy}; medium ${medium}; hard ${hard}; medium's force with easy's row ${mediumForceEasyRow}; hard's force with medium's row ${hardForceMediumRow}`;

      // The control for `plays`: a level played with its own row is the shipped level, to the tick. Without it the behaviour reads compare two paths.
      expect(seconds('hard', 1, 'hard'), 'hard played with its own row').toEqual(hard.slice(0, 1));

      expect(leadOf(easy, medium, nEasy), `Easy over Medium as shipped, mean of ${nEasy} seeds; ${said}`).toBeGreaterThan(marginOf(room.easyOverMedium));
      expect(leadOf(medium, hard, nHard), `Medium over Hard as shipped, mean of ${nHard} seeds; ${said}`).toBeGreaterThan(marginOf(room.mediumOverHard));
      expect(leadOf(mediumForceEasyRow, medium, nEasyRow), `Easy's row over Medium's on Medium's force, mean of ${nEasyRow} seeds; ${said}`).toBeGreaterThan(marginOf(room.easyRowOverMedium));
      if (room.mediumRowOverHard !== null) {
        expect(leadOf(hardForceMediumRow, hard, nMediumRow), `Medium's row over Hard's on Hard's force, mean of ${nMediumRow} seeds; ${said}`).toBeGreaterThan(marginOf(room.mediumRowOverHard));
      }
      expect(Math.min(...easy, ...medium, ...hard), `the soonest camp to fall; ${said}`).toBeGreaterThan(SOLO_RAID_S);
    }, 600_000);
  }
});
