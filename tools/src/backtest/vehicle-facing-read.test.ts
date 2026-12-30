import { describe, expect, it } from 'vitest';
import { emptyRow } from './vehicle-facing';
import { facingReport, isWinningPlan, summaryOf, watchedRuns, type WatchedRun } from './vehicle-facing-read';

const play = (id: string, over: Partial<WatchedRun> = {}): WatchedRun => ({
  id, label: id, expect: 'victory', result: 'victory', minutes: 5, rows: [{ ...emptyRow('mbt_lavi', 0), movingTicks: 1200, legs: 2 }], ...over,
});

describe('which runs the vehicle facing report reads (GH-3311)', () => {
  it('a mission\'s own winning plan, and no control, probe or replay', () => {
    expect(isWinningPlan(play('a'))).toBe(true);
    expect(isWinningPlan(play('a', { expect: 'defeat' }))).toBe(false);
    expect(isWinningPlan(play('a', { expect: 'ongoing' }))).toBe(false);
    expect(isWinningPlan(play('a', { label: 'a (gate open)' }))).toBe(false);
  });

  it('a seed adds up its winning plans alone, and counts one that did not win', () => {
    const s = summaryOf(7, [play('b'), play('a', { result: 'defeat' }), play('a', { label: 'a (no orders)', expect: 'defeat' })]);
    expect(s).toMatchObject({ seed: 7, missions: ['a', 'b'], won: 1, minutes: 10 });
    expect(s.rows).toEqual([{ ...emptyRow('mbt_lavi', 0), movingTicks: 2400, legs: 4 }]);
  });

  it('a winning plan played twice under one name is refused, not guessed at', () => {
    expect(() => summaryOf(7, [play('a'), play('b'), play('a')])).toThrow('winning plan of a more than once');
  });

  it('a run is given its own world, not that of a run the ladder took out of its log', () => {
    const rows = (legs: number) => [{ ...emptyRow('mbt_lavi', 0), legs }];
    const log = [{ ...play('a'), endTick: 100 }, { ...play('b'), endTick: 200 }];
    // Two report-only worlds began where b's run was to go; b's own came last.
    const worlds = [{ index: 0, ticks: 100, rows: rows(1) }, { index: 1, ticks: 150, rows: rows(2) }, { index: 1, ticks: 160, rows: rows(3) }, { index: 1, ticks: 200, rows: rows(4) }];
    expect(watchedRuns(log, worlds).map((r) => [r.id, r.rows[0].legs])).toEqual([['a', 1], ['b', 4]]);
    expect(() => watchedRuns(log, worlds.slice(0, 3))).toThrow('run 1 (b) ended on tick 200, and its world on 160');
    expect(() => watchedRuns(log, worlds.slice(0, 1))).toThrow('its world on none');
  });

  it('the page says how much was played, that plans are not players, and which seeds are missing', () => {
    const page = facingReport([summaryOf(1, [play('a'), play('b')]), summaryOf(2, [play('a')])], [3]);
    expect(page.split('\n')[0]).toBe('Vehicle facing over the winning plans: 2 missions, seeds 1, 2; 3 plays, 3 won, 15 minutes of play.');
    expect(page).toContain('NO READING from seed 3: the figures leave it out.');
    expect(page).toContain('| mbt_lavi | 3.0 |');
    expect(page).toContain('These are scripted plans, not players');
    expect(page).toContain('Seed 2 played 1 of the 2 missions');
    expect(page).not.toContain('Seed 1 played');
    expect(facingReport([summaryOf(1, [play('a')])], [])).not.toContain('NO READING');
    const ran = { rows: [{ ...emptyRow('jeep', 0, true), fled: 4 }, { ...emptyRow('technical', 1, true), fled: 9 }] };
    expect(facingReport([summaryOf(1, [play('a', ran)])], [])).toContain("Left out: 4 of the player's and 9 of the enemy's");
    const bikes = { rows: [{ ...emptyRow('moto_rpg', 1, true), legs: 7 }, { ...emptyRow('technical', 1, true), legs: 2 }, { ...emptyRow('mbt_lavi', 0), legs: 50 }] };
    expect(facingReport([summaryOf(1, [play('a', bikes)])], [])).toContain("7 of 9 are moto_rpg's");
  });
});
