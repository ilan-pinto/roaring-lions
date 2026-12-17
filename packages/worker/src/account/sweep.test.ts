import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { D1Like, D1Stmt } from '../d1';
import { dayOf } from '../rate-day';
import { OP_TTL_MS, PENDING_TTL_MS, SESSION_COOKIE, STEAM_OP, TOMB_TTL_S, preCookieName } from './config';
import { DUE_MEMBERS_MAX, deleteMember, dropCancelled } from './delete';
import { memoryKV, type KVLike } from './kv';
import {
  ACCOUNT_CRON_STATEMENTS, BATCH_FAIL_KEY, LIST_PAGE, SCAN_LIVE_MAX, BATCH_FAIL_THRESHOLD, CARRY_KEY, RECONCILE_PAGES, FAILING_HOLD_DAYS, FAILING_KEY, FALLBACK_BOUND_RUNS, MEMBER_IDLE_DAYS, RECONCILE_CURSOR_KEY, RETRIED_KEY, SUSPECTS_KEY, SWEEP_MEMBERS_PER_RUN, accountCron, reconcileTombstones, sweepAccounts,
} from './sweep';
import { accountHarness, steamStub } from './test-kit';

const DAY = 86_400_000;
const NOW = 20_000 * DAY + 3_600_000;
const CUTOFF = dayOf(NOW) - MEMBER_IDLE_DAYS - 1;
const ORIGIN = 'https://roaring-lions.pint12.workers.dev';
const STEAM = '76561197960287930';

type H = ReturnType<typeof accountHarness>;
const n = async (db: D1Like, sql: string): Promise<number> =>
  (await db.prepare(`SELECT COUNT(*) AS n FROM (${sql})`).first<{ n: number }>())?.n ?? -1;

async function member(h: H, id: string, lastSeen: number, steam?: string): Promise<void> {
  await h.db.prepare('INSERT INTO member VALUES (?1, ?2, ?3, ?4, 1, ?5)').bind(id, 'PUB' + id, 'hash' + id, 'uh' + id, lastSeen).run();
  await h.db.prepare("INSERT INTO profile (member_id, display_name, show_record, updated_at) VALUES (?1, 'Name', 0, 1)").bind(id).run();
  if (steam !== undefined) {
    await h.db.prepare("INSERT INTO member_identity (id, member_id, provider, subject, created_at, last_used_day) VALUES (?1, ?2, 'steam', ?3, 1, 0)").bind('i' + id, id, steam).run();
  }
}

describe('sweepAccounts', () => {
  it('deletes the expired and keeps the live', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'a', dayOf(NOW));
    const run = (sql: string, ...v: unknown[]) => h.db.prepare(sql).bind(...v).run();
    const sess = (hash: string, expires: number, absolute: number) =>
      run("INSERT INTO session VALUES (?1, 'a', 1, ?2, ?3, 0, 0)", hash, expires, absolute);
    await sess('dead-idle', NOW - 1, NOW + DAY);
    await sess('dead-abs', NOW + DAY, NOW - 1);
    await sess('live', NOW + DAY, NOW + DAY);
    await run("INSERT INTO auth_challenge VALUES ('c-old', 'steam-login', NULL, NULL, ?1)", NOW - 1);
    await run("INSERT INTO auth_challenge VALUES ('c-live', 'steam-login', NULL, NULL, ?1)", NOW + 1000);
    const rec = (id: string, state: string, age: number) =>
      run("INSERT INTO member_identity (id, member_id, provider, subject, state, created_at) VALUES (?1,'a','recovery',?1,?2,?3)", id, state, NOW - age);
    await rec('p-old', 'pending', PENDING_TTL_MS + DAY);
    await run("INSERT INTO member_identity (id, member_id, provider, subject, state, created_at) VALUES ('p-live','a','passkey','p-live','active',?1)", NOW - PENDING_TTL_MS - DAY);
    await run("INSERT INTO account_op VALUES ('a','op-old','k',?1,'{}')", NOW - OP_TTL_MS - DAY);
    await run("INSERT INTO account_op VALUES ('a','op-live','k',?1,'{}')", NOW - DAY);
    await run('INSERT INTO rate_day VALUES (?1, ?2, ?3, 1)', 'old', 'k', dayOf(NOW) - 5);
    await sweepAccounts(h.db, NOW, h.kv);
    const left = async (sql: string): Promise<string[]> => (await h.db.prepare(sql).all<{ x: string }>()).results.map((r) => r.x).sort();
    expect(await left('SELECT token_hash AS x FROM session')).toEqual(['live']);
    expect(await left('SELECT challenge_hash AS x FROM auth_challenge')).toEqual(['c-live']);
    expect(await left('SELECT id AS x FROM member_identity')).toEqual(['p-live']);
    expect(await left('SELECT op_id AS x FROM account_op')).toEqual(['op-live']);
    expect(await n(h.db, "SELECT 1 FROM rate_day WHERE scope = 'old'")).toBe(0);
    expect(await n(h.db, "SELECT 1 FROM member WHERE id = 'a'")).toBe(1);
  });

  it('the expiry instant itself is expired, as resolveSession reads it: swept at ==, kept a millisecond short (A1 follow-up 4)', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'a', dayOf(NOW));
    const run = (sql: string, ...v: unknown[]) => h.db.prepare(sql).bind(...v).run();
    await run("INSERT INTO session VALUES ('idle-at', 'a', 1, ?1, ?2, 0, 0)", NOW, NOW + DAY);
    await run("INSERT INTO session VALUES ('abs-at', 'a', 1, ?2, ?1, 0, 0)", NOW, NOW + DAY);
    await run("INSERT INTO session VALUES ('short', 'a', 1, ?1, ?1, 0, 0)", NOW + 1);
    await run("INSERT INTO auth_challenge VALUES ('c-at', 'steam-login', NULL, NULL, ?1)", NOW);
    await run("INSERT INTO auth_challenge VALUES ('c-short', 'steam-login', NULL, NULL, ?1)", NOW + 1);
    await sweepAccounts(h.db, NOW, h.kv);
    const left = async (sql: string): Promise<string[]> => (await h.db.prepare(sql).all<{ x: string }>()).results.map((r) => r.x).sort();
    expect(await left('SELECT token_hash AS x FROM session')).toEqual(['short']);
    expect(await left('SELECT challenge_hash AS x FROM auth_challenge')).toEqual(['c-short']);
  });

  it('keeps a pending code a day short of its TTL, drops one a day past', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'a', dayOf(NOW));
    const ins = (id: string, age: number) =>
      h.db.prepare("INSERT INTO member_identity (id, member_id, provider, subject, state, created_at) VALUES (?1,'a','recovery',?1,'pending',?2)").bind(id, NOW - age).run();
    await ins('p-8d', PENDING_TTL_MS + DAY);
    await sweepAccounts(h.db, NOW, h.kv);
    expect(await n(h.db, 'SELECT 1 FROM member_identity')).toBe(0);
    await ins('p-6d', PENDING_TTL_MS - DAY);
    await sweepAccounts(h.db, NOW, h.kv);
    expect(await n(h.db, 'SELECT 1 FROM member_identity')).toBe(1);
  });

  it('deletes a member idle 1095 days and one day, keeps one idle exactly 1095 days', async () => {
    const h = accountHarness({ now: NOW, foreignKeys: true });
    await member(h, 'old', CUTOFF);
    await member(h, 'edge', CUTOFF + 1);
    await member(h, 'new', dayOf(NOW));
    expect(dayOf(NOW) - CUTOFF).toBe(1096);
    await sweepAccounts(h.db, NOW, h.kv);
    expect((await h.db.prepare('SELECT id AS x FROM member ORDER BY id').all<{ x: string }>()).results.map((r) => r.x)).toEqual(['edge', 'new']);
    expect(await n(h.db, "SELECT 1 FROM profile WHERE member_id = 'old'")).toBe(0);
    expect((await h.kv.list({ prefix: 'tomb:' })).keys.map((k) => k.name)).toEqual(['tomb:hashold']);
    expect(JSON.parse((await h.kv.get('tomb:hashold')) ?? '{}')).toEqual({ deletedAt: NOW, lastSeenDay: CUTOFF });
  });

  it('writes the tombstone before deleting: a failed put deletes nobody', async () => {
    const h = accountHarness({ now: NOW, failPut: true });
    await member(h, 'old', CUTOFF);
    await expect(sweepAccounts(h.db, NOW, h.kv)).rejects.toThrow('kv put failed');
    expect(await n(h.db, "SELECT 1 FROM member WHERE id = 'old'")).toBe(1);
  });

  // The sign-in lands just before the MEMBER DELETE batch (19 statements), after the sweep has selected and tombstoned m1. It used to
  // fire on the first batch, the expiry batch, before the idle select: m1 was then never queued or tombstoned, so the final "tombstone
  // pruned" assertion held whatever the survivor step did (PR 1518 delta review, finding 3).
  it('a sign-in after the sweep selected and tombstoned the member wins, and the survivor step prunes its tombstone', async () => {
    const stub = steamStub();
    const h = accountHarness({ now: NOW, deps: stub });
    await h.db.prepare(`INSERT INTO flags VALUES ('steam','open',0)`).run();
    await member(h, 'm1', CUTOFF, STEAM);
    const start = await h.call('POST', '/api/account/steam/start', { body: { purpose: 'steam-login' } });
    expect(start.status).toBe(200);
    const url = ((await start.json()) as { url: string }).url;
    const c = new URL(new URL(url).searchParams.get('openid.return_to') ?? '').searchParams.get('c') ?? '';
    const pre = (start.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect(url.startsWith(STEAM_OP)).toBe(true);
    expect(pre.startsWith(preCookieName(c))).toBe(true);
    const claimed = `https://steamcommunity.com/openid/id/${STEAM}`;
    const q = new URLSearchParams({
      c, 'openid.ns': 'http://specs.openid.net/auth/2.0', 'openid.mode': 'id_res', 'openid.op_endpoint': STEAM_OP,
      'openid.claimed_id': claimed, 'openid.identity': claimed, 'openid.return_to': `${ORIGIN}/api/account/steam/return?c=${c}`,
      'openid.response_nonce': '2026-11-08T00:00:00ZabcDEF', 'openid.assoc_handle': '1234567890',
      'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle', 'openid.sig': 'c2ln',
    });
    let cookie = '';
    let raced = 0;
    const racing = beforeMemberDelete(h.db, async () => {
      raced++;
      // the sweep has queued m1 and written its tombstone: the prune asserted below has something to prune
      expect(JSON.parse((await h.kv.get('tomb:hashm1')) ?? '{}')).toEqual({ deletedAt: NOW, lastSeenDay: CUTOFF });
      const res = await h.call('GET', `/api/account/steam/return?${q.toString()}`, { cookie: pre });
      expect(new URL(res.headers.get('location') ?? '', ORIGIN).searchParams.get('r')).toBe('ok');
      cookie = res.headers.getSetCookie().map((s) => s.split(';')[0] ?? '').find((s) => s.startsWith(SESSION_COOKIE + '=')) ?? '';
    });
    await sweepAccounts(racing, NOW, h.kv);
    expect(raced).toBe(1);
    expect(await n(h.db, "SELECT last_seen_day AS d FROM member WHERE id = 'm1' AND last_seen_day > " + String(CUTOFF))).toBe(1);
    expect(await n(h.db, "SELECT 1 FROM member WHERE id = 'm1'")).toBe(1);
    expect(await n(h.db, "SELECT 1 FROM member_identity WHERE member_id = 'm1'")).toBe(1);
    expect(await n(h.db, "SELECT 1 FROM session WHERE member_id = 'm1'")).toBe(1);
    expect((await h.call('GET', '/api/account/me', { cookie })).status).toBe(200);
    // the cancelled deletion's tombstone is pruned, so `gone` does not call a live account deleted
    expect(await h.kv.get('tomb:hashm1')).toBeNull();
    expect(await reconcileTombstones(h.db, h.kv)).toBe(0);
    expect(await n(h.db, "SELECT 1 FROM member WHERE id = 'm1'")).toBe(1);
  });
});

/** Runs `hook` just before the member delete batch (19 statements) reaches the database; every other batch passes untouched. */
function beforeMemberDelete(db: D1Like, hook: () => Promise<void>): D1Like {
  return { ...db, batch: async (ss: D1Stmt[]) => { if (ss.length === 19) await hook(); return db.batch(ss); } };
}

describe('accountCron: a delete request racing the cron keeps its tombstone (PR 1518 review, finding 1)', () => {
  const today = dayOf(NOW);
  /** The route's own tombstone, as `deleteAccount` writes it for a member who signed in today. */
  const routeTomb = JSON.stringify({ deletedAt: NOW, lastSeenDay: today });

  it('race 1: a replacement delete request rewrites the tombstone with a newer day and its own batch fails; the newer tombstone survives', async () => {
    const h = accountHarness({ now: NOW, foreignKeys: true });
    await member(h, 'X', CUTOFF - 5);
    let raced = false;
    const db = beforeMemberDelete(h.db, async () => {
      raced = true;
      // the member signs in and asks to delete: the route writes its tombstone, and its own batch then fails (a 503), so nothing else
      await h.db.prepare("UPDATE member SET last_seen_day = ?1 WHERE id = 'X'").bind(today).run();
      await h.kv.put('tomb:hashX', routeTomb);
    });
    expect(await accountCron(db, NOW, h.kv)).toBe(0); // the cron's guard holds X, as it should
    expect(raced).toBe(true);
    expect(await n(h.db, "SELECT 1 FROM member WHERE id = 'X'")).toBe(1);
    expect(await h.kv.get('tomb:hashX')).toBe(routeTomb); // the deletion the member asked for is still on record
  });

  it('race 2: the delete request commits between the cron\'s survivor select and its tombstone delete; the deleted account keeps its tombstone', async () => {
    const h = accountHarness({ now: NOW, foreignKeys: true });
    await member(h, 'Y', CUTOFF - 5);
    const inner = beforeMemberDelete(h.db, async () => {
      await h.db.prepare("UPDATE member SET last_seen_day = ?1 WHERE id = 'Y'").bind(today).run();
      await h.kv.put('tomb:hashY', routeTomb);
    });
    let committed = false;
    const wrap = (s: D1Stmt): D1Stmt => ({
      ...s,
      bind: (...v: unknown[]) => wrap(s.bind(...v)),
      all: async <T>() => {
        const r = await s.all<T>();
        committed = await deleteMember(h.db, 'Y', { lastSeenAtMost: today }); // the route's batch commits now
        return r;
      },
    });
    const db: D1Like = {
      ...inner,
      prepare: (sql: string) => (sql.startsWith('SELECT id, last_seen_day FROM member WHERE id IN') ? wrap(inner.prepare(sql)) : inner.prepare(sql)),
    };
    expect(await accountCron(db, NOW, h.kv)).toBe(0);
    expect(committed).toBe(true);
    expect(await n(h.db, "SELECT 1 FROM member WHERE id = 'Y'")).toBe(0);
    expect(await h.kv.get('tomb:hashY')).toBe(routeTomb); // `gone` and a Time Travel restore still learn the account was deleted
  });
});

/** Tombstone values the code must read without acting on: unparsable, `null` (parses, then has no field), and days that are not numbers. */
const BAD_TOMBS = ['not json', 'null', '{"lastSeenDay":null}', '{"lastSeenDay":"5"}', '7', '{}'];

describe('accountCron: a tombstone that does not parse to a numeric day is left alone (PR 1518 delta review, finding 2)', () => {
  const today = dayOf(NOW);

  afterEach(() => { vi.restoreAllMocks(); });

  it.each(BAD_TOMBS)('survivor step, %s: the bad tombstone stays, is logged and counted, the run does not throw, and the next survivor is still pruned', async (bad) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = accountHarness({ now: NOW, foreignKeys: true });
    await member(h, 'a', CUTOFF - 5); // 'a' sorts first: its bad tombstone is read before b's
    await member(h, 'b', CUTOFF - 5);
    let raced = false;
    const db = beforeMemberDelete(h.db, async () => {
      raced = true;
      // both sign in; a's tombstone is replaced by one the survivor step cannot read, b's stays the sweep's own (`cutoff`)
      await h.db.prepare("UPDATE member SET last_seen_day = ?1 WHERE id IN ('a', 'b')").bind(today).run();
      await h.kv.put('tomb:hasha', bad);
    });
    expect(await accountCron(db, NOW, h.kv)).toBe(0);
    expect(raced).toBe(true);
    expect(await n(h.db, 'SELECT 1 FROM member')).toBe(2);
    expect(await h.kv.get('tomb:hasha')).toBe(bad);
    expect(await h.kv.get('tomb:hashb')).toBeNull();
    expect(warn).toHaveBeenCalledWith('account cron: skipped tombstones that do not parse to a day', { count: 1 });
  });

  // GH-1530: the scan used to rethrow on the two values that do not parse ('not json', 'null'), while the survivor step skipped the same
  // tombstone. Both paths now skip, log and count, for all six; the scan also fails the run (PR 1540 review), because the member it
  // belongs to is live and its deletion is owed, but the rest of the page is still acted on and the page does not pin the cursor.
  it.each(BAD_TOMBS)('scan, %s: skipped, logged and counted, and the run is RED; the member and the tombstone stay, and the next tombstone on the page is still acted on', async (bad) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = accountHarness({ now: NOW });
    await member(h, 'a', today); // signed in today, not idle: found through the tombstone alone
    await member(h, 'b', today);
    await h.kv.put('tomb:hasha', bad); // 'hasha' sorts first on the page
    await h.kv.put('tomb:hashb', JSON.stringify({ deletedAt: NOW, lastSeenDay: today }));
    await expect(accountCron(h.db, NOW, h.kv)).rejects.toThrow(/a live member's tombstone does not parse to a day \(GH-1530\)/);
    expect((await h.db.prepare('SELECT id AS x FROM member').all<{ x: string }>()).results.map((r) => r.x)).toEqual(['a']);
    expect(await h.kv.get('tomb:hasha')).toBe(bad);
    expect(warn).toHaveBeenCalledWith('account cron: skipped tombstones that do not parse to a day', { count: 1 });
    // and it moves the cursor on like any other page: the listing is finished, so the next run starts from the top (no stuck page)
    expect(await h.kv.get(RECONCILE_CURSOR_KEY)).toBeNull();
    await expect(accountCron(h.db, NOW, h.kv)).rejects.toThrow(/does not parse to a day/); // red every run that reads it
    expect(await n(h.db, 'SELECT 1 FROM member')).toBe(1);
  });

  it('a run with nothing unreadable logs nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = accountHarness({ now: NOW });
    await member(h, 'b', today);
    await h.kv.put('tomb:hashb', JSON.stringify({ deletedAt: NOW, lastSeenDay: today }));
    expect(await accountCron(h.db, NOW, h.kv)).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('scan: a listed tombstone whose read comes back empty (expired since the listing, or not yet visible) is skipped quietly', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'a', today);
    await member(h, 'b', today);
    const tomb = JSON.stringify({ deletedAt: NOW, lastSeenDay: today });
    await h.kv.put('tomb:hasha', tomb);
    await h.kv.put('tomb:hashb', tomb);
    const kv = { ...h.kv, get: async (k: string) => (k === 'tomb:hasha' ? null : h.kv.get(k)) };
    expect(await accountCron(h.db, NOW, kv)).toBe(1);
    expect((await h.db.prepare('SELECT id AS x FROM member').all<{ x: string }>()).results.map((r) => r.x)).toEqual(['a']);
  });
});

describe('accountCron: the tombstone cursor moves on only once the delete batch has committed (PR 1518 review, finding 2)', () => {
  it('a failed delete batch carries its members (GH-2275 B1), so the cursor moves on and the next run deletes them with the next pages', async () => {
    const h = accountHarness({ now: NOW });
    const kv = memoryKV({ pageSize: 2 }); // 8 tombstones, 2 a page: the run's two pages end mid-listing
    const today = dayOf(NOW);
    for (let i = 0; i < 8; i++) {
      await member(h, 'x' + i, today); // signed in today, not idle: found through the tombstone alone
      await kv.put('tomb:hashx' + i, JSON.stringify({ deletedAt: NOW, lastSeenDay: today }));
    }
    let calls = 0;
    // call 0 is the expiry batch; call 1 is the member delete batch, which fails
    const failing: D1Like = { ...h.db, batch: async (ss: D1Stmt[]) => { if (calls++ === 1) throw new Error('batch failed'); return h.db.batch(ss); } };
    await expect(accountCron(failing, NOW, kv)).rejects.toThrow('batch failed');
    expect(calls).toBe(2);
    expect(await n(h.db, 'SELECT 1 FROM member')).toBe(8);
    // The four whose deletions failed are carried, so their pages are passed: nothing they owe rests on the cursor coming back.
    expect(JSON.parse((await kv.get(CARRY_KEY)) ?? '[]')).toEqual(['hashx0', 'hashx1', 'hashx2', 'hashx3']);
    expect(await kv.get(RECONCILE_CURSOR_KEY)).toBe('tomb:hashx3');
    // the retry: the four carried, and the next two pages' four, in one batch
    expect(await accountCron(h.db, NOW, kv)).toBe(8);
    expect(await n(h.db, 'SELECT 1 FROM member')).toBe(0);
    expect(await kv.get(CARRY_KEY)).toBeNull();
  });
});

const raw = (h: H): DatabaseSync => (h.db as unknown as { raw: DatabaseSync }).raw;
/** A trigger that aborts the delete of one member's row, so any batch carrying that member rolls back whole: a deterministic per-member
 *  failure of the kind GH-1530 guards against (the shipped schema has none). */
const stick = (h: H, id: string): void => raw(h).exec(`CREATE TRIGGER stuck_${id} BEFORE DELETE ON member WHEN OLD.id = '${id}' BEGIN SELECT RAISE(ABORT, 'stuck member'); END`);
const unstick = (h: H, id: string): void => raw(h).exec(`DROP TRIGGER stuck_${id}`);
const ids = async (h: H): Promise<string[]> => (await h.db.prepare('SELECT id AS x FROM member ORDER BY id').all<{ x: string }>()).results.map((r) => r.x);
/** One run: the members it deleted, or 'threw'. */
const once = (h: H, now = NOW, db: D1Like = h.db, kv = h.kv): Promise<number | 'threw'> => accountCron(db, now, kv).then((d) => d, () => 'threw' as const);

describe('accountCron: the one-member fallback after repeated failed batches (GH-1530)', () => {
  const today = dayOf(NOW);

  it('the failure counter rises when the shared batch fails, lives 7 days outside `tomb:`, and clears when the batch commits', async () => {
    expect(BATCH_FAIL_THRESHOLD).toBe(2);
    const h = accountHarness({ now: NOW });
    await member(h, 'a', CUTOFF - 1);
    stick(h, 'a');
    await expect(accountCron(h.db, NOW, h.kv)).rejects.toThrow(/stuck member/);
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe('1');
    expect(h.kv.ttl(BATCH_FAIL_KEY)).toBe(7 * 86_400);
    expect(BATCH_FAIL_KEY.startsWith('tomb:')).toBe(false);
    expect((await h.kv.list({ prefix: 'tomb:' })).keys.map((k) => k.name)).toEqual(['tomb:hasha']);
    unstick(h, 'a'); // a transient failure: the next run's shared batch commits
    expect(await accountCron(h.db, NOW, h.kv)).toBe(1);
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBeNull();
    expect(await ids(h)).toEqual([]);
  });

  it('a failure that lasts two runs: the fallback deletes the older half of the batch, then the rest, and the next run tries the shared batch again and clears the counter', async () => {
    const h = accountHarness({ now: NOW });
    for (const [i, id] of ['a', 'b', 'c'].entries()) await member(h, id, CUTOFF - 10 + i);
    let failing = 2;
    const db: D1Like = { ...h.db, batch: async (ss: D1Stmt[]) => {
      if (ss.length === 19 && failing-- > 0) throw new Error('transient');
      return h.db.batch(ss);
    } };
    expect([await once(h, NOW, db), await once(h, NOW, db)]).toEqual(['threw', 'threw']);
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe('2');
    expect(await once(h, NOW, db)).toBe(2); // the older half of the suspects as one batch: a and b
    expect(await ids(h)).toEqual(['c']);
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe('2'); // the rest is still suspect: bisected next run
    expect(JSON.parse((await h.kv.get(SUSPECTS_KEY)) ?? 'null')).toEqual(['hashc']);
    expect(await once(h, NOW, db)).toBe(1); // c alone: every suspect has committed, so the failure has passed
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe('1'); // one under the threshold: the next run tries the shared batch
    expect(await h.kv.get(SUSPECTS_KEY)).toBeNull();
    await member(h, 'd', CUTOFF - 1);
    expect(await once(h, NOW, db)).toBe(1); // the shared batch, and it commits
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBeNull();
    expect(await h.kv.get(FAILING_KEY)).toBeNull(); // a transient failure records nobody
    expect(await ids(h)).toEqual([]);
  });

  it('a stuck member younger than the rest: the halves ahead of it are deleted, then it is tried alone and recorded, and every run after it fails visibly', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'g0', CUTOFF - 30);
    await member(h, 'g1', CUTOFF - 20);
    await member(h, 'g2', CUTOFF - 10);
    await member(h, 'bad', CUTOFF - 5);
    stick(h, 'bad');
    const got: (number | 'threw')[] = [];
    for (let i = 0; i < 10; i++) got.push(await once(h));
    // shared, shared (the threshold), then the bisection: g0 and g1 (the older half of four) commit, g2 (the older half of the two
    // left) commits, and bad alone fails and is recorded; every run after leaves it out (and throws, so the stuck deletion is seen).
    expect(got).toEqual(['threw', 'threw', 2, 1, 'threw', 'threw', 'threw', 'threw', 'threw', 'threw']);
    expect(await ids(h)).toEqual(['bad']);
    expect(await h.kv.get('tomb:hashbad')).not.toBeNull(); // its deletion stays on record
    expect(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}')).toEqual({ hashbad: today });
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe('1'); // recording leaves one under the threshold (the PR 2302 re-review, (b))
    await expect(accountCron(h.db, NOW, h.kv)).rejects.toThrow(/1 member deletion\(s\) held back after failing alone \(GH-1530\)/);
  });

  it('a recorded member is left out for 7 days, then retried alone: a second failure holds it again without holding the others, and a commit deletes it and clears the record', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'bad', CUTOFF - 50);
    await member(h, 'g', CUTOFF - 1);
    stick(h, 'bad');
    expect([await once(h), await once(h), await once(h), await once(h)]).toEqual(['threw', 'threw', 'threw', 'threw']);
    expect(await ids(h)).toEqual(['bad']); // run 3 recorded 'bad' alone; run 4's shared batch deleted 'g' and threw for 'bad'
    expect(FAILING_HOLD_DAYS).toBe(7);
    let batches = 0;
    const counting: D1Like = { ...h.db, batch: async (ss: D1Stmt[]) => { if (ss.length === 19) batches++; return h.db.batch(ss); } };
    expect(await once(h, NOW + 6 * DAY, counting)).toBe('threw');
    expect(batches).toBe(0); // still held: no batch tries it
    await member(h, 'n', CUTOFF - 1); // a newcomer, idle by day 7
    expect(await once(h, NOW + 7 * DAY, counting)).toBe('threw'); // retried ALONE, and fails again
    expect(batches).toBe(1);
    expect(await ids(h)).toEqual(['bad', 'n']); // the newcomer waited this one run, and only this one
    expect(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}')).toEqual({ hashbad: today + 7 });
    expect(await once(h, NOW + 7 * DAY, counting)).toBe('threw'); // held again; the newcomer's shared batch goes ahead
    expect(await ids(h)).toEqual(['bad']);
    unstick(h, 'bad');
    expect(await once(h, NOW + 14 * DAY, counting)).toBe(1); // retried alone, and this time it commits
    expect(await ids(h)).toEqual([]);
    expect(await h.kv.get(FAILING_KEY)).toBeNull();
  });

  it('the cursor: a member left out of an alone run is carried, so its page is passed (GH-2275 B1); a recorded member does not pin it either', async () => {
    const h = accountHarness({ now: NOW });
    const kv = memoryKV({ pageSize: 2 }); // 8 tombstones, 2 a page: a run reads two pages, x0..x3
    for (let i = 0; i < 8; i++) {
      await member(h, 'x' + i, today); // signed in today, not idle: found through the tombstone alone
      await kv.put('tomb:hashx' + i, JSON.stringify({ deletedAt: NOW, lastSeenDay: today }));
    }
    await kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD));
    stick(h, 'x0');
    expect(await once(h, NOW, h.db, kv)).toBe('threw'); // the older half, x0 and x1, fails: it holds the stuck member
    expect(JSON.parse((await kv.get(SUSPECTS_KEY)) ?? 'null')).toEqual(['hashx0', 'hashx1']);
    expect(JSON.parse((await kv.get(CARRY_KEY)) ?? '[]')).toEqual(['hashx0', 'hashx1', 'hashx2', 'hashx3']);
    expect(await kv.get(RECONCILE_CURSOR_KEY)).toBe('tomb:hashx3'); // passed: every member queued from those pages is carried
    expect(await once(h, NOW, h.db, kv)).toBe('threw'); // alone: x0 fails and is recorded; the scan queues x4..x7 meanwhile
    expect(await ids(h)).toEqual(['x0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7']);
    expect(JSON.parse((await kv.get(CARRY_KEY)) ?? '[]')).toEqual(['hashx1', 'hashx2', 'hashx3', 'hashx4', 'hashx5', 'hashx6', 'hashx7']); // not x0: recorded
    // x0 left out (so the run throws), and is on no page this run reads; the run is still RED: the record, not this run's queue, says
    // a deletion is stuck (PR 1540 review). x1..x7 go in one shared batch, from the carry.
    expect(await once(h, NOW, h.db, kv)).toBe('threw');
    expect(await ids(h)).toEqual(['x0']);
    expect(await kv.get(CARRY_KEY)).toBeNull();
    expect(await once(h, NOW, h.db, kv)).toBe('threw');
    expect(await ids(h)).toEqual(['x0']);
  });

  it('the cursor: a fallback run that commits carries the members it did not try, so their pages are passed (GH-2275 B1)', async () => {
    const h = accountHarness({ now: NOW });
    const kv = memoryKV({ pageSize: 2 });
    // Two idle members queue ahead of the tombstones, so the older half (3 of 6) ends in the middle of y0's page. Named z, so the
    // tombstones the idle path writes for them list after the y pages.
    await member(h, 'za', CUTOFF - 2);
    await member(h, 'zb', CUTOFF - 1);
    for (let i = 0; i < 8; i++) {
      await member(h, 'y' + i, today);
      await kv.put('tomb:hashy' + i, JSON.stringify({ deletedAt: NOW, lastSeenDay: today }));
    }
    await kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD));
    expect(await once(h, NOW, h.db, kv)).toBe(3); // za, zb and y0
    expect(JSON.parse((await kv.get(CARRY_KEY)) ?? '[]')).toEqual(['hashy1', 'hashy2', 'hashy3']); // not tried: carried
    expect(await kv.get(RECONCILE_CURSOR_KEY)).toBe('tomb:hashy3');
    expect(await once(h, NOW, h.db, kv)).toBe(2); // y1 and y2, of the suspects y1..y3
    expect(await once(h, NOW, h.db, kv)).toBe(1); // y3 alone: the last suspect
    expect(await ids(h)).toEqual(['y4', 'y5', 'y6', 'y7']);
    expect(await once(h, NOW, h.db, kv)).toBe(4); // the shared batch again
    expect(await ids(h)).toEqual([]);
  });
});

describe('accountCron: no stuck member starves the others, nor is starved (GH-2275, the GH-1530 known limit)', () => {
  const today = dayOf(NOW);
  const tomb = JSON.stringify({ deletedAt: NOW, lastSeenDay: today });
  const record = async (h: H): Promise<Record<string, number>> => JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}') as Record<string, number>;

  it('case 1: an idle member arrives every run, older than a stuck tombstone-path member; it is still tried alone, and recorded on the fourth run', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'x', today); // signed in today: queued by its tombstone, its guard day today, younger than any idle member
    await h.kv.put('tomb:hashx', tomb);
    stick(h, 'x');
    const got: (number | 'threw')[] = [];
    let recordedOn = -1;
    for (let r = 0; r < 30 && recordedOn < 0; r++) {
      await member(h, 'i' + String(r).padStart(2, '0'), CUTOFF - 1);
      got.push(await once(h));
      if ((await record(h)).hashx !== undefined) recordedOn = r;
    }
    // shared, shared (the threshold), then the bisection of the batch that opened the episode: i00 (the older half of i00 and x)
    // commits, then x alone fails and is recorded. Oldest first over the whole queue (dev before GH-2275), every alone run went to
    // the newest idle arrival and x was never tried (0.5 deletions a run, for ever).
    expect(got).toEqual(['threw', 'threw', 1, 'threw']);
    expect(recordedOn).toBe(3);
    expect(await h.kv.get(SUSPECTS_KEY)).toBeNull(); // the episode ended with x recorded
    expect(await once(h)).toBe('threw'); // x left out; everyone else in one shared batch, and red for the record
    expect(await ids(h)).toEqual(['x']);
  });

  it('the suspects are the batch that opened the episode, kept while it lasts, and gone when a shared batch commits', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'a', CUTOFF - 2);
    stick(h, 'a');
    expect(await once(h)).toBe('threw');
    expect(JSON.parse((await h.kv.get(SUSPECTS_KEY)) ?? 'null')).toEqual(['hasha']);
    expect(h.kv.ttl(SUSPECTS_KEY)).toBe(7 * 86_400);
    await member(h, 'b', CUTOFF - 1);
    expect(await once(h)).toBe('threw'); // the second failure does not widen them
    expect(JSON.parse((await h.kv.get(SUSPECTS_KEY)) ?? 'null')).toEqual(['hasha']);
    unstick(h, 'a');
    expect(await once(h)).toBe(1); // alone: a, the one suspect
    expect(await once(h)).toBe(1); // the shared batch commits: the episode is over
    expect(await h.kv.get(SUSPECTS_KEY)).toBeNull();
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBeNull();
  });

  it('case 2: seven recorded members, staggered so a retry is due every run: the shared batch still runs every other run, and each is retried', async () => {
    const h = accountHarness({ now: NOW });
    const rec: Record<string, number> = {};
    for (let k = 0; k < 7; k++) {
      await member(h, 'b' + k, today);
      await h.kv.put('tomb:hashb' + k, tomb);
      stick(h, 'b' + k);
      rec['hashb' + k] = today - FAILING_HOLD_DAYS + k; // b0's hold is over today, b1's tomorrow, ...
    }
    await h.kv.put(FAILING_KEY, JSON.stringify(rec));
    const left: number[] = [];
    for (let d = 0; d < 14; d++) {
      await member(h, 'g' + String(d).padStart(2, '0'), CUTOFF + d); // a member idle from day d
      expect(await once(h, NOW + d * DAY), `day ${d}`).toBe('threw'); // red every run: the record holds entries
      left.push((await ids(h)).filter((x) => x.startsWith('g')).length);
    }
    // A retry on the even days, the shared batch on the odd ones: no idle member waits more than one run.
    expect(left).toEqual([1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
    expect(await h.kv.get(RETRIED_KEY)).toBeNull(); // the last run was a shared one
    expect(await record(h)).toEqual({ hashb0: today, hashb1: today + 2, hashb2: today + 4, hashb3: today + 6, hashb4: today + 8, hashb5: today + 10, hashb6: today + 12 });
  });

  it('a retry waits while the bisection is under way (the PR 2302 re-review, (a)); it runs once the stuck member is recorded, and a retry that commits leaves the counter alone', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'x', today);
    await h.kv.put('tomb:hashx', tomb);
    await member(h, 'y', CUTOFF - 1);
    stick(h, 'y');
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashx: today - FAILING_HOLD_DAYS })); // x's retry is due
    await h.kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD));
    expect(await once(h)).toBe('threw'); // not x's retry: y alone (the queue as suspects), fails, recorded
    expect(await record(h)).toEqual({ hashx: today - FAILING_HOLD_DAYS, hashy: today });
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe(String(BATCH_FAIL_THRESHOLD - 1)); // (b)
    expect(await once(h)).toBe('threw'); // under the threshold, and no one else queued: x retried alone, commits; red for y
    expect(await ids(h)).toEqual(['y']);
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe(String(BATCH_FAIL_THRESHOLD - 1)); // a retry neither clears nor lowers it
  });

  /** Workers KV expires a key `expirationTtl` seconds after its put; `memoryKV` keeps it for ever. This one expires keys on `clock`. */
  /** Also a METER, reset by `meter.reset()` before an invocation: every get, put, delete and list it serves (`ops`), the puts to each
   *  key (`putsByKey`), the deletes (`deletes`), and each `tomb:` put whose TTL is not `TOMB_TTL_S` (`shortTombs`). The test's own setup
   *  puts go through it too, so a world is metered only around `accountCron`. */
  function expiringKV(clock: { now: number }, pageSize?: number): ReturnType<typeof memoryKV> & { expiresAt(key: string): number | undefined; meter: { ops: number; deletes: number; lists: number; putsByKey: Map<string, number>; shortTombs: string[]; reset(): void } } {
    const inner = memoryKV(pageSize === undefined ? {} : { pageSize });
    const until = new Map<string, number>();
    const meter = {
      ops: 0, deletes: 0, lists: 0, putsByKey: new Map<string, number>(), shortTombs: [] as string[],
      reset(): void { meter.ops = 0; meter.deletes = 0; meter.lists = 0; meter.putsByKey.clear(); meter.shortTombs = []; },
    };
    const purge = async (): Promise<void> => {
      for (const [k, t] of [...until]) if (clock.now >= t) { until.delete(k); await inner.delete(k); }
    };
    return {
      get: async (k) => { meter.ops++; await purge(); return inner.get(k); },
      put: async (k, v, o) => {
        meter.ops++;
        meter.putsByKey.set(k, (meter.putsByKey.get(k) ?? 0) + 1);
        if (k.startsWith('tomb:') && o?.expirationTtl !== TOMB_TTL_S) meter.shortTombs.push(`${k} ttl ${String(o?.expirationTtl)}`);
        await inner.put(k, v, o);
        if (o?.expirationTtl !== undefined) until.set(k, clock.now + o.expirationTtl * 1000);
        else until.delete(k);
      },
      delete: async (k) => { meter.ops++; meter.deletes++; until.delete(k); await inner.delete(k); },
      list: async (a) => { meter.ops++; meter.lists++; await purge(); return inner.list(a); },
      ttl: (k) => inner.ttl(k),
      expiresAt: (k) => until.get(k),
      meter,
    };
  }

  /** One metered run: the KV operations it made, its puts and deletes, every key it wrote more than once (KV allows one write a second
   *  to a key), and every tombstone it wrote with a TTL other than `TOMB_TTL_S`. */
  async function metered(h: H, now: number, kv: ReturnType<typeof expiringKV>, db: D1Like = h.db): Promise<{ ops: number; puts: number; deletes: number; lists: number; twice: string[]; short: string[] }> {
    kv.meter.reset();
    await once(h, now, db, kv);
    const puts = [...kv.meter.putsByKey.values()].reduce((a, b) => a + b, 0);
    return { ops: kv.meter.ops, puts, deletes: kv.meter.deletes, lists: kv.meter.lists, twice: [...kv.meter.putsByKey].filter(([, n]) => n > 1).map(([k]) => k), short: kv.meter.shortTombs };
  }

  /** A world of 40 tombstone-path members (`DUE_MEMBERS_MAX`, all signed in today, so queued by their tombstones alone, written on day
   *  0 with the route's TTL), `stuck` of them stuck, and `retries` recorded members, still stuck, staggered so a retry is due on every
   *  run. Runs every other day (the main pass) against a KV that expires keys. Returns, per stuck member, the run it was first
   *  recorded on, and every run on which a stuck member not yet deleted had no tombstone. */
  async function stuckWorld(stuck: readonly number[], retries: number, runs: number): Promise<{ recordedOn: Map<number, number>; lost: string[]; twice: string[]; kv: ReturnType<typeof expiringKV>; clock: { now: number } }> {
    expect(DUE_MEMBERS_MAX).toBe(40);
    const h = accountHarness({ now: NOW });
    const clock = { now: NOW };
    const kv = expiringKV(clock);
    const id = (i: number): string => 'm' + String(i).padStart(2, '0');
    for (let i = 0; i < 40; i++) {
      await member(h, id(i), today);
      await kv.put('tomb:hash' + id(i), tomb, { expirationTtl: TOMB_TTL_S }); // as the route writes it
    }
    for (const i of stuck) stick(h, id(i));
    const rec: Record<string, number> = {};
    for (let k = 0; k < retries; k++) {
      await member(h, 'r' + k, today);
      await kv.put('tomb:hashr' + k, tomb, { expirationTtl: TOMB_TTL_S });
      stick(h, 'r' + k);
      rec['hashr' + k] = today - FAILING_HOLD_DAYS + 2 * k;
    }
    if (retries > 0) await kv.put(FAILING_KEY, JSON.stringify(rec));
    const recordedOn = new Map<number, number>();
    const lost: string[] = [];
    const twice: string[] = [];
    for (let r = 0; r < runs && recordedOn.size < stuck.length; r++) {
      clock.now = NOW + 2 * r * DAY;
      twice.push(...(await metered(h, clock.now, kv)).twice.map((k) => `${k} on day ${2 * r}`));
      const after = JSON.parse((await kv.get(FAILING_KEY)) ?? '{}') as Record<string, number>;
      const alive = new Set(await ids(h));
      for (const i of stuck) {
        if (!recordedOn.has(i) && after['hash' + id(i)] !== undefined) recordedOn.set(i, r);
        if (alive.has(id(i)) && (await kv.get('tomb:hash' + id(i))) === null) lost.push(`${id(i)} on day ${2 * r}`);
      }
    }
    return { recordedOn, lost, twice, kv, clock };
  }

  // The Opus review's S2, and its SF1: one stuck member among 40 suspects, at EVERY place in the queue, with a retry due every run.
  // Two shared failures with a retry before each (4 runs), then the bisection, retries held back (the re-review's (a)): 7 runs, not
  // ceil(log2 40) = 6, since the member at 1 of a 3-member half is tried alone only after the member at 0 is (40, 20, 10, 5, 3, 2, 1, 1).
  it('one stuck member, at each of the 40 places, a retry due every run: recorded within FALLBACK_BOUND_RUNS (11 runs, 22 days), the worst at place 1', async () => {
    expect(FALLBACK_BOUND_RUNS).toBe(11);
    const worst: number[] = [];
    for (let at = 0; at < 40; at++) {
      const { recordedOn, lost, twice, kv, clock } = await stuckWorld([at], 4, 40);
      expect(lost, `stuck at ${at}`).toEqual([]);
      expect(twice, `stuck at ${at}`).toEqual([]);
      const r = recordedOn.get(at);
      expect(r, `stuck at ${at}`).toBeDefined();
      worst.push(r ?? 99);
      // Recorded on day 2 x r, its tombstone, written on day 0, is still there, and holds a fresh 90 days.
      const key = 'tomb:hashm' + String(at).padStart(2, '0');
      expect(await kv.get(key)).toBe(tomb);
      expect(kv.expiresAt(key)).toBe(clock.now + TOMB_TTL_S * 1000);
    }
    expect(Math.max(...worst)).toBe(10); // runs 0..10: the bound is tight
    expect(worst.indexOf(10)).toBe(1);
  }, 120_000);

  // The re-review's blocker: several stuck members in ONE batch. Each isolation records one; on 92ab33e1e the counter then fell to 0
  // and retries took every other run, so with three or more the last ones' tombstones expired at day 90 before they were tried alone,
  // and the erasure was never done. No bound in runs holds for every count (40 stuck need 40 runs alone, at the least), so the cron
  // re-puts the tombstone of every deletion still owed, on every run it stays owed: none is missing on any run, and each is recorded.
  for (const [stuck, retries, days] of [[2, 4, 34], [3, 4, 48], [4, 4, 64], [40, 0, 512]] as const) {
    it(`${stuck} stuck members among the 40 suspects${retries > 0 ? ', a retry due every run' : ''}: no tombstone of an owed deletion is ever missing, and every one is recorded, the last on day ${days}`, async () => {
      const at = Array.from({ length: stuck }, (_, j) => Math.floor((j * 40) / stuck));
      const { recordedOn, lost, twice } = await stuckWorld(at, retries, 300);
      expect(lost).toEqual([]);
      expect(twice).toEqual([]); // no key written twice in one run
      expect(recordedOn.size).toBe(stuck);
      expect(2 * Math.max(...recordedOn.values())).toBe(days);
    }, 300_000);
  }

  // A recorded member's tombstone is refreshed whether or not its retry comes: 40 recorded, with a healthy arrival every run, so a retry
  // comes only every other run, and each member's every 80 runs, 160 days. Without the refresh the first recorded lose theirs at day 90.
  it('40 recorded members, a retry only every other run: no recorded tombstone is missing on any run over 200 days', async () => {
    const h = accountHarness({ now: NOW });
    const clock = { now: NOW };
    const kv = expiringKV(clock);
    const rec: Record<string, number> = {};
    for (let k = 0; k < DUE_MEMBERS_MAX; k++) {
      const x = 'r' + String(k).padStart(2, '0');
      await member(h, x, today);
      await kv.put('tomb:hash' + x, tomb, { expirationTtl: TOMB_TTL_S });
      stick(h, x);
      rec['hash' + x] = today - FAILING_HOLD_DAYS;
    }
    await kv.put(FAILING_KEY, JSON.stringify(rec));
    const lost: string[] = [];
    for (let r = 0; r < 100; r++) {
      clock.now = NOW + 2 * r * DAY;
      await member(h, 'ok' + r, dayOf(clock.now) - MEMBER_IDLE_DAYS - 1); // idle, deleted this run: the shared batch is never empty
      await once(h, clock.now, h.db, kv);
      for (const x of Object.keys(rec)) if ((await kv.get('tomb:' + x)) === null) lost.push(`${x} on day ${2 * r}`);
    }
    expect(lost).toEqual([]);
    expect((await ids(h)).filter((x) => x.startsWith('ok'))).toEqual([]);
  }, 120_000);

  /** A long listing: `n` members `a00`.. (all owed by their tombstones, the ones at `stuck` stuck), `dead` tombstones with no member
   *  (`d000`..: kept for `gone`, and rewritten every 40 days as new deletions keep coming), and one healthy owed member `zX` after all
   *  of them in key order. Runs every other day against a KV that expires keys. `zXAt`: the run on which `zX` arrives (its delete request
   *  is made that day), 0 by default. */
  async function longListing(n: number, stuck: readonly number[], dead: number, runs: number, zXAt = 0): Promise<{ lost: string[]; twice: string[]; short: string[]; zXGoneOn: number | undefined; maxOps: number }> {
    const h = accountHarness({ now: NOW });
    const clock = { now: NOW };
    const kv = expiringKV(clock);
    const id = (i: number): string => 'a' + String(i).padStart(2, '0');
    const owed = [...Array.from({ length: n }, (_, i) => id(i)), 'zX'];
    const request = async (x: string): Promise<void> => {
      await member(h, x, dayOf(clock.now));
      await kv.put('tomb:hash' + x, JSON.stringify({ deletedAt: clock.now, lastSeenDay: dayOf(clock.now) }), { expirationTtl: TOMB_TTL_S });
    };
    for (const x of owed) if (x !== 'zX' || zXAt === 0) await request(x);
    for (const i of stuck) stick(h, id(i));
    const writeDead = async (): Promise<void> => {
      for (let i = 0; i < dead; i++) await kv.put('tomb:hashd' + String(i).padStart(3, '0'), tomb, { expirationTtl: TOMB_TTL_S });
    };
    await writeDead();
    const lost: string[] = [];
    const twice: string[] = [];
    const short: string[] = [];
    let zXGoneOn: number | undefined;
    let maxOps = 0;
    for (let r = 0; r < runs; r++) {
      clock.now = NOW + 2 * r * DAY;
      if (r > 0 && r % 20 === 0) await writeDead();
      if (r > 0 && r === zXAt) await request('zX');
      const m = await metered(h, clock.now, kv);
      twice.push(...m.twice);
      short.push(...m.short);
      maxOps = Math.max(maxOps, m.ops);
      const alive = new Set(await ids(h));
      if (zXGoneOn === undefined && r >= zXAt && !alive.has('zX')) zXGoneOn = 2 * r;
      for (const x of owed) if (alive.has(x) && (await kv.get('tomb:hash' + x)) === null && !lost.some((l) => l.startsWith(x + ' '))) lost.push(`${x} on day ${2 * r}`);
    }
    return { lost, twice, short, zXGoneOn, maxOps };
  }

  // The re-review's B1. The scan's cursor waited on a page while any member queued from it was unsettled, and suspects and the members
  // waiting on an episode are unsettled for as long as it lasts: 8 stuck among 40 on page 1 held the cursor there for 110 days, so a
  // healthy owed member behind 300 dead tombstones was never queued, and its tombstone expired on day 90. Now those members are carried
  // (`reconcile:carry`) and their pages passed, and a scan with no room left re-puts the tombstones it cannot queue and reads on.
  it('B1: 8 stuck members on page 1 no longer hold the cursor: a healthy owed member behind 300 dead tombstones is deleted, and no owed tombstone is lost', async () => {
    const { lost, twice, zXGoneOn } = await longListing(40, [0, 5, 10, 15, 20, 25, 30, 35], 300, 80);
    expect(lost).toEqual([]);
    expect(twice).toEqual([]);
    expect(zXGoneOn).toBe(114); // queued once room comes, then waits out the episodes as the batch's other members do
  }, 120_000);

  // (a) of the re-review: an owed tombstone beyond the reach of a queue that stays FULL for longer than a tombstone lives. 40 stuck
  // members on page 1 fill the queue (the carry) for most of a year; the scan has no room, so it keeps the tombstones it reaches alive
  // and passes them, and the member is deleted once room comes.
  it('(a): 40 stuck members fill the queue for 512 days; a healthy owed member behind them keeps its tombstone all that time, and is deleted on day 526', async () => {
    const { lost, twice, zXGoneOn } = await longListing(40, Array.from({ length: 40 }, (_, i) => i), 300, 300);
    expect(lost).toEqual([]);
    expect(twice).toEqual([]);
    expect(zXGoneOn).toBe(526); // after the last of the 40 is recorded (day 512): late, never dropped
  }, 300_000);

  // The PR 2302 re-review, B1a: the scan's no-room refresh counted toward the run's cap of 40, so with more than 40 owed members on one
  // page behind a full queue the same first 40 were refreshed every run and the scan stopped there: every member past them expired on
  // day 90 (on abf940d36: e040 and on, and zX, behind 8 stuck among the first 40). Now a refresh is not counted, and nothing is lost.
  // GH-2310: with 85 owed members ahead of it on ONE listing page (1,000 keys), zX is queued only once those ahead leave room, two runs
  // later than when a page of 90 put it on a later run's page of its own: queued in listing order, late, never dropped.
  for (const [extra, zXDay] of [[32, 128], [45, 132]] as const) {
    it(`B1a: 8 stuck among 40 on page 1 and ${extra} more owed members behind them on the same page: none is lost, zX is deleted on day ${zXDay}`, async () => {
      const { lost, twice, short, zXGoneOn } = await longListing(40 + extra, [0, 5, 10, 15, 20, 25, 30, 35], 300, 100);
      expect(lost).toEqual([]);
      expect(twice).toEqual([]);
      expect(short).toEqual([]);
      expect(zXGoneOn).toBe(zXDay);
    }, 120_000);
  }

  // The PR 2302 re-review, B1b: once the 8 stuck members are recorded and past their 7-day hold, only HELD ones settled their page, so
  // page 1 was pinned for as long as they stayed stuck and a healthy member arriving later, further down the listing, was never reached:
  // on abf940d36 zX arriving on day 120, 160 or 200 expired 90 days later. Every recorded member now settles its page.
  for (const zXAt of [60, 80, 100]) {
    it(`B1b: zX arrives on day ${2 * zXAt}, after the 8 stuck members are recorded: it is deleted the day it arrives, and nothing is lost`, async () => {
      const { lost, twice, short, zXGoneOn } = await longListing(40, [0, 5, 10, 15, 20, 25, 30, 35], 300, zXAt + 50, zXAt);
      expect(lost).toEqual([]);
      expect(twice).toEqual([]);
      expect(short).toEqual([]);
      expect(zXGoneOn).toBe(2 * zXAt);
    }, 120_000);
  }

  // B1b on the idle path: an idle member whose delete did not commit pinned the page its tombstone sits on (the idle path writes it, so
  // it is on the listing). The idle select finds it again every run and rewrites its tombstone, so it now settles its page.
  it('B1b, the idle path: 8 stuck idle members and 30 healthy ones no longer pin page 1; zX behind 300 dead tombstones is deleted, and nothing is lost', async () => {
    const h = accountHarness({ now: NOW });
    const clock = { now: NOW };
    const kv = expiringKV(clock);
    const idle = today - MEMBER_IDLE_DAYS - 10;
    const idleIds: string[] = [];
    for (let i = 0; i < 38; i++) {
      const x = 'a' + String(i).padStart(2, '0');
      await member(h, x, i < 8 ? idle : idle + 1);
      if (i < 8) stick(h, x);
      idleIds.push(x);
    }
    const writeDead = async (): Promise<void> => {
      for (let i = 0; i < 300; i++) await kv.put('tomb:hashd' + String(i).padStart(3, '0'), tomb, { expirationTtl: TOMB_TTL_S });
    };
    await writeDead();
    await member(h, 'zX', today);
    await kv.put('tomb:hashzX', tomb, { expirationTtl: TOMB_TTL_S });
    const lost: string[] = [];
    const twice: string[] = [];
    const short: string[] = [];
    const written = new Set(['zX']);
    let zXGoneOn: number | undefined;
    for (let r = 0; r < 100; r++) {
      clock.now = NOW + 2 * r * DAY;
      if (r > 0 && r % 20 === 0) await writeDead();
      const m = await metered(h, clock.now, kv);
      twice.push(...m.twice);
      short.push(...m.short);
      const alive = new Set(await ids(h));
      if (zXGoneOn === undefined && !alive.has('zX')) zXGoneOn = 2 * r;
      // An idle member is owed by its tombstone from the run the idle path first writes it (before that, the idle select owes it); zX
      // from day 0.
      for (const x of [...idleIds, 'zX']) {
        if (!alive.has(x) || lost.some((l) => l.startsWith(x + ' '))) continue;
        const there = (await kv.get('tomb:hash' + x)) !== null;
        if (there) written.add(x);
        else if (written.has(x)) lost.push(`${x} on day ${2 * r}`);
      }
    }
    expect(lost).toEqual([]);
    expect(twice).toEqual([]);
    expect(short).toEqual([]);
    expect(zXGoneOn).toBe(106);
    expect((await ids(h)).filter((x) => x.startsWith('a') && Number(x.slice(1)) >= 8)).toEqual([]); // every healthy idle member deleted
  }, 120_000);

  // A carry that overflows the queue in a SHARED batch, under the threshold: the idle path's arrivals take the room, so carried members
  // past it wait in the carry, with their tombstones refreshed, while the batch of 40 commits; they are deleted once room comes.
  it('a carry overflow in a shared batch: the batch stays at 40 and commits, the 10 past it stay carried with fresh tombstones, and are deleted later', async () => {
    const h = accountHarness({ now: NOW });
    const clock = { now: NOW };
    const kv = expiringKV(clock);
    const c = (i: number): string => 'c' + String(i).padStart(2, '0');
    for (let i = 0; i < 30; i++) {
      await member(h, c(i), today);
      await kv.put('tomb:hash' + c(i), tomb, { expirationTtl: TOMB_TTL_S });
    }
    stick(h, c(29));
    expect(await once(h, NOW, h.db, kv)).toBe('threw'); // the shared batch of 30 fails: all carried
    expect(await kv.get(BATCH_FAIL_KEY)).toBe('1');
    expect(JSON.parse((await kv.get(CARRY_KEY)) ?? '[]')).toHaveLength(30);
    clock.now = NOW + 2 * DAY;
    for (let i = 0; i < SWEEP_MEMBERS_PER_RUN; i++) await member(h, 'i' + String(i).padStart(2, '0'), dayOf(clock.now) - MEMBER_IDLE_DAYS - 5);
    // 20 idle and the first 20 carried: a shared batch (counter 1 < 2) of 40, which commits; c20..c29 had no room.
    expect(await once(h, clock.now, h.db, kv)).toBe(40);
    expect(await kv.get(BATCH_FAIL_KEY)).toBeNull(); // the episode is over
    const overflow = Array.from({ length: 10 }, (_, j) => 'hash' + c(20 + j));
    expect(JSON.parse((await kv.get(CARRY_KEY)) ?? '[]')).toEqual(overflow);
    for (const x of overflow) expect(kv.expiresAt('tomb:' + x), x).toBe(clock.now + TOMB_TTL_S * 1000); // refreshed this run
    expect(await ids(h)).toEqual(Array.from({ length: 10 }, (_, j) => c(20 + j)));
    const lost: string[] = [];
    for (let r = 2; r < 40; r++) {
      clock.now = NOW + 2 * r * DAY;
      expect((await metered(h, clock.now, kv)).twice).toEqual([]);
      for (const x of await ids(h)) if ((await kv.get('tomb:hash' + x)) === null) lost.push(`${x} on day ${2 * r}`);
    }
    expect(lost).toEqual([]);
    expect(await ids(h)).toEqual([c(29)]); // everyone else deleted; c29 recorded
  }, 120_000);

  // More than 40 to carry: a run whose carried members all fail their read (kept, judged next run) and whose scan queued 40 new ones
  // into a batch that failed. The carry holds 40, and the cut takes the scan's new ones, whose page is then not passed: the carried
  // members' pages were passed long ago, so only the carry can bring them back (the mutation review of PR 2302).
  it('past 40 to carry, the cut takes the scan\'s new members, whose page is read again, never the carry\'s own', async () => {
    const h = accountHarness({ now: NOW });
    const base = memoryKV();
    let failGet = true;
    const kv: KVLike = { ...base, get: async (k) => { if (failGet && k.startsWith('tomb:hashz')) throw new Error('kv read failed'); return base.get(k); } };
    const name = (p: string, i: number): string => p + String(i).padStart(2, '0');
    for (let i = 0; i < 40; i++) {
      for (const p of ['s', 'z']) {
        await member(h, name(p, i), today);
        await base.put('tomb:hash' + name(p, i), tomb);
      }
    }
    stick(h, 's00');
    const carry = Array.from({ length: 40 }, (_, i) => 'hash' + name('z', i));
    await base.put(CARRY_KEY, JSON.stringify(carry));
    expect(await accountCron(h.db, NOW, kv).catch(() => 'threw')).toBe('threw'); // the carry's reads fail; the scan queues s00..s39, whose batch fails
    expect(JSON.parse((await base.get(CARRY_KEY)) ?? '[]')).toEqual(carry);
    expect(await base.get(RECONCILE_CURSOR_KEY)).toBeNull(); // the s page is not passed: its members were not carried
    failGet = false;
    for (let r = 0; r < 30; r++) await accountCron(h.db, NOW + 2 * r * DAY, kv).catch(() => 'threw');
    expect(await ids(h)).toEqual(['s00']); // every z and every other s deleted; s00 recorded
  });

  // A carried member that turns idle (its last sign-in crosses the idle cutoff) is queued once, by the idle path, and not carried on:
  // the idle select finds it again.
  it('a carried member that is also idle this run is queued once, as an idle member, and leaves the carry', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'x', CUTOFF - 1);
    await h.kv.put('tomb:hashx', JSON.stringify({ deletedAt: NOW - 3 * DAY, lastSeenDay: CUTOFF - 1 }));
    await h.kv.put(CARRY_KEY, JSON.stringify(['hashx']));
    stick(h, 'x');
    expect(await once(h)).toBe('threw'); // a shared batch of one, x, fails
    expect(await h.kv.get(CARRY_KEY)).toBeNull();
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe('1');
  });

  // The carry's two error branches, with the scan's cursor at the end of the listing so only the carry judges these two members.
  it('a carried member whose tombstone does not parse fails the run and leaves the carry; one whose read fails stays carried, judged next run', async () => {
    const h = accountHarness({ now: NOW });
    const base = memoryKV();
    let failGet = true;
    const kv: KVLike = { ...base, get: async (k) => { if (failGet && k === 'tomb:hashb') throw new Error('kv read failed'); return base.get(k); } };
    for (const x of ['a', 'b']) await member(h, x, today);
    await base.put('tomb:hasha', 'not json');
    await base.put('tomb:hashb', tomb);
    await base.put(CARRY_KEY, JSON.stringify(['hasha', 'hashb']));
    await base.put(RECONCILE_CURSOR_KEY, 'tomb:hashb'); // the listing resumes after both: the scan reads nothing
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(accountCron(h.db, NOW, kv)).rejects.toThrow(/does not parse to a day/); // the first failure: a's, unreadable
    expect(warn).toHaveBeenCalledWith('account cron: skipped tombstones that do not parse to a day', { count: 1 });
    warn.mockRestore();
    expect(JSON.parse((await base.get(CARRY_KEY)) ?? '[]')).toEqual(['hashb']); // b kept on the KV error; a not carried on
    expect(await base.get('tomb:hasha')).toBe('not json'); // left alone
    expect(await ids(h)).toEqual(['a', 'b']);
    failGet = false;
    await base.put(RECONCILE_CURSOR_KEY, 'tomb:hashb');
    expect(await accountCron(h.db, NOW, kv)).toBe(1); // b, from the carry
    expect(await ids(h)).toEqual(['a']);
    expect(await base.get(CARRY_KEY)).toBeNull();
  });

  /** The invariant every review round of PR 2302 has tested one world at a time: NO OWED TOMBSTONE EXPIRES WHILE ITS MEMBER ROW REMAINS.
   *  A listing of 270 keys (`b000`..`b269`), one page since GH-2310 and three when `pageSize` is 90 (KV may return fewer keys than asked): a healthy owed member every fourth place, `k` stuck owed members at the other places
   *  (`place`: the first ones, spread evenly, or the last ones), dead tombstones (no member, rewritten every 40 days) at the rest, and, if
   *  `idle`, 8 stuck and 12 healthy idle members; two healthy owed members (`aX` first in key order, `zX` last) arrive on run `arrive`.
   *  Nobody signs in, so a member is owed from the first time its tombstone is seen, and must have a live one, by the KV's own expiry
   *  clock, at every run's time (before the cron, when the expiries have happened) and after the cron, for as long as its row exists. */
  async function invariantWorld(k: number, place: 'first' | 'spread' | 'last', arrive: number, idle: boolean, runs: number, pageSize?: number): Promise<{ broken: string[]; twice: string[]; short: string[]; ops: number; puts: number; deletes: number }> {
    const h = accountHarness({ now: NOW });
    const clock = { now: NOW };
    const kv = expiringKV(clock, pageSize);
    const name = (i: number): string => 'b' + String(i).padStart(3, '0');
    const others = Array.from({ length: 270 }, (_, i) => i).filter((i) => i % 4 !== 0);
    const stuckAt = new Set(place === 'first' ? others.slice(0, k) : place === 'last' ? others.slice(others.length - k) : Array.from({ length: k }, (_, j) => others[Math.floor((j * others.length) / k)] ?? -1));
    expect(stuckAt.size).toBe(k);
    const request = async (x: string): Promise<void> => {
      await member(h, x, dayOf(clock.now));
      await kv.put('tomb:hash' + x, JSON.stringify({ deletedAt: clock.now, lastSeenDay: dayOf(clock.now) }), { expirationTtl: TOMB_TTL_S });
    };
    const writeDead = async (): Promise<void> => {
      for (let i = 0; i < 270; i++) if (i % 4 !== 0 && !stuckAt.has(i)) await kv.put('tomb:hash' + name(i), tomb, { expirationTtl: TOMB_TTL_S });
    };
    for (let i = 0; i < 270; i++) {
      if (i % 4 !== 0 && !stuckAt.has(i)) continue;
      await request(name(i));
      if (stuckAt.has(i)) stick(h, name(i));
    }
    await writeDead();
    if (idle) {
      for (let i = 0; i < 20; i++) {
        await member(h, 'i' + String(i).padStart(2, '0'), today - MEMBER_IDLE_DAYS - 10 + (i < 8 ? 0 : 1));
        if (i < 8) stick(h, 'i' + String(i).padStart(2, '0'));
      }
    }
    const owed = new Set<string>();
    const broken: string[] = [];
    const twice: string[] = [];
    const short: string[] = [];
    let ops = 0;
    let puts = 0;
    let deletes = 0;
    const check = async (when: string, r: number): Promise<void> => {
      for (const x of await ids(h)) {
        const at = kv.expiresAt('tomb:hash' + x);
        const live = at !== undefined && at > clock.now;
        if (live) owed.add(x);
        else if (owed.has(x) && !broken.some((b) => b.startsWith(x + ' '))) broken.push(`${x} ${when} run ${r} (day ${2 * r})`);
      }
    };
    for (let r = 0; r < runs; r++) {
      clock.now = NOW + 2 * r * DAY;
      if (r > 0 && r % 20 === 0) await writeDead();
      if (r === arrive) for (const x of ['aX', 'zX']) await request(x);
      await check('before', r);
      const m = await metered(h, clock.now, kv);
      twice.push(...m.twice.map((x) => `${x} run ${r}`));
      short.push(...m.short);
      ops = Math.max(ops, m.ops);
      puts = Math.max(puts, m.puts);
      deletes = Math.max(deletes, m.deletes);
      await check('after', r);
    }
    return { broken, twice, short, ops, puts, deletes };
  }

  // The property: over stuck count (none, one, a few, a full queue, more than a queue), where on the listing they sit, when a healthy
  // member arrives (day 0, 80, 150) and whether stuck idle members compete, no owed tombstone expires while its member row remains, no
  // key is written twice in a run, and every tombstone is written with the full `TOMB_TTL_S`. 252 worlds of 150 runs (300 days).
  // GH-2310: each world runs twice, the listing in one page of 1,000 keys and in three of 90 (a KV that returns 90 keys a list, as PR
  // 2302 ran it), so the mark and the cursor across pages are both in the grid. One test a page size: the two together took 628 s on
  // CI, over the 600 s timeout; each alone is the size the grid was before this PR. THE WRAP LIMIT: every world here lists 270 keys,
  // which the scan wraps in a few runs, so the grid cannot see the limit the premise rests on, a listing the scan wraps inside 90 days (90,000
  // tombstones, two pages of 1,000 a run, every other day). The wrap-limit test below pins it from both sides.
  it.each([
    ['listed in one page of 1,000 keys', undefined],
    ['listed in three pages of 90 keys', 90],
  ] as const)('the invariant, over a grid of worlds %s: no owed tombstone ever expires while its member row remains', async (_, pageSize) => {
    const broken: string[] = [];
    const twice: string[] = [];
    const short: string[] = [];
    let ops = 0;
    let puts = 0;
    let deletes = 0;
    for (const k of [0, 1, 2, 8, 40, 41, 60]) {
      for (const place of ['first', 'spread', 'last'] as const) {
        for (const arrive of [0, 40, 75]) {
          for (const idle of [false, true]) {
            const w = await invariantWorld(k, place, arrive, idle, 150, pageSize);
            const tag = `k=${k} ${place} arrive=${arrive} idle=${idle} page=${String(pageSize ?? LIST_PAGE)}: `;
            broken.push(...w.broken.map((b) => tag + b));
            twice.push(...w.twice.map((b) => tag + b));
            short.push(...w.short.map((b) => tag + b));
            ops = Math.max(ops, w.ops);
            puts = Math.max(puts, w.puts);
            deletes = Math.max(deletes, w.deletes);
          }
        }
      }
    }
    expect(broken).toEqual([]);
    expect(twice).toEqual([]);
    expect(short).toEqual([]);
    console.log(`invariant grid: worst run ${ops} KV operations, ${puts} puts, ${deletes} deletes`);
  }, 600_000);

  // The wrap limit (the fifth review of PR 2302; GH-2310). A tombstone the scan has not reached yet, and that no record, carry or idle
  // find refreshes, lives only if the listing wraps inside its 90 days. The scan reads at most `RECONCILE_PAGES` x `LIST_PAGE` keys a
  // run, every other day: 45 runs before day 90 reach 90,000. One healthy owed member, last on the listing behind dead tombstones (no
  // member row, rewritten every 40 days so they stay listed): at 90,000 keys it is deleted on day 88, and at 90,001 its tombstone expires
  // on day 90 while its row is still there. At 90 keys a page (PR 2302's head) the same member was lost on day 90 from 8,101 keys on.
  for (const [len, gone, lost] of [[90_000, 88, undefined], [90_001, undefined, 90]] as const) {
    it(`the wrap limit: a healthy owed member last on a listing of ${len} tombstones is ${gone === undefined ? `lost on day ${String(lost)}` : `deleted on day ${gone}`}`, async () => {
      expect(RECONCILE_PAGES * LIST_PAGE * 45).toBe(90_000);
      const h = accountHarness({ now: NOW });
      const clock = { now: NOW };
      const kv = expiringKV(clock);
      const writeDead = async (): Promise<void> => {
        for (let i = 0; i < len - 1; i++) await kv.put('tomb:hashd' + String(i).padStart(6, '0'), tomb, { expirationTtl: TOMB_TTL_S });
      };
      await writeDead();
      await member(h, 'zX', today);
      await kv.put('tomb:hashzX', tomb, { expirationTtl: TOMB_TTL_S });
      let goneOn: number | undefined;
      let lostOn: number | undefined;
      for (let r = 0; r < 50 && goneOn === undefined && lostOn === undefined; r++) {
        clock.now = NOW + 2 * r * DAY;
        if (r === 20 || r === 40) await writeDead();
        const at = kv.expiresAt('tomb:hashzX');
        if (at === undefined || at <= clock.now) lostOn = 2 * r;
        await once(h, clock.now, h.db, kv);
        if (!(await ids(h)).includes('zX')) goneOn = 2 * r;
      }
      expect(goneOn).toBe(gone);
      expect(lostOn).toBe(lost);
    }, 300_000);
  }

  // GH-2310, the mark. A page is 1,000 keys, and a run acts on at most `SCAN_LIVE_MAX` live tombstones (and `RECONCILE_PER_RUN` queued
  // or pruned). A page the scan stops on is marked where it stopped, so the cursor passes what was acted on. Without the mark the cursor
  // stayed on the page's start: every run acted on the same first members, and a live tombstone past them was never refreshed.
  it('GH-2310: a page with more live owed tombstones than a run acts on is marked, so none on it is lost behind a queue held full for 120 days', async () => {
    expect(SCAN_LIVE_MAX).toBe(180);
    // 40 stuck members fill the queue (`(a)` above: for 512 days), and 400 healthy owed members share their page: the scan can only
    // refresh them, 180 a run, so it must move along the page to keep every one alive past day 90.
    const { lost, twice, short, maxOps } = await longListing(400, Array.from({ length: 40 }, (_, i) => i), 300, 60);
    expect(lost).toEqual([]);
    expect(twice).toEqual([]);
    expect(short).toEqual([]);
    expect(maxOps).toBeLessThan(1000);
  }, 300_000);

  it('GH-2310: a page the scan stops on is marked at the last key it judged, and the next run starts just after it', async () => {
    const h = accountHarness({ now: NOW });
    // 50 healthy owed members, alone on the listing: a run queues 40 (`RECONCILE_PER_RUN`, the queue's room) and stops on the 41st.
    const x = (i: number): string => 'm' + String(i).padStart(2, '0');
    for (let i = 0; i < 50; i++) {
      await member(h, x(i), today);
      await h.kv.put('tomb:hash' + x(i), tomb);
    }
    expect(await once(h)).toBe(40);
    expect(await h.kv.get(RECONCILE_CURSOR_KEY)).toBe(JSON.stringify({ from: null, after: 'tomb:hashm39' })); // page 1, judged to m39
    expect(await once(h)).toBe(10); // the next run starts at m40
    expect(await ids(h)).toEqual([]);
  });

  it('GH-2310: the mark is a place on the LISTING: a select that hands the rows back reversed still passes no key it did not judge', async () => {
    const h = accountHarness({ now: NOW });
    const x = (i: number): string => 'm' + String(i).padStart(2, '0');
    for (let i = 0; i < 50; i++) {
      await member(h, x(i), today);
      await h.kv.put('tomb:hashm' + String(i).padStart(2, '0'), tomb);
    }
    // SQL promises no order beyond the ORDER BY it is given, and a different engine's could differ: hand the page's rows back reversed.
    const reversed: D1Like = { ...h.db, prepare: (sql: string) => {
      const st = h.db.prepare(sql);
      if (!sql.includes('json_each')) return st;
      const wrap = (s: D1Stmt): D1Stmt => ({ ...s, bind: (...v: unknown[]) => wrap(s.bind(...v)), all: async <T>() => { const r = await s.all<T>(); return { ...r, results: [...r.results].reverse() }; } });
      return wrap(st);
    } };
    expect(await once(h, NOW, reversed)).toBe(40);
    expect(await once(h, NOW + 2 * DAY, reversed)).toBe(10);
    expect(await ids(h)).toEqual([]); // judged in the select's order and marked by it, m00 to m08 would be passed unjudged
  });

  // The security review of this PR, probe 1: the page was first cut by listing it again for the keys before the stop, and that listing
  // had to return exactly the page's first keys. A key the scan had just pruned (a restored member who signed in) made it come back
  // short, so the page was never passed: behind a full queue every run refreshed the same first 180 and 217 owed tombstones past them
  // expired from day 90. The mark has no second listing.
  it('GH-2310: a cancelled deletion pruned before the stop every run does not pin the page: none of 400 owed members behind a full queue is lost', async () => {
    const h = accountHarness({ now: NOW });
    const clock = { now: NOW };
    const kv = expiringKV(clock);
    const owed: string[] = [];
    const request = async (x: string): Promise<void> => {
      await member(h, x, dayOf(clock.now));
      await kv.put('tomb:hash' + x, JSON.stringify({ deletedAt: clock.now, lastSeenDay: dayOf(clock.now) }), { expirationTtl: TOMB_TTL_S });
      owed.push(x);
    };
    for (let i = 0; i < 40; i++) await request('a' + String(i).padStart(2, '0'));
    for (let i = 0; i < 40; i++) stick(h, 'a' + String(i).padStart(2, '0'));
    for (let i = 0; i < 400; i++) await request('b' + String(i).padStart(3, '0'));
    const lost: string[] = [];
    for (let r = 0; r < 60; r++) {
      clock.now = NOW + 2 * r * DAY;
      const c = '0c' + String(r).padStart(3, '0'); // signed in after its tombstone; first on the listing, so a scan from the top prunes it first
      await member(h, c, dayOf(clock.now));
      await kv.put('tomb:hash' + c, JSON.stringify({ deletedAt: clock.now, lastSeenDay: dayOf(clock.now) - 1 }), { expirationTtl: TOMB_TTL_S });
      await metered(h, clock.now, kv);
      const alive = new Set(await ids(h));
      for (const x of owed) if (alive.has(x) && (await kv.get('tomb:hash' + x)) === null && !lost.some((l) => l.startsWith(x + ' '))) lost.push(`${x} on day ${2 * r}`);
    }
    expect(lost).toEqual([]);
  }, 300_000);

  // The security review's should-fix: the scan passes over a recorded member confirmed owed, so one the record's cap of 40 pushes off
  // when a 41st member is recorded alone was refreshed and carried by nothing (before this PR the scan had queued it, and the carry took
  // it from the queue). It is now refreshed with the owed record and carried. The one the cap drops is the record's own retry unless two
  // tie as recorded longest ago, so the world ties them.
  it('GH-2310: a recorded member confirmed owed that the cap pushes off the record is refreshed and carried', async () => {
    const h = accountHarness({ now: NOW });
    const clock = { now: NOW - 10 * DAY };
    const kv = expiringKV(clock);
    const rec: Record<string, number> = {};
    for (let k = 0; k < DUE_MEMBERS_MAX; k++) {
      const x = 'r' + String(k).padStart(2, '0');
      await member(h, x, today - 20);
      await kv.put('tomb:hash' + x, tomb, { expirationTtl: TOMB_TTL_S }); // written ten days before the run
      stick(h, x);
      // Past its hold. r38 and r39 tie as recorded longest ago: the retry is the first of a tie (r38, queued, so refreshed and carried
      // from the queue), and the cap drops the last (r39), which nothing else then holds.
      rec['hash' + x] = today - FAILING_HOLD_DAYS - 1 - Math.min(k, 38);
    }
    await kv.put(FAILING_KEY, JSON.stringify(rec));
    // y: a suspect alone in a bisection, stuck, so this run records it and the record holds 41 before the cap.
    await member(h, 'y', today);
    await kv.put('tomb:hashy', tomb, { expirationTtl: TOMB_TTL_S });
    stick(h, 'y');
    await kv.put(CARRY_KEY, JSON.stringify(['hashy']));
    await kv.put(SUSPECTS_KEY, JSON.stringify(['hashy']));
    await kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD));
    clock.now = NOW;
    expect(await once(h, NOW, h.db, kv)).toBe('threw');
    const after = JSON.parse((await kv.get(FAILING_KEY)) ?? '{}') as Record<string, number>;
    expect(after.hashy).toBe(today);
    expect(after.hashr39).toBeUndefined(); // pushed off by the cap
    expect(Object.keys(after)).toHaveLength(DUE_MEMBERS_MAX);
    expect(kv.expiresAt('tomb:hashr39')).toBe(NOW + TOMB_TTL_S * 1000); // refreshed this run
    expect(JSON.parse((await kv.get(CARRY_KEY)) ?? '[]')).toContain('hashr39');
  });

  // The fifth review's nit: a scan refresh whose put fails must not pass its page. The carry fills the queue (40 healthy carried members),
  // so the scan has no room for b0, first on page 1 of three, and its refresh put throws. The page keeps the cursor, so the next run
  // (KV healthy again) reads page 1 and deletes b0. Passed, the next run would read page 3 and b0 would wait for the wrap, unrefreshed.
  it('a scan refresh whose put fails keeps its page: the next run reads it again', async () => {
    const h = accountHarness({ now: NOW });
    const base = h.kv;
    const carried: string[] = [];
    for (let i = 0; i < 40; i++) {
      const x = 'c' + String(i).padStart(2, '0');
      await member(h, x, today);
      await base.put('tomb:hash' + x, tomb);
      carried.push('hash' + x);
    }
    await member(h, 'b0', today);
    await base.put('tomb:hashb0', tomb);
    for (let i = 0; i < 200; i++) await base.put('tomb:hashd' + String(i).padStart(3, '0'), tomb);
    await base.put(CARRY_KEY, JSON.stringify(carried));
    let failed = 0;
    const flaky: KVLike = { ...base, put: async (k, v, o) => { if (k === 'tomb:hashb0') { failed++; throw new Error('kv down'); } return base.put(k, v, o); } };
    expect(await accountCron(h.db, NOW, flaky).then(() => 'ok', () => 'threw')).toBe('threw');
    expect(failed).toBe(1);
    expect(await ids(h)).toEqual(['b0']); // the 40 carried members are deleted; b0 was not refreshed
    expect(await accountCron(h.db, NOW + 2 * DAY, base)).toBe(1);
    expect(await ids(h)).toEqual([]);
  });

  it('a carried member is judged as the scan judges a tombstone: one that signed in has its tombstone pruned, one deleted elsewhere leaves the carry', async () => {
    const h = accountHarness({ now: NOW });
    for (const x of ['a', 'b', 'c', 'e', 'f']) {
      await member(h, x, today);
      await h.kv.put('tomb:hash' + x, tomb);
    }
    for (const x of ['a', 'b']) stick(h, x);
    expect(await once(h)).toBe('threw'); // all five in one failed shared batch: carried
    expect(JSON.parse((await h.kv.get(CARRY_KEY)) ?? '[]')).toEqual(['hasha', 'hashb', 'hashc', 'hashe', 'hashf']);
    await h.db.prepare('UPDATE member SET last_seen_day = ?1 WHERE id = ?2').bind(today + 1, 'e').run(); // e signs in, the route missed its tombstone
    await deleteMember(h.db, 'f', { lastSeenAtMost: today }); // f is deleted elsewhere
    await h.kv.put(RECONCILE_CURSOR_KEY, 'tomb:~'); // after every key: the scan will not meet them, only the carry can
    expect(await once(h)).toBe('threw');
    expect(await h.kv.get('tomb:hashe')).toBeNull(); // pruned: a cancelled deletion
    expect(await h.kv.get('tomb:hashf')).not.toBeNull(); // kept for `gone`
    expect(JSON.parse((await h.kv.get(CARRY_KEY)) ?? '[]')).toEqual(['hasha', 'hashb', 'hashc']);
  });

  // (b) of the re-review: KV operations an invocation. Cloudflare's KV limits page: 1,000 operations a Worker invocation, Free and Paid
  // alike; its Workers limits page counts KV and D1 calls as subrequests to internal services, 1,000 an invocation on Free. So the gate is
  // KV operations plus the main pass's D1 statements (49 at worst, `cron-budget.test.ts`) under 1,000. And KV's Free plan allows 1,000
  // writes a day, account-wide: the account cron runs on the main pass only (even UTC days), so its puts in one run are its puts that day.
  // Both are bounded by construction (below, term by term from `accountCron`), and the world measures the worst this code can meet: 40
  // recorded members (a retry due), the queue full when the scan starts (40 stuck carried, a shared batch under way) and two listing pages
  // of owed members ahead of it for the scan to refresh, 40 healthy owed members behind, and 20 stuck idle members arriving every run.
  it('(b): the worst run makes 632 KV operations and 284 puts, within bounds by construction of 838 and 328: under 1,000 with the D1 statements, and a third of the Free plan\'s 1,000 writes a day', async () => {
    const h = accountHarness({ now: NOW });
    const clock = { now: NOW };
    const kv = expiringKV(clock);
    const rec: Record<string, number> = {};
    for (let k = 0; k < DUE_MEMBERS_MAX; k++) {
      const x = 'r' + String(k).padStart(2, '0');
      await member(h, x, today);
      await kv.put('tomb:hash' + x, tomb, { expirationTtl: TOMB_TTL_S });
      stick(h, x);
      rec['hash' + x] = today - FAILING_HOLD_DAYS - k;
    }
    await kv.put(FAILING_KEY, JSON.stringify(rec));
    for (let k = 0; k < 80; k++) {
      const x = (k < 40 ? 'a' : 'b') + String(k).padStart(2, '0');
      await member(h, x, today);
      await kv.put('tomb:hash' + x, tomb, { expirationTtl: TOMB_TTL_S });
      if (k < 40) stick(h, x);
    }
    // B1a made the scan's no-room refreshes uncounted, so the worst world now also has the queue FULL when the scan starts (the 40 stuck
    // carried, a shared batch under way) and two listing pages ahead of everything, 180 healthy owed members, for it to refresh.
    for (let k = 0; k < 2 * 90; k++) {
      const x = 'A' + String(k).padStart(3, '0');
      await member(h, x, today);
      await kv.put('tomb:hash' + x, tomb, { expirationTtl: TOMB_TTL_S });
    }
    // GH-2310: a whole listing page of dead tombstones (no member) ahead of everything, sorting first, so the scan reads both its pages
    // and stops on the second at `SCAN_LIVE_MAX`: every list the bound counts. Written once; the world's 60 days are inside their 90.
    for (let k = 0; k < LIST_PAGE; k++) await kv.put('tomb:0dead' + String(k).padStart(4, '0'), tomb, { expirationTtl: TOMB_TTL_S });
    await kv.put(CARRY_KEY, JSON.stringify(Array.from({ length: 40 }, (_, k) => 'hasha' + String(k).padStart(2, '0'))));
    await kv.put(BATCH_FAIL_KEY, '1');
    let worst = 0;
    let puts = 0;
    let deletes = 0;
    const twice: string[] = [];
    let lists = 0;
    let binds = 0; // the most any one statement binds: D1 refuses a statement over 100
    let exists = 0; // the most the idle select's existence check binds
    const db: D1Like = { ...h.db, prepare: (sql: string) => {
      const st = h.db.prepare(sql);
      const bind = st.bind.bind(st);
      st.bind = (...args: unknown[]) => {
        binds = Math.max(binds, args.length);
        if (sql.includes('UNION ALL')) exists = Math.max(exists, args.length);
        return bind(...args);
      };
      return st;
    } };
    for (let r = 0; r < 30; r++) {
      clock.now = NOW + 2 * r * DAY;
      for (let i = 0; i < SWEEP_MEMBERS_PER_RUN; i++) {
        const x = `i${r}_${i}`;
        await member(h, x, dayOf(clock.now) - MEMBER_IDLE_DAYS - 2);
        stick(h, x);
      }
      const m = await metered(h, clock.now, kv, db);
      worst = Math.max(worst, m.ops);
      puts = Math.max(puts, m.puts);
      deletes = Math.max(deletes, m.deletes);
      lists = Math.max(lists, m.lists);
      twice.push(...m.twice);
    }
    expect(twice).toEqual([]); // so every tombstone put below is a different key
    // The existence check binds the idle select's 2, the record (capped at 40 on read) and the carry (refused past 40 on read): at most
    // 82, and this world reaches it.
    expect(exists).toBe(2 + 2 * DUE_MEMBERS_MAX);
    expect(binds).toBe(2 + 2 * DUE_MEMBERS_MAX); // the existence check: a listing page's select binds ONE value at any width (GH-2310)
    expect(lists).toBe(RECONCILE_PAGES); // both pages, the second marked where the scan stopped (GH-2310): no second listing
    const records = DUE_MEMBERS_MAX; // the record and the carry are each at most 40 on read; the queue is at most 40
    const opsBound =
      5 + // the fallback state's reads: counter, record, suspects, carry, retried
      SWEEP_MEMBERS_PER_RUN + // the idle path's tombstone puts
      records + // `settleRecords`: one get a recorded member
      2 * records + // the carry: one get a carried member, and a delete for a cancelled one
      1 + RECONCILE_PAGES + 2 * SCAN_LIVE_MAX + // the scan: the cursor, its lists, one get and one write a live key (GH-2310)
      1 + // the scan's one list a refused saved cursor costs (GH-2592: the run lists again from the start)
      2 * DUE_MEMBERS_MAX + // the survivor step: one get and one delete a member the guard spared
      2 + // the member recorded alone: its tombstone's get and put
      2 * 3 * records + // the refresh after the batch: the queue, the overflow and the owed record, one get and one put each
      7; // the state writes: suspects, counter, record (twice at most), carry, retried, cursor
    const putsBound = SWEEP_MEMBERS_PER_RUN + SCAN_LIVE_MAX + 1 + 3 * records + 7; // one put a key a run (`twice` above)
    expect([opsBound, putsBound]).toEqual([838, 328]);
    expect(worst).toBe(632);
    expect(puts).toBe(284);
    expect(deletes).toBe(2);
    expect(worst).toBeLessThanOrEqual(opsBound);
    expect(puts).toBeLessThanOrEqual(putsBound);
    expect(opsBound + 49).toBeLessThan(1000); // with the main pass's worst D1 statements, even at the bound
    expect(putsBound * 3).toBeLessThan(1000); // the cron's writes on its worst day: under a third of the Free plan's 1,000
    expect(ACCOUNT_CRON_STATEMENTS).toBeLessThan(49);
  }, 120_000);

  it('one try a refresh: a KV error on one tombstone does not leave the next one unrefreshed (the re-review\'s nit)', async () => {
    const h = accountHarness({ now: NOW });
    const clock = { now: NOW };
    const kv = expiringKV(clock);
    for (const x of ['a', 'b']) {
      await member(h, x, today);
      await kv.put('tomb:hash' + x, tomb, { expirationTtl: TOMB_TTL_S });
      stick(h, x);
    }
    clock.now = NOW + 2 * DAY;
    let reads = 0;
    const flaky = { ...kv, get: async (k: string) => { if (k === 'tomb:hasha' && ++reads === 2) throw new Error('kv down'); return kv.get(k); } };
    expect(await accountCron(h.db, clock.now, flaky).then(() => 0, () => 'threw')).toBe('threw');
    expect(reads).toBe(2); // the scan's read, then the refresh's, which throws
    expect(kv.expiresAt('tomb:hashb')).toBe(clock.now + TOMB_TTL_S * 1000); // b's refresh still ran
  });

  it('a loud value error names the key, never the value: the values hold id hashes, and the error reaches the logs', async () => {
    const h = accountHarness({ now: NOW });
    await h.kv.put(SUSPECTS_KEY, '["hashsecret", 5]');
    const msg = await accountCron(h.db, NOW, h.kv).then(() => '', (e: Error) => e.message);
    expect(msg).toMatch(/reconcile:suspects .* not what it writes/);
    expect(msg).not.toContain('hashsecret');
  });

  it('a healthy run re-puts no tombstone: every queued member\'s delete committed, so none is owed after it', async () => {
    const h = accountHarness({ now: NOW });
    let puts = 0;
    const kv = { ...h.kv, put: async (k: string, v: string, o?: { expirationTtl?: number }) => { if (k.startsWith('tomb:')) puts++; return h.kv.put(k, v, o); } };
    for (const x of ['a', 'b', 'c']) {
      await member(h, x, today);
      await h.kv.put('tomb:hash' + x, tomb);
    }
    expect(await once(h, NOW, h.db, kv)).toBe(3);
    expect(puts).toBe(0);
  });

  it('the suspects are re-put with the counter, so they outlive a slow second failure (7-day keys, a failure six days after the first)', async () => {
    const h = accountHarness({ now: NOW });
    const clock = { now: NOW };
    const kv = expiringKV(clock);
    await member(h, 'a', CUTOFF - 2);
    stick(h, 'a');
    expect(await once(h, NOW, h.db, kv)).toBe('threw'); // the episode opens: suspects [a]
    clock.now = NOW + 6 * DAY;
    expect(await once(h, clock.now, h.db, kv)).toBe('threw'); // the threshold, six days on
    clock.now = NOW + 8 * DAY; // the first put's 7 days are over
    expect(JSON.parse((await kv.get(SUSPECTS_KEY)) ?? 'null')).toEqual(['hasha']);
  });

  for (const [key, value] of [[BATCH_FAIL_KEY, 'two'], [BATCH_FAIL_KEY, '-1'], [SUSPECTS_KEY, '{}'], [SUSPECTS_KEY, '[1, 2]'], [FAILING_KEY, '[1]'], [FAILING_KEY, '"x"'], [CARRY_KEY, '{}'], [CARRY_KEY, JSON.stringify(Array.from({ length: 41 }, (_, i) => 'h' + i))]] as const) {
    it(`a value that parses but is not what the cron writes is loud: ${key} = ${value}`, async () => {
      const h = accountHarness({ now: NOW });
      await h.kv.put(key, value);
      await expect(accountCron(h.db, NOW, h.kv)).rejects.toThrow(/not what it writes/);
    });
  }

  it('S1: a transient failure opens the episode and passes, then a stuck member arrives: with no suspect left, the queue becomes the suspects and it is recorded', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'a', CUTOFF - 3);
    await member(h, 'b', CUTOFF - 2);
    let failing = 2;
    const db: D1Like = { ...h.db, batch: async (ss: D1Stmt[]) => {
      if (ss.length === 19 && failing-- > 0) throw new Error('transient');
      return h.db.batch(ss);
    } };
    expect([await once(h, NOW, db), await once(h, NOW, db)]).toEqual(['threw', 'threw']); // the episode opens on a and b
    expect(JSON.parse((await h.kv.get(SUSPECTS_KEY)) ?? 'null')).toEqual(['hasha', 'hashb']);
    await member(h, 'x', CUTOFF - 1);
    stick(h, 'x');
    expect(await once(h, NOW, db)).toBe(1); // a, the older half: commits; b is still suspect, x is not
    expect(await once(h, NOW, db)).toBe(1); // b alone: every suspect committed, so the failure has passed
    expect(await h.kv.get(SUSPECTS_KEY)).toBeNull();
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe('1');
    expect(await once(h, NOW, db)).toBe('threw'); // x's shared batch fails: the threshold again, with no suspects written (1 to 2)
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe('2');
    expect(await h.kv.get(SUSPECTS_KEY)).toBeNull();
    expect(await once(h, NOW, db)).toBe('threw'); // the queue becomes the suspects: x alone, recorded
    expect(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}')).toEqual({ hashx: today });
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe('1'); // one under the threshold, not zero: (b)
  });

  it('a corrupt suspects value does not drop the retried flag: the run after a retry still runs the shared batch', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'x', today);
    await h.kv.put('tomb:hashx', tomb);
    stick(h, 'x');
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashx: today - FAILING_HOLD_DAYS })); // x's retry is due
    await member(h, 'g', CUTOFF - 1);
    await h.kv.put(RETRIED_KEY, '1'); // but the last run was a retry
    await h.kv.put(SUSPECTS_KEY, 'not json');
    await expect(accountCron(h.db, NOW, h.kv)).rejects.toThrow(SyntaxError); // red for the corrupt value
    expect(await ids(h)).toEqual(['x']); // g went in the shared batch: the flag was read
    expect(await h.kv.get(RETRIED_KEY)).toBeNull();
  });

  it('a failed recorded retry leaves alone the counter another stuck member is building', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'x', today);
    await h.kv.put('tomb:hashx', tomb);
    await member(h, 'y', CUTOFF - 1); // idle, and stuck: its shared batches build the counter
    for (const id of ['x', 'y']) stick(h, id);
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashx: today - FAILING_HOLD_DAYS }));
    await h.kv.put(BATCH_FAIL_KEY, '1');
    expect(await once(h)).toBe('threw'); // x retried alone, and fails again
    expect(await record(h)).toEqual({ hashx: today });
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe('1'); // y's count stands
    expect(await once(h)).toBe('threw'); // y's shared batch fails again: the threshold
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe('2');
    expect(await once(h)).toBe('threw'); // y alone: recorded
    expect(await record(h)).toEqual({ hashx: today, hashy: today });
    expect(await h.kv.get(SUSPECTS_KEY)).toBeNull();
  });
});

describe('accountCron: a stuck deletion stays red until it is finished or no longer owed (PR 1540 review, finding 1)', () => {
  const today = dayOf(NOW);
  const tomb = JSON.stringify({ deletedAt: NOW, lastSeenDay: today });

  /** A tombstone-path member 'x' (signed in today, so never idle) whose delete always fails, run once in the fallback: recorded. */
  async function recordedX(tombTtl?: number): Promise<H> {
    const h = accountHarness({ now: NOW });
    await member(h, 'x', today);
    await h.kv.put('tomb:hashx', tomb, tombTtl === undefined ? undefined : { expirationTtl: tombTtl });
    await h.kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD));
    stick(h, 'x');
    expect(await once(h)).toBe('threw');
    expect(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}')).toEqual({ hashx: today });
    return h;
  }

  it('the reviewers\' probe: the tombstone expires and nothing queues the member, but the run is still red and the record keeps it', async () => {
    const h = await recordedX();
    await h.kv.delete('tomb:hashx'); // as if its TTL ran out
    await expect(accountCron(h.db, NOW + DAY, h.kv)).rejects.toThrow(/1 member deletion\(s\) held back after failing alone \(GH-1530\)/);
    expect(await ids(h)).toEqual(['x']);
    expect(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}')).toEqual({ hashx: today }); // a missing tombstone is no way out
  });

  it('recording re-puts the tombstone with the same value and a fresh TOMB_TTL_S, and so does a re-record; the record key lives 30 days', async () => {
    const h = await recordedX(60); // a tombstone a minute from expiry
    expect(await h.kv.get('tomb:hashx')).toBe(tomb);
    expect(h.kv.ttl('tomb:hashx')).toBe(TOMB_TTL_S);
    expect(h.kv.ttl(FAILING_KEY)).toBe(30 * 86_400);
    await h.kv.put('tomb:hashx', tomb, { expirationTtl: 60 });
    expect(await once(h, NOW + FAILING_HOLD_DAYS * DAY)).toBe('threw'); // the hold is over: retried alone, fails, re-recorded
    expect(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}')).toEqual({ hashx: today + FAILING_HOLD_DAYS });
    expect(await h.kv.get('tomb:hashx')).toBe(tomb);
    expect(h.kv.ttl('tomb:hashx')).toBe(TOMB_TTL_S);
  });

  it('an idle member\'s tombstone, which the idle path wrote this run, is not written a second time when it is recorded', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'bad', CUTOFF - 1);
    await h.kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD));
    stick(h, 'bad');
    let puts = 0;
    const kv = { ...h.kv, put: async (k: string, v: string, o?: { expirationTtl?: number }) => { if (k === 'tomb:hashbad') puts++; return h.kv.put(k, v, o); } };
    expect(await once(h, NOW, h.db, kv)).toBe('threw');
    expect(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}')).toEqual({ hashbad: today });
    expect(puts).toBe(1);
  });

  it('a way out: the route deletes the member, and the next run is green with the record gone', async () => {
    const h = await recordedX();
    unstick(h, 'x');
    expect(await deleteMember(h.db, 'x', { lastSeenAtMost: today })).toBe(true);
    expect(await once(h)).toBe(0);
    expect(await h.kv.get(FAILING_KEY)).toBeNull();
    expect(await h.kv.get('tomb:hashx')).toBe(tomb); // a dead tombstone, kept for `gone`
  });

  it('a way out: the member signs in again, cancelling the deletion, and the next run is green with the record gone', async () => {
    const h = await recordedX();
    await h.db.prepare("UPDATE member SET last_seen_day = ?1 WHERE id = 'x'").bind(today + 1).run();
    expect(await once(h, NOW + DAY)).toBe(0);
    expect(await h.kv.get(FAILING_KEY)).toBeNull();
    expect(await ids(h)).toEqual(['x']);
    expect(await h.kv.get('tomb:hashx')).toBeNull(); // the cancelled tombstone is pruned by the scan, as ever
  });

  it('an entry whose tombstone is missing (nothing confirms the deletion is owed) lives under 30 days: 29 days old it is red, 30 days old it is dropped and the run is green', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'x', today); // exists, but nothing queues it: no tombstone
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashx: today - 29 }));
    expect(await once(h)).toBe('threw');
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashx: today - 30 }));
    expect(await once(h)).toBe(0);
    expect(await h.kv.get(FAILING_KEY)).toBeNull();
  });

  it('the record holds at most 40 entries, the newest', async () => {
    const h = accountHarness({ now: NOW });
    const record: Record<string, number> = {};
    for (let i = 0; i <= DUE_MEMBERS_MAX; i++) {
      await member(h, 'm' + i, today); // all exist, none queued
      record['hashm' + i] = today - i * 0.5;
    }
    await h.kv.put(FAILING_KEY, JSON.stringify(record));
    await expect(accountCron(h.db, NOW, h.kv)).rejects.toThrow(/40 member deletion\(s\) held back/);
    const kept = Object.keys(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}') as Record<string, number>);
    expect(kept).toHaveLength(DUE_MEMBERS_MAX);
    expect(kept).not.toContain('hashm' + DUE_MEMBERS_MAX); // the oldest is the one dropped
  });

  it('a record entry whose day is not a number is ignored, and the run is red for it (the PR 2302 re-review: loud, not quiet)', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'x', today);
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashx: String(today) }));
    await expect(accountCron(h.db, NOW, h.kv)).rejects.toThrow(/reconcile:failing holds .* not what it writes/);
    expect(await ids(h)).toEqual(['x']); // not queued: nothing says it is owed
  });
});

describe('accountCron: a recorded member is retried from the record, and an owed entry never ages out (PR 1540 delta review, N1)', () => {
  const today = dayOf(NOW);
  const tomb = JSON.stringify({ deletedAt: NOW, lastSeenDay: today });
  /** Counts the 19-statement member delete batches: a retry of a recorded member is one. */
  const counting = (h: H, box: { batches: number }): D1Like => ({ ...h.db, batch: async (ss: D1Stmt[]) => { if (ss.length === 19) box.batches++; return h.db.batch(ss); } });
  /** As a long listing keeps it: the saved cursor is past every tombstone below, so the scan never comes back to them. */
  const pastTheMembers = (h: H) => h.kv.put(RECONCILE_CURSOR_KEY, 'tomb:hashzz');

  it('the scan never comes back to it: retried every 7 days from the record, red every run past 30 days, and deleted once its rows allow it', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'x', today); // signed in today, never idle: only its tombstone (and now its record) can queue it
    await h.kv.put('tomb:hashx', tomb);
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashx: today }));
    stick(h, 'x');
    const box = { batches: 0 };
    const tried: number[] = [];
    for (let d = 1; d <= 40; d++) {
      await pastTheMembers(h);
      const before = box.batches;
      expect(await once(h, NOW + d * DAY, counting(h, box)), `day ${d}`).toBe('threw');
      if (box.batches > before) tried.push(d);
    }
    expect(tried).toEqual([7, 14, 21, 28, 35]); // the hold, then one alone retry, without the scan finding it
    expect(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}')).toEqual({ hashx: today + 35 });
    expect(await h.kv.get('tomb:hashx')).toBe(tomb);
    expect(h.kv.ttl('tomb:hashx')).toBe(TOMB_TTL_S); // re-put on each re-record, so the tombstone outlives the 90 days while it is owed
    unstick(h, 'x');
    await pastTheMembers(h);
    expect(await once(h, NOW + 42 * DAY, counting(h, box))).toBe(1); // the next retry commits
    expect(await ids(h)).toEqual([]);
    expect(await h.kv.get(FAILING_KEY)).toBeNull();
  });

  it('an owed entry past 30 days is kept and retried; two of them take turns, the one recorded longest ago first', async () => {
    const h = accountHarness({ now: NOW });
    for (const id of ['x', 'y']) {
      await member(h, id, today);
      await h.kv.put('tomb:hash' + id, tomb);
      stick(h, id);
    }
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashy: today - 40, hashx: today - 45 }));
    await pastTheMembers(h);
    expect(await once(h)).toBe('threw');
    expect(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}')).toEqual({ hashx: today, hashy: today - 40 }); // x retried; y kept, not aged out
    await pastTheMembers(h);
    expect(await once(h, NOW + DAY)).toBe('threw');
    expect(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}')).toEqual({ hashx: today, hashy: today + 1 });
    expect(await ids(h)).toEqual(['x', 'y']);
  });

  it('the alone retry is the member recorded longest ago, not the first recorded one queued: an idle recorded member ahead of it waits', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'i', CUTOFF - 1); // idle: queued first, by the idle path
    await member(h, 'x', today); // tombstone path, not on the pages the scan reads: queued from the record, after i
    await h.kv.put('tomb:hashx', tomb);
    for (const id of ['i', 'x']) stick(h, id);
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashi: today - 8, hashx: today - 20 }));
    await pastTheMembers(h);
    expect(await once(h)).toBe('threw');
    expect(JSON.parse((await h.kv.get(FAILING_KEY)) ?? '{}')).toEqual({ hashi: today - 8, hashx: today });
  });

  it('a recorded member that is also idle, its hold over, is retried alone as an idle member: its tombstone written once, the record cleared on commit', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'bad', CUTOFF - 1);
    await h.kv.put('tomb:hashbad', JSON.stringify({ deletedAt: NOW, lastSeenDay: CUTOFF }));
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashbad: today - FAILING_HOLD_DAYS }));
    let puts = 0;
    const kv = { ...h.kv, put: async (k: string, v: string, o?: { expirationTtl?: number }) => { if (k === 'tomb:hashbad') puts++; return h.kv.put(k, v, o); } };
    expect(await once(h, NOW, h.db, kv)).toBe(1); // retried alone, and it commits
    expect(puts).toBe(1); // the idle path's own tombstone write, and no re-put
    expect(await h.kv.get(FAILING_KEY)).toBeNull();
  });
});

describe('accountCron: the PR 1540 delta review, N2 to N4', () => {
  const today = dayOf(NOW);
  const tomb = JSON.stringify({ deletedAt: NOW, lastSeenDay: today });

  it('N2: the re-put writes only the tombstone the member was queued by; a newer one the route wrote, then dropped as cancelled, is not brought back', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'x', today);
    await h.kv.put('tomb:hashx', tomb);
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashx: today - FAILING_HOLD_DAYS }));
    stick(h, 'x');
    let armed = false;
    let raced = 0;
    const db = beforeMemberDelete(h.db, async () => { armed = true; });
    const kv = { ...h.kv, get: async (k: string) => {
      if (!armed || k !== 'tomb:hashx') return h.kv.get(k);
      armed = false;
      raced++;
      // the route, around the cron's re-put get: the member signs in and asks to delete (a newer tombstone), signs in again on another
      // device, so the route's guard holds and `dropCancelled` removes that tombstone between the cron's get and its put
      await h.db.prepare("UPDATE member SET last_seen_day = ?1 WHERE id = 'x'").bind(today + 1).run();
      await h.kv.put('tomb:hashx', JSON.stringify({ deletedAt: NOW, lastSeenDay: today + 1 }));
      const v = await h.kv.get(k);
      await h.db.prepare("UPDATE member SET last_seen_day = ?1 WHERE id = 'x'").bind(today + 2).run();
      await dropCancelled(h.db, h.kv, 'hashx', today + 1);
      return v;
    } };
    expect(await once(h, NOW, db, kv)).toBe('threw'); // retried alone from the record, fails, re-recorded
    expect(raced).toBe(1);
    expect(await h.kv.get('tomb:hashx')).toBeNull(); // the cancelled deletion stays cancelled: `gone` does not answer 410
  });

  it('N3: when the record\'s tombstone read fails, the scan\'s prune of that cancelled tombstone still drops the entry, so the next run is green', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'x', today + 1); // signed in after its tombstone: the deletion is cancelled
    await h.kv.put('tomb:hashx', tomb);
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashx: today }));
    let first = true;
    const kv = { ...h.kv, get: async (k: string) => {
      if (k === 'tomb:hashx' && first) {
        first = false; // the record's read (the first of the run) throws; the scan's own read succeeds
        throw new Error('kv get failed');
      }
      return h.kv.get(k);
    } };
    await expect(accountCron(h.db, NOW + DAY, kv)).rejects.toThrow('kv get failed');
    expect(await h.kv.get('tomb:hashx')).toBeNull(); // pruned by the scan
    expect(await h.kv.get(FAILING_KEY)).toBeNull(); // and the entry with it, not kept 30 days as a false red
    expect(await once(h, NOW + 2 * DAY)).toBe(0);
    expect(await ids(h)).toEqual(['x']);
  });

  it('N4: the idle rows are re-sorted in JS, so a union that handed them back reversed still deletes the oldest idle member alone', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'a', CUTOFF - 5); // the oldest
    await member(h, 'b', CUTOFF - 1);
    await member(h, 'held', today); // recorded today and held: the record is not empty, so the idle select is the UNION ALL
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashheld: today }));
    await h.kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD));
    let unions = 0;
    const reversed = (s: D1Stmt): D1Stmt => ({
      ...s,
      bind: (...v: unknown[]) => reversed(s.bind(...v)),
      all: async <T>() => {
        unions++;
        const r = await s.all<T>();
        return { ...r, results: [...r.results].reverse() };
      },
    });
    const db: D1Like = { ...h.db, prepare: (sql: string) => (sql.includes(' UNION ALL ') ? reversed(h.db.prepare(sql)) : h.db.prepare(sql)) };
    expect(await once(h, NOW, db)).toBe('threw'); // red for the held record
    expect(unions).toBe(1);
    expect(await ids(h)).toEqual(['b', 'held']); // a went alone: both idle members share the guard day, so their order decides
  });
});

describe('accountCron: the cursor never jumps a page that still has a member owed, unless that member is carried (PR 1540 review; GH-2275 B1)', () => {
  const today = dayOf(NOW);
  const tomb = JSON.stringify({ deletedAt: NOW, lastSeenDay: today });
  /** Two tombstones a page, the listing longer than one run's two pages; `dead` keys have no member (kept for `gone`). */
  async function listing(h: H, live: string[], dead: string[]): Promise<ReturnType<typeof memoryKV>> {
    const kv = memoryKV({ pageSize: 2 });
    for (const id of live) {
      await member(h, id, today);
      await kv.put('tomb:hash' + id, tomb);
    }
    for (const id of dead) await kv.put('tomb:hash' + id, JSON.stringify({ deletedAt: 1, lastSeenDay: 5 }));
    await kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD));
    return kv;
  }

  it('a page whose member was not tried is passed only because that member is carried (GH-2275 B1); the carry, not the cursor, brings it back', async () => {
    const h = accountHarness({ now: NOW });
    const kv = await listing(h, ['a', 'b'], ['z0', 'z1', 'z2', 'z3', 'z4', 'z5']); // pages [a b] [z0 z1], then more
    expect(await once(h, NOW, h.db, kv)).toBe(1); // alone: a; b was not tried
    expect(JSON.parse((await kv.get(CARRY_KEY)) ?? '[]')).toEqual(['hashb']);
    expect(await kv.get(RECONCILE_CURSOR_KEY)).toBe('tomb:hashz1'); // past b's page
    expect(await once(h, NOW, h.db, kv)).toBe(1); // b, from the carry
    expect(await ids(h)).toEqual([]);
  });

  // The PR 2302 re-review, B1b: an idle member whose delete did not commit kept its page until it was settled, and a stuck one never
  // was, so the cursor stayed on that page. The idle select finds it again next run and writes its tombstone each time, so it settles
  // its page as a recorded member does.
  it('an idle member found on a page, already queued, settles that page: the idle select, not the cursor, brings it back', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'i0', CUTOFF - 2);
    await member(h, 'i1', CUTOFF - 1); // the idle path writes tomb:hashi0 and tomb:hashi1: page one of the listing
    const kv = await listing(h, [], ['z0', 'z1', 'z2', 'z3', 'z4', 'z5']);
    expect(await once(h, NOW, h.db, kv)).toBe(1); // alone: i0; i1 was not tried
    expect(await kv.get(RECONCILE_CURSOR_KEY)).toBe('tomb:hashz1'); // past i1's page, and the next
    expect(await kv.get(CARRY_KEY)).toBeNull(); // an idle member is not carried
    expect(await once(h, NOW, h.db, kv)).toBe(1); // i1, from the idle select
    expect(await ids(h)).toEqual([]);
  });

  it('a member recorded alone settles its page, and one carried settles the next: the cursor moves past both', async () => {
    const h = accountHarness({ now: NOW });
    const kv = await listing(h, ['a', 'c'], ['b', 'd', 'e', 'f', 'g']); // pages [a b] [c d], then e f g
    stick(h, 'a');
    expect(await once(h, NOW, h.db, kv)).toBe('threw'); // alone: a fails and is recorded; c was not tried, and is carried
    expect(JSON.parse((await kv.get(CARRY_KEY)) ?? '[]')).toEqual(['hashc']);
    expect(await kv.get(RECONCILE_CURSOR_KEY)).toBe('tomb:hashd'); // past both: a recorded, c carried
  });
});

describe('accountCron: a batch that committed is not a failed delete, whatever its tidy-up does (PR 1540 review)', () => {
  const today = dayOf(NOW);
  /** `h.kv`, except that reading `key` throws: the survivor step's tombstone read, which runs only after the batch committed. */
  const throwingGet = (h: H, key: string) => ({ ...h.kv, get: async (k: string) => { if (k === key) throw new Error('kv get failed'); return h.kv.get(k); } });

  it('shared: the batch commits, then the survivor step throws: the counter does not rise', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'a', CUTOFF - 2);
    await member(h, 'b', CUTOFF - 1);
    const db = beforeMemberDelete(h.db, async () => { await h.db.prepare("UPDATE member SET last_seen_day = ?1 WHERE id = 'b'").bind(today).run(); });
    await expect(accountCron(db, NOW, throwingGet(h, 'tomb:hashb'))).rejects.toThrow('kv get failed');
    expect(await ids(h)).toEqual(['b']); // a deleted, b spared by its guard: the batch committed
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBeNull();
  });

  it('alone: the batch commits, then the survivor step throws: the member is not recorded, and the counter drops to K-1', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'a', CUTOFF - 2);
    await h.kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD));
    const db = beforeMemberDelete(h.db, async () => { await h.db.prepare("UPDATE member SET last_seen_day = ?1 WHERE id = 'a'").bind(today).run(); });
    await expect(accountCron(db, NOW, throwingGet(h, 'tomb:hasha'))).rejects.toThrow('kv get failed');
    expect(await ids(h)).toEqual(['a']); // spared by its guard, which is a commit, not a failure
    expect(await h.kv.get(FAILING_KEY)).toBeNull();
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe(String(BATCH_FAIL_THRESHOLD - 1));
  });
});

describe('accountCron: the fallback state reads its two keys apart (PR 1540 review)', () => {
  it('a corrupt failing record does not zero the counter: the run is still the fallback, and is red for the record', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'a', CUTOFF - 2);
    await member(h, 'b', CUTOFF - 1);
    await h.kv.put(BATCH_FAIL_KEY, String(BATCH_FAIL_THRESHOLD));
    await h.kv.put(FAILING_KEY, 'not json');
    await expect(accountCron(h.db, NOW, h.kv)).rejects.toThrow(SyntaxError);
    expect(await ids(h)).toEqual(['b']); // the older half of a and b: a, alone
    expect(await h.kv.get(BATCH_FAIL_KEY)).toBe(String(BATCH_FAIL_THRESHOLD)); // b is still suspect: the fallback goes on
    expect(JSON.parse((await h.kv.get(SUSPECTS_KEY)) ?? 'null')).toEqual(['hashb']);
  });

  it('an unreadable counter does not drop the record: a recorded member is still held', async () => {
    const h = accountHarness({ now: NOW });
    await member(h, 'bad', CUTOFF - 2);
    await member(h, 'g', CUTOFF - 1);
    await h.kv.put(FAILING_KEY, JSON.stringify({ hashbad: dayOf(NOW) }));
    const kv = { ...h.kv, get: async (k: string) => { if (k === BATCH_FAIL_KEY) throw new Error('kv get failed'); return h.kv.get(k); } };
    await expect(accountCron(h.db, NOW, kv)).rejects.toThrow('kv get failed');
    expect(await ids(h)).toEqual(['bad']); // held; g in the shared batch
  });
});

describe('the cron wiring', () => {
  it('scheduled sweeps and reconciles when both bindings exist, and skips them when one is missing', async () => {
    const { runCronPass } = await import('../cron');
    const h = accountHarness({ now: NOW });
    await member(h, 'old', CUTOFF);
    await member(h, 'gone', dayOf(NOW));
    await h.kv.put('tomb:hashgone', JSON.stringify({ deletedAt: 1, lastSeenDay: dayOf(NOW) }));
    const { ACCOUNT_TOMBSTONES: _kv, ...unbound } = h.env;
    void _kv;
    await runCronPass(unbound, Date.now(), 'main');
    expect(await n(h.db, 'SELECT 1 FROM member')).toBe(2);
    await runCronPass(h.env, Date.now(), 'main');
    expect(await n(h.db, 'SELECT 1 FROM member')).toBe(0);
  });
});

// GH-2592, the account-sweep follow-ups (from GH-2310 / PR 2579). Six members owed (signed in today, found through the tombstone alone),
// two a page, so a run reads two pages of three.
describe('accountCron: a failed tombstone read holds its page, and a refused saved cursor falls back to the start (GH-2592)', () => {
  const today = dayOf(NOW);
  const tomb = JSON.stringify({ deletedAt: NOW, lastSeenDay: today });
  async function world(): Promise<{ h: H; kv: ReturnType<typeof memoryKV> }> {
    const h = accountHarness({ now: NOW });
    const kv = memoryKV({ pageSize: 2 });
    for (let i = 0; i < 6; i++) {
      await member(h, 'x' + i, today);
      await kv.put('tomb:hashx' + i, tomb);
    }
    return { h, kv };
  }
  const left = async (h: H): Promise<string[]> =>
    (await h.db.prepare('SELECT id FROM member ORDER BY id').all<{ id: string }>()).results.map((r) => r.id);
  const settle = (p: Promise<unknown>): Promise<string> => p.then(() => 'ok', () => 'threw');
  afterEach(() => vi.restoreAllMocks());

  it('a tombstone get that throws keeps its page: the cursor stays, and the next run reads that member again', async () => {
    const { h, kv } = await world();
    const flaky: KVLike = { ...kv, get: async (k) => { if (k === 'tomb:hashx1') throw new Error('kv get failed'); return kv.get(k); } };
    expect(await settle(accountCron(h.db, NOW, flaky))).toBe('threw');
    expect(await left(h)).toEqual(['x1', 'x4', 'x5']); // x0, x2 and x3 deleted; x1 not judged
    expect(await kv.get(RECONCILE_CURSOR_KEY)).toBeNull(); // page 1 held, so nothing is passed (it was 'tomb:hashx3')
    expect(await accountCron(h.db, NOW, kv)).toBe(1); // from the top: x1 (passed, this run read x4 and x5, and x1 waited for the wrap)
    expect(await left(h)).toEqual(['x4', 'x5']);
  });

  it('a saved cursor KV refuses is dropped: the run lists from the start, finishes the listing and deletes the key', async () => {
    const { h, kv } = await world();
    await kv.put(RECONCILE_CURSOR_KEY, 'stale-cursor');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refusing: KVLike = { ...kv, list: async (o) => { if (o.cursor === 'stale-cursor') throw new Error('Invalid cursor'); return kv.list(o); } };
    expect(await accountCron(h.db, NOW, refusing)).toBe(4); // two pages from the top: x0 to x3 (it threw on every run, and deleted none)
    expect(await left(h)).toEqual(['x4', 'x5']);
    expect(await kv.get(RECONCILE_CURSOR_KEY)).toBe('tomb:hashx3');
    expect(warn).toHaveBeenCalledWith('account cron: KV refused the saved tombstone cursor; listing from the start', { error: 'Error' });
  });

  it('a refused MARK restarts clean: its skip-up-to key belongs to the refused page, not to the listing\'s start', async () => {
    const { h, kv } = await world();
    await kv.put(RECONCILE_CURSOR_KEY, JSON.stringify({ from: 'stale-cursor', after: 'tomb:hashx1' }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refusing: KVLike = { ...kv, list: async (o) => { if (o.cursor === 'stale-cursor') throw new Error('Invalid cursor'); return kv.list(o); } };
    expect(await accountCron(h.db, NOW, refusing)).toBe(4);
    expect(await left(h)).toEqual(['x4', 'x5']); // x0 and x1 were not skipped
  });

  it('a refused cursor is deleted even when no page is passed, so the next run is not refused again', async () => {
    const { h, kv } = await world();
    await kv.put(RECONCILE_CURSOR_KEY, 'stale-cursor');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const both: KVLike = {
      ...kv,
      list: async (o) => { if (o.cursor === 'stale-cursor') throw new Error('Invalid cursor'); return kv.list(o); },
      get: async (k) => { if (k === 'tomb:hashx0') throw new Error('kv get failed'); return kv.get(k); },
    };
    expect(await settle(accountCron(h.db, NOW, both))).toBe('threw'); // x0's read failed, so page 1 is held
    expect(await kv.get(RECONCILE_CURSOR_KEY)).toBeNull(); // not 'stale-cursor': the next run lists from the start
  });

  it('only the SAVED cursor falls back: a failed list at the start, or past the first page, still fails the run, with no second list', async () => {
    const { h, kv } = await world();
    let lists = 0;
    const down: KVLike = { ...kv, list: async () => { lists++; throw new Error('kv list failed'); } };
    expect(await settle(accountCron(h.db, NOW, down))).toBe('threw');
    expect(lists).toBe(1); // the listing's start is not retried
    lists = 0;
    const second: KVLike = { ...kv, list: async (o) => { lists++; if (o.cursor === 'tomb:hashx1') throw new Error('kv list failed'); return kv.list(o); } };
    expect(await settle(accountCron(h.db, NOW, second))).toBe('threw');
    expect(lists).toBe(2); // page 1, then page 2 failed: no fall back to the start
    expect(await left(h)).toEqual(['x0', 'x1', 'x2', 'x3', 'x4', 'x5']); // the scan failed whole, as before
    expect(await kv.get(RECONCILE_CURSOR_KEY)).toBeNull();
  });
});
