import { describe, expect, it } from 'vitest';
import { SEED_BASE, armsOf, kdfSarimCells, lineOf, play, runKey, share, shortfalls, tables, type Arm, type Run } from './computer-medic-probe';

const CELL = { map: 'tel_marum', matchup: 'kdf', winMode: null } as const;
const run = (arm: Arm, seed: number, winner: Run['winner'], fielded = arm === 'without' ? 0 : 1): Run =>
  ({ ...CELL, level: 'hard', arm, seed, winner, by: 'annihilation', ticks: 1, fielded, alive: 0, ordered: arm === 'marched' ? 3 : 0, treated: 0, rejoined: 0 });
const set = (): Run[] => armsOf(CELL).flatMap((arm) => [run(arm, 1, 'kdf'), run(arm, 2, 'sarim')]);

describe('computer medic probe', () => {
  it('reads every open KDF-v-Sarim computer cell and no mirror', () => {
    expect(kdfSarimCells().map((c) => `${c.map}:${c.matchup}:${c.winMode ?? 'a'}`).sort()).toEqual([
      'tel_marum:kdf:a', 'tel_marum:sarim:a',
      'wadi_tarfan:kdf:a', 'wadi_tarfan:kdf:camp', 'wadi_tarfan:sarim:a', 'wadi_tarfan:sarim:camp',
      'wadi_tarfan_l:kdf:a', 'wadi_tarfan_l:kdf:camp', 'wadi_tarfan_l:sarim:a', 'wadi_tarfan_l:sarim:camp',
    ]);
  });

  it('plays the sent-forward reading only where the player is KDF: elsewhere the only medic is the computer\'s, which ships held', () => {
    expect(armsOf({ matchup: 'kdf' })).toEqual(['without', 'held', 'marched']);
    expect(armsOf({ matchup: 'sarim' })).toEqual(['without', 'held']);
  });

  it('refuses a set with a game missing, played twice, fielding the wrong arm or handling the medic wrongly', () => {
    const cells = [CELL];
    const ok = set().map((r) => ({ ...r, seed: r.seed + SEED_BASE - 1 }));
    expect(shortfalls(cells, ['hard'], 2, SEED_BASE, ok)).toEqual([]);
    expect(shortfalls(cells, ['hard'], 2, SEED_BASE, ok.slice(1)).join()).toMatch(/1 of 6 game\(s\) not played/);
    expect(shortfalls(cells, ['hard'], 2, SEED_BASE, [...ok, ok[0]]).join()).toMatch(/played more than once/);
    const wrong = ok.map((r, i) => (i === 0 ? { ...r, fielded: 1 } : r));
    expect(shortfalls(cells, ['hard'], 2, SEED_BASE, wrong).join()).toMatch(/did not field their arm/);
    // A held medic that was ordered, and a sent-forward one that never was.
    for (const arm of ['held', 'marched'] as const) {
      const moved = ok.map((r) => (r.arm === arm && r.seed === SEED_BASE ? { ...r, ordered: arm === 'held' ? 1 : 0 } : r));
      expect(shortfalls(cells, ['hard'], 2, SEED_BASE, moved).join()).toMatch(/did not handle the medic as their arm says/);
    }
  });

  it('compares a medic arm with the same seeds without it, draws left out of the share', () => {
    const runs = [run('without', 1, 'sarim'), run('held', 1, 'kdf'), run('without', 2, 'kdf'), run('held', 2, 'draw'), run('without', 3, 'kdf')];
    const line = lineOf(runs, 'held');
    expect(line).toEqual({ games: 2, without: { kdf: 1, draws: 0 }, medic: { kdf: 1, draws: 1 }, gained: 1, lost: 1 });
    expect(share(line.medic, line.games)).toBe(100);
    expect(runKey(runs[0])).toBe('tel_marum|kdf|annihilation|hard|without|1');
  });

  it('prints a table for each reading, each against the same seeds without the medic', () => {
    const text = tables(set());
    expect(text).toMatch(/## As shipped[^#]*\| ALL \| 2 \| 50\.0% \| 50\.0% \|/);
    expect(text).toMatch(/## The stand-in sends[^#]*\| ALL \| 2 \| 50\.0% \| 50\.0% \|/);
    expect(tables(set().filter((r) => r.arm !== 'marched'))).not.toMatch(/The stand-in sends/);
  });

  it('plays real matches: the computer never orders its medic, and only the sent-forward stand-in orders the player\'s', () => {
    // The player is Sarim, so the only medic is the computer's: this is the shipped seat, as `offlineMatch` arms it.
    const theirs = play({ map: 'tel_marum', matchup: 'sarim', winMode: null }, 'hard', 'held', SEED_BASE);
    expect([theirs.fielded, theirs.ordered]).toEqual([1, 0]);
    expect(play(CELL, 'hard', 'without', SEED_BASE).fielded).toBe(0);
    const held = play(CELL, 'hard', 'held', SEED_BASE);
    const marched = play(CELL, 'hard', 'marched', SEED_BASE);
    expect([held.fielded, held.ordered, marched.fielded]).toEqual([1, 0, 1]);
    expect(marched.ordered).toBeGreaterThan(0);
  }, 120_000);
});
