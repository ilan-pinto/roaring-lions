// GH-2274 (part of GH-559): the exact D1 calls of every `/api/match` action, on BOTH databases, in the worst case of each path.
// `calls` is the platform's count (a batch is one), `n` the per-statement count; both are pinned by literal, per database, and the
// oracle is never recomputed by the test. A new query on any path turns its pin red, and so does a read of the telemetry `DB`.
// The two databases sit behind SEPARATE meters, so a read moved from one to the other is red on both. The most any one request
// costs is 10 calls (11 statements) on ACCOUNTS, a create whose room errors and refunds (GH-3004's room switch read and the day's pre-read included), against the Free plan's 50; neither meter
// may record `over`. The set of actions is tied to the route: the test below reads `routes.ts`'s one path regex and requires its
// actions to be exactly `PINNED_ACTIONS`, so an action added there without pins here is red.
// Worst case = a signed-in member whose sliding session refresh is due (the session SELECT, the refresh batch of two statements,
// the member/profile read, the record read), the day budget counted with the per-IP count active, and the rate rows already there.
// The room itself (MatchRoom) reads and writes both databases too, but in its OWN invocation: these pins are the Worker's
// invocation only, so the room is a stub that answers by status.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import { handleMatch } from './routes';
import { signTicket } from './ticket';
import { ROOM_BUDGET_SCOPE, ROOM_GUEST_KEY, ROOM_IP_SCOPE, ROOM_MEMBER_KEY } from './room-budget';
import type { D1Like, Env, RateLimiter } from '../d1';
import { openTestD1 } from '../test-d1';
import { metered, newMeter } from '../test-d1-meter';
import { ACCOUNTS_MIGRATIONS, seedWalletMember } from '../account/test-kit';
import { dayOf, ipKey } from '../rate-day';
import { SESSION_COOKIE } from '../account/config';

const NOW = 1_790_000_000_000;
const DAY = 86_400_000;
const ORIGIN = 'https://roaring-lions.pint12.workers.dev';
const IP = '203.0.113.9';

interface RoomOpts { create?: number | 'taken'; join?: number; kinds?: string[] | 404; snap?: number }
const stubRooms = (o: RoomOpts = {}) => {
  const stub = {
    fetch: async (req: Request): Promise<Response> => {
      const path = new URL(req.url).pathname;
      if (path === '/create') return o.create === 'taken' ? new Response('', { status: 409 }) : new Response('', { status: o.create ?? 200 });
      if (path === '/join') return o.join === undefined || o.join === 200 ? Response.json({ seat: 1 }) : new Response('', { status: o.join });
      if (path === '/kinds') return o.kinds === 404 ? new Response('', { status: 404 }) : Response.json({ kinds: o.kinds ?? ['bot', 'bot'] });
      if (path === '/snapshot') return new Response('ok', { status: o.snap ?? 200 });
      if (path === '/ws') return new Response('upgraded');
      return new Response('', { status: 404 });
    },
  };
  return { idFromName: (n: string) => n, get: () => stub };
};

const ok: RateLimiter = { limit: async () => ({ success: true }) };
const shut: RateLimiter = { limit: async () => ({ success: false }) };

interface WorldOpts { stale?: boolean; member?: boolean; rooms?: RoomOpts; env?: Partial<Env>; bindAccounts?: boolean }

/** The telemetry DB and the accounts DB, each behind its own meter; seeding happens on the bare databases, before the meters. */
async function world(w: WorldOpts = {}) {
  const dbRaw = openTestD1();
  const accRaw = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
  // A stale session (last seen two days ago) makes resolveSession write its slide.
  const seated = await seedWalletMember(accRaw, 'idA', w.stale === false ? NOW : NOW - 2 * DAY);
  const insert = (scope: string, key: string, n: number) => accRaw.raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, ?)').run(scope, key, dayOf(NOW), n);
  // GH-2879: the day's rooms are one row per kind; a create here is a member's or a guest's friend room, so both rows are there.
  insert(ROOM_BUDGET_SCOPE, ROOM_MEMBER_KEY, 1);
  insert(ROOM_BUDGET_SCOPE, ROOM_GUEST_KEY, 1);
  insert(ROOM_IP_SCOPE, await ipKey('secret', IP, NOW), 1);
  const dbMeter = newMeter();
  const accMeter = newMeter();
  const env = {
    DB: metered(dbRaw, dbMeter), ASSETS: { fetch: async () => new Response('') },
    ...(w.bindAccounts === false ? {} : { ACCOUNTS: metered(accRaw, accMeter) }),
    TICKET_SECRET: 'secret', ROOM_LIMIT: ok, WS_LIMIT: ok, SNAP_LIMIT: ok, ARENA_WATCH: '1',
    ROOMS: stubRooms(w.rooms),
    ...w.env,
  } as unknown as Env;
  return { env, cookie: w.member === false ? undefined : seated.cookie, dbMeter, accMeter, acc: accRaw, tickets: { seat: (matchId: string) => signTicket('secret', { matchId, seat: 0, player: 'p', exp: NOW + 60_000 }) } };
}
type World = Awaited<ReturnType<typeof world>>;

const VERSUS = { player: 'p1', build: 'b1', mode: 'versus', map: 'tel_marum' };
const send = (url: string, body: unknown, cookie?: string, extra: Record<string, string> = {}, method = 'POST') =>
  new Request(url, { method, headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie === undefined ? {} : { cookie }), ...extra }, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }) });

/** What one request cost: the status, and `[calls, n]` on each database. */
async function run(w: World, req: Request) {
  const res = await handleMatch(req, w.env, NOW);
  // No path may go past the meter's limit, even where the route swallowed the throw.
  expect(w.accMeter.over, 'ACCOUNTS over').toBe(0);
  expect(w.dbMeter.over, 'DB over').toBe(0);
  return { status: res.status, db: [w.dbMeter.calls, w.dbMeter.n], acc: [w.accMeter.calls, w.accMeter.n] };
}
const CODE = 'ABC234';
/** The actions the pins below cover, a literal: `routes.ts`'s path regex must name exactly these. */
const PINNED_ACTIONS = ['advisor', 'join', 'snapshot', 'watch', 'ws'];

describe('GH-2274: the pinned actions are the route\'s actions', () => {
  it('routes.ts has one path regex, and its actions are exactly PINNED_ACTIONS', () => {
    const src = readFileSync(joinPath(__dirname, 'routes.ts'), 'utf8');
    const matches = [...src.matchAll(/\.pathname\.match\(\/\^\\\/api\\\/match(.*?)\$\/\)/g)];
    expect(matches.length, 'path regexes in routes.ts').toBe(1);
    const alt = /\(((?:[a-z]+\|)*[a-z]+)\)\)\?$/.exec(matches[0]?.[1] ?? '');
    expect(alt, 'the action alternation').not.toBeNull();
    expect((alt?.[1] ?? '').split('|').sort()).toEqual(PINNED_ACTIONS);
  });
  it('an unknown action, an extra segment and a bare code are 404 and read 0 on both databases', async () => {
    for (const path of [`/api/match/${CODE}/kick`, `/api/match/${CODE}`, `/api/match/${CODE}/join/x`, '/api/matches']) {
      const w = await world();
      const r = await run(w, send(`${ORIGIN}${path}`, { player: 'p2' }, w.cookie));
      expect(r.status, path).toBe(404);
      expect(r.acc, path).toEqual([0, 0]);
      expect(r.db, path).toEqual([0, 0]);
    }
  });
  it('a bad code on advisor, watch, snapshot and ws is 400 and reads 0 on both databases', async () => {
    for (const action of ['advisor', 'watch', 'snapshot', 'ws']) {
      for (const code of ['ZZ', 'ABC10I']) {
        const w = await world();
        const r = await run(w, send(`${ORIGIN}/api/match/${code}/${action}`, { ticket: 'x.y' }, w.cookie, { upgrade: 'websocket' }));
        expect(r.status, `${action} ${code}`).toBe(400);
        expect(r.acc, `${action} ${code}`).toEqual([0, 0]);
        expect(r.db, `${action} ${code}`).toEqual([0, 0]);
      }
    }
  });
});

describe('GH-2274: /api/match create, the D1 calls on both databases', () => {
  it('a member whose session slide is due, a counted versus room, per-IP count active, rate rows present: 9 calls (10 queries) on ACCOUNTS, 0 on DB', async () => {
    const w = await world();
    const r = await run(w, send(`${ORIGIN}/api/match`, VERSUS, w.cookie));
    expect(r.status).toBe(201);
    // the room switch's flags read (GH-3004), session SELECT, slide batch (2 statements), member+profile SELECT, record SELECT, the day's pre-read (GH-3004), bump per-IP, bump total
    expect(r.acc).toEqual([9, 10]);
    expect(r.db).toEqual([0, 0]);
  });
  it('the same with a session not due for a slide: 8 calls (8 queries)', async () => {
    const w = await world({ stale: false });
    const r = await run(w, send(`${ORIGIN}/api/match`, VERSUS, w.cookie));
    expect(r.status).toBe(201);
    expect(r.acc).toEqual([8, 8]);
    expect(r.db).toEqual([0, 0]);
  });
  it('a guest (no cookie) versus room: the switch read, the day pre-read and the two bumps', async () => {
    const w = await world({ member: false });
    const r = await run(w, send(`${ORIGIN}/api/match`, VERSUS));
    expect(r.status).toBe(201);
    expect(r.acc).toEqual([4, 4]);
    expect(r.db).toEqual([0, 0]);
  });
  it('a cookie whose session is gone: the switch read, the session SELECT alone, then the pre-read and the two bumps', async () => {
    const w = await world();
    const r = await run(w, send(`${ORIGIN}/api/match`, VERSUS, `${SESSION_COOKIE}=not-a-live-token`));
    expect(r.status).toBe(201);
    expect(r.acc).toEqual([5, 5]);
    expect(r.db).toEqual([0, 0]);
  });
  it('with no per-IP count (no cf-connecting-ip) the room is the switch read, the pre-read and one bump', async () => {
    const w = await world({ member: false });
    const req = new Request(`${ORIGIN}/api/match`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(VERSUS) });
    const r = await run(w, req);
    expect(r.status).toBe(201);
    expect(r.acc).toEqual([3, 3]);
    expect(r.db).toEqual([0, 0]);
  });
  it('a sandbox room is counted as a versus room is: the switch read, the seat reads, the pre-read and the three bumps (member with a slide due: 9 calls, 10 queries)', async () => {
    const w = await world();
    const r = await run(w, send(`${ORIGIN}/api/match`, { ...VERSUS, mode: 'sandbox' }, w.cookie));
    expect(r.status).toBe(201);
    expect(r.acc).toEqual([9, 10]);
    expect(r.db).toEqual([0, 0]);
  });
  it('ACCOUNTS unbound: 0 and 0, the room is made', async () => {
    const w = await world({ bindAccounts: false });
    const r = await run(w, send(`${ORIGIN}/api/match`, VERSUS, w.cookie));
    expect(r.status).toBe(201);
    expect(r.acc).toEqual([0, 0]);
    expect(r.db).toEqual([0, 0]);
  });

  describe('failure paths that touch D1', () => {
    it('the cap refusal at the address count: 503, the seat reads, the pre-read, then ONE bump (nothing to give back)', async () => {
      const w = await world({ env: { ROOM_DAY_IP_CAP: '1' } });
      const r = await run(w, send(`${ORIGIN}/api/match`, VERSUS, w.cookie));
      expect(r.status).toBe(503);
      expect(r.acc).toEqual([7, 8]);
      expect(r.db).toEqual([0, 0]);
    });
    it('the cap refusal at the day total: 503, the seat reads and the pre-read alone, nothing written (GH-3004)', async () => {
      const w = await world({ env: { ROOM_DAY_CAP: '1' } });
      const r = await run(w, send(`${ORIGIN}/api/match`, VERSUS, w.cookie));
      expect(r.status).toBe(503);
      expect(r.acc).toEqual([6, 7]);
      expect(r.db).toEqual([0, 0]);
    });
    it('the room answers an error: 502, the counts and the refund of all three (3 giveBacks)', async () => {
      const w = await world({ rooms: { create: 500 } });
      const r = await run(w, send(`${ORIGIN}/api/match`, VERSUS, w.cookie));
      expect(r.status).toBe(502);
      expect(r.acc).toEqual([12, 13]);
      expect(r.db).toEqual([0, 0]);
    });
    it('a room error on a sandbox room: the counts and the refund of all three, as a versus room', async () => {
      const w = await world({ rooms: { create: 500 } });
      const r = await run(w, send(`${ORIGIN}/api/match`, { ...VERSUS, mode: 'sandbox' }, w.cookie));
      expect(r.status).toBe(502);
      expect(r.acc).toEqual([12, 13]);
      expect(r.db).toEqual([0, 0]);
    });
    it('CODE_ATTEMPTS (5) 409s: 503, the counts and ONE refund of all three, not one per attempt', async () => {
      const w = await world({ rooms: { create: 'taken' } });
      const r = await run(w, send(`${ORIGIN}/api/match`, VERSUS, w.cookie));
      expect(r.status).toBe(503);
      expect(r.acc).toEqual([12, 13]);
      expect(r.db).toEqual([0, 0]);
    });
    it('a failing accounts database seats a guest and admits the room: the errors are the calls that were made', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const w = await world();
        // The same meter as every other pin (a batch is one call), over a database whose session read fails when it runs.
        const raw = w.acc as unknown as D1Like;
        const broken: D1Like = { prepare: (sql) => raw.prepare(sql.includes('FROM session') ? 'SELECT bad FROM nowhere' : sql), batch: (s) => raw.batch(s) };
        const m = newMeter();
        const env = { ...w.env, ACCOUNTS: metered(broken, m) } as Env;
        const res = await handleMatch(send(`${ORIGIN}/api/match`, VERSUS, w.cookie), env, NOW);
        expect(res.status).toBe(201);
        // the switch read, the failed session read, then the two bumps: a seat failure costs one call and does not stop the count
        expect([m.calls, m.n]).toEqual([5, 5]);
        expect(m.over).toBe(0);
        expect([w.dbMeter.calls, w.dbMeter.n]).toEqual([0, 0]);
      } finally {
        vi.restoreAllMocks();
      }
    });
  });

  describe('every refusal before seatMemberOf reads 0 on both databases (a live member cookie on each)', () => {
    const cases: [string, (w: World) => Request, number][] = [
      ['wrong Origin', (w) => send(`${ORIGIN}/api/match`, VERSUS, w.cookie, { origin: 'https://evil.example' }), 403],
      ['GET', (w) => send(`${ORIGIN}/api/match`, undefined, w.cookie, {}, 'GET'), 405],
      ['no build', (w) => send(`${ORIGIN}/api/match`, { ...VERSUS, build: '' }, w.cookie), 400],
      ['unknown map', (w) => send(`${ORIGIN}/api/match`, { ...VERSUS, map: 'nowhere' }, w.cookie), 400],
      ['no player', (w) => send(`${ORIGIN}/api/match`, { ...VERSUS, player: '' }, w.cookie), 400],
      ['versus map not offered', (w) => send(`${ORIGIN}/api/match`, { ...VERSUS, map: 'qarn_hadid' }, w.cookie), 400],
      ['matchup not offered', (w) => send(`${ORIGIN}/api/match`, { ...VERSUS, map: 'beit_sahwan_outskirts', matchup: 'kdf' }, w.cookie), 400],
      ['win mode refused', (w) => send(`${ORIGIN}/api/match`, { ...VERSUS, winMode: 'points', map: 'wadi_tarfan', matchup: 'kdf' }, w.cookie), 400],
      ['field works refused', (w) => send(`${ORIGIN}/api/match`, { ...VERSUS, matchup: 'kdf', fieldWorks: true }, w.cookie), 400],
      ['kit claim', (w) => send(`${ORIGIN}/api/match`, { ...VERSUS, kit: 'brigade' }, w.cookie), 400],
      ['bad botModel', (w) => send(`${ORIGIN}/api/match`, { ...VERSUS, botModel: { evil: 1 } }, w.cookie), 400],
      ['oversize body (declared)', (w) => send(`${ORIGIN}/api/match`, { ...VERSUS, callsign: 'x'.repeat(2000) }, w.cookie, { 'content-length': '2000' }), 413],
      ['oversize body (undeclared)', (w) => send(`${ORIGIN}/api/match`, { ...VERSUS, callsign: 'x'.repeat(2000) }, w.cookie), 413],
    ];
    for (const [name, mk, status] of cases) {
      it(`${name}: ${status}, 0 and 0`, async () => {
        const w = await world();
        const r = await run(w, mk(w));
        expect(r.status).toBe(status);
        expect(r.acc).toEqual([0, 0]);
        expect(r.db).toEqual([0, 0]);
      });
    }
    it('the room limit: 429, 0 and 0', async () => {
      const w = await world({ env: { ROOM_LIMIT: shut } });
      const r = await run(w, send(`${ORIGIN}/api/match`, VERSUS, w.cookie));
      expect(r.status).toBe(429);
      expect(r.acc).toEqual([0, 0]);
      expect(r.db).toEqual([0, 0]);
    });
    it('an unconfigured Worker (no TICKET_SECRET): 503, 0 and 0', async () => {
      const w = await world({ env: { TICKET_SECRET: undefined } });
      const r = await run(w, send(`${ORIGIN}/api/match`, VERSUS, w.cookie));
      expect(r.status).toBe(503);
      expect(r.acc).toEqual([0, 0]);
      expect(r.db).toEqual([0, 0]);
    });
  });
});

describe('GH-2274: /api/match/:code/join', () => {
  const join = (w: World, body: unknown = { player: 'p2' }, extra: Record<string, string> = {}) => send(`${ORIGIN}/api/match/${CODE}/join`, body, w.cookie, extra);
  it('a member whose slide is due takes the seat: 4 calls (5 queries) on ACCOUNTS, 0 on DB, and join counts no room', async () => {
    const w = await world();
    const r = await run(w, join(w));
    expect(r.status).toBe(200);
    expect(r.acc).toEqual([4, 5]);
    expect(r.db).toEqual([0, 0]);
  });
  it('a session not due for a slide: 3 and 3', async () => {
    const w = await world({ stale: false });
    const r = await run(w, join(w));
    expect(r.status).toBe(200);
    expect(r.acc).toEqual([3, 3]);
    expect(r.db).toEqual([0, 0]);
  });
  it('a guest: 0 and 0', async () => {
    const w = await world({ member: false });
    const r = await run(w, join(w));
    expect(r.status).toBe(200);
    expect(r.acc).toEqual([0, 0]);
    expect(r.db).toEqual([0, 0]);
  });
  it('ACCOUNTS unbound: 0 and 0', async () => {
    const w = await world({ bindAccounts: false });
    const r = await run(w, join(w));
    expect(r.status).toBe(200);
    expect(r.acc).toEqual([0, 0]);
    expect(r.db).toEqual([0, 0]);
  });
  it('the room refuses AFTER the seat was read (full 409, build mismatch 412, no room 404): the reads were already spent, and nothing more is read', async () => {
    for (const [join_, status] of [[409, 409], [412, 412], [404, 404]] as const) {
      const w = await world({ rooms: { join: join_ } });
      const r = await run(w, join(w));
      expect(r.status).toBe(status);
      expect(r.acc, String(status)).toEqual([4, 5]);
      expect(r.db, String(status)).toEqual([0, 0]);
    }
  });
  describe('every refusal before the seat is read: 0 and 0 (a live member cookie on each)', () => {
    const cases: [string, (w: World) => Request, number][] = [
      ['wrong Origin', (w) => join(w, { player: 'p2' }, { origin: 'https://evil.example' }), 403],
      ['GET', (w) => send(`${ORIGIN}/api/match/${CODE}/join`, undefined, w.cookie, {}, 'GET'), 405],
      ['bad code', (w) => send(`${ORIGIN}/api/match/ZZ/join`, { player: 'p2' }, w.cookie), 400],
      ['no player', (w) => join(w, { player: '' }), 400],
      ['bad botModel', (w) => join(w, { player: 'p2', botModel: { evil: 1 } }), 400],
      ['kit claim (GH-2045)', (w) => join(w, { player: 'p2', tiers: { mbt_lavi: { armour: 3 } } }), 400],
      ['oversize body', (w) => join(w, { player: 'p2', callsign: 'x'.repeat(2000) }), 413],
    ];
    for (const [name, mk, status] of cases) {
      it(`${name}: ${status}`, async () => {
        const w = await world();
        const r = await run(w, mk(w));
        expect(r.status).toBe(status);
        expect(r.acc).toEqual([0, 0]);
        expect(r.db).toEqual([0, 0]);
      });
    }
    it('the room limit: 429', async () => {
      const w = await world({ env: { ROOM_LIMIT: shut } });
      const r = await run(w, join(w));
      expect(r.status).toBe(429);
      expect(r.acc).toEqual([0, 0]);
      expect(r.db).toEqual([0, 0]);
    });
  });
});

describe('GH-2274: ws, advisor, watch and snapshot read nothing on either database', () => {
  const ws = (w: World, extra: Record<string, string> = {}, method = 'GET') => send(`${ORIGIN}/api/match/${CODE}/ws`, undefined, w.cookie, { upgrade: 'websocket', ...extra }, method);
  const zero = (r: { db: number[]; acc: number[] }, what: string) => { expect(r.acc, `${what} ACCOUNTS`).toEqual([0, 0]); expect(r.db, `${what} DB`).toEqual([0, 0]); };

  it('ws: the upgrade passes to the room; its refusals (Origin, method, limit) read 0 as well', async () => {
    const w = await world();
    const r = await run(w, ws(w));
    expect(r.status).toBe(200);
    zero(r, 'upgrade');
    for (const [req, status] of [[ws(w, { origin: 'https://evil.example' }), 403], [ws(w, {}, 'POST'), 405]] as const) {
      const x = await run(await world(), req);
      expect(x.status).toBe(status);
      zero(x, String(status));
    }
    const lim = await world({ env: { WS_LIMIT: shut } });
    const x = await run(lim, ws(lim));
    expect(x.status).toBe(429);
    zero(x, '429');
  });
  it('advisor: the ticket trade and each refusal read 0', async () => {
    const w = await world();
    const seat = await w.tickets.seat(CODE);
    const adv = (body: unknown, extra: Record<string, string> = {}, ww = w) => send(`${ORIGIN}/api/match/${CODE}/advisor`, body, ww.cookie, extra);
    const good = await run(w, adv({ ticket: seat, scope: 'assist' }));
    expect(good.status).toBe(200);
    zero(good, 'trade');
    for (const [req, status] of [
      [adv({ ticket: seat, scope: 'nope' }), 400],
      [adv({ ticket: 'x.y', scope: 'assist' }), 403],
      [adv({ ticket: seat, scope: 'assist', pad: 'x'.repeat(2000) }), 413],
      [adv({ ticket: seat, scope: 'assist' }, { origin: 'https://evil.example' }), 403],
      [send(`${ORIGIN}/api/match/${CODE}/advisor`, undefined, w.cookie, {}, 'GET'), 405],
    ] as const) {
      const x = await run(w, req);
      expect(x.status).toBe(status);
      zero(x, String(status));
    }
    const lim = await world({ env: { ROOM_LIMIT: shut } });
    const x = await run(lim, adv({ ticket: seat, scope: 'assist' }, {}, lim));
    expect(x.status).toBe(429);
    zero(x, '429');
  });
  it('watch: the spectator ticket, the 404 with no ARENA_WATCH, a human room, no room and a bad ticket all read 0', async () => {
    const w = await world();
    const seat = await w.tickets.seat(CODE);
    const watch = (ww: World, body: unknown) => send(`${ORIGIN}/api/match/${CODE}/watch`, body, ww.cookie);
    const good = await run(w, watch(w, { ticket: seat }));
    expect(good.status).toBe(200);
    zero(good, 'watch');
    const off = await world({ env: { ARENA_WATCH: undefined } });
    const a = await run(off, watch(off, { ticket: seat }));
    expect(a.status).toBe(404);
    zero(a, 'no ARENA_WATCH');
    const human = await world({ rooms: { kinds: ['bot', 'human'] } });
    const b = await run(human, watch(human, { ticket: seat }));
    expect(b.status).toBe(403);
    zero(b, 'human room');
    const none = await world({ rooms: { kinds: 404 } });
    const c = await run(none, watch(none, { ticket: seat }));
    expect(c.status).toBe(404);
    zero(c, 'no room');
    const d = await run(w, watch(w, { ticket: 'x.y' }));
    expect(d.status).toBe(403);
    zero(d, 'bad ticket');
    const lim = await world({ env: { ROOM_LIMIT: shut } });
    const e = await run(lim, watch(lim, { ticket: seat }));
    expect(e.status).toBe(429);
    zero(e, '429');
  });
  it('snapshot: POST and GET, and each refusal, read 0', async () => {
    const w = await world();
    const seat = await w.tickets.seat(CODE);
    const snap = (ww: World, method: string, auth: string | null, extra: Record<string, string> = {}) =>
      new Request(`${ORIGIN}/api/match/${CODE}/snapshot`, { method, headers: { origin: ORIGIN, 'cf-connecting-ip': IP, ...(ww.cookie === undefined ? {} : { cookie: ww.cookie }), ...(auth === null ? {} : { authorization: auth }), ...extra }, ...(method === 'POST' ? { body: new Uint8Array([1, 2, 3]) } : {}) });
    for (const [method, status] of [['POST', 200], ['GET', 200]] as const) {
      const r = await run(w, snap(w, method, `Bearer ${seat}`));
      expect(r.status).toBe(status);
      zero(r, method);
    }
    const sameOrigin = await run(w, new Request(`${ORIGIN}/api/match/${CODE}/snapshot`, { method: 'GET', headers: { 'sec-fetch-site': 'same-origin', authorization: `Bearer ${seat}`, 'cf-connecting-ip': IP, cookie: w.cookie ?? '' } }));
    expect(sameOrigin.status).toBe(200);
    zero(sameOrigin, 'same-origin GET');
    for (const [req, status] of [
      [snap(w, 'PUT', `Bearer ${seat}`), 405],
      [snap(w, 'GET', null), 401],
      [snap(w, 'GET', 'Bearer x.y'), 403],
      [snap(w, 'POST', `Bearer ${seat}`, { 'content-length': '99999999' }), 413],
      [snap(w, 'GET', `Bearer ${seat}`, { origin: 'https://evil.example' }), 403],
    ] as const) {
      const x = await run(w, req);
      expect(x.status).toBe(status);
      zero(x, String(status));
    }
    const lim = await world({ env: { SNAP_LIMIT: shut } });
    const x = await run(lim, snap(lim, 'GET', `Bearer ${seat}`));
    expect(x.status).toBe(429);
    zero(x, '429');
  });
});
