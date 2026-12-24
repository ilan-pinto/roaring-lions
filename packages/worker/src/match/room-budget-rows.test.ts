// GH-3004: a create the day's room budget refuses writes NO row and reads a bounded number, whatever else `rate_day` holds.
// Rows are D1's own `meta.rows_read` / `meta.rows_written`, from Miniflare's D1 (a model of Cloudflare's, not Cloudflare), summed
// by a meter local to this spec. Oracles are literals; the figures must not move between 10 and 1,000 seeded rows.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import type { D1Like, Env, RateLimiter } from '../d1';
import { handleMatch } from './routes';
import { dayOf, ipKey } from '../rate-day';
import { ROOM_BUDGET_SCOPE, ROOM_GUEST_KEY, ROOM_IP_SCOPE, ROOM_MEMBER_KEY } from './room-budget';
import { seedWalletMember } from '../account/test-kit';

const NOW = 1_790_000_000_000;
const ORIGIN = 'https://roaring-lions.pint12.workers.dev';
const IP = '203.0.113.9';
const MIGRATIONS = fileURLToPath(new URL('../../migrations-accounts/', import.meta.url));
const ok: RateLimiter = { limit: async () => ({ success: true }) };

interface Raw { prepare(q: string): RawStmt; batch(s: RawStmt[]): Promise<RawResult[]> }
interface RawStmt { bind(...v: unknown[]): RawStmt; run(): Promise<RawResult>; all(): Promise<RawResult> }
interface RawResult { results: Record<string, unknown>[]; meta: { rows_read: number; rows_written: number } }

/** Sums D1's own row counts over every statement run through it. */
function rowMeter(raw: Raw): { db: D1Like; rows: { read: number; written: number }; reset(): void } {
  const rows = { read: 0, written: 0 };
  const add = (x: RawResult): RawResult => { rows.read += x.meta.rows_read; rows.written += x.meta.rows_written; return x; };
  type W = { inner: RawStmt; bind(...v: unknown[]): W; run(): Promise<unknown>; all(): Promise<unknown>; first(): Promise<unknown> };
  const wrap = (s: RawStmt): W => ({
    inner: s,
    bind: (...v) => wrap(s.bind(...v)),
    run: async () => add(await s.run()),
    all: async () => add(await s.all()),
    first: async () => add(await s.all()).results[0] ?? null,
  });
  const db = { prepare: (q: string) => wrap(raw.prepare(q)), batch: async (ss: W[]) => (await raw.batch(ss.map((s) => s.inner))).map(add) } as unknown as D1Like;
  return { db, rows, reset: () => { rows.read = 0; rows.written = 0; } };
}

async function migrate(raw: Raw): Promise<void> {
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql')).sort()) {
    const text = readFileSync(MIGRATIONS + f, 'utf8').split('\n').map((l) => l.replace(/--.*$/, '')).join('\n');
    const parts: string[] = [];
    let cur = '';
    for (const p of text.split(';')) {
      cur += (cur === '' ? '' : ';') + p;
      if (/CREATE TRIGGER/i.test(cur) && !/\bEND\s*$/i.test(cur.trim())) continue;
      if (cur.trim() !== '') parts.push(cur);
      cur = '';
    }
    await raw.batch(parts.map((s) => raw.prepare(s)));
  }
}

let mf: Miniflare;
let raw: Raw;
let cookie = '';
let memberId = '';
beforeAll(async () => {
  mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default { fetch() { return new Response("") } }', compatibilityDate: '2026-09-01', d1Databases: ['ACC'] }));
  raw = (await mf.getD1Database('ACC')) as unknown as Raw;
  await migrate(raw);
  ({ cookie, memberId } = await seedWalletMember(rowMeter(raw).db, 'idA', NOW));
}, 60_000);
afterAll(async () => { await mf?.dispose(); });

/** The accounts database with `seeded` other addresses' room counts today and the day's total spent; this address made one room. */
async function world(seeded: number) {
  const day = dayOf(NOW);
  const seed: RawStmt[] = [raw.prepare('DELETE FROM rate_day')];
  for (let i = 0; i < seeded; i++) seed.push(raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, 1)').bind(ROOM_IP_SCOPE, `k${i}`, day));
  // the day's total at its cap (37): members 30, guests 7
  seed.push(raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, ?)').bind(ROOM_BUDGET_SCOPE, ROOM_MEMBER_KEY, day, 30));
  seed.push(raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, ?)').bind(ROOM_BUDGET_SCOPE, ROOM_GUEST_KEY, day, 7));
  seed.push(raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, 1)').bind(ROOM_IP_SCOPE, await ipKey('secret', IP, NOW), day));
  await raw.batch(seed);
  const m = rowMeter(raw);
  const env = { DB: {}, ACCOUNTS: m.db, TICKET_SECRET: 'secret', ROOM_LIMIT: ok, ROOMS: { idFromName: (x: string) => x, get: () => ({ fetch: async () => new Response('', { status: 201 }) }) } } as unknown as Env;
  return { env, m, cookie };
}
const post = (body: unknown, cookie?: string): Request => new Request(`${ORIGIN}/api/match`, {
  method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie === undefined ? {} : { cookie }) }, body: JSON.stringify(body),
});
const VERSUS = { player: 'p1', build: 'b1', mode: 'versus', map: 'tel_marum' };

describe('GH-3004: a create the room budget refuses writes nothing', () => {
  it('a guest versus, a guest sandbox and a member create refused at the day\'s total: 503, 0 rows written, at most 16 read, at 10 and at 1,000 seeded rows', async () => {
    const seen: Record<string, [number, number, number]> = {};
    for (const seeded of [10, 1_000]) {
      for (const [label, body, asMember] of [['guest versus', VERSUS, false], ['guest sandbox', { ...VERSUS, mode: 'sandbox' }, false], ['member versus', VERSUS, true]] as const) {
        const w = await world(seeded);
        w.m.reset();
        const res = await handleMatch(post(body, asMember ? w.cookie : undefined), w.env, NOW);
        const got: [number, number, number] = [res.status, w.m.rows.written, w.m.rows.read];
        expect(got[0], `${label} ${seeded}`).toBe(503);
        expect(got[1], `${label} ${seeded}`).toBe(0);
        expect(got[2], `${label} ${seeded}`).toBeLessThanOrEqual(16);
        if (seeded === 10) seen[label] = got;
        else expect(got, `${label}: the same at 1,000 seeded rows as at 10`).toEqual(seen[label]);
      }
    }
  }, 60_000);

  it('a member who made 5 rooms today is refused while the day has room: 503, 0 rows written, at most 16 read', async () => {
    const w = await world(10);
    await raw.batch([
      raw.prepare('DELETE FROM rate_day WHERE scope = ?').bind(ROOM_BUDGET_SCOPE),
      raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('rooms-member', ?, ?, 5)").bind(memberId, dayOf(NOW)),
    ]);
    w.m.reset();
    const res = await handleMatch(post(VERSUS, w.cookie), w.env, NOW);
    expect([res.status, w.m.rows.written]).toEqual([503, 0]);
    expect(w.m.rows.read).toBeLessThanOrEqual(16);
    // one fewer and the same member makes the room
    await raw.prepare("UPDATE rate_day SET n = 4 WHERE scope = 'rooms-member'").run();
    expect((await handleMatch(post(VERSUS, w.cookie), w.env, NOW)).status).toBe(201);
  }, 60_000);
});
