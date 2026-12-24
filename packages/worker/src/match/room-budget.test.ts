// GH-687 P0, the room budget breaker: past the day's cap a new room is a 503, and a public room stops first.
import { describe, expect, it, vi } from 'vitest';
import type { D1Like, Env } from '../d1';
import { openTestD1 } from '../test-d1';
import { ACCOUNTS_MIGRATIONS } from '../account/test-kit';
import { DAY_MS } from '../rate-day';
import { handleMatch } from './routes';
import { admitRoom, refundRoom, ROOM_BUDGET_SCOPE, ROOM_MEMBER_KEY, ROOM_BUDGET_TIMEOUT_MS, ROOM_DAY_CAP_DEFAULT, ROOM_DAY_GUEST_CAP_DEFAULT, ROOM_DAY_IP_CAP_DEFAULT, ROOM_DAY_OPEN_CAP_DEFAULT, ROOM_DAY_PUBLIC_CAP_DEFAULT, ROOM_IP_SCOPE, roomCaps, secondsToReset } from './room-budget';

const NOW = 1_790_000_000_000;
const ORIGIN = 'https://roaring-lions.pint12.workers.dev';
const db = (): D1Like & { raw: ReturnType<typeof openTestD1>['raw'] } => openTestD1({ dir: ACCOUNTS_MIGRATIONS });
/** The day's total: every `rooms` row (GH-2879: one row a kind). */
const countOf = (d: ReturnType<typeof db>): number => (d.raw.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM rate_day WHERE scope = ?').get(ROOM_BUDGET_SCOPE) as { n: number }).n;

describe('the caps', () => {
  it('default to 37 rooms, 30 open, 22 public and 8 guest, and a bad value is the default, never zero (GH-2154: the design bound is 37.6; GH-2879: Q3)', () => {
    expect(roomCaps({})).toEqual({ cap: 37, openCap: 30, publicCap: 22, guestCap: 8, ipCap: 10, guestIpCap: 3 });
    expect([ROOM_DAY_CAP_DEFAULT, ROOM_DAY_OPEN_CAP_DEFAULT, ROOM_DAY_PUBLIC_CAP_DEFAULT, ROOM_DAY_GUEST_CAP_DEFAULT, ROOM_DAY_IP_CAP_DEFAULT]).toEqual([37, 30, 22, 8, 10]);
    for (const bad of ['', '0', '-3', '2.5', 'abc', '1e3', '9999999', ' 4']) {
      expect(roomCaps({ ROOM_DAY_CAP: bad }).cap, bad).toBe(37);
      expect(roomCaps({ ROOM_DAY_GUEST_CAP: bad }).guestCap, bad).toBe(8);
      expect(roomCaps({ ROOM_DAY_OPEN_CAP: bad }).openCap, bad).toBe(30);
    }
    expect(roomCaps({ ROOM_DAY_CAP: '12', ROOM_DAY_OPEN_CAP: '9', ROOM_DAY_PUBLIC_CAP: '5', ROOM_DAY_GUEST_CAP: '3' })).toEqual({ cap: 12, openCap: 9, publicCap: 5, guestCap: 3, ipCap: 10, guestIpCap: 2 });
  });
  it('never let a sub-cap pass the cap it sits under', () => {
    // The open places are at most 30/37 of the total (at least 1): floor(10 x 30 / 37) = 8, floor(4 x 30 / 37) = 3, 1 of 1.
    expect(roomCaps({ ROOM_DAY_CAP: '10', ROOM_DAY_PUBLIC_CAP: '30', ROOM_DAY_GUEST_CAP: '30' })).toEqual({ cap: 10, openCap: 8, publicCap: 8, guestCap: 8, ipCap: 10, guestIpCap: 3 });
    expect(roomCaps({ ROOM_DAY_CAP: '4' })).toEqual({ cap: 4, openCap: 3, publicCap: 3, guestCap: 3, ipCap: 10, guestIpCap: 2 });
    expect(roomCaps({ ROOM_DAY_CAP: '1' })).toEqual({ cap: 1, openCap: 1, publicCap: 1, guestCap: 1, ipCap: 10, guestIpCap: 1 });
    expect(roomCaps({ ROOM_DAY_CAP: '20', ROOM_DAY_OPEN_CAP: '30' }).openCap).toBe(16);
    expect(roomCaps({ ROOM_DAY_OPEN_CAP: '6' })).toEqual({ cap: 37, openCap: 6, publicCap: 6, guestCap: 6, ipCap: 10, guestIpCap: 3 });
    // GH-2891: the guests' per-address cap is a whole number like the rest, a bad one is 3, and it is never above everyone's.
    for (const bad of ['', '0', '-1', 'x', '2.5', '1e3']) expect(roomCaps({ ROOM_DAY_GUEST_IP_CAP: bad }).guestIpCap, bad).toBe(3);
    expect(roomCaps({ ROOM_DAY_GUEST_IP_CAP: '5' }).guestIpCap).toBe(5);
    // Never above everyone's 10, and always under the guest places: 8 asked is 7, and a lowered guest cap lowers it too.
    expect(roomCaps({ ROOM_DAY_GUEST_IP_CAP: '50' }).guestIpCap).toBe(7);
    expect(roomCaps({ ROOM_DAY_GUEST_IP_CAP: '8' }).guestIpCap).toBe(7);
    expect(roomCaps({ ROOM_DAY_GUEST_IP_CAP: '50', ROOM_DAY_GUEST_CAP: '20', ROOM_DAY_OPEN_CAP: '30' }).guestIpCap).toBe(10);
    expect(roomCaps({ ROOM_DAY_GUEST_CAP: '2' })).toMatchObject({ guestCap: 2, guestIpCap: 1 });
    expect(roomCaps({ ROOM_DAY_IP_CAP: '2' })).toMatchObject({ ipCap: 2, guestIpCap: 2 });
  });
});

describe('admitRoom', () => {
  it('admits rooms up to the cap and refuses the next: with a cap of 2, the third fails, and a refusal counts nothing', async () => {
    const d = db();
    const env = { ACCOUNTS: d, ROOM_DAY_CAP: '2' };
    expect((await admitRoom(env, 'member', NOW)).ok).toBe(true);
    expect((await admitRoom(env, 'member', NOW)).ok).toBe(true);
    expect((await admitRoom(env, 'member', NOW)).ok).toBe(false);
    expect((await admitRoom(env, 'member', NOW)).ok).toBe(false);
    expect(countOf(d)).toBe(2);
  });

  it('counts a UTC day and starts again at 00:00 UTC; seconds to the reset are read off the same clock', async () => {
    const d = db();
    const env = { ACCOUNTS: d, ROOM_DAY_CAP: '1' };
    const lastSecond = (Math.floor(NOW / DAY_MS) + 1) * DAY_MS - 1000;
    expect((await admitRoom(env, 'member', lastSecond)).ok).toBe(true);
    expect((await admitRoom(env, 'member', lastSecond + 500)).ok).toBe(false);
    expect(secondsToReset(lastSecond)).toBe(1);
    expect((await admitRoom(env, 'member', lastSecond + 1000)).ok).toBe(true);
    expect(secondsToReset(lastSecond + 1000)).toBe(86_400);
  });

  it('fails open: with no accounts database, or a failing one, the room is admitted and the fault is logged', async () => {
    expect((await admitRoom({}, 'member', NOW)).ok).toBe(true);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = { prepare: () => { throw new Error('d1 down'); } } as unknown as D1Like;
    expect((await admitRoom({ ACCOUNTS: broken, ROOM_DAY_CAP: '1' }, 'member', NOW)).ok).toBe(true);
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it('gives one address a few rooms a day, so one client cannot spend the day: the third from one IP is refused while another IP is admitted, and a refusal counts nothing at the total', async () => {
    const d = db();
    const env = { ACCOUNTS: d, TICKET_SECRET: 'secret', ROOM_DAY_CAP: '10', ROOM_DAY_IP_CAP: '2' };
    expect([(await admitRoom(env, 'member', NOW, '203.0.113.9')).ok, (await admitRoom(env, 'member', NOW, '203.0.113.9')).ok, (await admitRoom(env, 'member', NOW, '203.0.113.9')).ok]).toEqual([true, true, false]);
    expect(countOf(d)).toBe(2);
    expect((await admitRoom(env, 'member', NOW, '198.51.100.7')).ok).toBe(true);
    expect(countOf(d)).toBe(3);
  });

  it('keeps no address: the per-IP row is keyed by a hash, and the raw IP is in no row', async () => {
    const d = db();
    await admitRoom({ ACCOUNTS: d, TICKET_SECRET: 'secret' }, 'member', NOW, '203.0.113.9');
    const rows = d.raw.prepare('SELECT scope, key, n FROM rate_day ORDER BY scope').all() as { scope: string; key: string; n: number }[];
    expect(rows.map((r) => r.scope)).toEqual([ROOM_BUDGET_SCOPE, ROOM_IP_SCOPE]);
    expect(JSON.stringify(rows)).not.toContain('203.0.113.9');
    expect(rows[1].key).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('gives a place back when a created room is never made, and never goes below zero', async () => {
    const d = db();
    const env = { ACCOUNTS: d, TICKET_SECRET: 'secret', ROOM_DAY_CAP: '1' };
    const t = await admitRoom(env, 'member', NOW, '203.0.113.9');
    expect(t.ok).toBe(true);
    expect((await admitRoom(env, 'member', NOW, '198.51.100.7')).ok).toBe(false);
    await refundRoom(env, t.ticket, NOW);
    expect(countOf(d)).toBe(0);
    expect((await admitRoom(env, 'member', NOW, '198.51.100.7')).ok).toBe(true);
    await refundRoom(env, t.ticket, NOW);
    await refundRoom(env, t.ticket, NOW);
    expect(countOf(d)).toBe(0);
  });

  it('gives up on a count that hangs and admits the room, after the timeout and not before', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const hung = { prepare: () => ({ bind: () => ({ first: () => new Promise(() => undefined), run: () => new Promise(() => undefined) }) }) } as unknown as D1Like;
    let got: boolean | null = null;
    const p = admitRoom({ ACCOUNTS: hung, ROOM_DAY_CAP: '1' }, 'member', NOW).then((r) => { got = r.ok; });
    await vi.advanceTimersByTimeAsync(ROOM_BUDGET_TIMEOUT_MS - 1);
    expect(got).toBeNull();
    await vi.advanceTimersByTimeAsync(2);
    await p;
    expect(got).toBe(true);
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
    vi.useRealTimers();
  });

  it('stores a count and nothing else: one row, no code, no player, no address', async () => {
    const d = db();
    await admitRoom({ ACCOUNTS: d }, 'member', NOW);
    expect(d.raw.prepare('SELECT scope, key, n FROM rate_day').all()).toEqual([{ scope: 'rooms', key: 'member', n: 1 }]);
  });
});

describe('a fail-open admission is never refunded (GH-2457)', () => {
  const ipCountOf = (d: ReturnType<typeof db>): number => (d.raw.prepare('SELECT n FROM rate_day WHERE scope = ?').get(ROOM_IP_SCOPE) as { n: number } | undefined)?.n ?? 0;
  /** The real in-memory database, with a switch that makes `prepare` throw, and a hook that fires on every bind. */
  function flaky(d: ReturnType<typeof db>, onBind?: (scope: unknown, sql: string) => void) {
    const state = { down: false };
    const wrapped = {
      prepare: (sql: string) => {
        if (state.down) throw new Error('d1 down');
        const st = d.prepare(sql);
        return { ...st, bind: (...a: unknown[]) => { onBind?.(a[0], sql); return st.bind(...a); } };
      },
      batch: d.batch.bind(d),
    } as unknown as D1Like;
    return { wrapped, state };
  }

  it('a counted room, then a fail-open admission (prepare throws): the second one\'s refund leaves the day count at 1', async () => {
    const d = db();
    const f = flaky(d);
    const env = { ACCOUNTS: f.wrapped, ROOM_DAY_CAP: '5' };
    const first = await admitRoom(env, 'member', NOW);
    expect(first.ticket.key).toBe(ROOM_MEMBER_KEY);
    f.state.down = true;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const open = await admitRoom(env, 'member', NOW);
    spy.mockRestore();
    expect(open.ok).toBe(true);
    expect(open.ticket).toEqual({ ip: null, key: null });
    f.state.down = false;
    await refundRoom(env, open.ticket, NOW);
    expect(countOf(d)).toBe(1);
  });

  it('a timed-out admission likewise: its refund leaves the day count at 1', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const d = db();
    expect((await admitRoom({ ACCOUNTS: d, ROOM_DAY_CAP: '5' }, 'member', NOW)).ticket.key).toBe(ROOM_MEMBER_KEY);
    const hung = { prepare: () => ({ bind: () => ({ first: () => new Promise(() => undefined), run: () => new Promise(() => undefined) }) }) } as unknown as D1Like;
    const p = admitRoom({ ACCOUNTS: hung, ROOM_DAY_CAP: '5' }, 'member', NOW);
    await vi.advanceTimersByTimeAsync(ROOM_BUDGET_TIMEOUT_MS + 1);
    const open = await p;
    vi.useRealTimers();
    spy.mockRestore();
    expect(open.ok).toBe(true);
    await refundRoom({ ACCOUNTS: d }, open.ticket, NOW);
    expect(countOf(d)).toBe(1);
  });

  it('the address counted and the total then thrown: the address count is back at its prior value, and the room is admitted holding nothing', async () => {
    const d = db();
    let thrown = false;
    const f = flaky(d, (scope) => { if (scope === ROOM_BUDGET_SCOPE && !thrown) { thrown = true; throw new Error('d1 down'); } });   // once, exactly between the two bumps: the give-back that follows goes through
    const env = { ACCOUNTS: f.wrapped, TICKET_SECRET: 'secret', ROOM_DAY_CAP: '5' };
    const prior = await admitRoom({ ACCOUNTS: d, TICKET_SECRET: 'secret', ROOM_DAY_CAP: '5' }, 'member', NOW, '203.0.113.9');
    expect(prior.ticket.ip).not.toBeNull();
    expect(ipCountOf(d)).toBe(1);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const open = await admitRoom(env, 'member', NOW, '203.0.113.9');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(open).toEqual({ ok: true, ticket: { ip: null, key: null } });
    expect(thrown).toBe(true);
    expect(ipCountOf(d)).toBe(1);
    expect(countOf(d)).toBe(1);
  });
});

describe('POST /api/match with the breaker', () => {
  function world(cap: string) {
    const created: string[] = [];
    const rooms = { idFromName: (n: string) => n, get: (id: unknown) => ({ fetch: async (req: Request) => { if (new URL(req.url).pathname === '/create') created.push(String(id)); return new Response('', { status: 201 }); } }) };
    const d = db();
    const env = { DB: {} as Env['DB'], ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: 'secret', ROOMS: rooms, ACCOUNTS: d, ROOM_DAY_CAP: cap } as unknown as Env;
    return { env, created, d };
  }
  const post = (body: unknown, ip = '203.0.113.9') => new Request(`${ORIGIN}/api/match`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(body) });
  const versus = { player: 'p1', callsign: 'A', build: 'b1', mode: 'versus', map: 'tel_marum' };

  it('with 2 places open to guests (a cap of 3, GH-2879) the third guest\'s versus room is a 503 with a Retry-After, and no Durable Object is asked for it', async () => {
    // Three addresses, so the guests' own per-address cap (1 of these 2 places, GH-2891) is not what refuses the third.
    const w = world('3');
    expect((await handleMatch(post(versus, '203.0.113.1'), w.env, NOW)).status).toBe(201);
    expect((await handleMatch(post(versus, '203.0.113.2'), w.env, NOW)).status).toBe(201);
    const res = await handleMatch(post(versus, '203.0.113.3'), w.env, NOW);
    expect(res.status).toBe(503);
    expect(Number(res.headers.get('retry-after'))).toBe(secondsToReset(NOW));
    expect(w.created).toHaveLength(2);
    expect(countOf(w.d)).toBe(2);
  });

  it('one address makes only a few rooms a day: with an IP cap of 2 the third create from it is a 503 and the day\'s total is untouched by it', async () => {
    const w = world('10');
    Object.assign(w.env, { ROOM_DAY_IP_CAP: '2' });
    expect([(await handleMatch(post(versus), w.env, NOW)).status, (await handleMatch(post(versus), w.env, NOW)).status, (await handleMatch(post(versus), w.env, NOW)).status]).toEqual([201, 201, 503]);
    expect(w.created).toHaveLength(2);
    expect(countOf(w.d)).toBe(2);
  });

  it('a room the relay fails to make gives its place back, and so does a create that finds no free code', async () => {
    const d = db();
    let mode: 'fail' | 'taken' = 'fail';
    const rooms = { idFromName: (n: string) => n, get: () => ({ fetch: async () => new Response('', { status: mode === 'fail' ? 500 : 409 }) }) };
    const env = { DB: {} as Env['DB'], ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: 'secret', ROOMS: rooms, ACCOUNTS: d, ROOM_DAY_CAP: '3' } as unknown as Env;
    expect((await handleMatch(post(versus), env, NOW)).status).toBe(502);
    expect(countOf(d)).toBe(0);
    mode = 'taken';
    expect((await handleMatch(post(versus), env, NOW)).status).toBe(503);
    expect(countOf(d)).toBe(0);
  });

  it('counts a room only once it is going to be made: a refused request counts nothing, a sandbox room counts as a versus room does', async () => {
    const w = world('10');
    expect((await handleMatch(post({ ...versus, map: 'no_such_map' }), w.env, NOW)).status).toBe(400);
    expect((await handleMatch(post({ ...versus, build: '' }), w.env, NOW)).status).toBe(400);
    expect(countOf(w.d)).toBe(0);
    expect((await handleMatch(post({ ...versus, mode: 'sandbox' }), w.env, NOW)).status).toBe(201);
    expect(countOf(w.d)).toBe(1);
    expect((await handleMatch(post(versus), w.env, NOW)).status).toBe(201);
    expect(countOf(w.d)).toBe(2);
  });

  it('a guest\'s sandbox rooms take the guest places and the address\'s 3 a day, and past them the same 503 a versus room gets', async () => {
    const w = world('37');
    const sandbox = { ...versus, mode: 'sandbox', map: 'qarn_hadid' };
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await handleMatch(post(sandbox), w.env, NOW)).status);
    const fourth = await handleMatch(post(sandbox), w.env, NOW);
    const versusAfter = await handleMatch(post(versus), w.env, NOW);
    expect([...statuses, fourth.status, versusAfter.status]).toEqual([201, 201, 201, 503, 503]);
    expect(await fourth.text()).toBe('rooms are full for today');
    expect(Number(fourth.headers.get('retry-after'))).toBe(secondsToReset(NOW));
    expect(w.created).toHaveLength(3);
    expect(countOf(w.d)).toBe(3);
    // Another address still makes a sandbox room: the guest places (8) are not spent.
    expect((await handleMatch(post(sandbox, '198.51.100.7'), w.env, NOW)).status).toBe(201);
    expect(countOf(w.d)).toBe(4);
  });
});

describe('GH-2469: a refund gives back exactly what was counted, once', () => {
  const IP_A = '203.0.113.9';
  const ipCount = (d: ReturnType<typeof db>): number => (d.raw.prepare('SELECT n FROM rate_day WHERE scope = ?').get(ROOM_IP_SCOPE) as { n: number } | undefined)?.n ?? 0;

  it('the address is given back: with an IP cap of 1, a room counted and refunded leaves the address free for a second room', async () => {
    const d = db();
    const env = { ACCOUNTS: d, TICKET_SECRET: 'secret', ROOM_DAY_CAP: '10', ROOM_DAY_IP_CAP: '1' };
    const first = await admitRoom(env, 'member', NOW, IP_A);
    expect(first.ok).toBe(true);
    expect(first.ticket.ip).not.toBeNull();
    // Control: without the refund the address is spent, so the admission below can fail.
    expect((await admitRoom(env, 'member', NOW, IP_A)).ok).toBe(false);
    await refundRoom(env, first.ticket, NOW);
    expect(ipCount(d)).toBe(0);
    expect((await admitRoom(env, 'member', NOW, IP_A)).ok).toBe(true);
    expect(ipCount(d)).toBe(1);
  });

  it('the address is given back once: two rooms from one address, one refunded, leave that address at 1', async () => {
    const d = db();
    const env = { ACCOUNTS: d, TICKET_SECRET: 'secret', ROOM_DAY_CAP: '10', ROOM_DAY_IP_CAP: '5' };
    const a = await admitRoom(env, 'member', NOW, IP_A);
    expect((await admitRoom(env, 'member', NOW, IP_A)).ok).toBe(true);
    expect(ipCount(d)).toBe(2);
    await refundRoom(env, a.ticket, NOW);
    expect(ipCount(d)).toBe(1);
  });

  it('the day total is given back once: two rooms counted, one ticket refunded, leave the total at 1', async () => {
    const d = db();
    const env = { ACCOUNTS: d, ROOM_DAY_CAP: '10' };
    const a = await admitRoom(env, 'member', NOW);
    expect((await admitRoom(env, 'member', NOW)).ok).toBe(true);
    expect(countOf(d)).toBe(2);
    await refundRoom(env, a.ticket, NOW);
    expect(countOf(d)).toBe(1);
  });
  // Mutations, each run and watched red, then undone by hand (room-budget.ts, refundRoom):
  //  - delete the address line (`if (t.ip !== null) await giveBack(...)`): the first case goes red (the second admission is refused);
  //  - duplicate the address line: the second case goes red (0, not 1);
  //  - duplicate the total line: the third case goes red (0, not 1);
  //  - GIVE_BACK_SQL `SET n = n - 1` -> `SET n = 0`: the second and third cases go red.
});
