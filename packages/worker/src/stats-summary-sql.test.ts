// GH-2477: /stats/api/summary reads its per-player figures (day-2 return, the median minutes per player) in SQL, one row
// back, not one row per player ever seen. Its answer is byte-identical to the TypeScript fold it replaced, on literal
// events, with literal expected JSON (worked by hand below, never recomputed from the code under test).
import { describe, expect, it } from 'vitest';
import { summary, type StatsFilter } from './stats';
import { recorded, seedEvents, type Ev } from './stats-reads.test-helper';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 8, 20);
const all: StatsFilter = { since: 0, testersOnly: false, includeDev: false };
const beats = (player: string, n: number, t: number, extra: Partial<Ev> = {}): Ev[] => Array.from({ length: n }, (_, i) => ({ type: 'heartbeat', player, t: t + i, ...extra }));

// Odd: p1 beats 4 over two days, p2 beats 1, p3 none (a session_start), p9 a dev player with 10.
const ODD: Ev[] = [
  ...beats('p1', 3, T0),
  ...beats('p1', 1, T0 + DAY),
  ...beats('p2', 1, T0 + 10),
  { type: 'session_start', player: 'p3', t: T0 + 20 },
  ...beats('p9', 10, T0 + 30, { dev: 1 }),
];
// Even: the same and p4, a tester, with 6 beats on one day.
const EVEN: Ev[] = [...ODD, ...beats('p4', 6, T0 + 40, { tester: 'dani' })];

const answer = async (events: Ev[], f: StatsFilter) => {
  const r = recorded(seedEvents(events));
  const s = await summary(r.db, f);
  return { json: JSON.stringify(s), reads: r.reads };
};

describe('summary (GH-2477)', () => {
  it('an odd count: beats [0, 1, 4], median 1; one player back on day 2; the dev player left out', async () => {
    // 5 beats are 5 minutes: 5 * 60 / 3600 hours.
    expect((await answer(ODD, all)).json).toBe(
      '{"players":3,"sessions":3,"hoursPlayed":0.08333333333333333,"medianMinutesPerPlayer":1,"returnedDay2":1,"returnRate":0.3333333333333333}',
    );
  });

  it('an even count: beats [0, 1, 4, 6], median (1 + 4) / 2', async () => {
    expect((await answer(EVEN, all)).json).toBe(
      '{"players":4,"sessions":4,"hoursPlayed":0.18333333333333332,"medianMinutesPerPlayer":2.5,"returnedDay2":1,"returnRate":0.25}',
    );
  });

  it('dev rows in: beats [0, 1, 4, 10], median 2.5', async () => {
    expect((await answer(ODD, { ...all, includeDev: true })).json).toBe(
      '{"players":4,"sessions":4,"hoursPlayed":0.25,"medianMinutesPerPlayer":2.5,"returnedDay2":1,"returnRate":0.25}',
    );
  });

  it('a tester filter: dani alone, 6 beats on one day', async () => {
    expect((await answer(EVEN, { ...all, tester: 'dani' })).json).toBe(
      '{"players":1,"sessions":1,"hoursPlayed":0.1,"medianMinutesPerPlayer":6,"returnedDay2":0,"returnRate":0}',
    );
  });

  it('nobody: every figure 0', async () => {
    expect((await answer([], all)).json).toBe('{"players":0,"sessions":0,"hoursPlayed":0,"medianMinutesPerPlayer":0,"returnedDay2":0,"returnRate":0}');
  });

  it('three statements (the first reads the stored daily totals, GH-3004), each returning at most one row, however many players there are', async () => {
    const many: Ev[] = Array.from({ length: 40 }, (_, i) => ({ type: 'heartbeat', player: `q${i}`, t: T0 + i }));
    const { reads } = await answer(many, all);
    expect(reads.length).toBe(3);
    for (const r of reads) expect(r.rows, r.sql).toBeLessThanOrEqual(1);
  });
});
