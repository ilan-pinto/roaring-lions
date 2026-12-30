/**
 * GH-3004: the server limits of the public routes, in rows. A refused request writes nothing and reads a small number of
 * rows, and that number does not move with what is already stored. `public-writes-budget.test.ts` pins the same routes'
 * query counts; this file runs on Miniflare's D1 (`test-d1-rows.ts`), the one that reports rows.
 *
 * To add a route: one entry in REFUSALS (its state, the request, the answer, its row ceiling). Every entry runs with 10
 * and with 1,000 stored rows of every kind behind it. Every number here is a literal.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from './index';
import type { D1Like, Env, RateLimiter } from './d1';
import { memoryKV } from './account/kv';
import { openRowD1, type RowD1 } from './test-d1-rows';

const ORIGIN = 'https://game.example.workers.dev';
const NOW = 1_790_000_000_000;
const DAY = Math.floor(NOW / 86_400_000);
const IP = '203.0.113.9';
const P = '0f8fad5b-d9cb-469f-a165-70867728950e';
const S = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const LAUNCH = '00000000-0000-4000-8000-000000000001';
const OK: RateLimiter = { limit: async () => ({ success: true }) };
const REFUSING: RateLimiter = { limit: async () => ({ success: false }) };

let d1: RowD1;
beforeAll(async () => {
  d1 = await openRowD1();
}, 60_000);
afterAll(() => d1.close());
beforeEach(async () => {
  vi.setSystemTime(NOW);
  await d1.raw.db.batch(['event_batch', 'players', 'accounts', 'feedback', 'crash_report', 'rate_day', 'flags'].map((t) => d1.raw.db.prepare(`DELETE FROM ${t}`)));
  await d1.raw.accounts.batch(['auth_challenge', 'rate_day', 'flags'].map((t) => d1.raw.accounts.prepare(`DELETE FROM ${t}`)));
});
afterEach(() => {
  vi.useRealTimers();
});

const SEQ = 'WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ?1)';
const run = (db: D1Like, sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args).run();

/** `n` notes, a millisecond apart and newest first, `ago` ms before NOW. `who` is SQL for the player and session columns. */
const notes = (n: number, who: string, category = 'idea', ago = 1000) =>
  run(
    d1.raw.db,
    `${SEQ} INSERT INTO feedback (received_at, t, player, session, build, source, category, text, context, updated_at)
     SELECT ?2 - i, 1, ${who}, '0.1.0', 'menu', ?3, 'x', '{}', ?2 FROM c`,
    n, NOW - ago, category,
  );
const counter = (db: D1Like, scope: string, key: string, n: number) =>
  run(db, 'INSERT INTO rate_day (scope, key, day, n) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET n = excluded.n', scope, key, DAY, n);

/** What is already stored: `n` rows in every table a public route reaches, all inside the last day, and `n` counters of today's. */
async function backlog(n: number): Promise<void> {
  const db = d1.raw.db;
  await run(db, `${SEQ} INSERT INTO event_batch (received_at, player, events) SELECT ?2 - i, 'p' || i, '[]' FROM c`, n, NOW);
  await run(db, `${SEQ} INSERT INTO players (player, first_seen, last_seen) SELECT 'p' || i, ?2, ?2 FROM c`, n, NOW);
  await run(db, `${SEQ} INSERT INTO accounts (player, t, credits, earned, unlocks, tiers) SELECT 'p' || i, ?2, 0, 0, '[]', '[]' FROM c`, n, NOW);
  await run(
    db,
    `${SEQ} INSERT INTO crash_report (received_at, t, kind, launch, uptime_s, version, electron, platform, arch, gpu)
     SELECT ?2 - i, 1, 'page_exception', 'l' || i, 1, '0.1.0', '45', 'linux', 'x64', 'x' FROM c`,
    n, NOW,
  );
  // Notes of every sort: named, with one id only, anonymous, privacy requests and reports.
  await notes(n, "'p' || i, 's' || i");
  await notes(n, "'q' || i, NULL");
  await notes(n, "NULL, 't' || i");
  await notes(n, 'NULL, NULL');
  await notes(n, 'NULL, NULL', 'privacy');
  await notes(n, 'NULL, NULL', 'report');
  for (const scope of ['ingest-ip', 'ingest-player', 'feedback-ip', 'crash-ip', 'crash-launch']) {
    await run(db, `${SEQ} INSERT INTO rate_day (scope, key, day, n) SELECT ?2, 'k' || i, ?3, 1 FROM c`, n, scope, DAY);
  }
  await run(d1.raw.accounts, `${SEQ} INSERT INTO rate_day (scope, key, day, n) SELECT 'acct-start-ip', 'k' || i, ?2, 1 FROM c`, n, DAY);
}

const envOf = (over: Partial<Env> = {}): Env => ({
  DB: d1.db, ACCOUNTS: d1.accounts, ACCOUNT_TOMBSTONES: memoryKV(), ACCOUNT_LIMIT: OK, ACCOUNT_OP_LIMIT: OK,
  ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: 't'.repeat(32), GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', ACCOUNT_ORIGINS: ORIGIN, ...over,
});
const send = (path: string, init: RequestInit, over: Partial<Env> = {}) =>
  worker.fetch(new Request(ORIGIN + path, { method: 'POST', ...init, headers: { origin: ORIGIN, 'cf-connecting-ip': IP, ...(init.headers as Record<string, string>) } }), envOf(over));

const heartbeat = { v: 1, player: P, session: S, build: '0.78.0', t: NOW, type: 'heartbeat', mission: 'm1', tick: 1 };
const snapshot = { v: 1, player: P, session: S, build: '0.78.0', t: NOW, type: 'account', reason: 'purchase', credits: 5, earned: 9, unlocks: [], tiers: [] };
const events = (list: unknown[] = [heartbeat], over?: Partial<Env>, headers = {}) => send('/api/events', { body: JSON.stringify({ events: list }), headers }, over);

const NOTE = { v: 1, t: NOW - 5000, source: 'menu', category: 'idea', text: 'x', build: '0.122.0', context: {} };
const NAMED = { ...NOTE, player: P, session: S };
const PRIVACY = { ...NOTE, source: 'privacy', category: 'privacy', build: '0.0.0' };
const REPORT = { ...NOTE, source: 'match', category: 'report', text: '', report: { reported_public_id: 'K7Q2ABCD', reason: 'cheating' } };
const note = (meta: unknown, over?: Partial<Env>, headers = {}) => {
  const f = new FormData();
  f.set('meta', typeof meta === 'string' ? meta : JSON.stringify(meta));
  return send('/api/feedback', { body: f, headers }, over);
};

const CRASH = {
  v: 1, t: NOW - 1000, kind: 'page_exception', launch: LAUNCH, uptimeS: 312, version: '0.134.1', electron: '45.2.1', platform: 'linux', arch: 'x64',
  gpu: 'Software (no GPU)', name: 'TypeError', message: 'x', stack: ['a (web/assets/index-Dk2a9.js:1:2)'],
};
const crash = (over?: Partial<Env>, headers = {}) => send('/api/crash', { body: JSON.stringify(CRASH), headers: { 'content-type': 'application/json', ...headers } }, over);
const crashOpen = () => run(d1.raw.db, "INSERT INTO flags (name, value, updated_at) VALUES ('crash', 'open', 0)");

const googleStart = () =>
  send('/api/account/google/start', { body: JSON.stringify({ purpose: 'google-login' }), headers: { 'content-type': 'application/json', 'x-rl-account': '1' } });

/** Fills today's count for this file's one address, whose key is a hash: one accepted request writes the row, then it is raised. */
const fillAddress = async (db: D1Like, scope: string, n: number, accepted: () => Promise<Response>) => {
  await (await accepted()).text();
  await run(db, 'UPDATE rate_day SET n = ?2 WHERE scope = ?1 AND n = 1 AND length(key) = 22', scope, n);
};

interface Refusal {
  route: string;
  why: string;
  /** Puts the day in the state that refuses, on top of the backlog. */
  state?: () => Promise<unknown>;
  request: () => Promise<Response>;
  status: number;
  /** The most rows the refusal may read. 8, but for the two feedback limits that are judged on a sender's own notes. */
  read: number;
}

const REFUSALS: Refusal[] = [
  // POST /api/events: always 204; the batch it did not store is what says it was refused (asserted by `written`).
  { route: '/api/events', why: 'a foreign origin', request: () => events([heartbeat], {}, { origin: 'https://other.example' }), status: 204, read: 0 },
  { route: '/api/events', why: 'the per-minute limit', request: () => events([heartbeat], { INGEST_LIMIT: REFUSING }), status: 204, read: 0 },
  { route: '/api/events', why: "the address's day is full", state: () => fillAddress(d1.raw.db, 'ingest-ip', 600, () => events()), request: () => events(), status: 204, read: 8 },
  { route: '/api/events', why: "the player's day is full", state: () => counter(d1.raw.db, 'ingest-player', P, 600), request: () => events(), status: 204, read: 8 },
  { route: '/api/events', why: 'the day is full', state: () => counter(d1.raw.db, 'ingest-all', '', 5000), request: () => events([heartbeat, snapshot]), status: 204, read: 8 },
  { route: '/api/events', why: 'the database is past its line', state: () => counter(d1.raw.db, 'ingest-full', '', 320_000_000), request: () => events([heartbeat, snapshot]), status: 204, read: 8 },

  { route: '/api/feedback', why: 'closed by the env switch', request: () => note(NOTE, { FEEDBACK_CLOSED: '1' }), status: 410, read: 0 },
  { route: '/api/feedback', why: 'closed by the flag', state: () => run(d1.raw.db, "INSERT INTO flags (name, value, updated_at) VALUES ('feedback', 'closed', 0)"), request: () => note(NOTE), status: 410, read: 8 },
  { route: '/api/feedback', why: 'a foreign origin', request: () => note(NOTE, {}, { origin: 'https://other.example' }), status: 403, read: 8 },
  { route: '/api/feedback', why: 'the per-minute limit', request: () => note(NOTE, { FEEDBACK_LIMIT: REFUSING }), status: 429, read: 8 },
  { route: '/api/feedback', why: 'a malformed note', request: () => note('{'), status: 400, read: 8 },
  {
    route: '/api/feedback', why: "the day's anonymous notes are full",
    state: async () => { await notes(100, 'NULL, NULL'); await counter(d1.raw.db, 'feedback-anon', '', 100); }, request: () => note(NOTE), status: 429, read: 8,
  },
  {
    route: '/api/feedback', why: "the day's notes are full, a named note",
    state: async () => { await notes(500, "'r' || i, 'r' || i"); await counter(d1.raw.db, 'feedback-all', '', 500); }, request: () => note(NAMED), status: 429, read: 8,
  },
  {
    route: '/api/feedback', why: "the day's notes are full, an anonymous note",
    state: async () => { await notes(500, "'r' || i, NULL"); await counter(d1.raw.db, 'feedback-all', '', 500); }, request: () => note(NOTE), status: 429, read: 8,
  },
  {
    route: '/api/feedback', why: "the day's privacy requests are full, the reserve for a first request of the day too",
    state: async () => { await notes(100, 'NULL, NULL', 'privacy', 50_000); await counter(d1.raw.db, 'feedback-privacy', '', 30); await counter(d1.raw.db, 'feedback-privacy-first', '', 70); }, request: () => note(PRIVACY), status: 429, read: 8,
  },
  {
    route: '/api/feedback', why: "the day's reports are full, the reserve for a first report of the day too",
    state: async () => { await notes(120, 'NULL, NULL', 'report', 50_000); await counter(d1.raw.db, 'feedback-report', '', 60); await counter(d1.raw.db, 'feedback-report-first', '', 60); }, request: () => note(REPORT), status: 429, read: 8,
  },
  { route: '/api/feedback', why: "the address's day is full", state: () => fillAddress(d1.raw.db, 'feedback-ip', 10, () => note(NOTE)), request: () => note(NOTE), status: 429, read: 8 },
  { route: '/api/feedback', why: "the session's hour is full", state: () => notes(1000, `'${P}', '${S}'`), request: () => note(NAMED), status: 429, read: 32 },
  {
    // The session is one note short of its own limit, so the player's limit is the one that refuses.
    route: '/api/feedback', why: "the player's day is full",
    state: async () => { await notes(9, `'${P}', '${S}'`); await notes(1000, `'${P}', 'o' || i`, 'idea', 5000); }, request: () => note(NAMED), status: 429, read: 32,
  },

  { route: '/api/crash', why: 'closed by the flag', request: () => crash(), status: 410, read: 8 },
  { route: '/api/crash', why: 'a foreign origin', state: crashOpen, request: () => crash({}, { origin: 'https://other.example' }), status: 403, read: 8 },
  { route: '/api/crash', why: 'the per-minute limit', state: crashOpen, request: () => crash({ CRASH_LIMIT: REFUSING }), status: 429, read: 8 },
  { route: '/api/crash', why: 'the day is full', state: async () => { await crashOpen(); await counter(d1.raw.db, 'crash-all', '', 200); }, request: () => crash(), status: 429, read: 8 },
  { route: '/api/crash', why: "the launch's day is full", state: async () => { await crashOpen(); await counter(d1.raw.db, 'crash-launch', LAUNCH, 10); }, request: () => crash(), status: 429, read: 8 },
  { route: '/api/crash', why: "the address's day is full", state: async () => { await crashOpen(); await fillAddress(d1.raw.db, 'crash-ip', 20, () => crash()); }, request: () => crash(), status: 429, read: 8 },

  { route: '/api/account/google/start', why: 'the day is full', state: () => counter(d1.raw.accounts, 'acct-start-all', '', 5000), request: googleStart, status: 429, read: 8 },
  { route: '/api/account/google/start', why: "the address's day is full", state: () => fillAddress(d1.raw.accounts, 'acct-start-ip', 50, googleStart), request: googleStart, status: 429, read: 8 },
];

describe('a refused public request writes no row, and reads few', () => {
  const read: Record<string, number> = {};
  for (const r of REFUSALS) {
    for (const n of [10, 1000]) {
      it(`${r.route}, ${r.why}: at most ${r.read} rows read, none written, ${n} stored rows of every kind`, async () => {
        await backlog(n);
        await r.state?.();
        const got = await d1.measure(r.request);
        expect(got.value.status, got.log.join('\n')).toBe(r.status);
        expect(got.written, got.log.join('\n')).toBe(0);
        expect(got.read, got.log.join('\n')).toBeLessThanOrEqual(r.read);
        const key = `${r.route} ${r.why}`;
        read[key] ??= got.read;
        expect(got.read, `the rows read moved with what is stored\n${got.log.join('\n')}`).toBe(read[key]);
      }, 20_000);
    }
  }
});

describe('an accepted public request takes the same rows whatever is stored', () => {
  for (const n of [10, 1000]) {
    it(`/api/events, ${n} stored: a batch, and a batch with an account snapshot`, async () => {
      await backlog(n);
      const plain = await d1.measure(() => events());
      expect([plain.read, plain.written], plain.log.join('\n')).toEqual([3, 6]);
      const other = '0f8fad5b-d9cb-469f-a165-70867728950f';
      const both = await d1.measure(() => events([{ ...heartbeat, player: other }, { ...snapshot, player: other }]));
      expect([both.read, both.written], both.log.join('\n')).toEqual([5, 9]);
    }, 20_000);

    it(`/api/events, ${n} stored: the flush that leaves the database past its line writes the day's row and the kept state, the size this runtime reports, and the next writes none`, async () => {
      await backlog(n);
      // Any database is past a line of one byte. The size is D1's own `meta.size_after` here, not a number the test made up.
      const last = await d1.measure(() => events([heartbeat], { TELEMETRY_DB_FULL_BYTES: '1' }));
      expect([last.read, last.written], last.log.join('\n')).toEqual([3, 9]);
      const dayRow = () => d1.raw.db.prepare("SELECT n FROM rate_day WHERE scope = 'ingest-full' AND key = '' AND day = ?1").bind(DAY).first<{ n: number }>();
      const kept = async () => (await d1.raw.db.prepare("SELECT value FROM flags WHERE name = 'telemetry'").first<{ value: string }>())?.value ?? null;
      expect((await dayRow())?.n).toBeGreaterThan(100_000);
      expect(((await dayRow())?.n ?? 1) % 4096).toBe(0);
      expect(await kept()).toBe('full');
      const refused = await d1.measure(() => events([heartbeat], { TELEMETRY_DB_FULL_BYTES: '1' }));
      expect([refused.read, refused.written], refused.log.join('\n')).toEqual([5, 0]);
      const stored = async () => (await d1.raw.db.prepare('SELECT COUNT(*) AS n FROM event_batch').first<{ n: number }>())?.n;
      expect(await stored()).toBe(n + 1);

      // A later day: the state is kept and the day has no row. One flush takes the day's row, is stored, and its write is the test.
      const laterDay = () => d1.raw.db.prepare("DELETE FROM rate_day WHERE scope = 'ingest-full'").run();
      await laterDay();
      const still = await d1.measure(() => events([heartbeat], { TELEMETRY_DB_FULL_BYTES: '1' }));
      expect([still.read, still.written], still.log.join('\n')).toEqual([13, 7]);
      expect([(await dayRow())?.n === undefined, ((await dayRow())?.n ?? 1) % 4096, await kept(), await stored()]).toEqual([false, 0, 'full', n + 2]);
      await laterDay();
      const room = await d1.measure(() => events([heartbeat], { TELEMETRY_DB_FULL_BYTES: '900000000000000' }));
      expect([room.read, room.written], room.log.join('\n')).toEqual([13, 8]);
      expect([await dayRow(), await kept(), await stored()]).toEqual([null, null, n + 3]);
      const usual = await d1.measure(() => events([heartbeat], { TELEMETRY_DB_FULL_BYTES: '900000000000000' }));
      expect([usual.read, usual.written], usual.log.join('\n')).toEqual([7, 5]); // as any flush of a player already seen today
    }, 20_000);

    it(`/api/feedback, ${n} stored: a named note reads its few counters and its sender's own notes`, async () => {
      await backlog(n);
      const got = await d1.measure(() => note(NAMED));
      expect(got.value.status).toBe(201);
      expect([got.read, got.written], got.log.join('\n')).toEqual([8, 9]);
    }, 20_000);
  }
});
