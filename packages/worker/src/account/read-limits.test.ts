/**
 * GH-3004, server limits: the member's day limits on the heavy account reads. `state`, `coins` and `matches` share 500 a
 * member a day and `export` has 5; each request is counted BEFORE it reads anything else, so the count holds whatever
 * arrives at once, and a refused one answers 429 `limit` with the wait to midnight UTC. Every number here is a literal.
 */
import { describe, expect, it } from 'vitest';
import type { D1Like, D1Stmt } from '../d1';
import { seedWalletMember, swappableHarness } from './test-kit';

const DAY = 86_400_000;
/** 01:00 UTC, so 23 hours (82,800 s) are left of the day. */
const T0 = 20_000 * DAY + 3_600_000;

async function setup() {
  const clock = { t: T0 };
  const { h, use } = swappableHarness(T0, clock);
  const m = await seedWalletMember(h.db, 'M', T0);
  const other = await seedWalletMember(h.db, 'P', T0);
  return { h, use, clock, call: h.call, cookie: m.cookie, other: other.cookie };
}
/** `db`, holding back the answer of each of the first `n` `rate_day` statements until all `n` have run. */
function meetAt(db: D1Like, n: number): { db: D1Like; met(): boolean } {
  let arrived = 0;
  let open: () => void = () => undefined;
  const all = new Promise<void>((resolve) => { open = resolve; });
  const wrap = (st: D1Stmt, sql: string): D1Stmt => ({
    ...st,
    bind: (...v) => wrap(st.bind(...v), sql),
    first: async <T>() => {
      const row = await st.first<T>();
      if (/rate_day/.test(sql)) {
        if (++arrived >= n) open();
        await all;
      }
      return row;
    },
  });
  return { db: { ...db, prepare: (sql) => wrap(db.prepare(sql), sql) }, met: () => arrived >= n };
}
const used = (db: D1Like, scope: string, member: string, n: number, day = 20_000) =>
  db.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET n = excluded.n').bind(scope, member, day, n).run();
const counted = async (db: D1Like, scope: string, member = 'M', day = 20_000) =>
  (await db.prepare('SELECT n FROM rate_day WHERE scope = ?1 AND key = ?2 AND day = ?3').bind(scope, member, day).first<{ n: number }>())?.n ?? 0;
const get = (s: Awaited<ReturnType<typeof setup>>, path: string, cookie = s.cookie) => s.call('GET', `/api/account/${path}`, { cookie });
const answer = async (r: Response) => [r.status, await r.json(), r.headers.get('retry-after')];
const REFUSED = [429, { error: 'limit' }, '82800'];

describe('the day limits on the heavy account reads', () => {
  it('state, coins and matches take one count each from the same 500', async () => {
    const s = await setup();
    for (const path of ['state', 'coins', 'matches', 'coins?limit=50', 'matches?limit=50']) expect([path, (await get(s, path)).status]).toEqual([path, 200]);
    expect(await counted(s.h.db, 'acct-reads')).toBe(5);
    expect(await counted(s.h.db, 'acct-export')).toBe(0);
  });

  it.each(['state', 'coins', 'matches'])('%s: the 500th read of the day answers, the 501st is refused until midnight UTC', async (path) => {
    const s = await setup();
    await used(s.h.db, 'acct-reads', 'M', 499);
    expect((await get(s, path)).status).toBe(200);
    expect(await answer(await get(s, path))).toEqual(REFUSED);
    expect(await counted(s.h.db, 'acct-reads')).toBe(500);
    // Another member's day is their own, and so is this member's next one.
    expect((await get(s, path, s.other)).status).toBe(200);
    s.clock.t = 20_001 * DAY - 1;
    expect(await answer(await get(s, path))).toEqual([429, { error: 'limit' }, '1']);
    s.clock.t = 20_001 * DAY;
    expect((await get(s, path)).status).toBe(200);
  });

  it('export: the 5th of the day answers, the 6th is refused, and the reads are counted apart', async () => {
    const s = await setup();
    for (let i = 0; i < 5; i++) expect((await get(s, 'export')).status).toBe(200);
    expect(await answer(await get(s, 'export'))).toEqual(REFUSED);
    expect([await counted(s.h.db, 'acct-export'), await counted(s.h.db, 'acct-reads')]).toEqual([5, 0]);
    expect((await get(s, 'state')).status).toBe(200);
  });

  it('a member at every limit still signs in, signs out, saves, exports or deletes: only the counted reads stop', async () => {
    const s = await setup();
    await used(s.h.db, 'acct-reads', 'M', 500);
    expect((await get(s, 'state')).status).toBe(429);
    expect((await get(s, 'me')).status).toBe(200);
    expect((await get(s, 'open')).status).toBe(200);
    expect((await get(s, 'export')).status).toBe(200);
    const put = await s.call('PUT', '/api/account/campaign', { cookie: s.cookie, body: { op_id: '00000001-1111-4111-8111-111111111111', base: 0, ledger: {}, brigade: {}, tutorialDone: false } });
    expect(put.status).toBe(200);
    await used(s.h.db, 'acct-export', 'M', 5);
    expect((await s.call('POST', '/api/account/delete', { cookie: s.cookie, body: {} })).status).toBe(200);
    // A refused reader can always leave.
    await used(s.h.db, 'acct-reads', 'P', 500);
    expect((await s.call('POST', '/api/account/logout', { cookie: s.other, body: {} })).status).toBe(200);
  });

  it('no count is taken without a session, nor by the routes that have none', async () => {
    const s = await setup();
    for (const path of ['state', 'coins', 'matches', 'export']) expect((await s.call('GET', `/api/account/${path}`)).status).toBe(401);
    await get(s, 'me');
    await get(s, 'open');
    expect((await s.h.db.prepare("SELECT COUNT(*) AS n FROM rate_day WHERE scope LIKE 'acct-%'").first<{ n: number }>())?.n).toBe(0);
  });

  it('reads that arrive together share the one count: the limit holds', async () => {
    const s = await setup();
    await used(s.h.db, 'acct-reads', 'M', 495);
    // Every request's first statement on the counters has run before any of the twenty goes on.
    const gate = meetAt(s.h.db, 20);
    s.use(gate.db);
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => get(s, ['state', 'coins', 'matches'][i % 3] ?? 'state')));
    expect(gate.met()).toBe(true);
    expect(all.filter((r) => r.status === 200)).toHaveLength(5);
    expect(all.filter((r) => r.status === 429)).toHaveLength(15);
    expect(await counted(s.h.db, 'acct-reads')).toBe(500);
  });
});
