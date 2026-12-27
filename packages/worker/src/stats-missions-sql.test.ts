// GH-2479: /stats/api/missions and the funnel aggregate in SQL over the campaign list. No read returns a row per event,
// none returns a row for a mission id outside the campaign, and both answers are unchanged, on literal events with
// literal expected values (worked by hand below).
import { describe, expect, it } from 'vitest';
import { funnel, missions, type StatsFilter } from './stats';
import { recorded, seedEvents, type Ev } from './stats-reads.test-helper';

const T0 = Date.UTC(2026, 8, 20);
const all: StatsFilter = { since: 0, testersOnly: false, includeDev: false };
const B = 'beit_sahwan_breach'; // target 5 minutes
const R = 'beit_sahwan_1_recon'; // target 7 minutes
const F = 'beit_sahwan_2_foothold'; // target 7 minutes
const C = 'beit_sahwan_3_clearance';
let clock = T0;
const at = (): number => clock++;
const start = (player: string, mission: string, extra: Partial<Ev> = {}): Ev => ({ type: 'mission_start', player, mission, t: at(), ...extra });
const end = (player: string, mission: string, payload: Record<string, unknown>, extra: Partial<Ev> = {}): Ev => ({ type: 'mission_end', player, mission, t: at(), payload, ...extra });
const failed = (player: string, mission: string, objective: string, extra: Partial<Ev> = {}): Ev => ({ type: 'objective', player, mission, t: at(), payload: { objective, status: 'failed' }, ...extra });
const dani = { tester: 'dani' };

const EVENTS: Ev[] = [
  // Breach: four starts; three wins (ticks 3600, 6000, 7200: an odd count, median 6000 ticks = 5 minutes) and two
  // losses whose causes tie 1-1: withdrawn sorts after objective:survive_relief by name, and is listed before it
  // (`causesOf`), so it is the top cause; ROE 80, 60, 100, 40, 20 (mean 60).
  start('a', B, dani), start('b', B, dani), start('c', B), start('d', B),
  end('a', B, { result: 'victory', tick: 6000, roe: 80 }, dani),
  end('b', B, { result: 'victory', tick: 7200, roe: 60 }, dani),
  end('c', B, { result: 'victory', tick: 3600, roe: 100 }),
  end('d', B, { result: 'defeat', cause: 'withdrawn', tick: 900, roe: 40 }),
  end('e', B, { result: 'defeat', cause: 'objective:survive_relief', tick: 950, roe: 20 }),
  failed('d', B, 'evac_settlements'), failed('d', B, 'evac_settlements'), failed('a', B, 'survive_relief', dani),
  // Recon: two starts, two wins (ticks 2400 and 4800: an even count, median (2 + 4) / 2 = 3 minutes), ROE 90 and 70.
  start('f', R), start('g', R),
  end('f', R, { result: 'victory', tick: 2400, roe: 90 }),
  end('g', R, { result: 'victory', tick: 4800, roe: 70 }),
  // Foothold: one start, five losses: two with an empty cause (no cause), force_destroyed, then withdrawn twice. The count wins over
  // the place in the list: withdrawn. ROE 0, 0, 10, 20, 30 (mean 12).
  start('h', F),
  end('h', F, { result: 'defeat', cause: '', tick: 50, roe: 0 }),
  end('h', F, { result: 'defeat', cause: '', tick: 60, roe: 0 }),
  end('h', F, { result: 'defeat', cause: 'force_destroyed', tick: 100, roe: 10 }),
  end('h', F, { result: 'defeat', cause: 'withdrawn', tick: 200, roe: 20 }),
  end('h', F, { result: 'defeat', cause: 'withdrawn', tick: 300, roe: 30 }),
  // Clearance: an end and no start: not listed (a mission is listed when it was started).
  end('i', C, { result: 'victory', tick: 1200, roe: 50 }),
  // A dev player on recon: never counted.
  start('x', R, { dev: 1 }), end('x', R, { result: 'victory', tick: 120000, roe: 0 }, { dev: 1 }),
  // Ten mission ids no campaign has, each started, ended and failed: never shown, never returned by a read.
  ...Array.from({ length: 10 }, (_, i) => `zz_${i}`).flatMap((m) => [start('z', m), end('z', m, { result: 'victory', tick: 60, roe: 1, cause: 'forged' }), failed('z', m, 'forged')]),
];

describe('missions (GH-2479)', () => {
  it('per mission: attempts, wins, win rate, median win minutes (odd and even), the top cause of a tie, mean ROE, the most failed objective', async () => {
    expect(await missions(seedEvents(EVENTS), all)).toEqual([
      { mission: B, attempts: 4, wins: 3, winRate: 0.6, medianWinMinutes: 5, targetMinutes: 5, topCause: 'withdrawn', meanRoe: 60, mostFailedObjective: 'evac_settlements' },
      { mission: R, attempts: 2, wins: 2, winRate: 1, medianWinMinutes: 3, targetMinutes: 7, topCause: null, meanRoe: 80, mostFailedObjective: null },
      { mission: F, attempts: 1, wins: 0, winRate: 0, medianWinMinutes: null, targetMinutes: 7, topCause: 'withdrawn', meanRoe: 12, mostFailedObjective: null },
    ]);
  });

  it('a tester filter: dani played breach alone, two wins (median (5 + 6) / 2), ROE 80 and 60, and failed survive_relief', async () => {
    expect(await missions(seedEvents(EVENTS), { ...all, tester: 'dani' })).toEqual([
      { mission: B, attempts: 2, wins: 2, winRate: 1, medianWinMinutes: 5.5, targetMinutes: 5, topCause: null, meanRoe: 70, mostFailedObjective: 'survive_relief' },
    ]);
  });

  it('the stored daily totals (GH-3004), then two statements, none returning a row per event or a row for a forged mission', async () => {
    const r = recorded(seedEvents(EVENTS));
    await missions(r.db, all);
    expect(r.reads.map((x) => x.rows)).toEqual([1, 4, 3]); // the cursor; the four campaign missions; the three somebody won
  });
});

describe('funnel (GH-2479)', () => {
  it('started and won by distinct players, in campaign order, every campaign mission listed and no forged one', async () => {
    const f = await funnel(seedEvents(EVENTS), all);
    expect(f.length).toBe(49);
    expect(f.slice(0, 5)).toEqual([
      { mission: 'beit_sahwan_0_tutorial', started: 0, won: 0 },
      { mission: B, started: 4, won: 3 },
      { mission: R, started: 2, won: 2 },
      { mission: F, started: 1, won: 0 },
      { mission: C, started: 0, won: 1 },
    ]);
    expect(f.some((x) => x.mission.startsWith('zz_'))).toBe(false);
  });

  it('one statement, returning a row per campaign mission played (four), not one per forged id', async () => {
    const r = recorded(seedEvents(EVENTS));
    await funnel(r.db, all);
    expect(r.reads.length).toBe(1);
    expect(r.reads[0]?.rows).toBe(4);
  });
});

describe('missions (GH-2479, the Opus read)', () => {
  const T = Date.UTC(2026, 9, 1);
  const lossAt = (t: number, cause: string): Ev => ({ type: 'mission_end', player: 'q', mission: B, t, payload: { result: 'defeat', cause, tick: 100, roe: 50 } });

  it('a legacy mission_start row whose payload is not JSON still counts as an attempt, and the panel answers', async () => {
    const db = seedEvents([lossAt(T + 1, 'withdrawn')]) as ReturnType<typeof seedEvents> & { raw: { prepare(sql: string): { run(...a: unknown[]): unknown } } };
    db.raw
      .prepare('INSERT INTO events (type, player, session, tester, build, mission, t, received_at, dev, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('mission_start', 'q', 's-q', null, '0.0.0', B, T, T, 0, '{not json');
    expect(await missions(db, all)).toEqual([
      { mission: B, attempts: 1, wins: 0, winRate: 0, medianWinMinutes: null, targetMinutes: 5, topCause: 'withdrawn', meanRoe: 50, mostFailedObjective: null },
    ]);
  });

  it('a name no mission has is counted beside the top cause, never as it', async () => {
    const events = [lossAt(T + 1, 'withdrawn'), lossAt(T + 5, 'zz_new'), lossAt(T + 6, 'zz_new'), lossAt(T + 10, 'objective:hvt_seen'), start('q', B)];
    const [row] = await missions(seedEvents(events), all);
    expect(row).toMatchObject({ topCause: 'withdrawn', otherCauses: 3 });
  });
});

