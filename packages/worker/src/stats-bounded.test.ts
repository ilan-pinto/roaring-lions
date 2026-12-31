/**
 * GH-3004: one open of /stats reads a bounded number of rows, however many are stored. Counted by D1's own `rows_read` (rows
 * scanned, not rows returned) on Miniflare's D1, through the real dispatcher, with every table the page reads filled
 * past its bound (`READ_MAX`). What the Worker is handed, at the end, is counted on node:sqlite, which counts no rows read.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isTelemetryEvent, TELEMETRY_ORDER_VERBS } from '@lions/data/telemetry';
import { CAMPAIGN_ORDER } from './campaign-order';
import type { D1Like, D1Stmt } from './d1';
import { DESYNC_READ_MAX, MATCH_READ_MAX, onlinePlay } from './online-stats';
import { READ_MAX } from './recent-events';
import { STATS_HTML } from './stats-page';
import { COUNT, MINUTE, ROWS_NOW, rowsOf, statsGet, storeOtherRows, storeRequests } from './stats-rows.test-helper';
import { causesOf, GPU_FAMILIES, OTHER, UNIT_IDS } from './known-names';
import { CRASHES_A_DAY, RUN_REQUESTS, totalRun, totalSlice } from './stat-day';
import { openTestD1 } from './test-d1';
import { openRowD1, type RowD1 } from './test-d1-rows';

/** What the page asks for when it opens (the feedback badge included), read from the page itself. */
const PANELS = [...new Set([...STATS_HTML.matchAll(/(?:get(?:Or)?\('|fetch\('\/stats\/api\/)([a-z/-]+)'[,)]/g)].map((m) => m[1] as string))].filter((p) => p !== 'timeline');
/** What one statement or answer may hand back, literal. */
const HANDED_ROWS = 750;
const HANDED_BYTES = 200_000;
/** The ceilings, literal: 75 rows for each of the 2,500 a read may take, and 4 for a timeline. */
const PAGE_CEILING = 187_500;
const TIMELINE_CEILING = 10_000;
/** 2,500 records and the count of them, the seats of the 601 handed over, the sorts, and 101 desyncs: 8,804 measured. */
const ONLINE_CEILING = 8_900;
const B = 'beit_sahwan_breach';

/** Adds `n` match records of two seats each, a minute apart, and `desyncs` desync rows. Here, not in the helper: only `match/record.ts` may insert a record outside a test. */
async function storeMatches(raw: { db: D1Like; accounts: D1Like }, n: number, desyncs: number): Promise<void> {
  const had = (await raw.accounts.prepare('SELECT COUNT(*) AS n FROM match_record').first<{ n: number }>())?.n ?? 0;
  const c = COUNT(`${had + 1}`, '?1');
  const t0 = ROWS_NOW - 60 * 86_400_000;
  await raw.accounts
    .prepare(`${c} INSERT INTO match_record (code, started_at, ended_at, map, matchup, win_mode, kit, reason, winner_seat, ticks, build, agreed) SELECT 'c' || i, CAST(?2 AS INTEGER) + i * ${MINUTE}, CAST(?2 AS INTEGER) + i * ${MINUTE} + 5, 'm' || (i % 9), 'kdf-sarim', NULL, 'k', 'surrender', 0, 6000, 'b', 1 FROM c`)
    .bind(n, t0)
    .run();
  for (const seat of [0, 1]) {
    await raw.accounts
      .prepare(`${c} INSERT INTO match_seat (code, started_at, seat, member_id, kind, side, bot_label) SELECT 'c' || i, CAST(?2 AS INTEGER) + i * ${MINUTE}, ${seat}, NULL, 'guest', 'kdf', NULL FROM c`)
      .bind(n, t0)
      .run();
  }
  const hadLost = (await raw.db.prepare('SELECT COUNT(*) AS n FROM match_desync').first<{ n: number }>())?.n ?? 0;
  await raw.db
    .prepare(`${COUNT(`${hadLost + 1}`, '?1')} INSERT INTO match_desync (code, tick, hash_a, hash_b, config, frames, frame_count, created_at) SELECT 'd' || i, 20, 1, 2, '{}', '{}', 1, CAST(?2 AS INTEGER) + i * ${MINUTE} FROM c`)
    .bind(desyncs, t0)
    .run();
}

describe('rows read by one open of /stats, every table past the bound', () => {
  let d1: RowD1;
  beforeAll(async () => {
    d1 = await openRowD1();
  }, 60_000);
  afterAll(() => d1.close());

  it('counts every panel the page asks for', () => {
    expect([...PANELS].sort()).toEqual(['accounts', 'crashes', 'feedback/count', 'funnel', 'health', 'loadouts', 'missions', 'online', 'per-day', 'reach', 'summary', 'testers']);
  });

  it('the legacy table alone: under the ceiling, and not a row more when more is stored', async () => {
    await storeOtherRows(d1.raw.db, READ_MAX + 500);
    const once = await rowsOf(d1, PANELS);
    await storeOtherRows(d1.raw.db, READ_MAX + 500);
    const twice = await rowsOf(d1, PANELS);
    expect(twice.by).toEqual(once.by);
    expect(twice.read, twice.log.join('\n')).toBeLessThanOrEqual(PAGE_CEILING);
  }, 60_000);

  it('requests of one event each: the same', async () => {
    await storeRequests(d1.raw.db, READ_MAX + 500, 1);
    const once = await rowsOf(d1, PANELS);
    await storeRequests(d1.raw.db, 2 * READ_MAX, 1);
    const twice = await rowsOf(d1, PANELS);
    expect(twice.by).toEqual(once.by);
    expect(twice.read, twice.log.join('\n')).toBeLessThanOrEqual(PAGE_CEILING);
  }, 60_000);

  it('the Online panel: under its own ceiling, and not a row more when more matches and desyncs are stored', async () => {
    await storeMatches(d1.raw, MATCH_READ_MAX + 500, DESYNC_READ_MAX + 50);
    const once = await rowsOf(d1, ['online']);
    await storeMatches(d1.raw, MATCH_READ_MAX, DESYNC_READ_MAX);
    const twice = await rowsOf(d1, ['online']);
    expect(twice.read).toBe(once.read);
    expect(twice.read, twice.log.join('\n')).toBeLessThanOrEqual(ONLINE_CEILING);
    expect((await rowsOf(d1, ['online'], 'range=7d')).read).toBeLessThanOrEqual(ONLINE_CEILING);
    // A range that holds none of the matches read asks for the count by itself.
    const day = await d1.measure(() => onlinePlay(d1.db, d1.accounts, ROWS_NOW + 86_400_000));
    expect([day.value.matches, day.value.capped, day.log.length]).toEqual([0, true, 3]);
    expect(day.read, day.log.join('\n')).toBeLessThanOrEqual(ONLINE_CEILING);
  }, 60_000);

  it('a filter that matches little, or nothing, reads no further back to fill itself', async () => {
    for (const q of ['range=7d&who=testers', 'range=all&who=all&tester=dana', 'range=all&who=all&tester=nobody']) {
      expect((await rowsOf(d1, PANELS, q)).read, q).toBeLessThanOrEqual(PAGE_CEILING);
    }
  }, 60_000);

  it("a tester's timeline and a feedback note's timeline are bounded too", async () => {
    expect((await rowsOf(d1, ['timeline'], 'tester=dana')).read).toBeLessThanOrEqual(TIMELINE_CEILING);
    const last = (await d1.raw.db.prepare('SELECT MAX(id) AS id FROM event_batch').first<{ id: number }>())?.id;
    await d1.raw.db
      .prepare(`INSERT INTO feedback (received_at, t, session, build, source, category, text, context, updated_at) VALUES (?1, ?1, ?2, '0.1.0', 'pause', 'bug', 'x', '{}', ?1)`)
      .bind(ROWS_NOW, `s-p${last}`)
      .run();
    const { id } = (await d1.raw.db.prepare('SELECT MAX(id) AS id FROM feedback').first<{ id: number }>()) ?? { id: 0 };
    const note = await d1.measure(async () => (await (await statsGet(d1.db, `feedback/${id}`)).json()) as { timeline: { type: string }[] });
    expect(note.value.timeline.map((e) => e.type)).toEqual(['mission_start', 'feedback']);
    expect(note.read, note.log.join('\n')).toBeLessThanOrEqual(TIMELINE_CEILING);
  }, 60_000);

  // Each kind of event makes a different panel sort or group; the ceiling holds for each.
  const KINDS: Record<string, Record<string, unknown>> = {
    'won missions, each with a cause of its own': { type: 'mission_end', mission: B, result: 'victory', cause: 'c-@', tick: 5, roe: 5, orders: { move: 1 } },
    'errors, each with a stack of its own': { type: 'client_error', hash: '@', name: 'n', message: 'm' },
    'progress, each from a tester of its own': { type: 'campaign_progress', mission: B, tester: '@' },
  };
  for (const [name, event] of Object.entries(KINDS)) {
    it(`a full read of ${name}`, async () => {
      await storeRequests(d1.raw.db, READ_MAX + 1, 1, event);
      const got = await rowsOf(d1, PANELS);
      expect(got.read, got.log.join('\n')).toBeLessThanOrEqual(PAGE_CEILING);
    }, 60_000);
  }
});

/** 182 stored days, the most a day's sweep can leave, every one of them full: each mission, each name it can have, and as many crashes as
 *  are kept, none on two days. */
const DAYS = 182;
async function storeFullDays(raw: D1Like): Promise<void> {
  const full = (names: readonly string[]) => Object.fromEntries([...names, OTHER].map((x) => [x, 9_999]));
  const units = full(UNIT_IDS);
  const put = (kind: string, name: string, totals: string) =>
    raw
      .prepare(`WITH RECURSIVE c(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM c WHERE i < ${DAYS - 1}) INSERT INTO stat_day (kind, name, day, totals) SELECT ?1, ?2, ${ROWS_NOW / 86_400_000} - i, ${totals} FROM c WHERE 1 ON CONFLICT DO NOTHING`)
      .bind(kind, name);
  const text = (x: object): string => `'${JSON.stringify(x)}'`;
  await raw.batch([
    put('play', '', text({ beats: 9_999 })),
    put('health', '', text({ boots: 9_999, families: full(GPU_FAMILIES) })),
    put('crashes', '', `json_object(${Array.from({ length: 15 }, (_, k) => `printf('%08x', i * 100 + ${k}), 9`).join(', ')}, '${OTHER}', 9)`),
    ...CAMPAIGN_ORDER.flatMap((m) => [
      put('missions', m, text({ starts: 9_999, ends: 9_999, wins: 99, roe: 9_999, causes: full(causesOf(m)), failed: full(causesOf(m)) })),
      put('starts', m, text({ runs: 9_999, loadoutRuns: 9_999, deployed: units, fromRoster: units })),
      put('ends', m, text({ endedRuns: 9_999, orders: full(TELEMETRY_ORDER_VERBS), bought: units })),
    ]),
    raw.prepare(`UPDATE stat_day SET totals = json_patch(totals, json_object(${Array.from({ length: CRASHES_A_DAY - 15 }, (_, k) => `printf('%08x', day * 100 + ${k + 15}), 9`).join(', ')})) WHERE kind = 'crashes'`),
    raw.prepare('UPDATE stat_cursor SET rev = rev + 1'),
  ]);
}

/** Events that make the page read the most it can: `perRequest` in a request, as ingest takes them. */
let serial = 0;
const fresh = (many: number) => Object.fromEntries(Array.from({ length: many }, () => [`n${(serial++).toString(36)}`, 1]));
const [same, again] = [fresh(64), fresh(64)];
const SHAPES: Record<string, { requests: number; perRequest: number; event: (k: number) => Record<string, unknown> }> = {
  '60 requests of 42 starts, 128 names nobody sent before in each': { requests: 60, perRequest: 42, event: () => ({ type: 'mission_start', mission: B, replay: false, deployed: fresh(64), fromRoster: fresh(64) }) },
  '60 requests of 42 starts, the same 128 names': { requests: 60, perRequest: 42, event: () => ({ type: 'mission_start', mission: B, replay: false, deployed: same, fromRoster: again }) },
  'graphics-card samples, one a request': { requests: READ_MAX + 1, perRequest: 1, event: (k) => ({ type: 'perf_sample', mission: B, units: k, preset: 'low', backend: 'webgl2', frames: 1, p50: k % 30, p95: k % 60, p99: k % 90, gpu: `g${k}` }) },
  'crashes, each its own, one a request': { requests: READ_MAX + 1, perRequest: 1, event: (k) => ({ type: 'client_error', name: 'E', message: 'm', hash: (k + 0xa0000000).toString(16) }) },
  'crashes, each its own, fifty a request': { requests: 51, perRequest: 50, event: (k) => ({ type: 'client_error', name: 'E', message: 'm', hash: (k + 0xa0000000).toString(16) }) },
  'won missions, over every mission, one a request': { requests: READ_MAX + 1, perRequest: 1, event: (k) => ({ type: 'mission_end', mission: CAMPAIGN_ORDER[k % CAMPAIGN_ORDER.length], result: 'victory', tick: k, roe: 5, fielded: 1, lost: 1, objectivesDone: 1, objectivesTotal: 1, bought: fresh(5), orders: { move: 1 } }) },
  "each tester's progress, one a request": { requests: READ_MAX + 1, perRequest: 1, event: (k) => ({ type: 'campaign_progress', mission: CAMPAIGN_ORDER[k % CAMPAIGN_ORDER.length], missionsWon: 1 }) },
};
/** Stores a shape, each event of a player and a session of its own, a tester who is in `players`. */
async function storeShape(raw: D1Like, { requests, perRequest, event }: (typeof SHAPES)[string]): Promise<void> {
  const uuid = (k: number): string => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`;
  for (let at = 0; at < requests; at += 50) {
    await raw.batch(Array.from({ length: Math.min(50, requests - at) }, (_, r) => {
      const events = Array.from({ length: perRequest }, (_x, i) => {
        const k = (at + r) * perRequest + i;
        return { v: 1, player: uuid(k), session: uuid(k), tester: `t${k % 500}`, build: '0.1.0', t: ROWS_NOW - k * 60_000, ...event(k) };
      });
      if (at + r === 0) expect(isTelemetryEvent(events[0]), 'as ingest takes it').toBe(true);
      const text = JSON.stringify(events);
      expect(text.length).toBeLessThan(100_000);
      return raw.prepare('INSERT INTO event_batch (received_at, player, events) VALUES (?1, ?2, ?3)').bind(ROWS_NOW, 'p', text);
    }));
  }
  await raw
    .prepare(`WITH RECURSIVE c(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM c WHERE i < ${READ_MAX}) INSERT INTO players (player, first_seen, last_seen, tester) SELECT printf('00000000-0000-4000-8000-%012d', i), ?1 - i * 60000, ?1, 't' || (i % 500) FROM c`)
    .bind(ROWS_NOW)
    .run();
}

describe('one open of the page, whatever the events hold and however full the stored days are (Miniflare)', () => {
  /** The loadouts panel alone, literal, and what it may read over the recent events when no day is stored. */
  const LOADOUTS_CEILING = 30_000;
  const LOADOUTS_RECENT_CEILING = 10_500;
  for (const [name, shape] of Object.entries(SHAPES)) {
    it(name, async () => {
      const own = await openRowD1();
      try {
        await storeShape(own.raw.db, shape);
        await storeOtherRows(own.raw.db, READ_MAX + 500);
        expect((await rowsOf(own, ['loadouts'])).read).toBeLessThanOrEqual(LOADOUTS_RECENT_CEILING);
        await storeFullDays(own.raw.db);
        const got = await rowsOf(own, PANELS);
        expect(got.read, JSON.stringify(got.by)).toBeLessThanOrEqual(PAGE_CEILING);
        expect(got.by.loadouts, JSON.stringify(got.by)).toBeLessThanOrEqual(LOADOUTS_CEILING);
        // Not vacuous: the stored days were read, each of them, and the recent events too.
        expect(got.by.loadouts).toBeGreaterThan(2 * CAMPAIGN_ORDER.length * DAYS);
        expect(got.by.summary).toBeGreaterThan(READ_MAX + DAYS);
      } finally {
        await own.close();
      }
    }, 120_000);
  }
});

describe('the stored daily totals: rows of one slice and of one day', () => {
  let d1: RowD1;
  beforeAll(async () => {
    d1 = await openRowD1();
  }, 60_000);
  afterAll(() => d1.close());
  /** The ceilings, literal; a whole run's are in `stat-cron.test.ts`. */
  const SLICE_READ = 1_500;
  /** The six kinds, and the cursor. */
  const SLICE_WRITE = 7;
  const SLICE = 50;

  it('a slice reads and writes under its ceilings, from each table, and not a row more when more is stored', async () => {
    await storeOtherRows(d1.raw.db, 1_000);
    await storeRequests(d1.raw.db, 2 * SLICE, 1);
    const read: number[] = [];
    for (let i = 0; i < 4; i++) {
      const got = await d1.measure(() => totalSlice(d1.db, SLICE));
      expect(got.value.requests).toBe(SLICE);
      expect(got.read, got.log.join('\n')).toBeLessThanOrEqual(i < 2 ? 3 * SLICE_READ : SLICE_READ); // ten legacy rows for each request
      expect(got.written, got.log.join('\n')).toBeLessThanOrEqual(SLICE_WRITE);
      read.push(got.read);
    }
    expect((await d1.measure(() => totalSlice(d1.db, SLICE))).value).toMatchObject({ rows: 0, more: false });
    await storeRequests(d1.raw.db, 3 * SLICE, 1);
    const next = await d1.measure(() => totalSlice(d1.db, SLICE));
    expect(Math.abs(next.read - (read[3] as number)), `${read.join(',')} then ${next.read}`).toBeLessThanOrEqual(20);
  }, 60_000);

  it('every kind, the day already there: its most writes for one mission', async () => {
    const events = [{ type: 'heartbeat' }, { type: 'mission_start', mission: B }, { type: 'mission_end', mission: B, result: 'defeat' }, { type: 'boot', ttffMs: 1 }, { type: 'client_error', hash: '0000000a' }].map((e) => ({ ...e, t: 1 }));
    const add = () => d1.raw.db.prepare('INSERT INTO event_batch (received_at, player, events) VALUES (?1, ?2, ?3)').bind(ROWS_NOW, 'p', JSON.stringify(events)).run();
    while ((await totalSlice(d1.raw.db)).more);
    await add();
    await totalSlice(d1.db);
    await add();
    const got = await d1.measure(() => totalSlice(d1.db));
    expect(got.written, got.log.join('\n')).toBe(SLICE_WRITE);
    expect(got.read, got.log.join('\n')).toBeLessThanOrEqual(SLICE_READ);
  }, 60_000);

  it('a full day, added to: each row stays far under the 2 MB one stored value may hold', async () => {
    const own = await openRowD1();
    try {
      await storeFullDays(own.raw.db);
      const every = Object.fromEntries(UNIT_IDS.map((id) => [id, 100]));
      const events = CAMPAIGN_ORDER.map((mission) => ({ type: 'mission_start', mission, deployed: every, fromRoster: every, t: 1 }));
      await own.raw.db.prepare('INSERT INTO event_batch (received_at, player, events) VALUES (?1, ?2, ?3)').bind(ROWS_NOW, 'p', JSON.stringify(events)).run();
      const got = await own.measure(() => totalSlice(own.db));
      expect(got.read, got.log.join('\n')).toBeLessThanOrEqual(SLICE_READ);
      const { size } = (await own.raw.db.prepare('SELECT MAX(length(totals)) AS size FROM stat_day').first<{ size: number }>()) ?? { size: 0 };
      expect(size).toBeGreaterThan(1_000);
      expect(size).toBeLessThan(10_000);
    } finally {
      await own.close();
    }
  }, 60_000);

  it('before migration 0009 is applied every panel answers as if there were no totals', async () => {
    const own = await openRowD1();
    try {
      await storeRequests(own.raw.db, 30, 3);
      // The database's size, which `reach` carries, falls when the two tables are dropped: it is not one of the totals.
      const answers = () => Promise.all(PANELS.map(async (p) => [p, (await (await statsGet(own.db, `${p}?range=all`, own.accounts)).text()).replace(/"dbBytes":\d+/, '"dbBytes":0')]));
      const before = await answers();
      await own.raw.db.prepare('DROP TABLE stat_day').run();
      await own.raw.db.prepare('DROP TABLE stat_cursor').run();
      expect(await answers()).toEqual(before);
      expect(before.some(([, text]) => text?.includes('error'))).toBe(false);
    } finally {
      await own.close();
    }
  }, 60_000);
});

describe('what the Worker is handed, and what it answers, whatever names the events hold', () => {
  /** Counts the rows and the characters of JSON that a database's reads give back. */
  const handed = (db: D1Like, got: { rows: number; bytes: number }): D1Like => {
    const note = <T>(rows: T[]): T[] => {
      got.rows += rows.length;
      got.bytes += JSON.stringify(rows).length;
      return rows;
    };
    const stmt = (s: D1Stmt, sql: string): D1Stmt => ({
      bind: (...v) => stmt(s.bind(...v), sql),
      run: () => s.run(),
      all: async <T>() => ({ results: note((await s.all<T>()).results) }),
      first: async <T>() => note([await s.first<T>()])[0] ?? null,
      raw: s,
    } as D1Stmt & { raw: D1Stmt });
    return { ...db, prepare: (sql) => stmt(db.prepare(sql), sql), batch: (ss) => db.batch(ss.map((s) => (s as D1Stmt & { raw?: D1Stmt }).raw ?? s)) };
  };
  let n = 0;
  const name = (p: string, w: number): string => `${p}${n++}_`.padEnd(w, 'x').slice(0, w);
  const counts = () => Object.fromEntries(Array.from({ length: 64 }, () => [name('u', 32), 1]));
  const orders = Object.fromEntries(TELEMETRY_ORDER_VERBS.map((v) => [v, 3]));
  /** Events whose every name is new and as long as one may be, over every mission; each its own player, session, tester and day. */
  const events: Record<string, (k: number) => Record<string, unknown>> = {
    units: (k) => (k % 2 ? { type: 'mission_start', deployed: counts(), fromRoster: counts() } : { type: 'mission_end', result: 'victory', cause: name('objective:', 74), tick: k, roe: 5, bought: counts(), orders }),
    names: (k) =>
      [
        { type: 'client_error', hash: name('', 8), name: 'E'.repeat(32), message: 'm'.repeat(120) },
        { type: 'perf_sample', p50: k % 30, p95: k % 60, p99: k % 90, units: k, gpu: name('g', 40) },
        { type: 'mission_end', result: 'defeat', cause: name('objective:', 74), tick: k, roe: 5, orders },
        { type: 'objective', status: 'failed', objective: name('o', 64) },
        { type: 'tutorial_step', step: k % 200, steps: 200, id: name('t', 40) },
        { type: 'campaign_progress' },
        { type: 'mission_start' },
      ][k % 7] ?? {},
  };
  const fill = async (kind: string) => {
    const db = openTestD1();
    for (let i = 0; i < READ_MAX / 5; i++) {
      const at = ROWS_NOW - i * 60_000;
      const list = Array.from({ length: 5 }, (_, j) => {
        const k = 5 * i + j;
        return { v: 1, player: `p${k}`, session: `s${k}`, tester: `t${k}`, t: ROWS_NOW - k * 86_400_000, mission: CAMPAIGN_ORDER[(k >> 1) % CAMPAIGN_ORDER.length], ...events[kind]?.(k) };
      });
      await db.prepare('INSERT INTO event_batch (received_at, player, events) VALUES (?1, ?2, ?3)').bind(at, 'p', JSON.stringify(list)).run();
      for (const e of list) await db.prepare('INSERT INTO players (player, first_seen, last_seen, tester) VALUES (?1, ?2, ?2, ?3)').bind(e.player, e.t, e.tester).run();
    }
    return db;
  };
  // `online` holds no name and needs the accounts database: its own test is below.
  const panels = PANELS.filter((p) => !['accounts', 'crashes', 'feedback/count', 'online'].includes(p));
  const open = async (db: D1Like) => {
    for (const p of panels) {
      const got = { rows: 0, bytes: 0 };
      const answer = await statsGet(handed(db, got), `${p}?range=all`);
      expect(answer.status, p).toBe(200);
      expect(got.rows, p).toBeLessThanOrEqual(HANDED_ROWS);
      expect(got.bytes, p).toBeLessThanOrEqual(HANDED_BYTES);
      const text = await answer.text();
      expect(text.length, p).toBeLessThanOrEqual(HANDED_BYTES);
    }
  };

  it.each(['units', 'names'])('every name new (%s): each panel, from the recent events, and from 182 full days', async (kind) => {
    const db = await fill(kind);
    await open(db);
    await storeFullDays(db);
    await open(db);
  }, 120_000);

  it('the Online panel, with more matches and desyncs stored than it reads', async () => {
    const own = await openRowD1();
    try {
      await storeMatches(own.raw, MATCH_READ_MAX + 1, DESYNC_READ_MAX + 1);
      const got = { rows: 0, bytes: 0 };
      const answer = await statsGet(handed(own.raw.db, got), 'online?range=all', handed(own.raw.accounts, got));
      expect(answer.status).toBe(200);
      expect(got.rows, '601 matches and 101 desyncs').toBe(702);
      expect(got.bytes).toBeLessThanOrEqual(HANDED_BYTES);
      expect((await answer.text()).length).toBeLessThanOrEqual(HANDED_BYTES);
    } finally {
      await own.close();
    }
  }, 60_000);

  it('a run of the hourly job: two rows a slice, and under 1 kB in all', async () => {
    const db = await fill('units');
    let runs = 0;
    for (let more = true; more; runs++) {
      const got = { rows: 0, bytes: 0 };
      const run = await totalRun(handed(db, got));
      expect(got.rows).toBeLessThanOrEqual(2 * run.slices);
      expect(got.bytes).toBeLessThanOrEqual(1_000);
      more = run.more;
    }
    expect(runs).toBe(Math.ceil(READ_MAX / 5 / RUN_REQUESTS));
  }, 60_000);
});
