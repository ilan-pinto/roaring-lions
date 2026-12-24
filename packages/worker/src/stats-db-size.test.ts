/**
 * GH-3004: /stats shows the telemetry database's size beside D1's limit, from the read the page already makes
 * (`/stats/api/reach`), with no query added. Every number is a literal.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { D1Like } from './d1';
import { handleStats, reach } from './stats';
import { sessionCookieHeader } from './auth';
import type { Env } from './d1';
import { STATS_HTML } from './stats-page';
import { statsGet } from './stats-rows.test-helper';
import { openTestD1 } from './test-d1';
import { openRowD1, type RowD1 } from './test-d1-rows';

const F = { since: 0, testersOnly: false, includeDev: false };

/** A database whose reads say its size is `size`; statements pass through. `seen` counts the reads that carried it. */
function reporting(size: unknown): { db: D1Like; statements: string[] } {
  const inner = openTestD1();
  const statements: string[] = [];
  const wrap = (stmt: ReturnType<D1Like['prepare']>, sql: string): ReturnType<D1Like['prepare']> => ({
    bind: (...v) => wrap(stmt.bind(...v), sql),
    run: () => stmt.run(),
    first: (...a: []) => (statements.push(`first ${sql}`), stmt.first(...a)),
    all: async <T>() => (statements.push(`all ${sql}`), { ...(await stmt.all<T>()), meta: { size_after: size } }),
  });
  return { db: { prepare: (sql) => wrap(inner.prepare(sql), sql), batch: (ss) => inner.batch(ss) }, statements };
}

describe('/stats/api/reach carries the database\'s size', () => {
  it('the size the read reported, in bytes', async () => {
    expect((await reach(reporting(123_456_789).db, F)).dbBytes).toBe(123_456_789);
    expect((await reach(reporting(4096).db, F)).dbBytes).toBe(4096);
  });

  it('null when the read reported none, or a figure that cannot be bytes', async () => {
    for (const none of [undefined, null, 400, 4095, '123456789', Number.NaN]) {
      expect((await reach(reporting(none).db, F)).dbBytes, String(none)).toBeNull();
    }
    expect((await reach(openTestD1(), F)).dbBytes).toBeNull();
  });

  it('the rest of the answer is what it was, and no statement is added for the size', async () => {
    const plain = await reach(openTestD1(), F);
    const sized = reporting(8192);
    expect(await reach(sized.db, F)).toEqual({ ...plain, dbBytes: 8192 });
    expect(sized.statements.length).toBe(2);
    expect(sized.statements.filter((s) => /size|page_count|dbstat/i.test(s))).toEqual([]);
  });

  describe('on the local D1 runtime', () => {
    let d1: RowD1;
    beforeAll(async () => {
      d1 = await openRowD1();
    }, 60_000);
    afterAll(() => d1.close());

    it('the answer holds the runtime\'s own figure, in whole pages', async () => {
      const answer = (await (await statsGet(d1.db, 'reach?range=all')).json()) as { dbBytes: number | null };
      expect(answer.dbBytes).toBeGreaterThan(100_000);
      expect((answer.dbBytes ?? 1) % 4096).toBe(0);
    }, 60_000);
  });
});

describe('/stats/api/reach says when telemetry is held back', () => {
  const DAY = 20717;
  const T = DAY * 86_400_000 + 30_600_000; // 08:30 UTC that day
  const held = async (rows: Array<[number, number]>, since: number | null = T) => {
    const db = openTestD1();
    if (since !== null) db.raw.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('telemetry', 'full', ?)").run(since);
    for (const [day, n] of rows) db.raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('ingest-full', '', ?, ?)").run(day, n);
    db.raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('ingest-all', '', ?, 4999)").run(DAY + 9); // another counter is not a test
    return (await reach(db, F)).held;
  };

  it('null while nothing is held back, whatever day rows there are, and whatever else a row by that name holds', async () => {
    expect([await held([], null), await held([[DAY, 351_000_000]], null)]).toEqual([null, null]);
    const db = openTestD1();
    db.raw.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('telemetry', 'open', ?)").run(T);
    db.raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('ingest-full', '', ?, 351000000)").run(DAY);
    expect((await reach(db, F)).held).toBeNull();
  });

  it('since when, the last size a write read with its day, and the last day a test ended without a size', async () => {
    expect(await held([[DAY, 351_000_000]])).toEqual({ since: T, size: { day: DAY, bytes: 351_000_000 }, failed: null });
    expect(await held([[DAY, 351_000_000], [DAY + 1, 352_000_000]])).toEqual({ since: T, size: { day: DAY + 1, bytes: 352_000_000 }, failed: null });
    expect(await held([[DAY, 351_000_000], [DAY + 1, 1]])).toEqual({ since: T, size: { day: DAY, bytes: 351_000_000 }, failed: DAY + 1 });
    expect(await held([[DAY, 1], [DAY + 1, 1]])).toEqual({ since: T, size: null, failed: DAY + 1 });
    expect(await held([[DAY, 1], [DAY + 1, 4096]])).toEqual({ since: T, size: { day: DAY + 1, bytes: 4096 }, failed: DAY });
    expect(await held([])).toEqual({ since: T, size: null, failed: null });
  });

  it('the page is also sent the line: 320,000,000, or what TELEMETRY_DB_FULL_BYTES sets', async () => {
    const NOW = Date.UTC(2026, 11, 20);
    const cookie = (await sessionCookieHeader('pw-pw-pw-pw', NOW)).split(';')[0] ?? '';
    const get = async (over: Partial<Env>) =>
      (await (await handleStats(new Request('https://g.dev/stats/api/reach?range=all', { headers: { cookie } }), { DB: openTestD1(), STATS_PASSWORD: 'pw-pw-pw-pw', ASSETS: { fetch: async () => new Response('') }, ...over } as Env, NOW)).json()) as { lineBytes: number; held: unknown };
    expect(await get({})).toMatchObject({ lineBytes: 320_000_000, held: null });
    expect((await get({ TELEMETRY_DB_FULL_BYTES: '9000000000' })).lineBytes).toBe(9_000_000_000);
  });
});

describe('STATS_HTML: the database\'s size', () => {
  const src = STATS_HTML.match(/function dbLine\(r\)\{[\s\S]*?\n\}/);
  const fmt = STATS_HTML.match(/const fmt=(\(n,d=1\)=>[^;]+);/);
  const dbLine = (r: unknown): string => (new Function('fmt', `${src?.[0]}; return dbLine;`)(new Function(`return (${fmt?.[1]});`)()) as (r: unknown) => string)(r);

  it('the page has the function and its number format', () => {
    expect([src === null, fmt === null]).toEqual([false, false]);
  });

  it('says the size in megabytes of a million bytes, of the 500 the plan allows', () => {
    expect(dbLine({ dbBytes: 123_456_789 })).toBe('Telemetry database: 123 of 500 MB');
    expect(dbLine({ dbBytes: 400_000_000 })).toBe('Telemetry database: 400 of 500 MB');
    expect(dbLine({ dbBytes: 123_456_789, lineBytes: 320_000_000 })).toBe('Telemetry database: 123 of 500 MB. Reports are held back from 320 MB.');
    expect(dbLine({ dbBytes: 123_456_789, lineBytes: 9_000_000_000 })).toBe('Telemetry database: 123 of 500 MB. Reports are held back from 9000 MB.');
    expect(dbLine({ dbBytes: 499_600_000 })).toBe('Telemetry database: 500 of 500 MB');
    expect(dbLine({ dbBytes: 512_000_000 })).toBe('Telemetry database: 512 of 500 MB');
  });

  it('keeps one decimal under 10 MB, so a small database does not read as 0', () => {
    expect(dbLine({ dbBytes: 151_552 })).toBe('Telemetry database: 0.2 of 500 MB');
    expect(dbLine({ dbBytes: 9_940_000 })).toBe('Telemetry database: 9.9 of 500 MB');
    expect(dbLine({ dbBytes: 10_000_000 })).toBe('Telemetry database: 10 of 500 MB');
  });

  it('says nothing when the read reported no size or did not answer', () => {
    expect([dbLine({ dbBytes: null }), dbLine({}), dbLine(null), dbLine(undefined), dbLine({ dbBytes: '5' })]).toEqual(['', '', '', '', '']);
  });

  describe('held back', () => {
    const held = STATS_HTML.match(/function heldLine\(r\)\{[\s\S]*?\n\}/);
    const heldLine = (r: unknown): string => (new Function('fmt', `${held?.[0]}; return heldLine;`)(new Function(`return (${fmt?.[1]});`)()) as (r: unknown) => string)(r);
    const SINCE = 20717 * 86_400_000 + 30_600_000;
    const HEAD = 'Telemetry is held back since 2026-09-21 08:30 UTC: the database reached its line. One report a day is stored to test the size.';

    it('says nothing while nothing is held back', () => {
      expect([heldLine(null), heldLine({}), heldLine({ held: null })]).toEqual(['', '', '']);
    });

    it('says since when, the last size read and the last test that ended without one', () => {
      expect(new Date(SINCE).toISOString()).toBe('2026-09-21T08:30:00.000Z');
      expect(heldLine({ held: { since: SINCE, size: null, failed: null } })).toBe(HEAD);
      expect(heldLine({ held: { since: SINCE, size: { day: 20718, bytes: 351_400_000 }, failed: null } })).toBe(`${HEAD} Last size read: 351 MB on 2026-09-22.`);
      expect(heldLine({ held: { since: SINCE, size: null, failed: 20719 } })).toBe(`${HEAD} Last test that read no size: 2026-09-23; that day stayed closed.`);
      expect(heldLine({ held: { since: SINCE, size: { day: 20718, bytes: 351_400_000 }, failed: 20719 } })).toBe(`${HEAD} Last size read: 351 MB on 2026-09-22. Last test that read no size: 2026-09-23; that day stayed closed.`);
    });

    it('has its own hidden place under the size, filled from the reach read on every load', () => {
      expect(STATS_HTML).toContain('<p id="db-held" style="font-weight:600" hidden></p>');
      expect(STATS_HTML.indexOf('id="db-held"')).toBeGreaterThan(STATS_HTML.indexOf('id="db-size"'));
      expect(STATS_HTML.indexOf('id="db-held"')).toBeLessThan(STATS_HTML.indexOf('id="summary"'));
      expect(STATS_HTML).toContain("$('db-held').textContent=heldLine(rc);$('db-held').hidden=heldLine(rc)==='';");
    });
  });

  it('the line has its own hidden place under the controls, filled from the reach read on every load', () => {
    expect(STATS_HTML).toContain('<p class="muted" id="db-size" hidden></p>');
    expect(STATS_HTML.indexOf('id="db-size"')).toBeGreaterThan(STATS_HTML.indexOf('id="tester"'));
    expect(STATS_HTML.indexOf('id="db-size"')).toBeLessThan(STATS_HTML.indexOf('id="summary"'));
    expect(STATS_HTML).toContain("$('db-size').textContent=dbLine(rc);$('db-size').hidden=dbLine(rc)==='';");
    expect(STATS_HTML).toContain("getOr('reach',null)]);");
  });
});
