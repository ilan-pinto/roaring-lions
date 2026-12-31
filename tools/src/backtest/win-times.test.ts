// GH-3335: the win-time record, on fixed input. It gates the READING, never a shipped time.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compare, recordWinTimes, render, winTimes, writeRefusal, type WinTimes } from './win-times';

const SEEDS = [424242, 1, 2, 3];
type Run = { label: string; expect: 'victory' | 'defeat'; result: 'victory' | 'defeat'; minutes: number };
const won = (label: string, seconds: number): Run => ({ label, expect: 'victory', result: 'victory', minutes: seconds / 60 });
const lost = (label: string): Run => ({ label, expect: 'victory', result: 'defeat', minutes: 9 });
/** `perSeed[k]` is what seed `SEEDS[k]` ran. */
const runs = (...perSeed: Run[][]): Map<number, Run[]> => new Map(perSeed.map((r, k) => [SEEDS[k], r]));

const file = (lines: Record<string, [number, number, number]>): WinTimes => ({
  note: '',
  seeds: 4,
  lines: Object.fromEntries(Object.entries(lines).map(([l, [fastest_s, middle_s, slowest_s]]) => [l, { wins: 4, fastest_s, middle_s, slowest_s }])),
});

afterEach(() => vi.restoreAllMocks());

describe('the record of how long each winning plan takes (GH-3335)', () => {
  it('reads the fastest, middle and slowest winning run of each swept line', () => {
    const control: Run = { label: 'a (no orders)', expect: 'defeat', result: 'defeat', minutes: 1 };
    const got = winTimes(
      SEEDS,
      runs(
        [won('a', 100), won('b', 50), won('a (max tier)', 1), control, lost('c')],
        [won('a', 130), lost('b'), lost('c')],
        [won('a', 90), won('b', 70), lost('c')],
        [won('a', 200), won('b', 60), lost('c')]
      )
    );
    expect(got.seeds).toBe(4);
    expect(got.lines).toEqual({
      a: { wins: 4, fastest_s: 90, middle_s: 115, slowest_s: 200 },
      b: { wins: 3, fastest_s: 50, middle_s: 60, slowest_s: 70 },
      c: { wins: 0 },
    });
  });

  it('puts a doubled mission at the top and names a missing line', () => {
    const then = file({ steady: [100, 110, 120], slower: [100, 100, 100], doubled: [100, 100, 100], halved_less: [100, 100, 100], vanished: [60, 60, 60] });
    const now = file({ steady: [100, 110, 120], slower: [140, 150, 160], doubled: [200, 200, 200], halved_less: [70, 70, 70], fresh_line: [30, 30, 30] });
    const c = compare(then, now);
    expect(c.moved.map((m) => m.label)).toEqual(['doubled', 'slower', 'halved_less', 'steady']);
    expect(c.gone).toEqual(['vanished']);
    expect(c.added).toEqual(['fresh_line']);
    const text = render(c);
    expect(text.split('\n').find((l) => l.startsWith('| ') && !l.startsWith('| line'))).toBe('| doubled | 100 -> 200 | +100% | 100 -> 200 | 100 -> 200 | 4 |');
    expect(text).toContain('Gone: vanished');
    expect(text).toContain('New: fresh_line');
    expect(text).toContain('4 line(s) compared, 3 moved;');
  });

  it('ranks half as long with twice as long, and above a smaller rise', () => {
    const then = file({ up_half: [100, 100, 100], half: [100, 100, 100] });
    const now = file({ up_half: [150, 150, 150], half: [50, 50, 50] });
    expect(compare(then, now).moved.map((m) => m.label)).toEqual(['half', 'up_half']);
  });

  it('breaks a tie on the middle by the ends', () => {
    const then = file({ a: [100, 100, 100], b: [100, 100, 100] });
    const now = file({ a: [100, 100, 100], b: [100, 100, 300] });
    expect(compare(then, now).moved.map((m) => m.label)).toEqual(['b', 'a']);
  });

  it('names a line with no win to compare instead of dropping it', () => {
    const then = file({ a: [100, 100, 100] });
    const now: WinTimes = { note: '', seeds: 4, lines: { a: { wins: 0 } } };
    const text = render(compare(then, now));
    expect(text).toContain('No win to compare: a (wins 4 -> 0)');
  });

  const full = runs([won('a', 1)], [won('a', 2)], [won('a', 3)], [won('a', 4)]);

  it('refuses a partial sweep and a sweep with a failed seed', () => {
    expect(writeRefusal(SEEDS, full, [], false)).toBeUndefined();
    expect(writeRefusal(SEEDS, full, [], true)).toContain('PT_PLAN_SWEEP=0');
    expect(writeRefusal(SEEDS, full, [2], false)).toContain('1 seed(s) failed (2)');
    expect(writeRefusal(SEEDS, runs([won('a', 1)], [won('a', 2)]), [], false)).toContain('2 seed(s) failed (2, 3)');
  });

  it('writes only with --win-times, and nothing when it refuses', () => {
    const dir = mkdtempSync(join(tmpdir(), 'win-times-'));
    const path = join(dir, 'win_times.json');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(recordWinTimes(['node', 'playtest.ts'], SEEDS, full, [], false, path)).toBe(false);
      expect(recordWinTimes(['node', 'playtest.ts', '--min-win'], SEEDS, full, [2], true, path)).toBe(false);
      expect(log).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(recordWinTimes(['--win-times'], SEEDS, full, [2], false, path)).toBe(true);
      expect(existsSync(path)).toBe(false);
      expect(recordWinTimes(['--win-times'], SEEDS, full, [], false, path)).toBe(false);
      expect((JSON.parse(readFileSync(path, 'utf8')) as WinTimes).lines.a).toEqual({ wins: 4, fastest_s: 1, middle_s: 2.5, slowest_s: 4 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
