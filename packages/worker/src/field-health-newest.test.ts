// GH-2528: at their row cap the field-health panels count the NEWEST rows of the window (by the event's own t), not the
// first rows storage happens to hold (the oldest); below the cap the answer is the same, byte for byte, as before.
import { describe, expect, it } from 'vitest';
import { handleIngest } from './ingest';
import { fieldHealth } from './field-health';
import { openTestD1 } from './test-d1';
import { metered, newMeter } from './test-d1-meter';
import type { Env } from './d1';
import type { StatsFilter } from './stats';

const T0 = Date.UTC(2026, 10, 15);
const ALL: StatsFilter = { since: 0, testersOnly: false, includeDev: false };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ev = (s: number, t: number, extra: Record<string, unknown>) => ({ v: 1, player: id(1), session: id(1000 + s), build: '1.0.0', t, ...extra });
const err = (s: number, t: number, hash: string, message: string, name = 'TypeError') => ev(s, t, { type: 'client_error', name, message, hash });
const perf = (t: number, p50: number) => ev(9, t, { type: 'perf_sample', mission: 'm1', units: 100, preset: 'high', backend: 'webgl2', gpu: 'Apple M3', frames: 3000, p50, p95: p50 + 1, p99: p50 + 2 });
const boot = (t: number, ttffMs: number) => ev(9, t, { type: 'boot', ttffMs, backend: 'webgl2', preset: 'high' });

/** Each event in its own request, received when the clock says: storage order is arrival order. */
async function seeded() {
  const db = openTestD1();
  const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
  // Legacy rows, in the table the view reads first: the oldest crash, and two crashes a later batch shares a stack with.
  const legacy = (t: number, hash: string, message: string, receivedAt = t) =>
    db
      .prepare('INSERT INTO events (type, player, session, tester, build, mission, t, received_at, dev, payload) VALUES (?, ?, ?, NULL, ?, NULL, ?, ?, 0, ?)')
      .bind('client_error', id(1), id(1001), '1.0.0', t, receivedAt, JSON.stringify({ type: 'client_error', name: 'Error', message, hash }))
      .run();
  await legacy(T0 - 100, 'dddddddd', 'legacy');
  await legacy(T0 - 90, 'ffffffff', 'legacy f');
  await legacy(T0 - 80, 'abababab', 'legacy ab');
  // A legacy row stamped as received late, whose stack a batch stored after it shares with an earlier receipt: storage
  // order and receipt order disagree, and the name shown follows storage, the legacy row's.
  await legacy(T0 - 70, 'efefefef', 'legacy ef', T0 + 500);
  const FUTURE = T0 + 400 * 86_400_000; // a client clock more than a year ahead
  const arrivals: [Record<string, unknown>, number][] = [
    [err(1, T0, 'aaaaaaaa', 'first message'), T0],
    [err(2, T0 + 1, 'aaaaaaaa', 'second message'), T0 + 1], // the same stack, a newer message: the oldest one is shown
    [err(3, T0 + 2, 'bbbbbbbb', 'b', 'RangeError'), T0 + 2],
    [err(4, T0 + 3, 'cccccccc', 'c'), T0 + 3],
    [err(5, T0 - 50, 'eeeeeeee', 'late'), T0 + 100], // an old crash that arrived last (an offline client): old by t
    [perf(T0, 10), T0], [perf(T0 + 1, 20), T0 + 1], [perf(T0 + 2, 30), T0 + 2], [perf(T0 + 3, 40), T0 + 3],
    [boot(T0, 1000), T0], [boot(T0 + 1, 2000), T0 + 1], [boot(T0 + 2, 3000), T0 + 2], [boot(T0 + 3, 4000), T0 + 3],
    [perf(T0 - 50, 90), T0 + 100], [boot(T0 - 50, 9000), T0 + 100], // old by t, arrived last
    // The same stacks as two legacy rows, in batches: one older by t that arrived late, one tied with its legacy row on t.
    // The name shown stays the one storage meets first, the legacy row's, as before.
    [err(6, T0 - 95, 'ffffffff', 'offline f'), T0 + 100],
    [err(6, T0 - 80, 'abababab', 'batch ab'), T0 + 100],
    [err(8, T0 - 75, 'efefefef', 'batch ef'), T0 - 300],
    // Stamped a year ahead by a wrong clock, received before everything else: old, not newest.
    [err(7, FUTURE, 'cdcdcdcd', 'future'), T0 - 200], [perf(FUTURE, 50), T0 - 200], [boot(FUTURE, 5000), T0 - 200],
  ];
  // A player of its own per request: one player's requests a day are budgeted, and the ingest answers 204 when it drops one;
  // so every row is counted in below (the four legacy rows too).
  for (const [i, [e, now]] of arrivals.entries()) {
    await handleIngest(new Request('https://g.dev/api/events', { method: 'POST', body: JSON.stringify({ events: [{ ...e, player: id(100 + i) }] }) }), env, now);
  }
  const stored = (await db.prepare('SELECT COUNT(*) AS n FROM events_all').first<{ n: number }>())?.n;
  expect(stored).toBe(arrivals.length + 4);
  return db;
}

describe('field health reads the newest rows under its cap (GH-2528)', () => {
  it('below the cap: the answer, byte for byte, as before (this literal is what the code before GH-2528 answers)', async () => {
    expect(JSON.stringify(await fieldHealth(await seeded(), ALL))).toBe(
      '{"sessions":9,"crashedSessions":8,"crashFreeRate":0.1111111111111111,"topErrors":[{"hash":"aaaaaaaa","name":"TypeError","message":"first message","count":2,"sessions":2},{"hash":"abababab","name":"Error","message":"legacy ab","count":2,"sessions":2},{"hash":"efefefef","name":"Error","message":"legacy ef","count":2,"sessions":2},{"hash":"ffffffff","name":"Error","message":"legacy f","count":2,"sessions":2},{"hash":"bbbbbbbb","name":"RangeError","message":"b","count":1,"sessions":1},{"hash":"cccccccc","name":"TypeError","message":"c","count":1,"sessions":1},{"hash":"cdcdcdcd","name":"TypeError","message":"future","count":1,"sessions":1},{"hash":"dddddddd","name":"Error","message":"legacy","count":1,"sessions":1},{"hash":"eeeeeeee","name":"TypeError","message":"late","count":1,"sessions":1}],"frames":[{"family":"Apple M3","samples":6,"sessions":1,"p50":35,"p95":36,"p99":37,"medianUnits":100}],"boot":{"n":6,"medianMs":3500,"p95Ms":9000},"capped":false}'
    );
  });

  it('at a cap of 2: the two newest of each kind by t (not a legacy row, not a late arrival, not a stamp a year ahead), and capped', async () => {
    const h = await fieldHealth(await seeded(), ALL, 2);
    expect(h.topErrors).toEqual([
      { hash: 'bbbbbbbb', name: 'RangeError', message: 'b', count: 1, sessions: 1 },
      { hash: 'cccccccc', name: 'TypeError', message: 'c', count: 1, sessions: 1 },
    ]);
    expect(h.frames).toEqual([{ family: 'Apple M3', samples: 2, sessions: 1, p50: 35, p95: 36, p99: 37, medianUnits: 100 }]);
    expect(h.boot).toEqual({ n: 2, medianMs: 3500, p95Ms: 4000 });
    expect(h.capped).toBe(true);
    // The window's counts are not capped.
    expect(h).toMatchObject({ sessions: 9, crashedSessions: 8 });
  });

  it('at a cap of 3 the third newest is the newer aaaaaaaa row alone, so its message is the one shown', async () => {
    const h = await fieldHealth(await seeded(), ALL, 3);
    expect(h.topErrors[0]).toEqual({ hash: 'aaaaaaaa', name: 'TypeError', message: 'second message', count: 1, sessions: 1 });
  });

  for (const kind of ['client_error', 'perf_sample', 'boot']) {
    it(`capped when ${kind} alone has exactly the cap's rows (2), and not at a cap of 3`, async () => {
      const db = openTestD1();
      const row = db.prepare('INSERT INTO events (type, player, session, tester, build, mission, t, received_at, dev, payload) VALUES (?, ?, ?, NULL, ?, NULL, ?, ?, 0, ?)');
      for (const [type, n] of [['client_error', 1], ['perf_sample', 1], ['boot', 1], [kind, 1]] as const) {
        for (let i = 0; i < n; i++) await row.bind(type, id(1), id(1001), '1.0.0', T0 + i, T0 + i, JSON.stringify({ type })).run();
      }
      expect((await fieldHealth(db, ALL, 2)).capped).toBe(true);
      expect((await fieldHealth(db, ALL, 3)).capped).toBe(false);
    });
  }

  it('four statements, as before', async () => {
    const meter = newMeter();
    await fieldHealth(metered(await seeded(), meter), ALL);
    expect(meter.n).toBe(4);
  });
});
