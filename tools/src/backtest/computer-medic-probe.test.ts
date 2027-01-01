import { describe, expect, it } from 'vitest';
import { ARMS, SEED_BASE, kdfSarimCells, lineOf, play, runKey, share, shortfalls, withoutUnit, type Arm, type Run } from './computer-medic-probe';

const CELL = { map: 'tel_marum', matchup: 'kdf', winMode: null } as const;
const run = (arm: Arm, seed: number, winner: Run['winner'], fielded = arm === 'without' ? 0 : 1): Run =>
  ({ ...CELL, level: 'hard', arm, seed, winner, by: 'annihilation', ticks: 1, fielded, alive: 0, treated: 0, rejoined: 0 });
const set = (): Run[] => ARMS.flatMap((arm) => [run(arm, 1, 'kdf'), run(arm, 2, 'sarim')]);

describe('computer medic probe', () => {
  it('reads every open KDF-v-Sarim computer cell and no mirror', () => {
    expect(kdfSarimCells().map((c) => `${c.map}:${c.matchup}:${c.winMode ?? 'a'}`).sort()).toEqual([
      'tel_marum:kdf:a', 'tel_marum:sarim:a',
      'wadi_tarfan:kdf:a', 'wadi_tarfan:kdf:camp', 'wadi_tarfan:sarim:a', 'wadi_tarfan:sarim:camp',
      'wadi_tarfan_l:kdf:a', 'wadi_tarfan_l:kdf:camp', 'wadi_tarfan_l:sarim:a', 'wadi_tarfan_l:sarim:camp',
    ]);
  });

  it('refuses a set with a game missing, played twice, or fielding the wrong arm', () => {
    const cells = [CELL];
    const ok = set().map((r) => ({ ...r, seed: r.seed + SEED_BASE - 1 }));
    expect(shortfalls(cells, ['hard'], 2, SEED_BASE, ok)).toEqual([]);
    expect(shortfalls(cells, ['hard'], 2, SEED_BASE, ok.slice(1)).join()).toMatch(/1 of 6 game\(s\) not played/);
    expect(shortfalls(cells, ['hard'], 2, SEED_BASE, [...ok, ok[0]]).join()).toMatch(/played more than once/);
    const wrong = ok.map((r, i) => (i === 0 ? { ...r, fielded: 1 } : r));
    expect(shortfalls(cells, ['hard'], 2, SEED_BASE, wrong).join()).toMatch(/did not field their arm/);
  });

  it('compares a medic arm with the same seeds without it, draws left out of the share', () => {
    const runs = [run('without', 1, 'sarim'), run('held', 1, 'kdf'), run('without', 2, 'kdf'), run('held', 2, 'draw'), run('without', 3, 'kdf')];
    const line = lineOf(runs, 'held');
    expect(line).toEqual({ games: 2, without: { kdf: 1, draws: 0 }, medic: { kdf: 1, draws: 1 }, gained: 1, lost: 1 });
    expect(share(line.medic, line.games)).toBe(100);
    expect(runKey(runs[0])).toBe('tel_marum|kdf|annihilation|hard|without|1');
  });

  it('takes the medic out of an order, and drops an order that named only it', () => {
    const move = { kind: 'move', ids: [3, 9], x: 0, y: 0 } as const;
    expect(withoutUnit({ ...move, ids: [3, 9] }, 9)).toEqual({ ...move, ids: [3] });
    expect(withoutUnit({ ...move, ids: [9] }, 9)).toBeNull();
    const build = { kind: 'build', side: 0, unit: 'inf_squad', line: 0 } as const;
    expect(withoutUnit(build, 9)).toBe(build);
  });

  it('plays a real match in which only the arm differs: no medic without, one with', () => {
    expect(play(CELL, 'hard', 'without', SEED_BASE).fielded).toBe(0);
    expect(play(CELL, 'hard', 'held', SEED_BASE).fielded).toBe(1);
  }, 120_000);
});
