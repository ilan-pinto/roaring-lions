// GH-2299: the commander switch census is report-only, but its summary is quoted on GH-1921 as evidence, so the tally is held here on stubbed games:
// ahead, level and behind counted the right way round, and an empty or partial seed set (or a game that was not played) refused, never read as level.
import { describe, expect, it, vi } from 'vitest';
import { playGame, seedOf, type Cell } from './commander-probe';
import { CensusRefused, SLICE1_ON_SWITCHES, optionsOf, parseSwitch, playArm, reportOf, tallySwitch, type Arm, type CensusGame } from './commander-switch-census';

// `playArm` is the one place the two arms meet the probe, so its call is held on a stub: the rest of the probe is the real module.
vi.mock('./commander-probe', async (importOriginal) => {
  const real = await importOriginal<typeof import('./commander-probe')>();
  return { ...real, playGame: vi.fn(() => ({ status: 'played', ownUnitsEnd: 7, winner: 'undecided', by: '', ticks: 9040 })) };
});

const game = (n: number, arm: Arm, ownUnits: number, o: Partial<CensusGame> = {}): CensusGame => ({ seed: seedOf(n), arm, status: 'played', ownUnits, winner: 'undecided', by: '', ticks: 9000, ...o });
const pair = (n: number, on: number, off: number): CensusGame[] => [game(n, 'on', on), game(n, 'off', off)];
const seeds = (...ns: number[]): number[] => ns.map(seedOf);

describe('the tally', () => {
  it('counts ahead (on stands with more), level and behind (on stands with fewer), and names the seeds', () => {
    // Three of GH-1921's defend rows (seeds 1, 8, 0: 1 against 11, 12 against 9, 34 against 34) and two more.
    const games = [...pair(0, 34, 34), ...pair(1, 1, 11), ...pair(8, 12, 9), ...pair(9, 15, 9), ...pair(2, 0, 0)];
    const t = tallySwitch(games, seeds(0, 1, 8, 9, 2));
    expect(t.rows.map((r) => r.verdict)).toEqual(['level', 'behind', 'ahead', 'ahead', 'level']);
    expect(t.ahead.map((r) => r.n)).toEqual([8, 9]);
    expect(t.level.map((r) => r.n)).toEqual([0, 2]);
    expect(t.behind.map((r) => r.n)).toEqual([1]);
    expect(t.ahead.length + t.level.length + t.behind.length).toBe(5);
  });

  it('reads one unit either way as ahead or behind, not level', () => {
    const t = tallySwitch([...pair(3, 5, 4), ...pair(4, 4, 5)], seeds(3, 4));
    expect(t.rows.map((r) => r.verdict)).toEqual(['ahead', 'behind']);
  });

  it('pairs by seed and arm, whatever order the shards wrote the games in', () => {
    const games = [game(5, 'off', 2), game(6, 'on', 7), game(5, 'on', 9), game(6, 'off', 7)];
    const t = tallySwitch(games, seeds(5, 6));
    expect(t.rows.map((r) => [r.n, r.on.ownUnits, r.off.ownUnits, r.verdict])).toEqual([[5, 9, 2, 'ahead'], [6, 7, 7, 'level']]);
  });

  it('the report states the arms, lists each seed and words the summary as GH-1921 does', () => {
    const t = tallySwitch([...pair(0, 34, 34), ...pair(1, 1, 11), ...pair(8, 12, 9)], seeds(0, 1, 8));
    const text = reportOf(t, 'defend', 'stub');
    expect(text).toContain('{ defend: false }');
    expect(text).toContain('| 1 | 8919 | 1 | 11 | -10 | behind |');
    expect(text).toContain('**defend** (on against defend off), over 3 seeds: ahead on 1 (8), level on 1 (0), behind on 1 (1).');
  });
});

describe('what the tally refuses rather than reads as level', () => {
  it('an empty seed set', () => {
    expect(() => tallySwitch([], [])).toThrow(CensusRefused);
    expect(() => tallySwitch(pair(0, 3, 3), [])).toThrow(/empty/);
  });

  it('a requested seed with no games at all (fewer seeds played than asked for)', () => {
    expect(() => tallySwitch(pair(0, 3, 3), seeds(0, 1))).toThrow(/partial/);
  });

  it('a seed played in one arm and not the other, either way round', () => {
    expect(() => tallySwitch([...pair(0, 3, 3), game(1, 'on', 4)], seeds(0, 1))).toThrow(/seed 8919 has no off game/);
    expect(() => tallySwitch([...pair(0, 3, 3), game(1, 'off', 4)], seeds(0, 1))).toThrow(/seed 8919 has no on game/);
  });

  it('a game for a seed nobody asked for, a seed asked for twice, and an arm played twice', () => {
    expect(() => tallySwitch([...pair(0, 3, 3), ...pair(1, 4, 4)], seeds(0))).toThrow(/not requested/);
    expect(() => tallySwitch(pair(0, 3, 3), [seedOf(0), seedOf(0)])).toThrow(/twice/);
    expect(() => tallySwitch([...pair(0, 3, 3), game(0, 'on', 3)], seeds(0))).toThrow(/2 on games/);
  });

  it('a game that was not played (its 0 units are not a reading)', () => {
    expect(() => tallySwitch([game(0, 'on', 0, { status: 'error', note: 'boom' }), game(0, 'off', 0)], seeds(0))).toThrow(/not played \(error: boom\)/);
    expect(() => tallySwitch([game(0, 'on', 0), game(0, 'off', 0, { status: 'unsupported' })], seeds(0))).toThrow(/not played/);
  });
});

describe('the switch', () => {
  it('takes a switch slice 1 plays on, and the off arm is exactly that switch off', () => {
    expect(parseSwitch('defend')).toBe('defend');
    expect(parseSwitch('guard')).toBe('guard');
    expect(optionsOf('on', 'guard')).toEqual({});
    expect(optionsOf('off', 'guard')).toEqual({ guard: false });
    expect(optionsOf('off', 'defend')).toEqual({ defend: false });
  });

  it('refuses a missing switch, an unknown one, and one slice 1 already plays off (its off arm would be its on arm)', () => {
    expect(() => parseSwitch(undefined)).toThrow(CensusRefused);
    expect(() => parseSwitch('defned')).toThrow(CensusRefused);
    for (const off of ['scout', 'counter', 'retreat', 'mass', 'group']) expect(() => parseSwitch(off), off).toThrow(/already off/);
    expect([...SLICE1_ON_SWITCHES].sort()).toEqual(['defend', 'guard', 'produce', 'takeZones', 'zones']);
  });
});

describe('playArm (the arms as the probe is asked to play them)', () => {
  const cell = { map: 'wadi_tarfan', matchup: 'sarim', winMode: null, commanderSeat: 0, baseline: 'rush' } as unknown as Cell;
  it('ON is slice 1 with nothing added; OFF is slice 1 with exactly that switch false; the record is the probe\'s', () => {
    const stub = vi.mocked(playGame);
    stub.mockClear();
    const on = playArm(cell, 1000, 'on', 'guard', 9000);
    const off = playArm(cell, 1000, 'off', 'guard', 9000);
    expect(stub.mock.calls[0]).toEqual([cell, 1000, { commander: 'slice1', capTicks: 9000, options: {} }]);
    expect(stub.mock.calls[1]).toEqual([cell, 1000, { commander: 'slice1', capTicks: 9000, options: { guard: false } }]);
    expect(on).toMatchObject({ seed: 1000, arm: 'on', status: 'played', ownUnits: 7 });
    expect(off).toMatchObject({ seed: 1000, arm: 'off', ownUnits: 7 });
  });
});
