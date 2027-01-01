// GH-2877 (casual queue slice 4): the identity lock and the 'open' setting, read at the upgrade and re-read at the mint.
// Every oracle is a literal: the keys below were computed outside the code, `HMAC-SHA256('pepper-A', 'qlock:<provider>:sub-12345')`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DurableObjectNamespaceLike, Env } from '../d1';
import { ACCOUNTS_MIGRATIONS, TEST_ORIGIN } from '../account/test-kit';
import { deleteMember } from '../account/delete';
import { openTestD1 } from '../test-d1';
import { metered, newMeter, type Meter } from '../test-d1-meter';
import { handleQueue, QUEUE_PATH, type QueueIo } from './upgrade';
import { resetCasualCache } from './casual-mode';
import { decodeHead, HEAD_HEADER } from './entry';
import { cookieFor, lastOf, makeQueue, seedIdentity, seedMember, setFlag, T0, type Queue } from './test-kit';
import type { ClosedReason } from './protocol';

const GOOGLE = 'A5jOMP0o0c8wFjvSc17XMw';   // google / sub-12345
const STEAM = 'h8GgiCWpLMpgXJY8N2q2yg';    // steam / sub-12345
const DAY = 86_400_000;
const URL_ = `${TEST_ORIGIN}${QUEUE_PATH}`;
const io: QueueIo = { refuse: (reason, cookie) => Response.json({ refused: reason, cookie }) };

function world(extra: Partial<Env> = { QUEUE_LOCK_PEPPER: 'pepper-A' }) {
  const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS, foreignKeys: true });
  const meter: Meter = newMeter();
  const seen: { headers: [string, string][] }[] = [];
  const QUEUE: DurableObjectNamespaceLike = {
    idFromName: (n) => n,
    get: () => ({ async fetch(req) { seen.push({ headers: [...req.headers.entries()] }); return new Response('forwarded', { status: 200 }); } }),
  };
  const env = { ACCOUNTS: metered(db, meter), TICKET_SECRET: 'sekrit', QUEUE, QUEUE_LIMIT: { limit: async () => ({ success: true }) }, ...extra } as unknown as Env;
  const ask = (cookie: string, now = T0, e: Env = env): Promise<Response> =>
    handleQueue(new Request(URL_, { headers: { origin: TEST_ORIGIN, upgrade: 'websocket', 'cf-connecting-ip': '198.51.100.7', cookie } }), e, now, io);
  const lock = (key: string, until: number): Promise<unknown> => db.prepare('INSERT INTO queue_lock (lock_key, until, made_at) VALUES (?1, ?2, 1)').bind(key, until).run();
  return { db, meter, seen, env, ask, lock };
}
const refused = async (r: Response): Promise<ClosedReason | null> => (r.headers.get('content-type')?.includes('json') === true ? ((await r.json()) as { refused: ClosedReason }).refused : null);
const headOf = (w: ReturnType<typeof world>) => decodeHead(w.seen[0]?.headers.find(([k]) => k === HEAD_HEADER)?.[1] ?? null);

beforeEach(() => resetCasualCache());
afterEach(() => vi.restoreAllMocks());

describe('the identity lock at the upgrade', () => {
  async function member(w: ReturnType<typeof world>, n = 1, o: Parameters<typeof seedMember>[2] = {}, ident: [string, string][] = [['google', 'sub-12345']]) {
    const id = await seedMember(w.db, n, o);
    for (const [p, s] of ident) await seedIdentity(w.db, id, p, s);
    return cookieFor(w.db, id, T0);
  }

  it('a member whose Google identity holds an unexpired lock is closed{locked}, and no object is reached', async () => {
    const w = world();
    await setFlag(w.db, 'testers');
    const cookie = await member(w);
    await w.lock(GOOGLE, T0 + DAY);
    expect(await refused(await w.ask(cookie))).toBe('locked');
    expect(w.seen).toHaveLength(0);
  });

  it('the same member with no lock row is admitted, and the entry carries its lock keys (in the head, for the mint)', async () => {
    const w = world();
    await setFlag(w.db, 'testers');
    const cookie = await member(w, 1, {}, [['google', 'sub-12345'], ['steam', 'sub-12345']]);
    expect(await refused(await w.ask(cookie))).toBeNull();
    expect(headOf(w)?.lockKeys).toEqual([GOOGLE, STEAM]);
  });

  it('the lock expires at its term: one millisecond left is locked, the instant it ends and after are admitted', async () => {
    const results: (ClosedReason | null)[] = [];
    for (const until of [T0 + 1, T0, T0 - 1]) {
      const w = world();
      await setFlag(w.db, 'testers');
      const cookie = await member(w);
      await w.lock(GOOGLE, until);
      results.push(await refused(await w.ask(cookie)));
    }
    expect(results).toEqual(['locked', null, null]);
  });

  it("another provider's identity with the same subject string is not locked", async () => {
    const w = world();
    await setFlag(w.db, 'testers');
    const cookie = await member(w, 1, {}, [['steam', 'sub-12345']]);
    await w.lock(GOOGLE, T0 + DAY);
    expect(await refused(await w.ask(cookie))).toBeNull();
  });

  it('a lock on EITHER of a member\'s identities refuses the join (Google and a passkey)', async () => {
    const w = world();
    await setFlag(w.db, 'testers');
    const cookie = await member(w, 1, {}, [['passkey', 'cred-9'], ['steam', 'sub-12345']]);
    await w.lock(STEAM, T0 + DAY);
    expect(await refused(await w.ask(cookie))).toBe('locked');
  });

  it('the lock survives an account deletion and a NEW member made by the same Google subject (real delete, foreign keys on)', async () => {
    const w = world();
    await setFlag(w.db, 'testers');
    const first = await seedMember(w.db, 1);
    await seedIdentity(w.db, first, 'google', 'sub-12345');
    await w.lock(GOOGLE, T0 + 30 * DAY);
    expect(await deleteMember(w.db, first, { lastSeenAtMost: 1_000_000 })).toBe(true);
    expect((await w.db.prepare('SELECT COUNT(*) AS n FROM member').first<{ n: number }>())?.n).toBe(0);
    expect((await w.db.prepare('SELECT COUNT(*) AS n FROM queue_lock').first<{ n: number }>())?.n).toBe(1);
    // The same person signs in again: a new member, a new public id, a new id hash; the same Google sub.
    const again = await seedMember(w.db, 2);
    await seedIdentity(w.db, again, 'google', 'sub-12345');
    expect(await refused(await w.ask(await cookieFor(w.db, again, T0)))).toBe('locked');
    expect(w.seen).toHaveLength(0);
  });

  it('with no pepper no lock is read or made: the join is admitted and the identity rows are not even read', async () => {
    const w = world({});
    await setFlag(w.db, 'testers');
    const cookie = await member(w);
    await w.lock(GOOGLE, T0 + DAY);
    expect(await refused(await w.ask(cookie))).toBeNull();
    expect(w.meter.log.filter((l) => l.includes('member_identity'))).toHaveLength(0);
    expect(headOf(w)?.lockKeys).toBeUndefined();
  });
});

describe("'open' and the pepper", () => {
  it("'open' admits a member who is NOT a tester, while the pepper is bound", async () => {
    const w = world();
    await setFlag(w.db, 'open');
    const id = await seedMember(w.db, 1, { tester: false });
    await seedIdentity(w.db, id, 'google', 'sub-12345');
    expect(await refused(await w.ask(await cookieFor(w.db, id, T0)))).toBeNull();
    expect(w.seen).toHaveLength(1);
  });

  it("unbound, 'open' admits testers alone, and the cause is logged once an isolate", async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = world({});
    await setFlag(w.db, 'open');
    const non = await seedMember(w.db, 1, { tester: false });
    const tester = await seedMember(w.db, 2, { tester: true });
    expect(await refused(await w.ask(await cookieFor(w.db, non, T0)))).toBe('switch');
    resetCasualCache();
    err.mockClear();
    expect(await refused(await w.ask(await cookieFor(w.db, non, T0)))).toBe('switch');
    expect(await refused(await w.ask(await cookieFor(w.db, tester, T0), T0 + 61_000))).toBeNull();
    const causes = err.mock.calls.filter((c) => String(c[0]).includes('QUEUE_LOCK_PEPPER'));
    expect(causes).toHaveLength(1);
  });

  it("under 'open' a locked TESTER is refused closed{locked}: tester status skips nothing", async () => {
    const w = world();
    await setFlag(w.db, 'open');
    const id = await seedMember(w.db, 1, { tester: true });
    await seedIdentity(w.db, id, 'google', 'sub-12345');
    await w.lock(GOOGLE, T0 + DAY);
    expect(await refused(await w.ask(await cookieFor(w.db, id, T0)))).toBe('locked');
  });

  it("under 'open' the list gates no one and is KEPT; set back to 'testers' it gates again with no deploy", async () => {
    const w = world();
    const non = await seedMember(w.db, 1, { tester: false });
    const tester = await seedMember(w.db, 2, { tester: true });
    await setFlag(w.db, 'open');
    expect(await refused(await w.ask(await cookieFor(w.db, non, T0)))).toBeNull();
    expect((await w.db.prepare('SELECT COUNT(*) AS n FROM queue_tester').first<{ n: number }>())?.n).toBe(1);
    await setFlag(w.db, 'testers');
    resetCasualCache();
    expect(await refused(await w.ask(await cookieFor(w.db, non, T0)))).toBe('switch');
    expect(await refused(await w.ask(await cookieFor(w.db, tester, T0)))).toBeNull();
  });

  it("a non-tester who is locked under 'testers' is told 'switch', never 'locked' (the reply never says a list or a lock exists)", async () => {
    const w = world();
    await setFlag(w.db, 'testers');
    const id = await seedMember(w.db, 1, { tester: false });
    await seedIdentity(w.db, id, 'google', 'sub-12345');
    await w.lock(GOOGLE, T0 + DAY);
    expect(await refused(await w.ask(await cookieFor(w.db, id, T0)))).toBe('switch');
  });
});

describe('the order at the door, with two reasons at once (GH-3253)', () => {
  it("a locked member is told 'locked', not 'cap', on a day whose places are spent", async () => {
    const w = world();
    await setFlag(w.db, 'testers');
    const id = await seedMember(w.db, 1);
    await seedIdentity(w.db, id, 'google', 'sub-12345');
    const cookie = await cookieFor(w.db, id, T0);
    await w.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('rooms', 'public', ?1, 99)").bind(Math.floor(T0 / DAY)).run();
    expect(await refused(await w.ask(cookie))).toBe('cap');      // the day alone
    await w.lock(GOOGLE, T0 + DAY);
    expect(await refused(await w.ask(cookie))).toBe('locked');   // both
    expect(w.seen).toHaveLength(0);
  });
});

describe('a new account at the upgrade', () => {
  const go = async (o: { createdAt: number; lastSeenDay: number }, locked = false) => {
    const w = world();
    await setFlag(w.db, 'testers');
    const id = await seedMember(w.db, 1, o);
    await seedIdentity(w.db, id, 'google', 'sub-12345');
    if (locked) await w.lock(GOOGLE, T0 + DAY);
    const reason = await refused(await w.ask(await cookieFor(w.db, id, T0)));
    return { reason, seen: w.seen.length };
  };
  const today = Math.floor(T0 / DAY);
  it('a member made a second ago is let in, as one made 25 hours ago is, whatever the day it was last seen', async () => {
    for (const createdAt of [T0 - 1000, T0 - 25 * 3_600_000]) for (const lastSeenDay of [1, today]) {
      expect(await go({ createdAt, lastSeenDay }), `${T0 - createdAt} ${lastSeenDay}`).toEqual({ reason: null, seen: 1 });
    }
  });
  it('a member made a second ago whose identity is locked is closed{locked}, and no object is reached', async () => {
    expect(await go({ createdAt: T0 - 1000, lastSeenDay: today }, true)).toEqual({ reason: 'locked', seen: 0 });
  });
});

describe('statements on the upgrade, with the lock (the design: at most 7)', () => {
  it('the worst-case admitted upgrade with the pepper: a due session refresh 3, the flag 1, the identity rows 1, eligibility 1 = 6, under 7', async () => {
    const w = world();
    await setFlag(w.db, 'testers');
    const id = await seedMember(w.db, 1);
    await seedIdentity(w.db, id, 'google', 'sub-12345');
    const cookie = await cookieFor(w.db, id, T0);
    w.meter.n = 0; w.meter.log.length = 0;
    expect(await refused(await w.ask(cookie, T0 + 2 * DAY))).toBeNull();
    expect(w.meter.n, w.meter.log.join('\n')).toBe(6);
    expect(w.meter.n).toBeLessThanOrEqual(7);
    expect(w.meter.log.filter((l) => l.includes('queue_lock'))).toHaveLength(0);   // the lock is read INSIDE the eligibility statement
  });
  it('a locked refusal costs the same six: the lock is not a statement of its own', async () => {
    const w = world();
    await setFlag(w.db, 'testers');
    const id = await seedMember(w.db, 1);
    await seedIdentity(w.db, id, 'google', 'sub-12345');
    await w.lock(GOOGLE, T0 + 5 * DAY);
    const cookie = await cookieFor(w.db, id, T0);
    w.meter.n = 0;
    expect(await refused(await w.ask(cookie, T0 + 2 * DAY))).toBe('locked');
    expect(w.meter.n).toBe(6);
  });
});

describe('the mint re-checks the lock and the switch (the same one statement)', () => {
  const pair = async (q: Queue, o: { aKeys?: string[]; bKeys?: string[]; bTester?: boolean } = {}) => {
    const A = await q.join(1, { lockKeys: o.aKeys ?? [GOOGLE] });
    const B = await q.join(2, { lockKeys: o.bKeys ?? [STEAM], ...(o.bTester === undefined ? {} : { tester: o.bTester }) });
    return { A, B };
  };
  it('a member locked while waiting is closed{locked} at the mint; the other is requeued; no room is made', async () => {
    const q = await makeQueue({ env: { QUEUE_LOCK_PEPPER: 'pepper-A' } });
    const { A, B } = await pair(q);
    await q.db.prepare('INSERT INTO queue_lock (lock_key, until, made_at) VALUES (?1, ?2, 1)').bind(GOOGLE, T0 + DAY).run();
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(A.ws, 'closed')?.reason).toBe('locked');
    expect(lastOf(B.ws, 'requeued')).toBeDefined();
    expect(q.rooms.requests).toHaveLength(0);
  });
  it('a lock that has run out does not refuse the mint', async () => {
    const q = await makeQueue({ env: { QUEUE_LOCK_PEPPER: 'pepper-A' } });
    const { A, B } = await pair(q);
    await q.db.prepare('INSERT INTO queue_lock (lock_key, until, made_at) VALUES (?1, ?2, 1)').bind(GOOGLE, T0).run();
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(q.rooms.requests).toHaveLength(1);
  });
  it("under 'open' the mint needs no tester row; under 'testers' it does", async () => {
    const open = await makeQueue({ flag: 'open', env: { QUEUE_LOCK_PEPPER: 'pepper-A' } });
    const a = await pair(open, { bTester: false });
    await open.send(a.A.ws, { t: 'accept' });
    await open.send(a.B.ws, { t: 'accept' });
    expect(open.rooms.requests).toHaveLength(1);
    const narrow = await makeQueue({ flag: 'testers', env: { QUEUE_LOCK_PEPPER: 'pepper-A' } });
    const b = await pair(narrow);
    await narrow.db.prepare("DELETE FROM queue_tester WHERE member_id = 'member-2'").run();
    await narrow.send(b.A.ws, { t: 'accept' });
    await narrow.send(b.B.ws, { t: 'accept' });
    expect(lastOf(b.B.ws, 'closed')?.reason).toBe('switch');
    expect(narrow.rooms.requests).toHaveLength(0);
  });
  it('S2 (review): a member locked by the page whose sign-ins changed (no key matches) is closed{locked} at the mint, until an unlock is the latest row', async () => {
    const q = await makeQueue({ env: { QUEUE_LOCK_PEPPER: 'pepper-A' } });
    const { A, B } = await pair(q, { aKeys: ['f'.repeat(22)] });
    const ins = q.db.prepare("INSERT INTO admin_action (at, admin_id, member_id, action, mode, delta, before, after, reason) VALUES (?1, NULL, 'member-1', 'lock', ?2, ?3, NULL, ?4, 'r')");
    await ins.bind(1, 'lock', 30, T0 + DAY).run();
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(A.ws, 'closed')?.reason).toBe('locked');
    expect(q.rooms.requests).toHaveLength(0);
  });
  it('S2 (review): a later unlock row, or a lock row whose term ended, leaves the mint open', async () => {
    for (const rows of [[['lock', 30, T0 + DAY], ['unlock', null, null]], [['lock', 30, T0]]] as const) {
      const q = await makeQueue({ env: { QUEUE_LOCK_PEPPER: 'pepper-A' } });
      const { A, B } = await pair(q, { aKeys: ['f'.repeat(22)] });
      let at = 1;
      for (const [mode, delta, after] of rows) await q.db.prepare("INSERT INTO admin_action (at, admin_id, member_id, action, mode, delta, before, after, reason) VALUES (?1, NULL, 'member-1', 'lock', ?2, ?3, NULL, ?4, 'r')").bind(at++, mode, delta, after).run();
      await q.send(A.ws, { t: 'accept' });
      await q.send(B.ws, { t: 'accept' });
      expect(q.rooms.requests).toHaveLength(1);
    }
  });
  it("under 'open' a locked tester is still refused at the mint", async () => {
    const q = await makeQueue({ flag: 'open', env: { QUEUE_LOCK_PEPPER: 'pepper-A' } });
    const { A, B } = await pair(q);
    await q.db.prepare('INSERT INTO queue_lock (lock_key, until, made_at) VALUES (?1, ?2, 1)').bind(STEAM, T0 + DAY).run();
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(B.ws, 'closed')?.reason).toBe('locked');
    expect(q.rooms.requests).toHaveLength(0);
  });
  it('the lock keys live in the socket attachment and never in the object\'s SQLite storage', async () => {
    const q = await makeQueue({ env: { QUEUE_LOCK_PEPPER: 'pepper-A' } });
    await pair(q);
    expect(JSON.stringify(q.state.storage.dump())).not.toContain(GOOGLE);
    expect(JSON.stringify([...q.state.storage.kv.entries()])).not.toContain(GOOGLE);
  });
  it('a pairing wake with 20 feasible pairs and lock keys on every entry is still at most 34 D1 statements (17 measured)', async () => {
    const meter = newMeter();
    const raw = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const q = await makeQueue({ db: metered(raw, meter, { limit: 1_000_000 }), flag: 'open', env: { QUEUE_LOCK_PEPPER: 'pepper-A' } });
    const sockets: { ws: { serializeAttachment(v: unknown): void; deserializeAttachment(): unknown } }[] = [];
    for (let i = 0; i < 20; i++) {
      sockets.push(await q.join(2 * i + 1, { net: `na${i}`, lockKeys: [GOOGLE, STEAM, 'k3xxxxxxxxxxxxxxxxxxxx'.slice(0, 22), 'k4xxxxxxxxxxxxxxxxxxxx'.slice(0, 22)] }));
      sockets.push(await q.join(2 * i + 2, { net: `nb${i}`, lockKeys: [GOOGLE, STEAM] }));
    }
    for (const s of sockets) { const x = s.ws.deserializeAttachment() as { offer: { accepted: boolean } }; x.offer.accepted = true; s.ws.serializeAttachment(x); }
    meter.n = 0; meter.log.length = 0;
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();
    expect(q.rooms.requests).toHaveLength(8);
    expect(meter.n, meter.log.join('\n')).toBe(17);
    expect(meter.n).toBeLessThanOrEqual(34);
  });
});
