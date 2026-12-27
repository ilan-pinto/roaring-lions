/**
 * GH-3004: /api/events is limited by what it stores, not only by how often it is asked.
 *
 * - A flush counts once against each day budget for each started 16 KiB it stores.
 * - A flush whose write leaves the whole database at or past 320,000,000 bytes, as D1 reports its size, is the day's last,
 *   and from then on one flush a day is let in to test the size, until a test finds room.
 *
 * Every number here is a literal: the unit, the budgets and the line. The size is whatever the test says the database
 * reported (node:sqlite reports none); `public-rows-budget.test.ts` runs the same rule on the local D1 runtime's own figure.
 */
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { handleIngest } from './ingest';
import worker from './index';
import { anySpent, bumpAll, bumpBy, countsToday, purgeRateDays, spentIn } from './rate-day';
import { openTestD1 } from './test-d1';
import type { D1Like, D1Stmt, Env } from './d1';

const NOW = 1_790_000_000_000;
const DAY_MS = 86_400_000;
const DAY = 20717; // floor(NOW / DAY_MS)
const LINE = 320_000_000;
const ORIGIN = 'https://game.example.workers.dev';
const S = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hb = (player: number) => ({ v: 1, player: id(player), session: S, build: '0.78.0', t: NOW, type: 'heartbeat', mission: 'm1', tick: 1 });
const HB_BYTES = 184; // JSON.stringify([hb(1)]).length
const err = (player: number, message: string) => ({ v: 1, player: id(player), session: S, build: '0.78.0', t: NOW, type: 'client_error', name: 'TypeError', message, hash: '0a1b2c3d' });

const UNIT_IDS = Object.values(units).map((u) => u.id).sort().slice(0, 64);
/** A large event intake stores as sent: an account that holds the game's own units. */
const acct = (player: number) => ({ v: 1, player: id(player), session: S, build: '0.78.0', t: NOW, type: 'account', reason: 'payout', credits: 0, earned: 0, unlocks: UNIT_IDS, tiers: [] });

/** Valid events of one player whose stored text, `JSON.stringify(events)`, is exactly `bytes` long: accounts for bulk, errors for the rest. */
function flushOf(player: number, bytes: number): unknown[] {
  const big = JSON.stringify(acct(player)).length;
  const empty = JSON.stringify(err(player, '')).length;
  for (let accounts = Math.floor((bytes - 2) / (big + 1)); accounts >= 0; accounts--) {
    const rest = bytes - 2 - accounts * (big + 1); // the errors and the commas between them
    const errors = Math.ceil((rest + 1) / (empty + 121));
    let chars = rest - errors * empty - (errors - 1);
    if (errors < 1 || chars < 0 || accounts + errors > 50) continue;
    const events: unknown[] = Array.from({ length: accounts }, () => acct(player));
    for (let i = 0; i < errors; i++) {
      const take = Math.min(120, chars);
      events.push(err(player, 'x'.repeat(take)));
      chars -= take;
    }
    if (JSON.stringify(events).length === bytes) return events;
  }
  throw new Error(`no flush of ${bytes} bytes`);
}

/**
 * `reports`: what each statement of a batch says the database's size is after it; nothing when left out, as on node:sqlite.
 * `trip`: every database call takes a round trip, as a call from a Worker to D1 does, so requests that arrive together
 * run side by side; without it the first request runs all its steps before the second has begun. `before`: runs ahead of
 * each statement, with its SQL. `failBatch`: the next batch throws, as a database error does, and writes nothing. `gate`: a
 * batch waits for it, so a test can hold every write until each request has made its read.
 */
function setup(over: Partial<Env> = {}) {
  const db = openTestD1();
  const state: { reports?: unknown[]; onBatch?: () => void; trip?: boolean; before?: (sql: string) => void; failBatch?: boolean; gate?: Promise<void> } = {};
  const trip = () => (state.trip === true ? new Promise<void>((r) => setTimeout(r, 1)) : Promise.resolve());
  const slow = (st: D1Stmt, sql: string): D1Stmt => ({
    bind: (...v) => slow(st.bind(...v), sql),
    run: async () => (await trip(), state.before?.(sql), st.run()),
    all: async <T>() => (await trip(), state.before?.(sql), st.all<T>()),
    first: async <T>() => (await trip(), state.before?.(sql), st.first<T>()),
  });
  const sized: D1Like = {
    prepare: (sql) => slow(db.prepare(sql), sql),
    batch: async (ss) => {
      await trip();
      await state.gate;
      if (state.failBatch === true) {
        state.failBatch = false;
        throw new Error('D1_ERROR: the test said so');
      }
      const out = await db.batch(ss);
      state.onBatch?.();
      const reports = state.reports;
      return reports === undefined ? out : out.map((r, i) => ({ ...(r as object), meta: { size_after: reports[Math.min(i, reports.length - 1)] } }));
    },
  };
  const env: Env = { DB: sized, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: 's'.repeat(32), ...over };
  const request = (events: unknown[], ip: string) => new Request(`${ORIGIN}/api/events`, { method: 'POST', body: JSON.stringify({ events }), headers: { origin: ORIGIN, 'cf-connecting-ip': ip } });
  const post = (events: unknown[], ip = '198.51.100.7', now = NOW) => handleIngest(request(events, ip), env, now);
  const n = (sql: string) => (db.raw.prepare(sql).get() as { n: number | null }).n;
  const counted = (scope: string) => n(`SELECT SUM(n) AS n FROM rate_day WHERE scope = '${scope}' AND day = ${DAY}`);
  const count = (scope: string, key: string, value: number) =>
    db.raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET n = excluded.n').run(scope, key, DAY, value);
  const stored = () => n('SELECT COUNT(*) AS n FROM event_batch');
  const full = () => db.raw.prepare(`SELECT key, day, n FROM rate_day WHERE scope = 'ingest-full' ORDER BY day`).all();
  /** The kept state: the switch row's value, or null with none. */
  const kept = () => (db.raw.prepare(`SELECT value FROM flags WHERE name = 'telemetry'`).get() as { value: string } | undefined)?.value ?? null;
  /** `count` flushes that arrive together, each from its own player and address. */
  const together = (count: number, from: number, now = NOW) => Promise.all(Array.from({ length: count }, (_, k) => post([hb(from + k)], `2001:db8:${(from + k).toString(16)}::1`, now)));
  return { db, env, post, request, n, counted, count, stored, full, kept, together, state };
}

describe('the fixtures', () => {
  it('a flush of exactly the size asked is stored at that size, in 50 events at most', async () => {
    const h = setup();
    expect(JSON.stringify([hb(1)]).length).toBe(HB_BYTES);
    for (const bytes of [1000, 16_384, 16_385, 32_768, 32_769, 13_200]) {
      const events = flushOf(bytes, bytes);
      expect(events.length).toBeLessThanOrEqual(50);
      await h.post(events);
      expect(h.n(`SELECT length(CAST(events AS BLOB)) AS n FROM event_batch WHERE player = '${id(bytes)}'`)).toBe(bytes);
    }
  });
});

describe('a flush counts once for each started 16 KiB it stores', () => {
  const cases: [bytes: number, counts: number][] = [[HB_BYTES, 1], [16_384, 1], [16_385, 2], [32_768, 2], [32_769, 3]];
  for (const [bytes, counts] of cases) {
    it(`${bytes} stored bytes count ${counts}, against the address, the player and the day`, async () => {
      const h = setup();
      await h.post(bytes === HB_BYTES ? [hb(1)] : flushOf(1, bytes));
      expect([h.counted('ingest-ip'), h.counted('ingest-player'), h.counted('ingest-all')]).toEqual([counts, counts, counts]);
    });
  }

  it('the unit is of what is stored, not of what is sent', async () => {
    const h = setup();
    // Player 2's events are dropped (a request speaks for one player), so 26,401 sent bytes store 13,200.
    await h.post([...flushOf(1, 13_200), ...flushOf(2, 13_200)]);
    expect([h.n('SELECT length(events) AS n FROM event_batch'), h.counted('ingest-all')]).toEqual([13_200, 1]);
  });

  it('an address is refused when what it has counted and this flush pass 600, and nothing is written', async () => {
    const h = setup();
    await h.post([hb(1)]);
    h.db.raw.prepare(`UPDATE rate_day SET n = 598 WHERE scope = 'ingest-ip'`).run();
    await h.post(flushOf(2, 32_769)); // 3: 598 + 3 > 600
    expect([h.n('SELECT COUNT(*) AS n FROM event_batch'), h.counted('ingest-ip'), h.counted('ingest-all')]).toEqual([1, 598, 1]);
    expect(h.n(`SELECT COUNT(*) AS n FROM rate_day WHERE scope = 'ingest-player'`)).toBe(1);
    await h.post(flushOf(3, 32_768)); // 2: 598 + 2 = 600
    expect([h.n('SELECT COUNT(*) AS n FROM event_batch'), h.counted('ingest-ip')]).toEqual([2, 600]);
    await h.post([hb(4)]);
    expect(h.n('SELECT COUNT(*) AS n FROM event_batch')).toBe(2);
    await h.post([hb(4)], '198.51.100.8'); // another address has its own day
    expect(h.n('SELECT COUNT(*) AS n FROM event_batch')).toBe(3);
  });

  it('a player is refused the same way at 600', async () => {
    const h = setup();
    h.count('ingest-player', id(1), 599);
    await h.post(flushOf(1, 16_385));
    expect([h.n('SELECT COUNT(*) AS n FROM event_batch'), h.counted('ingest-ip'), h.counted('ingest-all')]).toEqual([0, null, null]);
    await h.post(flushOf(1, 16_384));
    expect([h.n('SELECT COUNT(*) AS n FROM event_batch'), h.counted('ingest-player')]).toEqual([1, 600]);
  });

  it('and the day for everyone at 5,000', async () => {
    const h = setup();
    h.count('ingest-all', '', 4998);
    await h.post(flushOf(1, 32_769));
    expect([h.n('SELECT COUNT(*) AS n FROM event_batch'), h.counted('ingest-all'), h.counted('ingest-ip')]).toEqual([0, 4998, null]);
    await h.post(flushOf(1, 32_768));
    expect([h.n('SELECT COUNT(*) AS n FROM event_batch'), h.counted('ingest-all')]).toEqual([1, 5000]);
    await h.post([hb(2)], '198.51.100.8');
    expect(h.n('SELECT COUNT(*) AS n FROM event_batch')).toBe(1);
  });
});

describe('a day counter takes what a request counts, all of it or none', () => {
  const at = (h: ReturnType<typeof setup>) => h.n(`SELECT n FROM rate_day WHERE scope = 'x' AND key = 'k' AND day = ${DAY}`);

  it('bumpBy counts the amount while the count and the amount stay within the cap, and nothing past it', async () => {
    const h = setup();
    expect([await bumpBy(h.db, 'x', 'k', NOW, 10, 3), at(h)]).toEqual([true, 3]);
    expect([await bumpBy(h.db, 'x', 'k', NOW, 10, 7), at(h)]).toEqual([true, 10]);
    expect([await bumpBy(h.db, 'x', 'k', NOW, 10, 1), at(h)]).toEqual([false, 10]);
    h.count('x', 'k', 8);
    expect([await bumpBy(h.db, 'x', 'k', NOW, 10, 3), at(h)]).toEqual([false, 8]); // not a part of it
    expect([await bumpBy(h.db, 'x', 'k', NOW, 10, 2), at(h)]).toEqual([true, 10]);
  });

  it('bumpBy holds the cap on a day\'s first count too: an amount past the cap leaves no row', async () => {
    const h = setup();
    expect([await bumpBy(h.db, 'x', 'k', NOW, 10, 11), h.n(`SELECT COUNT(*) AS n FROM rate_day WHERE scope = 'x'`)]).toEqual([false, 0]);
    expect([await bumpBy(h.db, 'x', 'k', NOW, 10, 10), at(h)]).toEqual([true, 10]);
  });

  it('countsToday reads each count of today and a caller\'s own columns in one statement, and spentIn judges those counts', async () => {
    const h = setup();
    h.count('x', 'k', 8);
    h.db.raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, ?)').run('x', 'k', DAY - 1, 99); // another day's is not today's
    const statements: string[] = [];
    h.state.before = (sql) => statements.push(sql);
    const budgets = [{ scope: 'x', key: 'k', cap: 10, amount: 2 }, { scope: 'x', key: 'none', cap: 10 }];
    const read = await countsToday(h.env.DB, budgets, NOW, ["(SELECT COUNT(*) FROM rate_day WHERE day = ?1) AS rows", "'a' AS word"]);
    expect([read, statements.length]).toEqual([{ c0: 8, c1: null, rows: 1, word: 'a' }, 1]);
    expect([spentIn(budgets, read), spentIn([{ scope: 'x', key: 'k', cap: 10, amount: 3 }], read), spentIn([{ scope: 'x', key: 'k', cap: 8 }], read), spentIn(budgets, {})]).toEqual([false, true, true, false]);
  });

  it('anySpent reads whether the amount still fits, and an amount left out is 1', async () => {
    const h = setup();
    h.count('x', 'k', 8);
    const spent = (cap: number, amount?: number) => anySpent(h.db, [{ scope: 'x', key: 'k', cap, ...(amount === undefined ? {} : { amount }) }], NOW);
    expect([await spent(10, 2), await spent(10, 3), await spent(9), await spent(8), await spent(8, 1)]).toEqual([false, true, false, true, true]);
    expect(await anySpent(h.db, [{ scope: 'x', key: 'none', cap: 3, amount: 3 }, { scope: 'x', key: 'k', cap: 11, amount: 3 }], NOW)).toBe(false);
    expect(await anySpent(h.db, [{ scope: 'x', key: 'none', cap: 3, amount: 4 }], NOW)).toBe(true);
  });

  it('bumpAll counts each budget by its own amount, and stops at the first with no room', async () => {
    const h = setup();
    h.count('x', 'k', 8);
    const budgets = [{ scope: 'x', key: 'a', cap: 5, amount: 2 }, { scope: 'x', key: 'k', cap: 10, amount: 3 }, { scope: 'x', key: 'b', cap: 5 }];
    expect(await bumpAll(h.db, budgets, NOW)).toBe(false);
    expect(h.db.raw.prepare(`SELECT key, n FROM rate_day WHERE scope = 'x' ORDER BY key`).all()).toEqual([{ key: 'a', n: 2 }, { key: 'k', n: 8 }]);
    expect(await bumpAll(h.db, [budgets[0]!, { ...budgets[1]!, amount: 2 }, budgets[2]!], NOW)).toBe(true);
    expect(h.db.raw.prepare(`SELECT key, n FROM rate_day WHERE scope = 'x' ORDER BY key`).all()).toEqual([{ key: 'a', n: 4 }, { key: 'b', n: 1 }, { key: 'k', n: 10 }]);
  });
});

describe('a flush whose write leaves the database at or past its line is the day\'s last', () => {
  it('under the line nothing is marked, and flushes go on landing', async () => {
    const h = setup();
    h.state.reports = [LINE - 1];
    await h.post([hb(1)]);
    await h.post([hb(1)]);
    expect([h.stored(), h.full(), h.kept()]).toEqual([2, [], null]);
  });

  it(`at ${LINE} bytes the flush is stored, today's row holds the size, the state is kept, and the next flush is refused with nothing written`, async () => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)]);
    expect([h.stored(), h.full(), h.kept()]).toEqual([1, [{ key: '', day: DAY, n: LINE }], 'full']);
    const before = h.db.raw.prepare('SELECT scope, key, n FROM rate_day ORDER BY scope, key').all();
    await h.post([hb(1)]);
    await h.post(flushOf(2, 32_769), '198.51.100.8');
    expect([h.stored(), h.n('SELECT COUNT(*) AS n FROM players'), h.n('SELECT COUNT(*) AS n FROM accounts')]).toEqual([1, 1, 0]); // the second is account events
    expect(h.db.raw.prepare('SELECT scope, key, n FROM rate_day ORDER BY scope, key').all()).toEqual(before);
    expect([h.counted('ingest-ip'), h.counted('ingest-player'), h.counted('ingest-all')]).toEqual([1, 1, 1]);
  });

  it('the row holds the size that was read, whatever it is past the line', async () => {
    const h = setup();
    h.state.reports = [450_123_456];
    await h.post([hb(1)]);
    expect(h.full()).toEqual([{ key: '', day: DAY, n: 450_123_456 }]);
  });

  it('the row is a day\'s: the next day one flush is stored, and marks that day again only if the database is still past the line', async () => {
    const h = setup();
    h.state.reports = [LINE + 5];
    await h.post([hb(1)]);
    await h.post([hb(1)], '198.51.100.7', NOW + DAY_MS);
    await h.post([hb(1)], '198.51.100.7', NOW + DAY_MS);
    expect([h.stored(), h.full()]).toEqual([2, [{ key: '', day: DAY, n: LINE + 5 }, { key: '', day: DAY + 1, n: LINE + 5 }]]);
    h.state.reports = [LINE - 4096]; // the purge made room
    await h.post([hb(1)], '198.51.100.7', NOW + 2 * DAY_MS);
    await h.post([hb(1)], '198.51.100.7', NOW + 2 * DAY_MS);
    expect([h.stored(), h.full().length, h.kept()]).toEqual([4, 2, null]); // the test found room: the state and that day's row are gone
  });

  it('the size is the one after the whole write: the last statement\'s', async () => {
    const h = setup();
    h.state.reports = [LINE, LINE - 1]; // the batch row, then the player's summary
    await h.post([hb(1)]);
    expect(h.full()).toEqual([]);
    h.state.reports = [LINE - 1, LINE];
    await h.post([hb(1)]);
    expect(h.full()).toEqual([{ key: '', day: DAY, n: LINE }]);
  });

  it('two flushes that cross the line together leave the first row, both keep the state, and the second one\'s account summary is still kept', async () => {
    const h = setup();
    h.state.reports = [LINE + 9];
    // Another flush writes the day's row after this one's write and before this one's own.
    h.state.onBatch = () => h.db.raw.prepare(`INSERT OR IGNORE INTO rate_day (scope, key, day, n) VALUES ('ingest-full', '', ?, ?)`).run(DAY, LINE + 1);
    const acct = { v: 1, player: id(1), session: S, build: '0.78.0', t: NOW, type: 'account', reason: 'payout', credits: 5, earned: 9, unlocks: [], tiers: [] };
    expect((await h.post([hb(1), acct])).status).toBe(204);
    expect([h.stored(), h.full(), h.kept(), h.n('SELECT COUNT(*) AS n FROM accounts')]).toEqual([1, [{ key: '', day: DAY, n: LINE + 1 }], 'full', 1]);
  });

  it('a flush that crosses the line when the state is already kept still writes its day\'s row, and the state keeps its first time', async () => {
    const h = setup();
    h.state.reports = [LINE + 9];
    // Another flush, of the day before, set the state between this one's read and its write.
    h.state.onBatch = () => h.db.raw.prepare(`INSERT OR IGNORE INTO flags (name, value, updated_at) VALUES ('telemetry', 'full', ?)`).run(NOW - 5);
    await h.post([hb(1)]);
    expect([h.stored(), h.full(), h.kept()]).toEqual([1, [{ key: '', day: DAY, n: LINE + 9 }], 'full']);
    expect(h.n(`SELECT updated_at AS n FROM flags WHERE name = 'telemetry'`)).toBe(NOW - 5);
  });

  it('the state is kept with the time of the crossing', async () => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)]);
    h.state.reports = [LINE + 4096];
    await h.post([hb(1)], '198.51.100.7', NOW + DAY_MS); // the next day's test does not move it
    expect(h.n(`SELECT updated_at AS n FROM flags WHERE name = 'telemetry'`)).toBe(NOW);
  });

  it('the day\'s test does not wait for the daily clean-up of old counters, and is not undone by it', async () => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)]);
    // Five days, a flush pair a day; the clean-up runs on the odd ones only.
    for (let d = 1; d <= 5; d++) {
      if (d % 2 === 1) await purgeRateDays(h.db, NOW + d * DAY_MS);
      await h.post([hb(1)], '198.51.100.7', NOW + d * DAY_MS);
      await h.post([hb(2)], '198.51.100.8', NOW + d * DAY_MS);
      expect([h.stored(), h.kept()], `day ${d}`).toEqual([1 + d, 'full']);
    }
    expect(h.full().map((r) => (r as { day: number }).day)).toEqual([DAY + 4, DAY + 5]); // the clean-up of day 5 kept two days
  });

  it('a write that reports no size, or one that is not a number, is no reading: nothing is marked', async () => {
    const h = setup();
    await h.post([hb(1)]);
    for (const none of [[undefined], ['320000000'], [null], [Number.NaN], [Number.POSITIVE_INFINITY]]) {
      h.state.reports = none;
      await h.post([hb(1)]);
    }
    expect([h.stored(), h.full()]).toEqual([6, []]);
  });

  it('a figure under one 4,096-byte page cannot be bytes: it is no reading, whatever the line', async () => {
    // 320 would be the line counted in megabytes, 4,095 the last figure under a page. The line here is 1 byte, so
    // any figure that were taken as a size would mark the day.
    const h = setup({ TELEMETRY_DB_FULL_BYTES: '1' });
    for (const small of [0, 1, 320, 500, 4095, -4096]) {
      h.state.reports = [small];
      await h.post([hb(1)]);
    }
    expect([h.stored(), h.full()]).toEqual([6, []]);
    h.state.reports = [4096];
    await h.post([hb(1)]);
    expect(h.full()).toEqual([{ key: '', day: DAY, n: 4096 }]);
  });

  it('a statement with no reading is passed over for the one before it', async () => {
    const h = setup();
    h.state.reports = [LINE, 320];
    await h.post([hb(1)]);
    expect(h.full()).toEqual([{ key: '', day: DAY, n: LINE }]);
  });

  it('TELEMETRY_DB_FULL_BYTES moves the line, and a value that is not a whole number of bytes is the default', async () => {
    const moved = setup({ TELEMETRY_DB_FULL_BYTES: '10000' });
    moved.state.reports = [9999];
    await moved.post([hb(1)]);
    expect(moved.full()).toEqual([]);
    moved.state.reports = [10_000];
    await moved.post([hb(1)]);
    expect(moved.full()).toEqual([{ key: '', day: DAY, n: 10_000 }]);
    const higher = setup({ TELEMETRY_DB_FULL_BYTES: '9000000000' }); // 9 GB, for a plan that allows 10
    higher.state.reports = [8_999_999_999];
    await higher.post([hb(1)]);
    expect(higher.full()).toEqual([]);
    for (const bad of ['', '0', '-5', '1e9', '4.5', 'abc', ' 1000', '1000 ', '1234567890123456']) {
      const h = setup({ TELEMETRY_DB_FULL_BYTES: bad });
      h.state.reports = [LINE - 1];
      await h.post([hb(1)]);
      expect(h.full(), `"${bad}" under the default`).toEqual([]);
      h.state.reports = [LINE];
      await h.post([hb(1)]);
      expect(h.full(), `"${bad}" at the default`).toEqual([{ key: '', day: DAY, n: LINE }]);
    }
  });

  it('with a round trip on every database call, flushes that arrive together on a later day store one, and the rest write nothing', async () => {
    const h = setup();
    h.state.reports = [LINE + 5];
    await h.post([hb(1)]);
    h.state.trip = true;
    await h.together(400, 100, NOW + DAY_MS);
    expect([h.stored(), h.kept()]).toEqual([2, 'full']);
    expect(h.full()).toEqual([{ key: '', day: DAY, n: LINE + 5 }, { key: '', day: DAY + 1, n: LINE + 5 }]);
    // The 399 that lost counted against nothing: one player, one address and one flush are all the day holds.
    expect(h.db.raw.prepare(`SELECT scope, COUNT(*) AS keys, SUM(n) AS n FROM rate_day WHERE day = ${DAY + 1} AND scope <> 'ingest-full' GROUP BY scope ORDER BY scope`).all()).toEqual([
      { scope: 'ingest-all', keys: 1, n: 1 }, { scope: 'ingest-ip', keys: 1, n: 1 }, { scope: 'ingest-player', keys: 1, n: 1 },
    ]);
    expect(h.n('SELECT COUNT(*) AS n FROM players')).toBe(2);
  }, 60_000);

  it('the state does not lapse over a day with no flush: two days on, those that arrive together still store one', async () => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)]);
    h.state.trip = true;
    await h.together(200, 100, NOW + 2 * DAY_MS);
    expect([h.stored(), h.kept(), h.full()]).toEqual([2, 'full', [{ key: '', day: DAY, n: LINE }, { key: '', day: DAY + 2, n: LINE }]]);
  }, 60_000);

  it('while one flush is testing the size the others are refused, and once it has found room they are stored again', async () => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)]);
    h.state.reports = [LINE - 4096];
    h.state.trip = true;
    // No write lands before all 50 have made their read: each of them saw the state kept and no row for the day.
    let reads = 0;
    h.state.gate = new Promise<void>((open) => {
      h.state.before = (sql) => {
        if (sql.includes('AS kept') && ++reads === 50) open();
      };
    });
    await h.together(50, 100, NOW + DAY_MS);
    expect([reads, h.stored(), h.kept(), h.full()]).toEqual([50, 2, null, [{ key: '', day: DAY, n: LINE }]]);
    h.state.before = undefined;
    await h.together(50, 200, NOW + DAY_MS);
    expect([h.stored(), h.kept()]).toEqual([52, null]);
  }, 60_000);

  it.each([
    ['gone', `DELETE FROM flags WHERE name = 'telemetry'`, null],
    ['another value', `UPDATE flags SET value = 'open' WHERE name = 'telemetry'`, 'open'],
  ])('a flush that read the state kept, and comes to take the test when the state is %s, takes nothing and leaves the day open', async (_how, sql, after) => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)]);
    h.state.reports = [LINE + 4096]; // were it let in as a test, its write would close the day with the state gone
    // Between this flush's read and its claim, the day's test finds room and clears the state (or a hand changes it).
    h.state.before = (statement) => {
      if (!statement.includes('WHERE EXISTS')) return;
      h.state.before = undefined;
      h.db.raw.prepare(sql).run();
    };
    await h.post([hb(2)], '198.51.100.8', NOW + DAY_MS);
    expect([h.stored(), h.kept(), h.full()]).toEqual([1, after, [{ key: '', day: DAY, n: LINE }]]);
    h.state.reports = [LINE - 4096];
    await h.post([hb(3)], '198.51.100.9', NOW + DAY_MS);
    expect(h.stored()).toBe(2);
  });

  it('a test whose write finds no room keeps the state even if it was cleared by hand meanwhile', async () => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)]);
    h.state.reports = [LINE + 4096];
    h.state.onBatch = () => {
      h.state.onBatch = undefined; // after the flush is stored, before its own second write
      h.db.raw.prepare(`DELETE FROM flags WHERE name = 'telemetry'`).run();
    };
    await h.post([hb(2)], '198.51.100.8', NOW + DAY_MS);
    expect([h.stored(), h.kept(), h.full()]).toEqual([2, 'full', [{ key: '', day: DAY, n: LINE }, { key: '', day: DAY + 1, n: LINE + 4096 }]]);
  });

  it('a test whose write fails stores nothing and leaves the day closed and the state kept; the next day tests again', async () => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)]);
    h.state.reports = [LINE - 4096];
    h.state.failBatch = true;
    expect((await h.post([hb(2)], '198.51.100.8', NOW + DAY_MS)).status).toBe(204);
    await h.post([hb(3)], '198.51.100.9', NOW + DAY_MS);
    expect([h.stored(), h.kept(), h.full()]).toEqual([1, 'full', [{ key: '', day: DAY, n: LINE }, { key: '', day: DAY + 1, n: 1 }]]);
    await h.post([hb(2)], '198.51.100.8', NOW + 2 * DAY_MS);
    await h.post([hb(3)], '198.51.100.9', NOW + 2 * DAY_MS);
    expect([h.stored(), h.kept()]).toEqual([3, null]);
  });

  it('each day has its own test: flushes of the last moment of one day and the first of the next store one each', async () => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)], '198.51.100.7', NOW - DAY_MS);
    h.state.trip = true;
    const end = (DAY + 1) * DAY_MS; // midnight after NOW
    await Promise.all([h.together(20, 100, end - 1), h.together(20, 200, end)]);
    expect([h.stored(), h.full().map((r) => (r as { day: number }).day)]).toEqual([3, [DAY - 1, DAY, DAY + 1]]);
  }, 60_000);

  it('the state is the value full: a row by that name holding anything else keeps nothing', async () => {
    const h = setup();
    h.db.raw.prepare(`INSERT INTO flags (name, value, updated_at) VALUES ('telemetry', 'open', 1)`).run();
    h.state.reports = [LINE - 4096];
    await h.post([hb(1)]);
    await h.post([hb(1)]);
    expect([h.stored(), h.full(), h.kept()]).toEqual([2, [], 'open']);
    h.state.reports = [LINE];
    await h.post([hb(1)]); // and a crossing sets it, with its time
    expect([h.stored(), h.kept(), h.n(`SELECT updated_at AS n FROM flags WHERE name = 'telemetry'`)]).toEqual([3, 'full', NOW]);
  });

  it('the work is handed to the request\'s context, so a sender that hangs up does not stop it part-way', async () => {
    const h = setup();
    const handed: Array<Promise<unknown>> = [];
    const res = handleIngest(h.request([hb(1)], '198.51.100.7'), h.env, NOW, { waitUntil: (p) => void handed.push(p) });
    expect(handed.length).toBe(1);
    expect(h.stored()).toBe(0); // not yet: the promise handed over is the work itself
    await handed[0];
    expect(h.stored()).toBe(1);
    expect((await res).status).toBe(204);
  });

  it('the Worker\'s entry passes its request context to the intake', async () => {
    const h = setup();
    const handed: Array<Promise<unknown>> = [];
    const res = await worker.fetch(h.request([hb(1)], '198.51.100.7'), h.env, { waitUntil: (p) => void handed.push(p) });
    expect([res.status, handed.length]).toEqual([204, 1]);
    await handed[0];
    expect(h.stored()).toBe(1);
  });

  it('a test that gets no size reading leaves the state as the last reading left it: closed for the day, tested again the next', async () => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)]);
    h.state.reports = [400]; // not bytes
    await h.post([hb(1)], '198.51.100.7', NOW + DAY_MS);
    await h.post([hb(2)], '198.51.100.8', NOW + DAY_MS);
    expect([h.stored(), h.kept(), h.full()]).toEqual([2, 'full', [{ key: '', day: DAY, n: LINE }, { key: '', day: DAY + 1, n: 1 }]]);
    h.state.reports = [LINE - 4096];
    await h.post([hb(1)], '198.51.100.7', NOW + 2 * DAY_MS);
    await h.post([hb(2)], '198.51.100.8', NOW + 2 * DAY_MS);
    expect([h.stored(), h.kept(), h.full()]).toEqual([4, null, [{ key: '', day: DAY, n: LINE }, { key: '', day: DAY + 1, n: 1 }]]);
  });

  it('the flush that tests is one its day budgets have room for: one they refuse neither tests nor writes', async () => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)]);
    h.db.raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, ?)').run('ingest-player', id(1), DAY + 1, 600);
    await h.post([hb(1)], '198.51.100.7', NOW + DAY_MS);
    expect([h.stored(), h.full().length]).toEqual([1, 1]);
    await h.post([hb(2)], '198.51.100.7', NOW + DAY_MS); // another player is let in to test
    expect([h.stored(), h.full().length]).toEqual([2, 2]);
  });

  it('a flush that wins the test and then loses a day budget to a flush beside it gives the test back', async () => {
    const h = setup();
    h.state.reports = [LINE];
    await h.post([hb(1)]);
    // Between this flush's read and its counts, another fills its player's day.
    h.state.before = (sql) => {
      if (!sql.includes("VALUES (?1, ?2, ?3, ?5)")) return;
      h.state.before = undefined;
      h.db.raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, ?)').run('ingest-player', id(1), DAY + 1, 600);
    };
    await h.post([hb(1)], '198.51.100.7', NOW + DAY_MS);
    expect([h.stored(), h.kept(), h.full()]).toEqual([1, 'full', [{ key: '', day: DAY, n: LINE }]]);
    await h.post([hb(2)], '198.51.100.8', NOW + DAY_MS);
    expect([h.stored(), h.full().length]).toEqual([2, 2]);
  });

  it('the row is read, never counted: a flush on a day it is absent leaves none', async () => {
    const h = setup();
    await h.post(flushOf(1, 32_769));
    expect(h.db.raw.prepare('SELECT scope FROM rate_day ORDER BY scope').all()).toEqual([{ scope: 'ingest-all' }, { scope: 'ingest-ip' }, { scope: 'ingest-player' }]);
  });
});
