// GH-687 P0, the room budget breaker: past the day's cap a new room is a 503, and a public room stops first.
import { describe, expect, it, vi } from 'vitest';
import type { D1Like, Env } from '../d1';
import { openTestD1 } from '../test-d1';
import { ACCOUNTS_MIGRATIONS } from '../account/test-kit';
import { DAY_MS } from '../rate-day';
import { handleMatch } from './routes';
import { admitRoom, ROOM_BUDGET_KEY, ROOM_BUDGET_SCOPE, ROOM_DAY_CAP_DEFAULT, ROOM_DAY_PUBLIC_CAP_DEFAULT, roomCaps, secondsToReset } from './room-budget';

const NOW = 1_790_000_000_000;
const ORIGIN = 'https://roaring-lions.pint12.workers.dev';
const db = (): D1Like & { raw: ReturnType<typeof openTestD1>['raw'] } => openTestD1({ dir: ACCOUNTS_MIGRATIONS });
const countOf = (d: ReturnType<typeof db>): number => (d.raw.prepare('SELECT n FROM rate_day WHERE scope = ? AND key = ?').get(ROOM_BUDGET_SCOPE, ROOM_BUDGET_KEY) as { n: number } | undefined)?.n ?? 0;

describe('the caps', () => {
  it('default to 38 rooms and 30 public, and a bad value is the default, never zero', () => {
    expect(roomCaps({})).toEqual({ cap: ROOM_DAY_CAP_DEFAULT, publicCap: ROOM_DAY_PUBLIC_CAP_DEFAULT });
    expect([ROOM_DAY_CAP_DEFAULT, ROOM_DAY_PUBLIC_CAP_DEFAULT]).toEqual([38, 30]);
    for (const bad of ['', '0', '-3', '2.5', 'abc', '1e3', '9999999', ' 4']) expect(roomCaps({ ROOM_DAY_CAP: bad }).cap, bad).toBe(38);
    expect(roomCaps({ ROOM_DAY_CAP: '12', ROOM_DAY_PUBLIC_CAP: '5' })).toEqual({ cap: 12, publicCap: 5 });
  });
  it('never let the public cap pass the total', () => {
    expect(roomCaps({ ROOM_DAY_CAP: '10', ROOM_DAY_PUBLIC_CAP: '30' })).toEqual({ cap: 10, publicCap: 10 });
    expect(roomCaps({ ROOM_DAY_CAP: '4' })).toEqual({ cap: 4, publicCap: 4 });
  });
});

describe('admitRoom', () => {
  it('admits rooms up to the cap and refuses the next: with a cap of 2, the third fails, and a refusal counts nothing', async () => {
    const d = db();
    const env = { ACCOUNTS: d, ROOM_DAY_CAP: '2' };
    expect(await admitRoom(env, 'friend', NOW)).toBe(true);
    expect(await admitRoom(env, 'friend', NOW)).toBe(true);
    expect(await admitRoom(env, 'friend', NOW)).toBe(false);
    expect(await admitRoom(env, 'friend', NOW)).toBe(false);
    expect(countOf(d)).toBe(2);
  });

  it('refuses a public room first: past the public cap only friend rooms are made, until the total is spent', async () => {
    const d = db();
    const env = { ACCOUNTS: d, ROOM_DAY_CAP: '5', ROOM_DAY_PUBLIC_CAP: '3' };
    const seen: string[] = [];
    for (const kind of ['public', 'public', 'public', 'public', 'friend', 'public', 'friend', 'friend'] as const) seen.push(`${kind}:${await admitRoom(env, kind, NOW)}`);
    expect(seen).toEqual(['public:true', 'public:true', 'public:true', 'public:false', 'friend:true', 'public:false', 'friend:true', 'friend:false']);
    expect(countOf(d)).toBe(5);
  });

  it('counts a UTC day and starts again at 00:00 UTC; seconds to the reset are read off the same clock', async () => {
    const d = db();
    const env = { ACCOUNTS: d, ROOM_DAY_CAP: '1' };
    const lastSecond = (Math.floor(NOW / DAY_MS) + 1) * DAY_MS - 1000;
    expect(await admitRoom(env, 'friend', lastSecond)).toBe(true);
    expect(await admitRoom(env, 'friend', lastSecond + 500)).toBe(false);
    expect(secondsToReset(lastSecond)).toBe(1);
    expect(await admitRoom(env, 'friend', lastSecond + 1000)).toBe(true);
    expect(secondsToReset(lastSecond + 1000)).toBe(86_400);
  });

  it('fails open: with no accounts database, or a failing one, the room is admitted and the fault is logged', async () => {
    expect(await admitRoom({}, 'friend', NOW)).toBe(true);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = { prepare: () => { throw new Error('d1 down'); } } as unknown as D1Like;
    expect(await admitRoom({ ACCOUNTS: broken, ROOM_DAY_CAP: '1' }, 'friend', NOW)).toBe(true);
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it('stores a count and nothing else: one row, no code, no player, no address', async () => {
    const d = db();
    await admitRoom({ ACCOUNTS: d }, 'friend', NOW);
    expect(d.raw.prepare('SELECT scope, key, n FROM rate_day').all()).toEqual([{ scope: 'rooms', key: 'all', n: 1 }]);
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
  const post = (body: unknown) => new Request(`${ORIGIN}/api/match`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(body) });
  const versus = { player: 'p1', callsign: 'A', build: 'b1', mode: 'versus', map: 'tel_marum' };

  it('with a cap of 2 the third versus room is a 503 with a Retry-After, and no Durable Object is asked for it', async () => {
    const w = world('2');
    expect((await handleMatch(post(versus), w.env, NOW)).status).toBe(201);
    expect((await handleMatch(post(versus), w.env, NOW)).status).toBe(201);
    const res = await handleMatch(post(versus), w.env, NOW);
    expect(res.status).toBe(503);
    expect(Number(res.headers.get('retry-after'))).toBe(secondsToReset(NOW));
    expect(w.created).toHaveLength(2);
    expect(countOf(w.d)).toBe(2);
  });

  it('counts a versus room only once it is going to be made: a refused request and a sandbox room count nothing', async () => {
    const w = world('2');
    expect((await handleMatch(post({ ...versus, map: 'no_such_map' }), w.env, NOW)).status).toBe(400);
    expect((await handleMatch(post({ ...versus, build: '' }), w.env, NOW)).status).toBe(400);
    expect((await handleMatch(post({ ...versus, mode: 'sandbox' }), w.env, NOW)).status).toBe(201);
    expect(countOf(w.d)).toBe(0);
    expect((await handleMatch(post(versus), w.env, NOW)).status).toBe(201);
    expect(countOf(w.d)).toBe(1);
  });
});
