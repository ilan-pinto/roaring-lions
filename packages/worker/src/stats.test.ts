import { describe, it, expect } from 'vitest';
import { openTestD1 } from './test-d1';
import { handleIngest } from './ingest';
import * as stats from './stats';
import { STATS_HTML } from './stats-page';
import { FEEDBACK_HTML } from './feedback-page';
import { tutorials } from '@lions/data';
import { LEGACY_TUTORIAL_STEP_IDS, labelTutorialRows } from './tutorial-funnel';
import type { Env, RateLimiter } from './d1';
import { ACCOUNTS_MIGRATIONS } from './account/test-kit';
import { sessionCookieHeader, clearedSessionCookieHeader, signSession, SESSION_COOKIE } from './auth';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 8, 20);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = (p: number, t: number, extra: Record<string, unknown> = {}) => ({ v: 1, player: id(p), session: id(100 + p), build: '0.78.0', t, ...extra });

/** #559 M-3: a request speaks for one player, as the game's own do; a test
 *  seeding several players posts one request each. */
async function postEach(env: Env, events: { player: string }[], now: number): Promise<Response> {
  let last = new Response(null, { status: 204 });
  for (const p of [...new Set(events.map((e) => e.player))]) {
    last = await handleIngest(new Request('https://g.dev/api/events', { method: 'POST', body: JSON.stringify({ events: events.filter((e) => e.player === p) }) }), env, now);
  }
  return last;
}

async function seeded() {
  const db = openTestD1();
  const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
  const send = (events: unknown[]) =>
    handleIngest(new Request('https://g.dev/api/events', { method: 'POST', body: JSON.stringify({ events }) }), env, T0);
  const end = (p: number, t: number, mission: string, result: string, tick: number, cause?: string) =>
    base(p, t, { type: 'mission_end', mission, result, tick, roe: 80, fielded: 5, lost: 1, objectivesDone: 1, objectivesTotal: 2, ...(cause ? { cause } : {}) });
  // Player 1 (tester dani): tutorial, wins breach on day 1, returns on day 2.
  await send([
    base(1, T0, { tester: 'dani', type: 'mission_start', mission: 'beit_sahwan_0_tutorial', replay: false }),
    base(1, T0 + 1, { tester: 'dani', type: 'tutorial_step', step: 0, steps: 14, prevMs: 0 }),
    base(1, T0 + 2, { tester: 'dani', type: 'tutorial_step', step: 1, steps: 14, prevMs: 4000 }),
    base(1, T0 + 3, { tester: 'dani', type: 'mission_start', mission: 'beit_sahwan_breach', replay: false }),
    base(1, T0 + 4, { tester: 'dani', type: 'heartbeat', mission: 'beit_sahwan_breach', tick: 1200 }),
    end(1, T0 + 5, 'beit_sahwan_breach', 'victory', 6000),
    base(1, T0 + 6, { tester: 'dani', type: 'campaign_progress', mission: 'beit_sahwan_breach', missionsWon: 1 }),
    base(1, T0 + DAY, { tester: 'dani', type: 'heartbeat', mission: 'beit_sahwan_1_recon', tick: 1200 }),
  ]);
  // Player 2: tutorial step 0 only, then loses breach to a failed objective.
  await send([
    base(2, T0, { type: 'tutorial_step', step: 0, steps: 14, prevMs: 0 }),
    base(2, T0 + 1, { type: 'mission_start', mission: 'beit_sahwan_breach', replay: false }),
    end(2, T0 + 2, 'beit_sahwan_breach', 'defeat', 3000, 'objective:evac_settlements'),
  ]);
  // Player 3: sandbox only (dev traffic).
  await send([base(3, T0, { type: 'session_start', screen: 'sandbox', renderer: 'three', viewport: [800, 600], returning: false, dev: true })]);
  return db;
}

const all: stats.StatsFilter = { since: 0, testersOnly: false, includeDev: false };

describe('stats queries', () => {
  it('summary counts real players, excludes dev, measures time and day-2 return', async () => {
    const s = await stats.summary(await seeded(), all);
    expect(s).toMatchObject({ players: 2, sessions: 2, hoursPlayed: 2 / 60, returnedDay2: 1, returnRate: 0.5 });
  });

  it('funnel follows campaign order with started and won per mission', async () => {
    const f = await stats.funnel(await seeded(), all);
    expect(f[0]).toMatchObject({ mission: 'beit_sahwan_0_tutorial', started: 1 });
    expect(f.find((r) => r.mission === 'beit_sahwan_breach')).toMatchObject({ started: 2, won: 1 });
  });

  it('tutorial funnel: events with no id are the legacy 14-step funnel, labelled from the old list', async () => {
    const { tutorial: t } = await stats.tutorialFunnel(await seeded(), all);
    expect(t.slice(0, 2)).toEqual([
      { step: 0, steps: 14, id: 'take_command', legacy: true, players: 2 },
      { step: 1, steps: 14, id: 'move_by_bounds', legacy: true, players: 1 },
    ]);
  });

  it('tutorial funnel: the twelve beats are read off the event id and never merged with legacy rows', async () => {
    const db = await seeded();
    const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
    const beats = tutorials.beit_sahwan_0.steps.map((s) => s.id);
    expect(beats).toHaveLength(12);
    const events = beats.flatMap((beat, i) =>
      // Player 3 reaches every beat, player 4 only the first two.
      [3, 4].filter((p) => p === 3 || i < 2).map((p) => base(p, T0 + 10 + i, { type: 'tutorial_step', step: i, steps: 12, prevMs: 1000, id: beat }))
    );
    const res = await postEach(env, events, T0);
    expect(res.status).toBe(204);
    const { tutorial: t } = await stats.tutorialFunnel(db, all);
    const current = t.filter((r) => !r.legacy);
    expect(current.map((r) => r.id)).toEqual(beats);
    expect(current.map((r) => r.players)).toEqual([2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
    // Legacy step 0 still counts its own two players, not four.
    expect(t.find((r) => r.legacy && r.step === 0)?.players).toBe(2);
    // Legacy rows sort after the current ones.
    expect(t.findIndex((r) => r.legacy)).toBe(12);
  });

  it('tutorial funnel: one index under two ids (a reordered list) stays two rows', async () => {
    const db = await seeded();
    const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
    const events = [
      base(5, T0 + 20, { type: 'tutorial_step', step: 0, steps: 14, prevMs: 0, id: 'look_around' }),
      base(6, T0 + 21, { type: 'tutorial_step', step: 0, steps: 14, prevMs: 0, id: 'something_else' }),
    ];
    await postEach(env, events, T0);
    const { tutorial: t } = await stats.tutorialFunnel(db, all);
    expect(t.filter((r) => r.step === 0).map((r) => [r.id, r.legacy, r.players]).sort()).toEqual([
      ['look_around', false, 1],
      ['something_else', false, 1],
      ['take_command', true, 2],
    ]);
  });

  it('the legacy id list has one entry per old step, and none of the cut ids is a current beat', () => {
    expect(LEGACY_TUTORIAL_STEP_IDS).toHaveLength(14);
    expect(labelTutorialRows([{ id: null, step: 2, steps: 14, players: 1 }])[0]?.id).toBe('move_as_one');
    // A legacy row of an unknown length is kept, unlabelled, rather than mislabelled.
    expect(labelTutorialRows([{ id: null, step: 2, steps: 11, players: 1 }])[0]).toMatchObject({ id: null, legacy: true });
  });

  it('per-mission table reports win rate, median real minutes against target, and top loss cause', async () => {
    const m = await stats.missions(await seeded(), all);
    const breach = m.find((r) => r.mission === 'beit_sahwan_breach');
    expect(breach).toMatchObject({ attempts: 2, wins: 1, medianWinMinutes: 5, topCause: 'objective:evac_settlements' });
    expect(breach?.targetMinutes).toBeGreaterThan(0);
  });

  it('filters to one tester', async () => {
    const s = await stats.summary(await seeded(), { ...all, tester: 'dani' });
    expect(s.players).toBe(1);
  });

  it('lists testers with their furthest progress', async () => {
    expect(await stats.testers(await seeded(), all)).toEqual([expect.objectContaining({ tester: 'dani', furthestWon: 'beit_sahwan_breach' })]);
  });

  it('F4: a tester still appears after a dev (free-play) batch', async () => {
    const db = openTestD1();
    const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
    const send = (events: unknown[]) =>
      handleIngest(new Request('https://g.dev/api/events', { method: 'POST', body: JSON.stringify({ events }) }), env, T0);
    await send([base(9, T0, { tester: 'nir', type: 'session_start', screen: 'sandbox', renderer: 'three', viewport: [800, 600], returning: false, dev: true })]);
    const rows = await stats.testers(db, all);
    expect(rows).toEqual([expect.objectContaining({ tester: 'nir' })]);
  });

  it('F5: a tester who wins a later mission then replays an earlier one still shows the later one', async () => {
    const db = openTestD1();
    const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
    const send = (events: unknown[]) =>
      handleIngest(new Request('https://g.dev/api/events', { method: 'POST', body: JSON.stringify({ events }) }), env, T0);
    await send([
      base(10, T0, { tester: 'orit', type: 'campaign_progress', mission: 'beit_sahwan_2_foothold', missionsWon: 2 }),
      base(10, T0 + 1, { tester: 'orit', type: 'campaign_progress', mission: 'beit_sahwan_1_recon', missionsWon: 2 }),
    ]);
    const rows = await stats.testers(db, all);
    expect(rows).toEqual([expect.objectContaining({ tester: 'orit', furthestWon: 'beit_sahwan_2_foothold' })]);
  });
});

const PASSWORD = 'correct horse battery staple';
const NOOP_ASSETS = { fetch: async () => new Response('') };

function fakeLimiter(succeeds: boolean): RateLimiter & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    limit: async ({ key }) => {
      calls.push(key);
      return { success: succeeds };
    },
  };
}

async function loggedInCookie(password: string, now: number): Promise<string> {
  const header = await sessionCookieHeader(password, now);
  return header.split(';')[0]; // "stats_session=<value>", suitable for a Cookie request header
}

describe('handleStats', () => {
  it('no secret: 403 on /stats, /stats/api/summary and POST /stats/login', async () => {
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS };
    for (const req of [
      new Request('https://g.dev/stats'),
      new Request('https://g.dev/stats/api/summary'),
      new Request('https://g.dev/stats/login', { method: 'POST', body: 'password=x' }),
    ]) {
      const res = await stats.handleStats(req, env, T0);
      expect(res.status).toBe(403);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('GET /stats without a session shows the login page', async () => {
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const res = await stats.handleStats(new Request('https://g.dev/stats'), env, T0);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toContain('action="/stats/login"');
  });

  it('GET /stats/api/summary without a session is a 401 JSON error, never HTML', async () => {
    const env: Env = { DB: await seeded(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const res = await stats.handleStats(new Request('https://g.dev/stats/api/summary'), env, T0);
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'unauthorized' });
  });

  it('wrong password: 401 login page, no Set-Cookie', async () => {
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const req = new Request('https://g.dev/stats/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'password=wrong',
    });
    const res = await stats.handleStats(req, env, T0);
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('set-cookie')).toBe(null);
    expect(await res.text()).toContain('That password is not right.');
  });

  it('right password: 303 + the exact Set-Cookie string, then the cookie unlocks the page and the JSON', async () => {
    const env: Env = { DB: await seeded(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const req = new Request('https://g.dev/stats/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'password=' + encodeURIComponent(PASSWORD),
    });
    const res = await stats.handleStats(req, env, T0);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/stats');
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toBe(await sessionCookieHeader(PASSWORD, T0));

    const cookie = setCookie.split(';')[0];
    const dashboard = await stats.handleStats(new Request('https://g.dev/stats', { headers: { cookie } }), env, T0);
    expect(await dashboard.text()).toContain('Roaring Lions Stats');
    expect(dashboard.headers.get('content-type')).toContain('text/html');

    const api = await stats.handleStats(new Request('https://g.dev/stats/api/summary?range=all', { headers: { cookie } }), env, T0);
    expect(api.status).toBe(200);
    expect(await api.json()).toMatchObject({ players: 2 });
  });

  it('right password with a matching Origin still succeeds (303)', async () => {
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const req = new Request('https://g.dev/stats/login', {
      method: 'POST',
      headers: { origin: 'https://g.dev', 'content-type': 'application/x-www-form-urlencoded' },
      body: 'password=' + encodeURIComponent(PASSWORD),
    });
    const res = await stats.handleStats(req, env, T0);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/stats');
    expect(res.headers.get('set-cookie')).not.toBe(null);
  });

  it('a tampered signature, an expired session and a session signed with a different password all fall back to the login page (and 401 JSON on the API)', async () => {
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const good = await loggedInCookie(PASSWORD, T0);
    const [name, value] = good.split('=');
    const [expiry, sig] = value.split('.');
    const mid = Math.floor(sig.length / 2);
    const tamperedSig = sig.slice(0, mid) + (sig[mid] === 'A' ? 'B' : 'A') + sig.slice(mid + 1);
    const tampered = `${name}=${expiry}.${tamperedSig}`;
    const expiredValue = await signSession(PASSWORD, T0 - 1);
    const expired = `${SESSION_COOKIE}=${expiredValue}`;
    const wrongPasswordValue = await signSession('a different password', T0 + 1000);
    const wrongPassword = `${SESSION_COOKIE}=${wrongPasswordValue}`;

    for (const cookie of [tampered, expired, wrongPassword]) {
      const page = await stats.handleStats(new Request('https://g.dev/stats', { headers: { cookie } }), env, T0);
      expect(await page.text()).toContain('action="/stats/login"');
      const api = await stats.handleStats(new Request('https://g.dev/stats/api/summary', { headers: { cookie } }), env, T0);
      expect(api.status).toBe(401);
      expect(await api.json()).toEqual({ error: 'unauthorized' });
    }
  });

  it('LOGIN_LIMIT failing answers 429 and never checks the password (a limiter fake records calls; the password given would have been correct)', async () => {
    const limiter = fakeLimiter(false);
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD, LOGIN_LIMIT: limiter };
    const req = new Request('https://g.dev/stats/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.9' },
      body: 'password=' + encodeURIComponent(PASSWORD),
    });
    const res = await stats.handleStats(req, env, T0);
    expect(res.status).toBe(429);
    expect(res.headers.get('set-cookie')).toBe(null);
    expect(await res.text()).toContain('Too many attempts. Wait a minute and try again.');
    expect(limiter.calls).toEqual(['203.0.113.9']);
  });

  it('a foreign Origin on POST /stats/login is refused with 403', async () => {
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const req = new Request('https://g.dev/stats/login', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' },
      body: 'password=' + encodeURIComponent(PASSWORD),
    });
    const res = await stats.handleStats(req, env, T0);
    expect(res.status).toBe(403);
  });

  it('a login body over 4 KB is rejected with 413 and the password is not checked', async () => {
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const req = new Request('https://g.dev/stats/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'password=' + encodeURIComponent(PASSWORD) + '&pad=' + 'x'.repeat(5000),
    });
    const res = await stats.handleStats(req, env, T0);
    expect(res.status).toBe(413);
    expect(res.headers.get('set-cookie')).toBe(null);
  });

  it('the 4 KB cap is measured in bytes: a chunked body (no Content-Length) whose multi-byte characters keep its JS string length under 4096 but its byte length over it is still rejected with 413', async () => {
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    // 'é' is 1 UTF-16 code unit but 2 UTF-8 bytes: 2100 of them is under 4096
    // chars but over 4096 bytes once the rest of the body is added.
    const bodyText = 'password=' + encodeURIComponent(PASSWORD) + '&pad=' + 'é'.repeat(2100);
    expect(bodyText.length).toBeLessThan(4096);
    expect(new TextEncoder().encode(bodyText).length).toBeGreaterThan(4096);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(bodyText));
        controller.close();
      },
    });
    const req = new Request('https://g.dev/stats/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    expect(req.headers.get('content-length')).toBe(null);
    const res = await stats.handleStats(req, env, T0);
    expect(res.status).toBe(413);
  });

  it('a same-origin POST /stats/logout clears the session cookie (exact Set-Cookie string) and redirects to /stats', async () => {
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const res = await stats.handleStats(new Request('https://g.dev/stats/logout', { method: 'POST', headers: { origin: 'https://g.dev' } }), env, T0);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/stats');
    expect(res.headers.get('set-cookie')).toBe(clearedSessionCookieHeader());
  });

  it('#559 L-4: a GET, a POST from another origin and a POST with no Origin sign nobody out', async () => {
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const cases: [RequestInit, number][] = [
      [{ method: 'GET' }, 405],
      [{ method: 'POST', headers: { origin: 'https://evil.example' } }, 403],
      [{ method: 'POST' }, 403],
    ];
    for (const [init, status] of cases) {
      const res = await stats.handleStats(new Request('https://g.dev/stats/logout', init), env, T0);
      expect(res.status).toBe(status);
      expect(res.headers.get('set-cookie')).toBeNull();
    }
  });

  it('#559 L-4: both pages sign out by a form POST, never a link', () => {
    for (const page of [STATS_HTML, FEEDBACK_HTML]) {
      expect(page).not.toContain('href="/stats/logout"');
      expect(page).toContain('<form method="post" action="/stats/logout"');
    }
  });

  it('GET /stats/login answers 303 to /stats instead of 404', async () => {
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const res = await stats.handleStats(new Request('https://g.dev/stats/login'), env, T0);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/stats');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('answers an unknown /stats/api path with an uncached 404 once authenticated', async () => {
    const env: Env = { DB: await seeded(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD };
    const cookie = await loggedInCookie(PASSWORD, T0);
    const res = await stats.handleStats(new Request('https://g.dev/stats/api/nope', { headers: { cookie } }), env, T0);
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

describe('blank a name (GH-1075 A3)', () => {
  const NOW = 1_800_000_000_000;
  const ORIGIN = 'https://g.dev';
  async function setup() {
    const accounts = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const env: Env = { DB: openTestD1(), ASSETS: NOOP_ASSETS, STATS_PASSWORD: PASSWORD, ACCOUNTS: accounts };
    for (const [id, pub, name] of [['m1', 'AAAAAAAA', 'Rude Name'], ['m2', 'BBBBBBBB', 'Rude Name']]) {
      await accounts.prepare('INSERT INTO member (id, public_id, id_hash, user_handle, created_at, last_seen_day) VALUES (?, ?, ?, ?, 1, 1)').bind(id, pub, 'h' + id, 'u' + id).run();
      await accounts.prepare('INSERT INTO profile (member_id, display_name, updated_at) VALUES (?, ?, 1)').bind(id, name).run();
    }
    const seats: [number, string, string][] = [[0, 'other:Rude Net', 'bot'], [1, 'other:MyNet v3', 'bot']];
    for (const [i, label, kind] of seats) {
      await accounts.prepare('INSERT INTO match_seat (code, started_at, seat, kind, side, bot_label) VALUES (?, 1, ?, ?, ?, ?)').bind('C' + i, i === 0 ? 0 : 1, kind, 'kdf', label).run();
    }
    await accounts.prepare("INSERT INTO match_seat (code, started_at, seat, kind, side, bot_label) VALUES ('C9', 1, 0, 'bot', 'kdf', 'id:claude-opus-5-5')").run();
    return { env, accounts, cookie: await loggedInCookie(PASSWORD, NOW) };
  }
  const post = (path: string, body: unknown, cookie: string | null, origin: string | null = ORIGIN, method = 'POST') => {
    const headers: Record<string, string> = {};
    if (cookie) headers.cookie = cookie;
    if (origin !== null) headers.origin = origin;
    return new Request(ORIGIN + path, { method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined });
  };
  const names = async (a: { prepare: Env['DB']['prepare'] }) =>
    (await a.prepare('SELECT m.public_id AS p, pr.display_name AS n FROM profile pr JOIN member m ON m.id = pr.member_id ORDER BY m.public_id').all<{ p: string; n: string }>()).results.map((r) => r.n);
  const labels = async (a: { prepare: Env['DB']['prepare'] }) =>
    (await a.prepare('SELECT bot_label AS l FROM match_seat ORDER BY code').all<{ l: string | null }>()).results.map((r) => r.l);

  it('blank_resets_to_the_public_id', async () => {
    const { env, accounts, cookie } = await setup();
    const res = await stats.handleStats(post('/stats/api/members/blank', { publicId: 'AAAAAAAA' }, cookie), env, NOW);
    expect(res.status).toBe(200);
    expect(await names(accounts)).toEqual(['AAAAAAAA', 'Rude Name']);
  });

  it('blank_needs_the_session_and_the_origin', async () => {
    const { env, accounts, cookie } = await setup();
    const before = await names(accounts);
    const bots = await labels(accounts);
    for (const [path, body] of [['/stats/api/members/blank', { publicId: 'AAAAAAAA' }], ['/stats/api/bots/blank', { name: 'Rude Net' }]] as const) {
      expect((await stats.handleStats(post(path, body, null), env, NOW)).status).toBe(401);
      expect((await stats.handleStats(post(path, body, cookie, 'https://evil.dev'), env, NOW)).status).toBe(403);
      expect((await stats.handleStats(post(path, body, cookie, null), env, NOW)).status).toBe(403);
      expect((await stats.handleStats(post(path, body, cookie, ORIGIN, 'GET'), env, NOW)).status).toBe(405);
    }
    expect(await names(accounts)).toEqual(before);
    expect(await labels(accounts)).toEqual(bots);
  });

  it('blank_is_400_for_a_bad_id_404_for_nobody_and_503_unbound', async () => {
    const { env, cookie } = await setup();
    expect((await stats.handleStats(post('/stats/api/members/blank', { publicId: 'short' }, cookie), env, NOW)).status).toBe(400);
    expect((await stats.handleStats(post('/stats/api/members/blank', { publicId: 'CCCCCCCC' }, cookie), env, NOW)).status).toBe(404);
    const unbound: Env = { ...env, ACCOUNTS: undefined };
    expect((await stats.handleStats(post('/stats/api/members/blank', { publicId: 'AAAAAAAA' }, cookie), unbound, NOW)).status).toBe(503);
    expect((await stats.handleStats(post('/stats/api/bots/blank', { name: 'Rude Net' }, cookie), unbound, NOW)).status).toBe(503);
  });

  it('blank_a_bot_model_name', async () => {
    const { env, accounts, cookie } = await setup();
    const res = await stats.handleStats(post('/stats/api/bots/blank', { name: ' Rude ​Net ' }, cookie), env, NOW);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ changed: 1 });
    expect(await labels(accounts)).toEqual([null, 'other:MyNet v3', 'id:claude-opus-5-5']);
    const again = await stats.handleStats(post('/stats/api/bots/blank', { name: 'Rude Net' }, cookie), env, NOW);
    expect(again.status).toBe(404);
    expect((await stats.handleStats(post('/stats/api/bots/blank', { name: '​' }, cookie), env, NOW)).status).toBe(400);
  });
});
