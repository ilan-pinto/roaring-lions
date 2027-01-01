// GH-687 slice 1: the game Worker's half of a join. Every refusal is read off the fake `QueueIo`, and "no DO request" is a counter on the
// fake `QUEUE`. The statement counts are metered with test-d1-meter.ts, per invocation.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { D1Like, DurableObjectNamespaceLike, Env } from '../d1';
import { ACCOUNTS_MIGRATIONS, TEST_ORIGIN } from '../account/test-kit';
import { SESSION_COOKIE } from '../account/config';
import { openTestD1 } from '../test-d1';
import { metered, newMeter, type Meter } from '../test-d1-meter';
import { handleQueue, QUEUE_PATH, type QueueIo } from './upgrade';
import { resetCasualCache } from './casual-mode';
import { decodeHead, HEAD_HEADER } from './entry';
import { cookieFor, OLD, seedMember, setFlag, T0, until, within } from './test-kit';
import type { ClosedReason } from './protocol';

const URL_ = `${TEST_ORIGIN}${QUEUE_PATH}`;
const io: QueueIo = { refuse: (reason, cookie, until) => Response.json({ refused: reason, cookie, until }) };

function world(extra: Partial<Env> = {}) {
  const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
  const meter: Meter = newMeter();
  const seen: { url: string; headers: [string, string][] }[] = [];
  const QUEUE: DurableObjectNamespaceLike = {
    idFromName: (n) => n,
    get: (id) => ({ async fetch(req) { seen.push({ url: `${req.url}#${String(id)}`, headers: [...req.headers.entries()] }); return new Response('forwarded', { status: 200 }); } }),
  };
  const env = { ACCOUNTS: metered(db, meter), TICKET_SECRET: 'sekrit', QUEUE, QUEUE_LIMIT: { limit: async () => ({ success: true }) }, ...extra } as unknown as Env;
  const ask = (headers: Record<string, string> = {}, now = T0, e: Env = env): Promise<Response> =>
    handleQueue(new Request(URL_, { headers: { origin: TEST_ORIGIN, upgrade: 'websocket', 'cf-connecting-ip': '198.51.100.7', ...headers } }), e, now, io);
  return { db, meter, seen, env, ask };
}
const refused = async (r: Response): Promise<ClosedReason | null> => (r.headers.get('content-type')?.includes('json') === true ? ((await r.json()) as { refused: ClosedReason }).refused : null);

beforeEach(() => resetCasualCache());
afterEach(() => vi.useRealTimers());

describe('before any statement', () => {
  it('a request without the Origin rule is 403 and costs no statement', async () => {
    const w = world();
    const r = await handleQueue(new Request(URL_, { headers: { upgrade: 'websocket' } }), w.env, T0, io);
    expect(r.status).toBe(403);
    expect(w.meter.n).toBe(0);
  });
  it.each(['QUEUE', 'QUEUE_LIMIT', 'ACCOUNTS', 'TICKET_SECRET'] as const)('%s unbound answers 503, never throws', async (k) => {
    const w = world();
    const env = { ...w.env, [k]: undefined } as Env;
    expect((await w.ask({}, T0, env)).status).toBe(503);
  });
  it('QUEUE_LIMIT is spent BEFORE any D1 statement: a refused address costs zero', async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const w = world({ QUEUE_LIMIT: { limit } });
    const r = await w.ask({ cookie: `${SESSION_COOKIE}=x` });
    expect(r.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: '198.51.100.7' });
    expect(w.meter.n).toBe(0);
    expect(w.seen).toHaveLength(0);
  });
  it('a limiter that lets the address through reaches the session read', async () => {
    const w = world();
    expect(await refused(await w.ask())).toBe('signin');
  });
  it('F11: the limiter is keyed on the /64: two IPv6 addresses of one subscriber are ONE key; an IPv4 address is itself', async () => {
    const limit = vi.fn(async () => ({ success: true }));
    const w = world({ QUEUE_LIMIT: { limit } });
    await w.ask({ 'cf-connecting-ip': '2001:db8:0:1:aaaa:bbbb:cccc:dddd' });
    await w.ask({ 'cf-connecting-ip': '2001:db8:0:1:1111:2222:3333:4444' });
    await w.ask({ 'cf-connecting-ip': '198.51.100.9' });
    expect(limit.mock.calls.map((c) => (c as unknown as [{ key: string }])[0].key)).toEqual(['2001:0db8:0000:0001::/64', '2001:0db8:0000:0001::/64', '198.51.100.9']);
  });
});

describe('the member comes from the session cookie only', () => {
  it('a guest is closed{signin} and no object is reached, whatever a header or query says', async () => {
    const w = world();
    await seedMember(w.db, 1);
    await setFlag(w.db, 'testers');
    const r = await handleQueue(new Request(`${URL_}?member=member-1&memberId=member-1`, {
      headers: { origin: TEST_ORIGIN, upgrade: 'websocket', 'x-member-id': 'member-1', 'x-queue-member': 'member-1', 'x-queue-entry': 'forged' },
    }), w.env, T0, io);
    expect(await refused(r)).toBe('signin');
    expect(w.seen).toHaveLength(0);
  });
  it('a dead cookie is closed{signin} too', async () => {
    const w = world();
    expect(await refused(await w.ask({ cookie: `${SESSION_COOKIE}=not-a-session` }))).toBe('signin');
    expect(w.seen).toHaveLength(0);
  });
});

describe('the switch and the allow-list, whatever the age of the account', () => {
  const go = async (flag: string | null, o: { tester?: boolean; createdAt?: number }) => {
    const w = world();
    const id = await seedMember(w.db, 1, { tester: o.tester ?? true, ...(o.createdAt === undefined ? {} : { createdAt: o.createdAt }) });
    if (flag !== null) await setFlag(w.db, flag);
    const cookie = await cookieFor(w.db, id, T0);
    const res = await w.ask({ cookie });
    return { w, reason: await refused(res), res };
  };
  it.each([null, 'closed', 'OPEN', 'yes', ''])('flag %j is closed{switch}, even for a tester', async (flag) => {
    const { w, reason } = await go(flag, {});
    expect(reason).toBe('switch');
    expect(w.seen).toHaveLength(0);
  });
  it.each(['testers', 'open'])('flag %j admits a tester to the object', async (flag) => {
    const { w, reason, res } = await go(flag, {});
    expect(reason).toBeNull();
    expect(await res.text()).toBe('forwarded');
    expect(w.seen).toHaveLength(1);
  });
  it("under 'testers' a non-tester is closed{switch}: the closed queue's own answer", async () => {
    const { reason, w } = await go('testers', { tester: false });
    expect(reason).toBe('switch');
    expect(w.seen).toHaveLength(0);
  });
  it("under 'open' a non-tester is STILL closed{switch}: slice 1 has no open-to-all reading", async () => {
    const { reason, w } = await go('open', { tester: false });
    expect(reason).toBe('switch');
    expect(w.seen).toHaveLength(0);
  });
  it.each([0, 1000, 23 * 3_600_000, 24 * 3_600_000])('an account made %i ms ago is let in: the object is reached', async (ago) => {
    const { reason, w } = await go('testers', { createdAt: T0 - ago });
    expect(reason).toBeNull();
    expect(w.seen).toHaveLength(1);
  });
  it('an account made a second ago still meets the switch and the tester list', async () => {
    for (const [flag, tester] of [[null, true], ['closed', true], ['testers', false]] as const) {
      const { reason, w } = await go(flag, { tester, createdAt: T0 - 1000 });
      expect(reason, `${flag} ${tester}`).toBe('switch');
      expect(w.seen).toHaveLength(0);
    }
  });
});

describe("the day's public cap, read before the object (GH-2892)", () => {
  const DAY = 86_400_000;
  const MIDNIGHT = Date.UTC(2026, 11, 21);   // T0 is 2026-12-20 12:00 UTC
  const spend = (db: D1Like, n: number, day = Math.floor(T0 / DAY), key = 'public') => db.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (\'rooms\', ?3, ?1, ?2)').bind(day, n, key).run();
  const go = async (n: number, o: { flag?: string; tester?: boolean; createdAt?: number; env?: Partial<Env>; day?: number } = {}) => {
    const w = world(o.env);
    const id = await seedMember(w.db, 1, { tester: o.tester ?? true, ...(o.createdAt === undefined ? {} : { createdAt: o.createdAt }) });
    await setFlag(w.db, o.flag ?? 'testers');
    await spend(w.db, n, o.day);
    const res = await w.ask({ cookie: await cookieFor(w.db, id, T0) });
    const body = res.headers.get('content-type')?.includes('json') === true ? ((await res.json()) as { refused: ClosedReason; until?: number }) : null;
    return { w, body };
  };
  it('the 22nd public place spent: the next join is closed{cap} with the time the day resets, and no object is reached', async () => {
    const { w, body } = await go(22);
    expect(body).toMatchObject({ refused: 'cap', until: MIDNIGHT });
    expect(w.seen).toHaveLength(0);
  });
  it('21 places spent: the join still reaches the object (the off-by-one)', async () => {
    const { w, body } = await go(21);
    expect(body).toBeNull();
    expect(w.seen).toHaveLength(1);
  });
  it('yesterday\'s places do not count today', async () => {
    const { body } = await go(22, { day: Math.floor(T0 / DAY) - 1 });
    expect(body).toBeNull();
  });
  it('the cap is the one admitRoom enforces: ROOM_DAY_PUBLIC_CAP lowers it, and it never rises above the total', async () => {
    expect((await go(5, { env: { ROOM_DAY_PUBLIC_CAP: '5' } })).body).toMatchObject({ refused: 'cap' });
    expect((await go(4, { env: { ROOM_DAY_PUBLIC_CAP: '5' } })).body).toBeNull();
    expect((await go(20, { env: { ROOM_DAY_CAP: '20', ROOM_DAY_PUBLIC_CAP: '99' } })).body).toMatchObject({ refused: 'cap' });
  });
  it("the door measures what ADMIT_SQL refuses on: the open places (public + guest) at 30, and the day's total (the legacy row too) at 37, though the public row is not full", async () => {
    const door = async (rows: [string, number][], env: Partial<Env> = {}) => {
      const w = world(env);
      const id = await seedMember(w.db, 1);
      await setFlag(w.db, 'testers');
      for (const [k, n] of rows) await spend(w.db, n, undefined, k);
      const res = await w.ask({ cookie: await cookieFor(w.db, id, T0) });
      return { reason: await refused(res), seen: w.seen.length };
    };
    expect(await door([['public', 21], ['guest', 8]])).toEqual({ reason: null, seen: 1 });          // 29 open: one place left
    expect(await door([['public', 21], ['guest', 9]])).toEqual({ reason: 'cap', seen: 0 });         // 30 open, public 21 under its 22
    expect(await door([['public', 5], ['member', 32]])).toEqual({ reason: 'cap', seen: 0 });        // total 37
    expect(await door([['public', 5], ['member', 31]])).toEqual({ reason: null, seen: 1 });         // total 36
    expect(await door([['public', 5], ['all', 32]])).toEqual({ reason: 'cap', seen: 0 });           // the legacy row is in the total
    expect(await door([['public', 5], ['member', 20]], { ROOM_DAY_CAP: '25' })).toEqual({ reason: 'cap', seen: 0 });   // a lowered total
    expect(await door([['public', 5], ['guest', 5]], { ROOM_DAY_OPEN_CAP: '10' })).toEqual({ reason: 'cap', seen: 0 });
  });
  it("under 'testers' a non-tester with the day spent is closed{switch}, and so is one made a second ago: never cap", async () => {
    expect((await go(22, { tester: false })).body).toMatchObject({ refused: 'switch' });
    expect((await go(22, { tester: false, createdAt: T0 - 1000 })).body).toMatchObject({ refused: 'switch' });
    expect((await go(22, { tester: false, createdAt: T0 - 1000 })).body?.until).toBeUndefined();
  });
  it('an account made a second ago meets the day like any other: closed{cap} with the time once it is spent, let in before', async () => {
    const spent = await go(22, { createdAt: T0 - 1000 });
    expect(spent.body).toMatchObject({ refused: 'cap', until: MIDNIGHT });
    expect(spent.w.seen).toHaveLength(0);
    const free = await go(21, { createdAt: T0 - 1000 });
    expect(free.body).toBeNull();
    expect(free.w.seen).toHaveLength(1);
  });
  it('the cap read adds no statement: a refused join and an admitted one cost the same 3 here, inside the 7', async () => {
    const spent = await go(22);
    const free = await go(0);
    const cost = (w: { meter: Meter }) => w.meter.n;
    expect(cost(spent.w)).toBe(cost(free.w));
    expect(spent.w.meter.n).toBe(3);   // the session 1, the flag 1, eligibility 1 (no identity read: no pepper; no sliding refresh: not due)
  });
});

describe("GH-2910: an address's public matches today, read before the object in the same statement", () => {
  const DAY = 86_400_000;
  const TODAY = Math.floor(T0 / DAY);
  const MIDNIGHT = Date.UTC(2026, 11, 21);   // T0 is 2026-12-20 12:00 UTC
  // The address's two day keys, as the object receives them (read from the head the door forwards, not recomputed here).
  async function keysOf(ip: string): Promise<{ netKey: string; netPrev: string }> {
    const w = world();
    const id = await seedMember(w.db, 1);
    await setFlag(w.db, 'testers');
    await w.ask({ cookie: await cookieFor(w.db, id, T0), 'cf-connecting-ip': ip });
    const h = decodeHead(new Map(w.seen[0]?.headers).get(HEAD_HEADER) ?? '');
    if (h === null) throw new Error('no head');
    return { netKey: h.netKey, netPrev: h.netPrev ?? '' };
  }
  const go = async (rows: [string, number, number][], ip = '198.51.100.7', member: { createdAt?: number } = {}) => {
    const w = world();
    const id = await seedMember(w.db, 1, member);
    await setFlag(w.db, 'testers');
    for (const [key, day, n] of rows) await w.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('queue-ip', ?, ?, ?)").bind(key, day, n).run();
    const res = await w.ask({ cookie: await cookieFor(w.db, id, T0), 'cf-connecting-ip': ip });
    const body = res.headers.get('content-type')?.includes('json') === true ? ((await res.json()) as { refused: ClosedReason; until?: number }) : null;
    return { w, body };
  };
  it('6 today: closed{daily} with the time the day resets, no object reached, and the same 3 statements as an admitted join', async () => {
    const k = await keysOf('198.51.100.7');
    const six = await go([[k.netKey, TODAY, 6]]);
    expect(six.body).toMatchObject({ refused: 'daily', until: MIDNIGHT });
    expect(six.w.seen).toHaveLength(0);
    expect(six.w.meter.n).toBe(3);
    const five = await go([[k.netKey, TODAY, 5]]);
    expect(five.body).toBeNull();
    expect(five.w.seen).toHaveLength(1);
    expect(five.w.meter.n).toBe(3);
  });
  it("GH-3253, the order at the door: a day whose places are spent is told 'cap', not 'daily', when both hold", async () => {
    const k = await keysOf('198.51.100.7');
    const w = world();
    const cookie = await cookieFor(w.db, await seedMember(w.db, 1), T0);
    await setFlag(w.db, 'testers');
    const row = (scope: string, key: string) => w.db.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?1, ?2, ?3, 99)').bind(scope, key, TODAY).run();
    await row('queue-ip', k.netKey);
    expect(await refused(await w.ask({ cookie }))).toBe('daily');   // the address alone
    await row('rooms', 'public');
    expect(await refused(await w.ask({ cookie }))).toBe('cap');     // both
    expect(w.seen).toHaveLength(0);
  });
  it("an account made a second ago meets its address's count too: 6 today is closed{daily}, 5 is let in", async () => {
    const k = await keysOf('198.51.100.7');
    const fresh = { createdAt: T0 - 1000 };
    expect((await go([[k.netKey, TODAY, 6]], undefined, fresh)).body).toMatchObject({ refused: 'daily', until: MIDNIGHT });
    expect((await go([[k.netKey, TODAY, 5]], undefined, fresh)).body).toBeNull();
  });
  it("rooms minted today under yesterday's key (entries that joined before 00:00) count too: 3 + 3 is 6", async () => {
    const k = await keysOf('198.51.100.7');
    expect(k.netPrev).not.toBe(k.netKey);
    expect((await go([[k.netKey, TODAY, 3], [k.netPrev, TODAY, 3]])).body).toMatchObject({ refused: 'daily' });
    expect((await go([[k.netKey, TODAY, 3], [k.netPrev, TODAY, 2]])).body).toBeNull();
  });
  it("yesterday's count and another address's do not count", async () => {
    const k = await keysOf('198.51.100.7');
    const other = await keysOf('203.0.113.5');
    expect((await go([[k.netKey, TODAY - 1, 6], [other.netKey, TODAY, 6]])).body).toBeNull();
  });
  it('an IPv6 address counts as its /64', async () => {
    const k = await keysOf('2001:db8:0:1:aaaa:bbbb:cccc:dddd');
    expect((await go([[k.netKey, TODAY, 6]], '2001:db8:0:1:1111:2222:3333:4444')).body).toMatchObject({ refused: 'daily' });
    expect((await go([[k.netKey, TODAY, 6]], '2001:db8:0:2:1111:2222:3333:4444')).body).toBeNull();
  });
});

describe('fail closed', () => {
  it('a D1 error refuses the join with closed{unavailable} and never reaches the object', async () => {
    const w = world();
    const id = await seedMember(w.db, 1);
    await setFlag(w.db, 'testers');
    const cookie = await cookieFor(w.db, id, T0);
    w.db.raw.exec('DROP TABLE queue_tester');
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await refused(await w.ask({ cookie }))).toBe('unavailable');
    expect(w.seen).toHaveLength(0);
    err.mockRestore();
  });
  it('a D1 read that never answers is closed{unavailable} after the timeout', async () => {
    vi.useFakeTimers();
    const hang: D1Like = { prepare: () => ({ bind() { return this; }, run: () => new Promise(() => undefined), all: () => new Promise(() => undefined), first: () => new Promise(() => undefined) }), batch: () => new Promise(() => undefined) };
    const w = world();
    const env = { ...w.env, ACCOUNTS: hang } as Env;
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const p = w.ask({ cookie: `${SESSION_COOKIE}=anything` }, T0, env);
    await vi.advanceTimersByTimeAsync(2600);
    expect(await refused(await p)).toBe('unavailable');
    expect(w.seen).toHaveLength(0);
    err.mockRestore();
  });
});

describe('GH-2692: the wait helpers wait for the event, bounded by wall time', () => {
  it('within resolves with the value once the promise settles, and passes its rejection through', async () => {
    expect(await within(new Promise<number>((r) => setImmediate(() => r(7))), 'seven')).toBe(7);
    await expect(within(Promise.reject(new Error('boom')), 'boom')).rejects.toThrow('boom');
  });
  it('within and until throw, naming the event, once the wall-time bound passes', async () => {
    await expect(within(new Promise<void>(() => undefined), 'the object was reached', 50)).rejects.toThrow('the object was reached: not within 50 ms of wall time');
    await expect(until(() => false, 'the room was made', 50)).rejects.toThrow('the room was made: not within 50 ms of wall time');
  });
  it('both still poll and time out under the full default fakes of vitest (setImmediate and Date included)', async () => {
    vi.useFakeTimers();
    try {
      let flag = false;
      void Promise.resolve().then(() => { flag = true; });
      await until(() => flag, 'a microtask ran');
      await expect(within(new Promise<void>(() => undefined), 'never', 50)).rejects.toThrow('never: not within 50 ms of wall time');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('GH-2726: a refused join logs no stored text', () => {
  /** A real `JSON.parse` failure on a stored row that names a member: V8 quotes the row in its message. */
  const parseFailure = (): Error => { try { JSON.parse('dana@x.com, Herzl 12'); } catch (e) { if (e instanceof Error) return e; } throw new Error('it parsed'); };
  /** What `errorSummary` keeps: the name, and the message up to its first quote. A literal. */
  const SUMMARY = 'SyntaxError: Unexpected token …';
  afterEach(() => { vi.restoreAllMocks(); });

  it('the accounts database fails: the line is the summary', async () => {
    expect(parseFailure().message, 'the fixture is a real leak').toContain('dana@x.com');
    const w = world();
    const id = await seedMember(w.db, 1);
    await setFlag(w.db, 'testers');
    const cookie = await cookieFor(w.db, id, T0);
    const fail = (): Promise<never> => Promise.reject(parseFailure());
    const bad = { bind: () => bad, first: fail, all: fail, run: fail };
    const real = w.env.ACCOUNTS as D1Like;
    const env = { ...w.env, ACCOUNTS: { ...real, prepare: (sql: string) => (sql.includes('queue_tester') ? bad : real.prepare(sql)), batch: real.batch.bind(real) } } as Env;
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await refused(await w.ask({ cookie }, T0, env))).toBe('unavailable');
    const head = 'queue: the upgrade could not read the accounts database, join refused';
    expect(err.mock.calls.filter((c) => c[0] === head)).toEqual([[head, SUMMARY]]);
  });

  it('the object fails: the line is the summary', async () => {
    const w = world();
    const id = await seedMember(w.db, 1);
    await setFlag(w.db, 'testers');
    const cookie = await cookieFor(w.db, id, T0);
    const QUEUE: DurableObjectNamespaceLike = { idFromName: (n) => n, get: () => ({ fetch: () => Promise.reject(parseFailure()) }) };
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await refused(await w.ask({ cookie }, T0, { ...w.env, QUEUE } as Env))).toBe('unavailable');
    const head = 'queue: the object did not answer, join refused';
    expect(err.mock.calls.filter((c) => c[0] === head)).toEqual([[head, SUMMARY]]);
  });
});

describe('GH-2234 N5: the forward to the object is bounded and fails closed', () => {
  /** The object never answers. The fake clock is advanced only once the stub's `fetch` has been REACHED (GH-2692: the wait is
   *  for that event, under a wall-time bound, never a count of event-loop turns, which a slow shard ran through before the real
   *  async D1 and HMAC phase was done, so the clock fired the earlier step's timeout instead). */
  async function hungForward(): Promise<{ reason: string | null; reached: number }> {
    const w = world();
    const id = await seedMember(w.db, 1);
    await setFlag(w.db, 'testers');
    const cookie = await cookieFor(w.db, id, T0);
    let reached = 0;
    let onReached: () => void = () => undefined;
    const reachedNow = new Promise<void>((r) => { onReached = r; });
    const QUEUE: DurableObjectNamespaceLike = { idFromName: (n) => n, get: () => ({ fetch: () => { reached++; onReached(); return new Promise<Response>(() => undefined); } }) };
    const env = { ...w.env, QUEUE } as Env;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const p = w.ask({ cookie }, T0, env);
      await within(reachedNow, 'the upgrade reached the object');
      await vi.advanceTimersByTimeAsync(2600);
      return { reason: await refused(await p), reached };
    } finally {
      err.mockRestore();
      vi.useRealTimers();
    }
  }
  it('an object that never answers is closed{unavailable} after the timeout, not a hung upgrade', async () => {
    const r = await hungForward();
    expect(r.reason).toBe('unavailable');
    expect(r.reached, 'the refusal came from the forward, not an earlier step').toBe(1);
  });
  it('the same when hashing is starved of event-loop turns, as on a slow shard (GH-2692)', async () => {
    const sign = crypto.subtle.sign.bind(crypto.subtle);
    const spy = vi.spyOn(crypto.subtle, 'sign').mockImplementation(async (...a: Parameters<typeof crypto.subtle.sign>) => {
      for (let i = 0; i < 2000; i++) await new Promise((r) => setImmediate(r));
      return sign(...a);
    });
    try {
      const r = await hungForward();
      expect(r.reason).toBe('unavailable');
      expect(r.reached, 'the refusal came from the forward, not an earlier step').toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('statements on the upgrade (at most 7; the design budget)', () => {
  // The budget itself, at the upgrade's worst case (an admitted member, a due sliding refresh, an uncached flag). A check of its
  // own, so that it can fail on its own: splitting the eligibility read into its parts (three more statements) makes 8, red here.
  it('the worst-case admitted upgrade spends at most 7 statements (the design budget, a literal)', async () => {
    const w = world();
    const id = await seedMember(w.db, 1);
    await setFlag(w.db, 'testers');
    const cookie = await cookieFor(w.db, id, T0);
    w.meter.n = 0; w.meter.log.length = 0;
    expect(await refused(await w.ask({ cookie }, T0 + 2 * 86_400_000))).toBeNull();
    expect(w.meter.n, w.meter.log.join('\n')).toBeLessThanOrEqual(7);
  });
  it('a due session refresh, an uncached flag and the eligibility read: 5 statements; the next upgrade reads no flag', async () => {
    const w = world();
    const id = await seedMember(w.db, 1);
    await setFlag(w.db, 'testers');
    const cookie = await cookieFor(w.db, id, T0);
    const later = T0 + 2 * 86_400_000;   // a UTC day on: the sliding refresh is due (a batch of 2)
    w.meter.n = 0; w.meter.log.length = 0;
    expect(await refused(await w.ask({ cookie }, later))).toBeNull();
    expect(w.meter.n).toBe(5);
    expect(w.meter.log.filter((l) => l.includes('FROM flags'))).toHaveLength(1);
    // The second upgrade inside 60 s: the flag is cached, the refresh is done.
    w.meter.n = 0; w.meter.log.length = 0;
    expect(await refused(await w.ask({ cookie }, later + 5000))).toBeNull();
    expect(w.meter.log.filter((l) => l.includes('FROM flags'))).toHaveLength(0);
    expect(w.meter.n).toBe(2);
    // After 60 s the cache is stale and the flag is read again.
    w.meter.n = 0; w.meter.log.length = 0;
    await w.ask({ cookie }, later + 61_000);
    expect(w.meter.log.filter((l) => l.includes('FROM flags'))).toHaveLength(1);
  });
  it('a refusal reads no more than it must: a guest 0, a closed switch 2', async () => {
    const w = world();
    const id = await seedMember(w.db, 1);
    w.meter.n = 0;
    await w.ask();
    expect(w.meter.n).toBe(0);
    const cookie = await cookieFor(w.db, id, T0);
    w.meter.n = 0;
    expect(await refused(await w.ask({ cookie }))).toBe('switch');
    expect(w.meter.n).toBe(2);
  });
});

describe('what reaches the object', () => {
  it('a request of FRESH headers: no client header, forged member, band or address reaches the entry', async () => {
    const w = world();
    const id = await seedMember(w.db, 1);
    await setFlag(w.db, 'testers');
    const cookie = await cookieFor(w.db, id, T0);
    await w.ask({
      cookie, 'x-member-id': 'member-evil', 'x-queue-band': '4', 'x-queue-net': 'victim', [HEAD_HEADER]: 'forged-by-the-client', 'x-forwarded-for': '203.0.113.9', 'sec-websocket-key': 'abc',
    });
    expect(w.seen).toHaveLength(1);
    const names = (w.seen[0] as { headers: [string, string][] }).headers.map(([k]) => k).sort();
    expect(names).toEqual(['upgrade', 'x-queue-entry']);
    const head = decodeHead((w.seen[0] as { headers: [string, string][] }).headers.find(([k]) => k === 'x-queue-entry')?.[1] ?? null);
    expect(head?.memberId).toBe('member-1');
    expect(head?.band).toBe(0);
    expect(head?.member.publicId).toBe('PUB00001');
    expect(w.seen[0]?.url).toBe('https://mm/ws#mm:casual');
  });

  it('GH-2234 6b: the entry carries yesterday\'s key as well, and one address\'s today at 23:59 is its yesterday at 00:01', async () => {
    const heads: (ReturnType<typeof decodeHead>)[] = [];
    const edge = Math.floor(T0 / 86_400_000) * 86_400_000 + 86_400_000;   // the next 00:00 UTC
    for (const at of [edge - 60_000, edge + 60_000]) {
      const w = world();
      const id = await seedMember(w.db, 1);
      await setFlag(w.db, 'testers');
      await w.ask({ cookie: await cookieFor(w.db, id, at), 'cf-connecting-ip': '198.51.100.7' }, at);
      heads.push(decodeHead((w.seen[0] as { headers: [string, string][] }).headers.find(([k]) => k === 'x-queue-entry')?.[1] ?? null));
    }
    expect(heads[0]?.netKey, 'two days, two keys').not.toBe(heads[1]?.netKey);
    expect(heads[1]?.netPrev, 'the later entry\'s yesterday is the earlier entry\'s today').toBe(heads[0]?.netKey);
  });
  it('the address key is the day-keyed hash of the /64 for IPv6 and of the address for IPv4, never the address', async () => {
    const keys: string[] = [];
    for (const ip of ['198.51.100.7', '198.51.100.8', '2001:db8:1:2::1', '2001:DB8:1:2:ffff::9', '2001:db8:1:3::1']) {
      const w = world();
      const id = await seedMember(w.db, 1);
      await setFlag(w.db, 'testers');
      await w.ask({ cookie: await cookieFor(w.db, id, T0), 'cf-connecting-ip': ip });
      const head = decodeHead((w.seen[0] as { headers: [string, string][] }).headers.find(([k]) => k === 'x-queue-entry')?.[1] ?? null);
      keys.push(head?.netKey ?? '');
      expect(head?.netKey).not.toContain(ip);
    }
    expect(keys[2]).toBe(keys[3]);                      // one /64
    expect(keys[2]).not.toBe(keys[4]);                  // another /64
    expect(keys[0]).not.toBe(keys[1]);                  // two IPv4 addresses
    expect(new Set(keys).size).toBe(4);
  });
});

describe('what the entry carries: newcomer, band', () => {
  const headFor = async (setup: (db: D1Like, id: string) => Promise<void>, o: Parameters<typeof seedMember>[2] = {}) => {
    const w = world();
    const id = await seedMember(w.db, 1, o);
    await setup(w.db, id);
    await setFlag(w.db, 'testers');
    await w.ask({ cookie: await cookieFor(w.db, id, T0) });
    return decodeHead((w.seen[0] as { headers: [string, string][] }).headers.find(([k]) => k === 'x-queue-entry')?.[1] ?? null);
  };
  const none = async (): Promise<void> => undefined;
  it('3 agreed wins leave the pool; 2 agreed wins and 5 disagreed ones do not (only AGREED rows count)', async () => {
    expect((await headFor(none, { wins: 3 }))?.newcomer).toBe(false);
    expect((await headFor(none, { wins: 2, winsDisagreed: 5 }))?.newcomer).toBe(true);
    expect((await headFor(none, { wins: 2 }))?.member.record).toEqual({ won: 2, lost: 0, drawn: 0 });
  });
  it('5 agreed games leave the pool whoever won; 4 do not', async () => {
    expect((await headFor(none, { wins: 1, lossesAgreed: 4 }))?.newcomer).toBe(false);
    expect((await headFor(none, { wins: 1, lossesAgreed: 3 }))?.newcomer).toBe(true);
  });
  const brigade = (paid: Record<string, number>) => async (db: D1Like, id: string): Promise<void> => {
    await db.prepare(`INSERT INTO brigade_state (member_id, paid, campaign_paid, unlocks, upgrades, picks, legacy, updated_at) VALUES (?1, ?2, '{}', '[]', '{}', '{}', '{}', 1)`).bind(id, JSON.stringify(paid)).run();
  };
  it('the band is the service record cut into five: 0 credits band 0, the whole ladder band 4', async () => {
    expect((await headFor(none))?.band).toBe(0);
    expect((await headFor(brigade({ a: 2234 })))?.band).toBe(0);
    expect((await headFor(brigade({ a: 2235 })))?.band).toBe(1);
    expect((await headFor(brigade({ a: 5000, b: 5000 })))?.band).toBe(4);
    expect((await headFor(brigade({ a: 99999 })))?.band).toBe(4);
    expect((await headFor(brigade({ a: -500, b: 'x' as unknown as number })))?.band).toBe(0);
  });
  it('with no brigade_state row the stored campaign\'s brigade is read', async () => {
    const camp = async (db: D1Like, id: string): Promise<void> => {
      await db.prepare(`INSERT INTO campaign_state (member_id, ledger, brigade, bytes, updated_at) VALUES (?1, '{}', ?2, 10, 1)`).bind(id, JSON.stringify({ paid: { a: 6800 } })).run();
    };
    expect((await headFor(camp))?.band).toBe(3);
  });
  it('a malformed brigade body reads as band 0 and never throws', async () => {
    const bad = async (db: D1Like, id: string): Promise<void> => {
      await db.prepare(`INSERT INTO campaign_state (member_id, ledger, brigade, bytes, updated_at) VALUES (?1, '{}', ?2, 10, 1)`).bind(id, '{"paid": [1,2').run();
    };
    expect((await headFor(bad))?.band).toBe(0);
  });
  // GH-2715 (F3 of the PR 2697 read): a `brigade_state.paid` that is not a JSON object read as no credits, band 0. Now it is
  // the GH-2482 contract's unreadable row: the join is refused `unavailable`, nothing reaches the object, and the log names the
  // member, the column and its length, never its text.
  it('an unreadable brigade_state.paid refuses the join unavailable, reaches no object, and logs no stored text', async () => {
    for (const paid of ['dana: not json', '[1,2]', '"text"', '7', 'null', '', '-5', '1.5', 'NaN', '{"a": 1', '{"dana":']) {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const w = world();
        const id = await seedMember(w.db, 1);
        await w.db.prepare(`INSERT INTO brigade_state (member_id, paid, campaign_paid, unlocks, upgrades, picks, legacy, updated_at) VALUES (?1, ?2, '{}', '[]', '{}', '{}', '{}', 1)`).bind(id, paid).run();
        await setFlag(w.db, 'testers');
        const res = await w.ask({ cookie: await cookieFor(w.db, id, T0) });
        expect(await refused(res), paid).toBe('unavailable');
        expect(w.seen, paid).toHaveLength(0);
        const line = errors.mock.calls.find((c) => c[0] === 'brigade_state row does not read back');
        expect(line, paid).toEqual(['brigade_state row does not read back', id, 'paid', 'shape', paid.length]);
        expect(errors.mock.calls.flat().join(' '), paid).not.toContain('dana');
      } finally {
        errors.mockRestore();
      }
    }
  });
  // GH-2726: the unreadable-paid column reads `length(paid)` with no COALESCE (PR 2724), right only while `paid` is NOT NULL:
  // a NULL would read as a good column. The migration's constraint is pinned here, by the column and by a refused NULL.
  it('brigade_state.paid is TEXT NOT NULL: the eligibility read takes a NULL for granted', async () => {
    const w = world();
    const col = w.db.raw.prepare("SELECT type, \"notnull\" AS nn FROM pragma_table_info('brigade_state') WHERE name = 'paid'").get() as { type: string; nn: number } | undefined;
    expect(col).toEqual({ type: 'TEXT', nn: 1 });
    const id = await seedMember(w.db, 1);
    expect(() => w.db.raw.prepare("INSERT INTO brigade_state (member_id, paid, campaign_paid) VALUES (?, NULL, '{}')").run(id)).toThrow(/NOT NULL constraint failed: brigade_state\.paid/);
  });

  it('control: an empty and a good paid object still read as their band', async () => {
    expect((await headFor(brigade({})))?.band).toBe(0);
    expect((await headFor(brigade({ a: 6800 })))?.band).toBe(3);
  });
  it('is old enough: the seeded accounts are 10 days old', () => { expect(T0 - OLD).toBe(10 * 86_400_000); });
});
