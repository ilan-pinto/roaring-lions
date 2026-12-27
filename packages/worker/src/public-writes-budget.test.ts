/**
 * GH-2272 (part of GH-559): the four public write endpoints, POST /api/events, /api/feedback, /api/crash and the privacy
 * request (a POST to /api/feedback with category `privacy`), each pinned to an EXACT count of D1 queries per Worker
 * invocation. The platform allows 50 (Cloudflare's D1 limits page, "Queries per Worker invocation", a batch counting as
 * one), so the meter gates `calls` against 50 and the per-statement count `n` is pinned beside it.
 *
 * Each endpoint is pinned in its worst case (the most queries one accepted request can cost) and on every refusal path
 * (a per-minute binding, a bad origin, an oversize or malformed body, each day bucket full, a failed write), so a refused
 * request cannot start costing reads unseen. Every request
 * goes through the Worker's own `fetch`, so routing is inside the count. Every number here is a literal, never read from
 * the code under test: a new query anywhere on a path turns its pin red.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from './index';
import { metered, newMeter, type Meter, type MeterOpts } from './test-d1-meter';
import { openTestD1 } from './test-d1';
import type { Env, RateLimiter } from './d1';

const ORIGIN = 'https://game.example.workers.dev';
const DESKTOP = 'app://roaring-lions.local';
const NOW = 1_790_000_000_000;
const DAY = Math.floor(NOW / 86_400_000);
const IP = '203.0.113.9';
const P = '0f8fad5b-d9cb-469f-a165-70867728950e';
const S = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const L1 = '00000000-0000-4000-8000-000000000001';

// The caps as the endpoints' specs state them.
const INGEST = { maxEvents: 50, bodyMax: 64 * 1024, ip: 600, player: 600, global: 5000 };
const FEEDBACK = { bodyMax: 448 * 1024, ip: 10, session: 10, player: 20, anonymous: 100, global: 500, attachmentsPerDay: 16 * 1024 * 1024 };
const PRIVACY_PER_DAY = 30;
const PRIVACY_RESERVE = 70;
const CRASH = { bodyMax: 6144, launch: 10, ip: 20, all: 200 };

beforeEach(() => {
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** A test D1 behind the meter: `calls` gated against 50, `n` (per statement) reported. Seeding goes through `db.raw`,
 *  which the meter never sees; `reset` zeroes the count before the request under test. */
function setup(over: Partial<Env> = {}, beforeBatch?: MeterOpts['beforeBatch']) {
  const db = openTestD1();
  const meter = newMeter();
  const env: Env = {
    DB: metered(db, meter, { limit: 50, by: 'calls', beforeBatch }),
    ASSETS: { fetch: async () => new Response('') },
    TICKET_SECRET: 't'.repeat(32),
    ...over,
  };
  const fetch = (path: string, init: RequestInit) => worker.fetch(new Request(`${ORIGIN}${path}`, init), env);
  const reset = () => Object.assign(meter, newMeter());
  const count = (sql: string) => (db.raw.prepare(sql).get() as { n: number }).n;
  return { db, env, meter, fetch, reset, count };
}

/** The pin: nothing past the limit, and exactly `calls` queries (`n` statements). The log names each query on a miss. */
function pin(meter: Meter, calls: number, n: number) {
  expect(meter.over).toBe(0);
  expect(meter.calls, meter.log.join('\n')).toBe(calls);
  expect(meter.n, meter.log.join('\n')).toBe(n);
}

/** A per-minute binding that refuses everything. */
const REFUSING: RateLimiter = { limit: async () => ({ success: false }) };

const seedRateDay = (db: ReturnType<typeof openTestD1>, scope: string, key: string, n: number) =>
  db.raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, ?)').run(scope, key, DAY, n);

describe('POST /api/events: exact D1 pins (GH-2272)', () => {
  const ev = { v: 1, player: P, session: S, build: '0.78.0' };
  const hb = (tick: number) => ({ ...ev, t: NOW, type: 'heartbeat', mission: 'm1', tick });
  const account = { ...ev, t: NOW, type: 'account', reason: 'purchase', credits: 500, earned: 900, unlocks: ['mbt_lavi'], tiers: [] };
  // A full-size batch: the 50 events the endpoint takes, one of them an account snapshot (its summary is a second batch).
  const FULL = [...Array.from({ length: INGEST.maxEvents - 1 }, (_, i) => hb(i)), account];
  const post = (h: ReturnType<typeof setup>, events: unknown[] = FULL, headers: Record<string, string> = {}) =>
    h.fetch('/api/events', { method: 'POST', body: JSON.stringify({ events }), headers: { origin: ORIGIN, 'cf-connecting-ip': IP, ...headers } });

  it('a full-size batch with an account event: 6 calls, 7 statements (one read of the three counts, three day buckets, the batch row and summary, the account summary)', async () => {
    const h = setup();
    expect(FULL).toHaveLength(50);
    const res = await post(h);
    expect(res.status).toBe(204);
    expect(h.count('SELECT COUNT(*) AS n FROM event_batch')).toBe(1);
    expect(h.count('SELECT COUNT(*) AS n FROM accounts')).toBe(1);
    pin(h.meter, 6, 7);
  });

  it('a bad origin costs nothing', async () => {
    const h = setup();
    await post(h, FULL, { origin: 'https://evil.example' });
    pin(h.meter, 0, 0);
  });

  /** A one-heartbeat batch padded with JSON whitespace to exactly `bytes`: still a valid batch, so only the cap refuses it. */
  const padded = (bytes: number): string => {
    const s = JSON.stringify({ events: [hb(0)] });
    return s.slice(0, -1) + ' '.repeat(bytes - s.length) + '}';
  };

  it('a batch at the body cap is taken: 5 calls, 6 statements (no account event)', async () => {
    const h = setup();
    expect(new TextEncoder().encode(padded(INGEST.bodyMax)).byteLength).toBe(INGEST.bodyMax);
    await h.fetch('/api/events', { method: 'POST', body: padded(INGEST.bodyMax), headers: { origin: ORIGIN, 'cf-connecting-ip': IP } });
    expect(h.count('SELECT COUNT(*) AS n FROM event_batch')).toBe(1);
    pin(h.meter, 5, 6);
  });

  it('an oversize body costs nothing, declared or not', async () => {
    const h = setup();
    await post(h, FULL, { 'content-length': String(INGEST.bodyMax + 1) });
    pin(h.meter, 0, 0);
    await h.fetch('/api/events', { method: 'POST', body: padded(INGEST.bodyMax + 1), headers: { origin: ORIGIN, 'cf-connecting-ip': IP } });
    pin(h.meter, 0, 0);
    expect(h.count('SELECT COUNT(*) AS n FROM event_batch')).toBe(0);
  });

  it('a GET costs nothing', async () => {
    const h = setup();
    await h.fetch('/api/events', { method: 'GET', headers: { origin: ORIGIN } });
    pin(h.meter, 0, 0);
  });

  it('a refusal by the per-minute binding costs nothing', async () => {
    const h = setup({ INGEST_LIMIT: REFUSING });
    await post(h);
    pin(h.meter, 0, 0);
    expect(h.count('SELECT COUNT(*) AS n FROM event_batch')).toBe(0);
  });

  it('one event past the batch size costs nothing', async () => {
    const h = setup();
    await post(h, [...FULL, hb(99)]);
    pin(h.meter, 0, 0);
  });

  // The three counts are read in one statement ahead of every bump, so a request refused by any of them makes that one read.
  it('a full address bucket: 1 call', async () => {
    const h = setup();
    await post(h, [hb(0)]);
    h.db.raw.prepare("UPDATE rate_day SET n = ? WHERE scope = 'ingest-ip'").run(INGEST.ip);
    h.reset();
    await post(h);
    pin(h.meter, 1, 1);
    expect(h.count('SELECT COUNT(*) AS n FROM event_batch')).toBe(1);
  });

  it('a database past its line: 1 call, the same read, and nothing stored', async () => {
    const h = setup();
    seedRateDay(h.db, 'ingest-full', '', 320_000_000);
    await post(h);
    pin(h.meter, 1, 1);
    expect([h.count('SELECT COUNT(*) AS n FROM event_batch'), h.count('SELECT COUNT(*) AS n FROM rate_day')]).toEqual([0, 1]);
  });

  // The node:sqlite double reports no size, so the test's write has no reading and adds no statement: the most a test flush runs
  // is one more than this (the day's row takes the size), or two in one batch (the state and the row go).
  it('the state kept and no row today: the flush that takes the day\'s test makes one call more than a flush does', async () => {
    const h = setup();
    h.db.raw.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('telemetry', 'full', 1)").run();
    await post(h);
    pin(h.meter, 7, 8); // a full-size batch with an account event is 6 and 7
    expect([h.count('SELECT COUNT(*) AS n FROM event_batch'), h.count("SELECT n FROM rate_day WHERE scope = 'ingest-full'")]).toEqual([1, 1]);
    h.reset();
    await post(h); // the day is closed to the next one
    pin(h.meter, 1, 1);
    expect(h.count('SELECT COUNT(*) AS n FROM event_batch')).toBe(1);
  });

  it('a full player bucket: 1 call', async () => {
    const h = setup();
    seedRateDay(h.db, 'ingest-player', P, INGEST.player);
    await post(h);
    pin(h.meter, 1, 1);
    expect(h.count('SELECT COUNT(*) AS n FROM rate_day')).toBe(1);
    expect(h.count('SELECT COUNT(*) AS n FROM event_batch')).toBe(0);
  });

  it('a full global bucket: 1 call', async () => {
    const h = setup();
    seedRateDay(h.db, 'ingest-all', '', INGEST.global);
    await post(h);
    pin(h.meter, 1, 1);
    expect(h.count('SELECT COUNT(*) AS n FROM rate_day')).toBe(1);
    expect(h.count('SELECT COUNT(*) AS n FROM event_batch')).toBe(0);
  });
});

describe('POST /api/feedback: exact D1 pins (GH-2272)', () => {
  const webp = (n: number) => {
    const b = new Uint8Array(n);
    b.set(new TextEncoder().encode('RIFF'), 0);
    b.set(new TextEncoder().encode('WEBP'), 8);
    return b;
  };
  // Every optional field a bug report from the pause menu may carry (`rating` belongs to the rating category alone),
  // plus a picture and a replay.
  const META = {
    v: 1, t: NOW - 5000, source: 'pause', category: 'bug', text: 'The rifle squad walked to the far wall.', contact: 'dana on Discord',
    build: '0.122.0', commit: '41bc520b', player: P, session: S, tester: 'dana', mission: 'beit_sahwan_2_foothold',
    map: 'beit_sahwan_outskirts', tick: 467, dev: true,
    context: { renderer: 'three', quality: 'high', gpu: 'ANGLE Metal', viewport: [1920, 1080], dpr: 2, locale: 'en' },
  };
  const REPLAY = JSON.stringify({ v: 1, commands: [{ tick: 3, cmd: { k: 'move' } }], hash: '0x5e21a9c3', tick: 467 });
  const post = (h: ReturnType<typeof setup>, o: { meta?: unknown; attach?: boolean; headers?: Record<string, string> } = {}) => {
    const f = new FormData();
    f.set('meta', JSON.stringify(o.meta ?? META));
    if (o.attach ?? true) {
      f.set('shot', new Blob([webp(64)], { type: 'image/webp' }), 'shot.webp');
      f.set('replay', new Blob([REPLAY], { type: 'application/json' }), 'replay.json');
    }
    return h.fetch('/api/feedback', { method: 'POST', body: f, headers: { origin: ORIGIN, 'cf-connecting-ip': IP, ...o.headers } });
  };
  const note = (h: ReturnType<typeof setup>, k: number, cols: { player?: string | null; session?: string | null; category?: string } = {}) => {
    const ins = h.db.raw.prepare(
      `INSERT INTO feedback (received_at, t, player, session, build, source, category, text, context, updated_at)
       VALUES (?, ?, ?, ?, '0.1.0', 'menu', ?, 'x', '{}', ?)`
    );
    for (let i = 0; i < k; i++) ins.run(NOW - 1000, NOW - 1000, cols.player ?? null, cols.session ?? null, cols.category ?? 'idea', NOW - 1000);
  };

  it('a note with every optional field, a picture and a replay: 9 calls, 10 statements (one read of the counters, two of the sender\'s own notes, two counters counted)', async () => {
    const h = setup();
    const res = await post(h);
    expect(res.status).toBe(201);
    expect(h.count('SELECT COUNT(*) AS n FROM feedback_picture')).toBe(1);
    expect(h.count('SELECT COUNT(*) AS n FROM feedback_replay')).toBe(1);
    pin(h.meter, 9, 10);
  });

  it('closed: 1 call (the flag)', async () => {
    const h = setup();
    h.db.raw.exec("INSERT INTO flags (name, value, updated_at) VALUES ('feedback', 'closed', 0)");
    expect((await post(h)).status).toBe(410);
    pin(h.meter, 1, 1);
  });

  it('closed by the env switch FEEDBACK_CLOSED: no call at all', async () => {
    const h = setup({ FEEDBACK_CLOSED: '1' });
    expect((await post(h)).status).toBe(410);
    pin(h.meter, 0, 0);
  });

  it('a bad origin: 1 call (the flag)', async () => {
    const h = setup();
    expect((await post(h, { headers: { origin: 'https://evil.example' } })).status).toBe(403);
    pin(h.meter, 1, 1);
  });

  it('an oversize body: 1 call (the flag), declared or not', async () => {
    const h = setup();
    expect((await post(h, { headers: { 'content-length': String(FEEDBACK.bodyMax + 1) } })).status).toBe(413);
    pin(h.meter, 1, 1);
    h.reset();
    const f = new FormData();
    f.set('meta', JSON.stringify(META));
    f.set('pad', 'x'.repeat(FEEDBACK.bodyMax));
    const res = await h.fetch('/api/feedback', { method: 'POST', body: f, headers: { origin: ORIGIN, 'cf-connecting-ip': IP } });
    expect(res.status).toBe(413);
    pin(h.meter, 1, 1);
    expect(h.count('SELECT COUNT(*) AS n FROM feedback')).toBe(0);
  });

  it('a GET: 1 call (the flag); another method: none', async () => {
    const h = setup();
    expect((await h.fetch('/api/feedback', { method: 'GET' })).status).toBe(200);
    pin(h.meter, 1, 1);
    h.reset();
    expect((await h.fetch('/api/feedback', { method: 'PUT', body: 'x' })).status).toBe(405);
    pin(h.meter, 0, 0);
  });

  it('a refusal by the per-minute binding: 1 call (the flag)', async () => {
    const h = setup({ FEEDBACK_LIMIT: REFUSING });
    expect((await post(h)).status).toBe(429);
    pin(h.meter, 1, 1);
  });

  it('every malformed body: 1 call (the flag)', async () => {
    const bodies: [string, () => RequestInit][] = [
      ['not multipart', () => ({ body: JSON.stringify(META), headers: { 'content-type': 'application/json' } })],
      ['an unknown part', () => {
        const f = new FormData();
        f.set('meta', JSON.stringify(META));
        f.set('extra', 'x');
        return { body: f };
      }],
      ['an invalid meta', () => {
        const f = new FormData();
        f.set('meta', JSON.stringify({ ...META, category: 'nonsense' }));
        return { body: f };
      }],
      ['a picture that is not WebP', () => {
        const f = new FormData();
        f.set('meta', JSON.stringify(META));
        f.set('shot', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])], { type: 'image/webp' }), 'shot.webp');
        return { body: f };
      }],
      ['a replay from a note that may not carry one', () => {
        const f = new FormData();
        f.set('meta', JSON.stringify({ ...META, category: 'idea' }));
        f.set('replay', new Blob([REPLAY], { type: 'application/json' }), 'replay.json');
        return { body: f };
      }],
    ];
    for (const [what, init] of bodies) {
      const h = setup();
      const i = init();
      const res = await h.fetch('/api/feedback', {
        method: 'POST', body: i.body, headers: { origin: ORIGIN, 'cf-connecting-ip': IP, ...(i.headers as Record<string, string> | undefined) },
      });
      expect(res.status, what).toBe(400);
      expect(h.meter.calls, `${what}\n${h.meter.log.join('\n')}`).toBe(1);
      expect(h.meter.n, what).toBe(1);
    }
  });

  // Every counter is read in one statement ahead of the session's and player's own notes, so a full one is the flag and that read.
  it('a full anonymous bucket: 2 calls (the flag, the counters)', async () => {
    const h = setup();
    seedRateDay(h.db, 'feedback-anon', '', FEEDBACK.anonymous);
    // JSON drops an undefined field: the note names neither a player nor a session.
    expect((await post(h, { meta: { ...META, player: undefined, session: undefined } })).status).toBe(429);
    pin(h.meter, 2, 2);
  });

  it('attachments past the storage budget: the note lands without them, 8 calls', async () => {
    const h = setup();
    h.db.raw.prepare(
      `INSERT INTO feedback (received_at, t, build, source, category, text, context, shot_bytes, updated_at)
       VALUES (?, ?, '0.1.0', 'pause', 'bug', 'x', '{}', ?, ?)`
    ).run(NOW - 1000, NOW - 1000, FEEDBACK.attachmentsPerDay, NOW - 1000);
    expect((await post(h)).status).toBe(201);
    expect(h.count('SELECT COUNT(*) AS n FROM feedback_picture')).toBe(0);
    pin(h.meter, 8, 8);
  });

  it('the attachments batch failing: the note is deleted again, 10 calls, 11 statements, 503', async () => {
    const h = setup({}, (count) => {
      if (count === 2) throw new Error('D1 down');
    });
    expect((await post(h)).status).toBe(503);
    expect(h.count('SELECT COUNT(*) AS n FROM feedback')).toBe(0);
    pin(h.meter, 10, 11);
  });

  it('a full session bucket: 3 calls', async () => {
    const h = setup();
    note(h, FEEDBACK.session, { session: S });
    expect((await post(h)).status).toBe(429);
    pin(h.meter, 3, 3);
  });

  it('a full player bucket: 4 calls', async () => {
    const h = setup();
    note(h, FEEDBACK.player, { player: P });
    expect((await post(h)).status).toBe(429);
    pin(h.meter, 4, 4);
  });

  it('a full global bucket: 2 calls', async () => {
    const h = setup();
    seedRateDay(h.db, 'feedback-all', '', FEEDBACK.global);
    expect((await post(h)).status).toBe(429);
    pin(h.meter, 2, 2);
  });

  it('a full address day: 2 calls', async () => {
    const h = setup();
    expect((await post(h, { attach: false })).status).toBe(201);
    h.db.raw.prepare("UPDATE rate_day SET n = ? WHERE scope = 'feedback-ip'").run(FEEDBACK.ip);
    h.reset();
    expect((await post(h)).status).toBe(429);
    pin(h.meter, 2, 2);
  });

  describe('the privacy request (category privacy)', () => {
    const PRIVACY = {
      v: 1, t: NOW - 1000, source: 'privacy', category: 'privacy',
      text: 'Request: deletion\nAccount: Dana #1234\n\nPlease delete my account.', build: '0.0.0', context: {}, contact: 'dana on Discord',
    };
    const asked = (h: ReturnType<typeof setup>, k: number) => {
      seedRateDay(h.db, 'feedback-privacy', '', k);
    };

    it(`the last one the day bucket takes (${PRIVACY_PER_DAY - 1} already in): 5 calls`, async () => {
      const h = setup();
      asked(h, PRIVACY_PER_DAY - 1);
      expect((await post(h, { meta: PRIVACY, attach: false })).status).toBe(201);
      pin(h.meter, 5, 5);
      expect(h.count("SELECT n FROM rate_day WHERE scope = 'feedback-privacy'")).toBe(PRIVACY_PER_DAY);
    });

    it('the first one past it, from an address with nothing sent today: the reserve takes it, 5 calls', async () => {
      const h = setup();
      asked(h, PRIVACY_PER_DAY);
      expect((await post(h, { meta: PRIVACY, attach: false })).status).toBe(201);
      pin(h.meter, 5, 5);
      expect(h.count("SELECT n FROM rate_day WHERE scope = 'feedback-privacy'")).toBe(PRIVACY_PER_DAY);
      expect(h.count("SELECT n FROM rate_day WHERE scope = 'feedback-privacy-first'")).toBe(1);
    });

    it('one past it from an address that sent a note today: no reserve, 2 calls', async () => {
      const h = setup();
      expect((await post(h, { meta: PRIVACY, attach: false })).status).toBe(201);
      h.db.raw.prepare("UPDATE rate_day SET n = ? WHERE scope = 'feedback-privacy'").run(PRIVACY_PER_DAY);
      h.reset();
      expect((await post(h, { meta: PRIVACY, attach: false })).status).toBe(429);
      pin(h.meter, 2, 2);
    });

    it('the first one past it and past the reserve: 2 calls', async () => {
      const h = setup();
      asked(h, PRIVACY_PER_DAY);
      seedRateDay(h.db, 'feedback-privacy-first', '', PRIVACY_RESERVE);
      expect((await post(h, { meta: PRIVACY, attach: false })).status).toBe(429);
      pin(h.meter, 2, 2);
    });

    it('a full address day: 2 calls', async () => {
      const h = setup();
      expect((await post(h, { meta: PRIVACY, attach: false })).status).toBe(201);
      h.db.raw.prepare("UPDATE rate_day SET n = ? WHERE scope = 'feedback-ip'").run(FEEDBACK.ip);
      h.reset();
      expect((await post(h, { meta: PRIVACY, attach: false })).status).toBe(429);
      pin(h.meter, 2, 2);
    });

    it('a bad origin: 1 call (the flag)', async () => {
      const h = setup();
      expect((await post(h, { meta: PRIVACY, attach: false, headers: { origin: 'https://evil.example' } })).status).toBe(403);
      pin(h.meter, 1, 1);
    });
  });
});

describe('POST /api/crash: exact D1 pins (GH-2272)', () => {
  const REPORT = {
    v: 1, t: NOW - 1000, kind: 'page_exception', launch: L1, uptimeS: 312, version: '0.134.1', commit: 'a8b15c424', electron: '45.2.1',
    chrome: '156.0.8078.75', platform: 'linux', arch: 'x64', gpu: 'Software (no GPU)', screen: 'mission', mission: 'beit_sahwan_2_foothold',
    name: 'TypeError', message: 'Cannot read properties of undefined (reading <str>)',
    stack: ['stepMovement (web/assets/index-Dk2a9.js:1:23456)', 'loop (web/assets/index-Dk2a9.js:2:10)'],
  };
  /** The report padded with JSON whitespace to exactly `bytes`. */
  const sized = (bytes: number): string => {
    const s = JSON.stringify(REPORT);
    return s.slice(0, -1) + ' '.repeat(bytes - s.length) + '}';
  };
  const post = (h: ReturnType<typeof setup>, body = sized(CRASH.bodyMax), headers: Record<string, string> = {}) =>
    h.fetch('/api/crash', { method: 'POST', body, headers: { origin: DESKTOP, 'content-type': 'application/json', 'cf-connecting-ip': IP, ...headers } });
  const crashSetup = (open = true) => {
    const h = setup();
    if (open) h.db.raw.exec("INSERT INTO flags (name, value, updated_at) VALUES ('crash', 'open', 0)");
    return h;
  };

  // GH-2558: the global day count and the launch's are read first, so every path past the body pays up to two SELECTs
  // more, and a refusal by either cap stops there with nothing written; the address is bumped before the launch id.
  it('a report at its body cap: 7 calls, 8 statements (the flag, two reads, three day buckets, the row and the purge)', async () => {
    const h = crashSetup();
    expect(new TextEncoder().encode(sized(CRASH.bodyMax)).byteLength).toBe(CRASH.bodyMax);
    expect((await post(h)).status).toBe(204);
    expect(h.count('SELECT COUNT(*) AS n FROM crash_report')).toBe(1);
    pin(h.meter, 7, 8);
  });

  it('a GET costs nothing', async () => {
    const h = crashSetup();
    expect((await h.fetch('/api/crash', { method: 'GET' })).status).toBe(405);
    pin(h.meter, 0, 0);
  });

  it('closed: 1 call (the flag)', async () => {
    const h = crashSetup(false);
    expect((await post(h)).status).toBe(410);
    pin(h.meter, 1, 1);
  });

  it('closed by the env switch CRASH_CLOSED: no call at all, even with the flag open', async () => {
    const h = setup({ CRASH_CLOSED: '1' });
    h.db.raw.exec("INSERT INTO flags (name, value, updated_at) VALUES ('crash', 'open', 0)");
    expect((await post(h)).status).toBe(410);
    pin(h.meter, 0, 0);
  });

  it('a bad origin: 1 call (the flag)', async () => {
    const h = crashSetup();
    expect((await post(h, undefined, { origin: 'https://evil.example' })).status).toBe(403);
    pin(h.meter, 1, 1);
  });

  it('one byte over the cap: 1 call (the flag), declared or not', async () => {
    const h = crashSetup();
    expect((await post(h, undefined, { 'content-length': String(CRASH.bodyMax + 1) })).status).toBe(413);
    pin(h.meter, 1, 1);
    h.reset();
    expect((await post(h, sized(CRASH.bodyMax + 1))).status).toBe(413);
    pin(h.meter, 1, 1);
    expect(h.count('SELECT COUNT(*) AS n FROM crash_report')).toBe(0);
  });

  it('a refusal by the per-minute binding: 1 call (the flag)', async () => {
    const h = setup({ CRASH_LIMIT: REFUSING });
    h.db.raw.exec("INSERT INTO flags (name, value, updated_at) VALUES ('crash', 'open', 0)");
    expect((await post(h)).status).toBe(429);
    pin(h.meter, 1, 1);
  });

  it('a body that is not JSON, or not a report: 1 call (the flag) each', async () => {
    const cases: [string, number, string, Record<string, string>][] = [
      ['the wrong content type', 415, JSON.stringify(REPORT), { 'content-type': 'text/plain' }],
      ['unreadable JSON', 400, '{', {}],
      ['an invalid report', 400, JSON.stringify({ ...REPORT, kind: 'nonsense' }), {}],
    ];
    for (const [what, status, body, headers] of cases) {
      const h = crashSetup();
      expect((await post(h, body, headers)).status, what).toBe(status);
      expect(h.meter.calls, `${what}\n${h.meter.log.join('\n')}`).toBe(1);
      expect(h.meter.n, what).toBe(1);
    }
  });

  it('a full launch bucket: 3 calls (the flag, the global read, the launch read), nothing written', async () => {
    const h = crashSetup();
    seedRateDay(h.db, 'crash-launch', L1, CRASH.launch);
    expect((await post(h)).status).toBe(429);
    pin(h.meter, 3, 3);
    expect(h.count('SELECT COUNT(*) AS n FROM rate_day')).toBe(1);
  });

  it('a full address bucket: 4 calls (the flag, the global read, the launch read, the address bucket)', async () => {
    const h = crashSetup();
    expect((await post(h)).status).toBe(204);
    h.db.raw.prepare("UPDATE rate_day SET n = ? WHERE scope = 'crash-ip'").run(CRASH.ip);
    h.reset();
    expect((await post(h)).status).toBe(429);
    pin(h.meter, 4, 4);
  });

  it('a full global bucket: 2 calls (the flag and the global read), nothing written', async () => {
    const h = crashSetup();
    seedRateDay(h.db, 'crash-all', '', CRASH.all);
    expect((await post(h)).status).toBe(429);
    pin(h.meter, 2, 2);
    expect(h.count('SELECT COUNT(*) AS n FROM rate_day')).toBe(1);
    expect(h.count('SELECT COUNT(*) AS n FROM crash_report')).toBe(0);
  });
});
