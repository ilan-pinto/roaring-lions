/**
 * GH-3129: what POST /api/events answers a request the address's day count or the count for all refused. It is the answer it always
 * gave, a 204 with no body, plus `retry-after` with the whole seconds to the next UTC day. A request only the player's own count
 * refused keeps the bare 204: the request names its player, and the answer must not tell its sender about that player's day. A page that reads it sends no more reports until then
 * (`packages/app/src/telemetry/send-rest.ts`); a page that does not, and every beacon, sees what it always saw.
 *
 * Times and expected seconds are literals worked out by hand, never `secondsToNextDay`: importing it would move the test with the
 * mutation it must catch.
 */
import { describe, expect, it } from 'vitest';
import { handleIngest, INGEST_DAY } from './ingest';
import { openTestD1 } from './test-d1';
import type { D1Like, D1Stmt, Env, RateLimiter } from './d1';

const ORIGIN = 'https://game.example.workers.dev';
const P = '0f8fad5b-d9cb-469f-a165-70867728950e';
const S = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
/** 24 Dec 2026, 23:50:00.000 UTC: ten minutes, 600 s, before the next UTC day. */
const T = Date.UTC(2026, 11, 24, 23, 50, 0);
const DAY = Math.floor(T / 86_400_000);
const hb = (t: number, player = P) => ({ v: 1, player, session: S, build: '0.140.0', t, type: 'heartbeat', mission: 'm1', tick: 1 });

function setup(over: Partial<Env> = {}) {
  const db = openTestD1();
  const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: 'ticket-secret', ...over };
  const post = (now: number, o: { body?: string; origin?: string; ip?: string; method?: string; player?: string } = {}) =>
    handleIngest(
      new Request(`${ORIGIN}/api/events`, {
        method: o.method ?? 'POST',
        ...(o.method === 'GET' ? {} : { body: o.body ?? JSON.stringify({ events: [hb(now, o.player)] }) }),
        headers: { origin: o.origin ?? ORIGIN, 'cf-connecting-ip': o.ip ?? '198.51.100.7' },
      }),
      env,
      now
    );
  const n = (sql: string) => (db.raw.prepare(sql).get() as { n: number }).n;
  /** Everything a request could have written: the stored requests, the summaries, and the day's counts (rows and their sum). */
  const written = () => [
    n('SELECT COUNT(*) AS n FROM event_batch'),
    n('SELECT COUNT(*) AS n FROM players'),
    n('SELECT COUNT(*) AS n FROM rate_day'),
    n('SELECT COALESCE(SUM(n), 0) AS n FROM rate_day'),
  ];
  const spend = (scope: string, key: string, cap: number, day = DAY) =>
    db.raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, ?) ON CONFLICT (scope, key, day) DO UPDATE SET n = excluded.n').run(scope, key, day, cap);
  return { db, env, post, n, written, spend };
}

/** A database on which the look at the counts sees room and, before the take (`bump`), one count is filled: what a racing request does. */
function fillsAfterTheLook(h: ReturnType<typeof setup>, scope: string, key: string, cap: number): D1Like {
  const real = h.db;
  return {
    batch: (ss) => real.batch(ss),
    prepare: (sql) => {
      const wrap = (st: D1Stmt): D1Stmt => ({
        bind: (...v) => wrap(st.bind(...v)),
        run: () => st.run(),
        all: () => st.all(),
        first: async <T>() => {
          const row = await st.first<T>();
          if (sql.startsWith('SELECT (SELECT n FROM rate_day')) h.spend(scope, key, cap);
          return row;
        },
      });
      return wrap(real.prepare(sql));
    },
  };
}

/** The whole answer: status, body, and every header it carries. */
async function shape(res: Response): Promise<{ status: number; body: string; headers: Record<string, string> }> {
  return { status: res.status, body: await res.text(), headers: Object.fromEntries(res.headers.entries()) };
}
const BARE = { status: 204, body: '', headers: {} };
const ENOUGH = (seconds: string) => ({ status: 204, body: '', headers: { 'retry-after': seconds, 'cache-control': 'no-store' } });

describe('POST /api/events: a day that is full answers retry-after (GH-3129)', () => {
  it('a request the day has room for is answered as ever: a 204, no body, no header', async () => {
    const h = setup();
    expect(await shape(await h.post(T))).toEqual(BARE);
    expect(h.n('SELECT COUNT(*) AS n FROM event_batch')).toBe(1);
  });

  it('the caps this file spends, as literals', () => {
    expect(INGEST_DAY).toEqual({ ip: 600, player: 600, global: 5000 });
  });

  it("only the player's count spent: the bare 204, from any address, and nothing written", async () => {
    const h = setup();
    h.spend('ingest-player', P, 600);
    const before = h.written();
    expect(await shape(await h.post(T))).toEqual(BARE);
    expect(await shape(await h.post(T, { ip: '203.0.113.9' }))).toEqual(BARE);
    expect(h.written()).toEqual(before);
    // Another player from the same address is stored as ever: the answers for the two differ in nothing.
    expect(await shape(await h.post(T, { player: '00000000-0000-4000-8000-000000000002' }))).toEqual(BARE);
    expect(h.n('SELECT COUNT(*) AS n FROM event_batch')).toBe(1);
  });

  it("the player's count spent AND the count for all: told, because of the count for all", async () => {
    const h = setup();
    h.spend('ingest-player', P, 600);
    h.spend('ingest-all', '', 5000);
    expect(await shape(await h.post(T))).toEqual(ENOUGH('600'));
  });

  it("the player's count fills between the look and the take: bare, like the look", async () => {
    const h = setup();
    const res = await handleIngest(
      new Request(`${ORIGIN}/api/events`, { method: 'POST', body: JSON.stringify({ events: [hb(T)] }), headers: { origin: ORIGIN, 'cf-connecting-ip': '198.51.100.7' } }),
      { ...h.env, DB: fillsAfterTheLook(h, 'ingest-player', P, 600) },
      T
    );
    expect(await shape(res)).toEqual(BARE);
    expect(h.n('SELECT COUNT(*) AS n FROM event_batch')).toBe(0);
  });

  it("the count for all spent: the same 204 with no body, plus the 600 s to the next UTC day, and nothing written", async () => {
    const h = setup();
    h.spend('ingest-all', '', 5000);
    const before = h.written();
    expect(await shape(await h.post(T))).toEqual(ENOUGH('600'));
    expect(h.written()).toEqual(before);
  });

  it("the address's count spent: the same answer, and nothing written; another address is answered as ever", async () => {
    const h = setup();
    await h.post(T); // makes the address's row, under its keyed hash
    h.db.raw.prepare("UPDATE rate_day SET n = 600 WHERE scope = 'ingest-ip'").run();
    const before = h.written();
    expect(await shape(await h.post(T, { player: '00000000-0000-4000-8000-000000000002' }))).toEqual(ENOUGH('600'));
    expect(h.written()).toEqual(before);
    expect(await shape(await h.post(T, { player: '00000000-0000-4000-8000-000000000003', ip: '203.0.113.9' }))).toEqual(BARE);
  });

  it('the request that takes the last place is answered as ever; the next one is told', async () => {
    const h = setup();
    h.spend('ingest-all', '', 4999);
    expect(await shape(await h.post(T))).toEqual(BARE);
    expect(h.n('SELECT COUNT(*) AS n FROM event_batch')).toBe(1);
    expect(await shape(await h.post(T))).toEqual(ENOUGH('600'));
    expect(h.n('SELECT COUNT(*) AS n FROM event_batch')).toBe(1);
  });

  it('the seconds are whole, rounded up, never 0: 1 for the last millisecond, 86400 at midnight, 600 a millisecond past 23:50', async () => {
    const midnight = Date.UTC(2026, 11, 25, 0, 0, 0);
    const at = async (now: number): Promise<string | null> => {
      const h = setup();
      h.spend('ingest-all', '', 5000, Math.floor(now / 86_400_000));
      return (await h.post(now)).headers.get('retry-after');
    };
    expect(await at(midnight - 1)).toBe('1');
    expect(await at(midnight - 1000)).toBe('1');
    expect(await at(midnight - 1001)).toBe('2');
    expect(await at(midnight)).toBe('86400');
    expect(await at(T + 1)).toBe('600');
    expect(await at(Date.UTC(2026, 11, 24, 0, 0, 1))).toBe('86399');
  });

  it('the next UTC day has room again: the same player, a second past midnight, is answered as ever and stored', async () => {
    const h = setup();
    h.spend('ingest-all', '', 5000);
    expect((await h.post(T)).headers.get('retry-after')).toBe('600');
    expect(await shape(await h.post(T + 601_000))).toEqual(BARE);
    expect(h.n('SELECT COUNT(*) AS n FROM event_batch')).toBe(1);
  });

  it('a count that fills between the look and the take (two requests at once) is told too', async () => {
    const h = setup();
    const res = await handleIngest(
      new Request(`${ORIGIN}/api/events`, { method: 'POST', body: JSON.stringify({ events: [hb(T)] }), headers: { origin: ORIGIN, 'cf-connecting-ip': '198.51.100.7' } }),
      { ...h.env, DB: fillsAfterTheLook(h, 'ingest-all', '', 5000) },
      T
    );
    expect(await shape(res)).toEqual(ENOUGH('600'));
    expect(h.n('SELECT COUNT(*) AS n FROM event_batch')).toBe(0);
    // What a lost race writes is what it wrote before this answer existed: the two counts taken ahead of the full one, and no report.
    expect(h.db.raw.prepare("SELECT scope, n FROM rate_day ORDER BY scope").all()).toEqual([
      { scope: 'ingest-all', n: 5000 },
      { scope: 'ingest-ip', n: 1 },
      { scope: 'ingest-player', n: 1 },
    ]);
  });
});

describe('POST /api/events: every other refusal keeps the bare 204 (GH-3129)', () => {
  const refuse: RateLimiter = { limit: async () => ({ success: false }) };

  it('the per-minute limiter: that is a minute, not a day, and a page told to rest by it would lose a day of reports', async () => {
    const h = setup({ INGEST_LIMIT: refuse });
    expect(await shape(await h.post(T))).toEqual(BARE);
  });

  it('the per-minute limiter while the day is ALSO full: still bare (the limiter answers first, before any read)', async () => {
    const h = setup({ INGEST_LIMIT: refuse });
    h.spend('ingest-all', '', 5000);
    expect(await shape(await h.post(T))).toEqual(BARE);
  });

  it('a foreign origin, a GET, a malformed body, no valid event, a body over the cap: bare, also on a full day', async () => {
    const h = setup();
    h.spend('ingest-all', '', 5000);
    expect(await shape(await h.post(T, { origin: 'https://elsewhere.example' }))).toEqual(BARE);
    expect(await shape(await h.post(T, { method: 'GET' }))).toEqual(BARE);
    expect(await shape(await h.post(T, { body: '{not json' }))).toEqual(BARE);
    expect(await shape(await h.post(T, { body: JSON.stringify({ events: [{ type: 'heartbeat' }] }) }))).toEqual(BARE);
    expect(await shape(await h.post(T, { body: 'x'.repeat(65_537) }))).toEqual(BARE);
  });

  it('a database that fails while the counts are read: bare. An error is never reported as a full day', async () => {
    const h = setup();
    h.spend('ingest-all', '', 5000);
    const broken: D1Like = {
      batch: (ss) => h.db.batch(ss),
      prepare: () => {
        throw new Error('D1 is down');
      },
    };
    const res = await handleIngest(
      new Request(`${ORIGIN}/api/events`, { method: 'POST', body: JSON.stringify({ events: [hb(T)] }), headers: { origin: ORIGIN, 'cf-connecting-ip': '198.51.100.7' } }),
      { ...h.env, DB: broken },
      T
    );
    expect(await shape(res)).toEqual(BARE);
  });
});

describe('POST /api/events: telemetry held back at the database line keeps the bare 204 (GH-3004 with GH-3129)', () => {
  // The line closes the day for everyone, but it is the database's, not a count a page could wait out: the day's one test
  // flush must still come, so no page is told to rest. Each piece answered it this way on its own; this pins it once both are in.
  const keepFull = (h: ReturnType<typeof setup>) =>
    h.db.raw.prepare(`INSERT INTO flags (name, value, updated_at) VALUES ('telemetry', 'full', ?)`).run(T - 1000);

  it("past the line, with today's row written: bare, and nothing written", async () => {
    const h = setup();
    keepFull(h);
    h.spend('ingest-full', '', 400_000_000);
    const before = h.written();
    expect(await shape(await h.post(T))).toEqual(BARE);
    expect(h.written()).toEqual(before);
  });

  it("past the line, when another flush takes the day's test between the look and the claim: bare too", async () => {
    const h = setup();
    keepFull(h);
    const real = h.db;
    const racing: D1Like = {
      batch: (ss) => real.batch(ss),
      prepare: (sql) => {
        if (sql.includes('WHERE EXISTS (SELECT 1 FROM flags')) h.spend('ingest-full', '', 1);
        return real.prepare(sql);
      },
    };
    const env = { ...h.env, DB: racing };
    const res = await handleIngest(
      new Request(`${ORIGIN}/api/events`, { method: 'POST', body: JSON.stringify({ events: [hb(T)] }), headers: { origin: ORIGIN, 'cf-connecting-ip': '198.51.100.7' } }),
      env,
      T
    );
    expect(await shape(res)).toEqual(BARE);
    expect(h.n('SELECT COUNT(*) AS n FROM event_batch')).toBe(0);
  });
});
