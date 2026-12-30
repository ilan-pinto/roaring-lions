/**
 * GH-2906: every per-minute rate-limit binding is keyed on the /64 of an IPv6 address (`ipBudgetAddress`), so a client rotating
 * addresses inside its /64 buys no fresh minute; an IPv4 address keys exactly as before. Each route below hands a recording limiter
 * one IPv4 and one IPv6 request; the keys it saw are compared with LITERALS (the IPv4 address itself, and the /64 written out).
 * The /stats login comes first: nothing but this binding slows a password guess.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Env, RateLimiter } from './d1';
import { openTestD1 } from './test-d1';
import { handleStats } from './stats';
import { handleFeedback } from './feedback-ingest';
import { handleCrash } from './crash-ingest';
import { handleIngest } from './ingest';
import { handleMatch } from './match/routes';
import { perMinute } from './account/limits';

const NOW = 1_790_000_000_000;
const ORIGIN = 'https://game.example.workers.dev';
const DESKTOP = 'app://roaring-lions.local';
const PASSWORD = 'correct horse battery staple';
const ASSETS = { fetch: async () => new Response('') };
const V4 = '203.0.113.9';
const V6 = '2001:db8:1:2::1';
/** What each route must hand its binding. Literals: never recomputed through the code under test. */
const KEYS = ['203.0.113.9', '2001:0db8:0001:0002::/64'];

/** Records every key; refuses, so each route stops at its limiter and touches nothing behind it. */
function recorder(): RateLimiter & { keys: string[] } {
  const keys: string[] = [];
  return { keys, limit: async ({ key }) => { keys.push(key); return { success: false }; } };
}

/** A binding that allows `per` calls a key, as Cloudflare's does within its minute. */
function counting(per: number): RateLimiter {
  const seen = new Map<string, number>();
  return { limit: async ({ key }) => { const n = (seen.get(key) ?? 0) + 1; seen.set(key, n); return { success: n <= per }; } };
}

const login = (ip: string, password: string): Request => new Request('https://g.dev/stats/login', {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': ip },
  body: 'password=' + encodeURIComponent(password),
});

describe('the /stats login limiter keys an IPv6 address on its /64 (GH-2906)', () => {
  it('IPv4 keys as the address itself; IPv6 as its /64', async () => {
    const limiter = recorder();
    const env: Env = { DB: openTestD1(), ASSETS, STATS_PASSWORD: PASSWORD, LOGIN_LIMIT: limiter };
    for (const ip of [V4, V6]) expect((await handleStats(login(ip, PASSWORD), env, NOW)).status).toBe(429);
    expect(limiter.keys).toEqual(KEYS);
  });

  it('five guesses from five addresses in one /64 spend that /64\'s minute: the sixth, even with the right password, is a 429; another /64 is not held', async () => {
    const env: Env = { DB: openTestD1(), ASSETS, STATS_PASSWORD: PASSWORD, LOGIN_LIMIT: counting(5) };
    const statuses: number[] = [];
    for (let i = 1; i <= 5; i++) statuses.push((await handleStats(login(`2001:db8:1:2::${i}`, 'wrong guess'), env, NOW)).status);
    expect(statuses.every((s) => s !== 429)).toBe(true);
    const sixth = await handleStats(login('2001:db8:1:2:ffff::6', PASSWORD), env, NOW);
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get('set-cookie')).toBe(null);
    expect((await handleStats(login('2001:db8:1:3::1', 'wrong guess'), env, NOW)).status).not.toBe(429);
  });
});

describe('every other per-minute binding keys the same way (GH-2906)', () => {
  it('feedback', async () => {
    const limiter = recorder();
    const env: Env = { DB: openTestD1(), ASSETS, FEEDBACK_LIMIT: limiter };
    for (const ip of [V4, V6]) {
      const f = new FormData();
      f.set('meta', JSON.stringify({ v: 1, t: NOW - 5000, source: 'menu', category: 'idea', text: 'x', build: '0.122.0', context: {} }));
      expect((await handleFeedback(new Request(`${ORIGIN}/api/feedback`, { method: 'POST', body: f, headers: { origin: ORIGIN, 'cf-connecting-ip': ip } }), env, NOW)).status).toBe(429);
    }
    expect(limiter.keys).toEqual(KEYS);
  });

  it('crash reports', async () => {
    const limiter = recorder();
    const db = openTestD1();
    db.raw.exec(`INSERT INTO flags (name, value, updated_at) VALUES ('crash', 'open', 0)`);
    const env: Env = { DB: db, ASSETS, STATS_PASSWORD: 's'.repeat(24), CRASH_LIMIT: limiter };
    for (const ip of [V4, V6]) {
      expect((await handleCrash(new Request(`${ORIGIN}/api/crash`, { method: 'POST', body: '{}', headers: { origin: DESKTOP, 'content-type': 'application/json', 'cf-connecting-ip': ip } }), env, NOW)).status).toBe(429);
    }
    expect(limiter.keys).toEqual(KEYS);
  });

  it('event ingest', async () => {
    const limiter = recorder();
    const env: Env = { DB: openTestD1(), ASSETS, INGEST_LIMIT: limiter };
    for (const ip of [V4, V6]) await handleIngest(new Request(`${ORIGIN}/api/events`, { method: 'POST', body: '{"events":[]}', headers: { origin: ORIGIN, 'cf-connecting-ip': ip } }), env, NOW);
    expect(limiter.keys).toEqual(KEYS);
  });

  it('versus rooms', async () => {
    const limiter = recorder();
    // A ROOMS binding that refuses every call: the limiter is the first thing past it, so no room is ever asked for.
    const rooms = { idFromName: (n: string) => n, get: () => ({ fetch: async () => { throw new Error('no room may be asked for'); } }) };
    const env = { DB: {} as Env['DB'], ASSETS, TICKET_SECRET: 'secret', ROOMS: rooms, ROOM_LIMIT: limiter } as unknown as Env;
    const body = JSON.stringify({ player: 'p1', callsign: 'A', build: 'b1', mode: 'versus', map: 'tel_marum' });
    for (const ip of [V4, V6]) {
      expect((await handleMatch(new Request(`${ORIGIN}/api/match`, { method: 'POST', body, headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': ip } }), env, NOW)).status).toBe(429);
    }
    expect(limiter.keys).toEqual(KEYS);
  });

  it('accounts (`perMinute`, every signed-in route\'s limiter)', async () => {
    const limiter = recorder();
    for (const ip of [V4, V6]) expect(await perMinute(new Request(`${ORIGIN}/api/account/me`, { headers: { 'cf-connecting-ip': ip } }), limiter)).toBe(true);
    expect(limiter.keys).toEqual(KEYS);
  });
});

/** Every `.ts` source of the Worker, tests excluded. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.includes('test-') ? [p] : [];
  });
}

describe('a new binding cannot key the whole address (GH-2906)', () => {
  it('every `.limit({ key: ... })` in the Worker keys `ipBudgetAddress(...)`, and there are the seven this change knows', () => {
    const calls: string[] = [];
    for (const file of sources(join(__dirname))) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\.limit\(\{\s*key:\s*([^}]*)\}\)/g)) calls.push(`${file.slice(__dirname.length + 1)}: ${(m[1] ?? '').trim()}`);
    }
    expect(calls.filter((c) => !/: ipBudgetAddress\(/.test(c))).toEqual([]);
    // The count guards the scan itself: a regex that matched nothing would pass the line above vacuously.
    expect(calls).toHaveLength(7);
  });
});
