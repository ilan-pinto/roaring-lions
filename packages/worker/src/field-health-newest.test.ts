// GH-2528, GH-3004: the field-health answer on a literal store, byte for byte. Which events it reads, the newest stored, is
// `recent-events.test.ts`'s.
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

describe('the field-health answer (GH-2528)', () => {
  it('the answer, byte for byte (this literal is what the code before GH-2528 answers)', async () => {
    expect(JSON.stringify(await fieldHealth(await seeded(), ALL))).toBe(
      '{"sessions":9,"crashedSessions":8,"crashFreeRate":0.1111111111111111,"topErrors":[{"hash":"aaaaaaaa","name":"TypeError","message":"first message","count":2,"sessions":2},{"hash":"abababab","name":"Error","message":"legacy ab","count":2,"sessions":2},{"hash":"efefefef","name":"Error","message":"legacy ef","count":2,"sessions":2},{"hash":"ffffffff","name":"Error","message":"legacy f","count":2,"sessions":2},{"hash":"bbbbbbbb","name":"RangeError","message":"b","count":1,"sessions":1},{"hash":"cccccccc","name":"TypeError","message":"c","count":1,"sessions":1},{"hash":"cdcdcdcd","name":"TypeError","message":"future","count":1,"sessions":1},{"hash":"dddddddd","name":"Error","message":"legacy","count":1,"sessions":1},{"hash":"eeeeeeee","name":"TypeError","message":"late","count":1,"sessions":1}],"frames":[{"family":"Apple M3","samples":6,"sessions":1,"p50":35,"p95":36,"p99":37,"medianUnits":100}],"boot":{"n":6,"medianMs":3500,"p95Ms":9000}}'
    );
  });

  it('five statements: the four, and the stored daily totals (GH-3004)', async () => {
    const meter = newMeter();
    await fieldHealth(metered(await seeded(), meter), ALL);
    expect(meter.n).toBe(5);
  });
});
