/**
 * GH-2879, the lead's 30 Nov ruling in the casual queue design's Q3 shape (ruled for this slice): before strangers play, account
 * holders are exempt from the places guests and the queue share, so guests cannot crowd out friend rooms. 37 stays the hard
 * total; a member's friend room is refused by it alone; guests' friend rooms and public rooms share `rooms/open` 30, public at
 * most 22 and guests at most 8; the per-address 10 binds members too. Oracles are literals.
 */
import { describe, expect, it } from 'vitest';
import type { D1Like, Env } from '../d1';
import { openTestD1 } from '../test-d1';
import { metered, newMeter } from '../test-d1-meter';
import { ACCOUNTS_MIGRATIONS, seedWalletMember } from '../account/test-kit';
import { handleMatch } from './routes';
import { admitRoom, refundRoom, ROOM_BUDGET_SCOPE, secondsToReset } from './room-budget';

const NOW = 1_790_000_000_000;
const ORIGIN = 'https://roaring-lions.pint12.workers.dev';
type Db = D1Like & { raw: ReturnType<typeof openTestD1>['raw'] };
const db = (): Db => openTestD1({ dir: ACCOUNTS_MIGRATIONS });
/** Today's count under `rooms/<key>`. */
const count = (d: Db, key: string): number => (d.raw.prepare('SELECT n FROM rate_day WHERE scope = ? AND key = ?').get(ROOM_BUDGET_SCOPE, key) as { n: number } | undefined)?.n ?? 0;
/** The day's total, the open places (guests and the queue), and each kind, all as the rows say. */
const counts = (d: Db) => {
  const [pub, guest, member] = [count(d, 'public'), count(d, 'guest'), count(d, 'member')];
  return { all: pub + guest + member, open: pub + guest, public: pub, guest };
};

async function admitN(env: Parameters<typeof admitRoom>[0], kind: 'public' | 'guest' | 'member', n: number): Promise<boolean[]> {
  const out: boolean[] = [];
  for (let i = 0; i < n; i++) out.push((await admitRoom(env, kind, NOW)).ok);
  return out;
}

describe('the Q3 split at the default caps (GH-2879)', () => {
  it('a guest takes at most 8 places, and with them spent a member still makes a room', async () => {
    const d = db();
    const env = { ACCOUNTS: d };
    expect(await admitN(env, 'guest', 9)).toEqual([true, true, true, true, true, true, true, true, false]);
    expect((await admitRoom(env, 'member', NOW)).ok).toBe(true);
    expect(counts(d)).toEqual({ all: 9, open: 8, public: 0, guest: 8 });
  });

  it('guests and the queue spend all 30 open places (22 + 8); members then take the last 7 of 37 and no more', async () => {
    const d = db();
    const env = { ACCOUNTS: d };
    expect((await admitN(env, 'public', 23)).filter(Boolean)).toHaveLength(22);
    expect((await admitN(env, 'guest', 9)).filter(Boolean)).toHaveLength(8);
    expect(counts(d)).toEqual({ all: 30, open: 30, public: 22, guest: 8 });
    expect(await admitN(env, 'member', 8)).toEqual([true, true, true, true, true, true, true, false]);
    expect(counts(d)).toEqual({ all: 37, open: 30, public: 22, guest: 8 });
    // The total is spent: nobody gets in, and a refusal holds nothing.
    expect((await admitRoom(env, 'guest', NOW)).ok).toBe(false);
    expect((await admitRoom(env, 'public', NOW)).ok).toBe(false);
    expect(counts(d)).toEqual({ all: 37, open: 30, public: 22, guest: 8 });
  });

  it('a member\'s friend room is never counted in, or refused by, the open places', async () => {
    const d = db();
    const env = { ACCOUNTS: d };
    expect((await admitN(env, 'member', 5)).every(Boolean)).toBe(true);
    expect(counts(d)).toEqual({ all: 5, open: 0, public: 0, guest: 0 });
    // Members first, then guests and the queue still get every one of their 30.
    expect((await admitN(env, 'public', 22)).every(Boolean)).toBe(true);
    expect((await admitN(env, 'guest', 8)).every(Boolean)).toBe(true);
    expect(counts(d)).toEqual({ all: 35, open: 30, public: 22, guest: 8 });
  });

  it('the open places bind when the sub-caps add up to more: a guest refused by them writes nothing', async () => {
    const d = db();
    const env = { ACCOUNTS: d, ROOM_DAY_OPEN_CAP: '5', ROOM_DAY_PUBLIC_CAP: '4', ROOM_DAY_GUEST_CAP: '4' };
    expect(await admitN(env, 'public', 4)).toEqual([true, true, true, true]);
    expect(await admitN(env, 'guest', 3)).toEqual([true, false, false]);
    expect(counts(d)).toEqual({ all: 5, open: 5, public: 4, guest: 1 });
    expect((await admitRoom(env, 'member', NOW)).ok).toBe(true);
  });

  it('the day it ships: rooms already counted in the old `rooms/all` row still spend the total', async () => {
    const d = db();
    d.raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('rooms', 'all', ?, 35)").run(Math.floor(NOW / 86_400_000));
    expect(await admitN({ ACCOUNTS: d }, 'member', 3)).toEqual([true, true, false]);
    expect((await admitRoom({ ACCOUNTS: d }, 'guest', NOW)).ok).toBe(false);
  });

  it('a lowered total keeps members their share: with ROOM_DAY_CAP 20 the queue and guests stop at 16, members take the last 4', async () => {
    const d = db();
    const env = { ACCOUNTS: d, ROOM_DAY_CAP: '20', ROOM_DAY_PUBLIC_CAP: '20', ROOM_DAY_GUEST_CAP: '20', ROOM_DAY_OPEN_CAP: '30' };
    expect((await admitN(env, 'public', 20)).filter(Boolean)).toHaveLength(16);
    expect((await admitRoom(env, 'guest', NOW)).ok).toBe(false);
    expect(await admitN(env, 'member', 5)).toEqual([true, true, true, true, false]);
    expect(counts(d)).toEqual({ all: 20, open: 16, public: 16, guest: 0 });
  });

  it('a member is still held to the per-address 10 a day', async () => {
    const d = db();
    const env = { ACCOUNTS: d, TICKET_SECRET: 'secret' };
    const ok: boolean[] = [];
    for (let i = 0; i < 11; i++) ok.push((await admitRoom(env, 'member', NOW, '203.0.113.9')).ok);
    expect(ok).toEqual([true, true, true, true, true, true, true, true, true, true, false]);
    expect((await admitRoom(env, 'member', NOW, '198.51.100.7')).ok).toBe(true);
  });
});

describe('a guest\'s lower per-address cap (GH-2891)', () => {
  const A = '203.0.113.9';
  const B = '198.51.100.7';
  const admitFrom = async (env: Parameters<typeof admitRoom>[0], kind: 'guest' | 'member', ip: string, n: number): Promise<boolean[]> => {
    const out: boolean[] = [];
    for (let i = 0; i < n; i++) out.push((await admitRoom(env, kind, NOW, ip)).ok);
    return out;
  };

  it('one address takes 3 of the 8 guest places; a second address still makes a guest room, and the refusals hold nothing', async () => {
    const d = db();
    const env = { ACCOUNTS: d, TICKET_SECRET: 'secret' };
    expect(await admitFrom(env, 'guest', A, 5)).toEqual([true, true, true, false, false]);
    expect(counts(d)).toEqual({ all: 3, open: 3, public: 0, guest: 3 });
    expect(await admitFrom(env, 'guest', B, 1)).toEqual([true]);
    expect(counts(d)).toEqual({ all: 4, open: 4, public: 0, guest: 4 });
  });

  it('members are held to exactly the ruled 10 a day (GH-2879): a member at that address still makes rooms up to 10, counting its guest rooms', async () => {
    const d = db();
    const env = { ACCOUNTS: d, TICKET_SECRET: 'secret' };
    expect(await admitFrom(env, 'guest', A, 4)).toEqual([true, true, true, false]);
    expect(await admitFrom(env, 'member', A, 8)).toEqual([true, true, true, true, true, true, true, false]);
    // A member alone still gets its 10, and then a guest from that address gets nothing.
    expect(await admitFrom(env, 'member', B, 11)).toEqual([true, true, true, true, true, true, true, true, true, true, false]);
    expect(await admitFrom(env, 'guest', B, 1)).toEqual([false]);
    expect(counts(d)).toEqual({ all: 20, open: 3, public: 0, guest: 3 });
  });

  it('GH-2901: a guest rotating IPv6 addresses inside one /64 is one address and takes 3; another /64 still gets in', async () => {
    const d = db();
    const env = { ACCOUNTS: d, TICKET_SECRET: 'secret' };
    const ok: boolean[] = [];
    for (let i = 1; i <= 5; i++) ok.push((await admitRoom(env, 'guest', NOW, `2001:db8:4:4::${i}`)).ok);
    expect(ok).toEqual([true, true, true, false, false]);
    expect((await admitRoom(env, 'guest', NOW, '2001:db8:4:5::1')).ok).toBe(true);
    expect(counts(d)).toEqual({ all: 4, open: 4, public: 0, guest: 4 });
  });

  it('the cap is a vars value: ROOM_DAY_GUEST_IP_CAP 5 lets one address take 5', async () => {
    const env = { ACCOUNTS: db(), TICKET_SECRET: 'secret', ROOM_DAY_GUEST_IP_CAP: '5' };
    expect(await admitFrom(env, 'guest', A, 6)).toEqual([true, true, true, true, true, false]);
  });
});

describe('POST /api/match: the member is the cookie\'s (GH-2879)', () => {
  async function world(d1: D1Like = db()) {
    const created: string[] = [];
    const rooms = { idFromName: (n: string) => n, get: (id: unknown) => ({ fetch: async (req: Request) => { if (new URL(req.url).pathname === '/create') created.push(String(id)); return new Response('', { status: 201 }); } }) };
    const a = await seedWalletMember(d1, 'idA', NOW);
    const env = { DB: {} as Env['DB'], ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: 'secret', ROOMS: rooms, ACCOUNTS: d1, ROOM_DAY_GUEST_CAP: '2' } as unknown as Env;
    return { env, created, a };
  }
  const post = (body: unknown, ip: string, cookie?: string) =>
    new Request(`${ORIGIN}/api/match`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': ip, ...(cookie === undefined ? {} : { cookie }) }, body: JSON.stringify(body) });
  const versus = { player: 'p1', callsign: 'A', build: 'b1', mode: 'versus', map: 'tel_marum' };

  it('guests fill their places and get a 503; a signed-in member still makes a room, counted at the total alone', async () => {
    const d = db();
    const w = await world(d);
    expect((await handleMatch(post(versus, '203.0.113.1'), w.env, NOW)).status).toBe(201);
    expect((await handleMatch(post(versus, '203.0.113.2'), w.env, NOW)).status).toBe(201);
    expect((await handleMatch(post(versus, '203.0.113.3'), w.env, NOW)).status).toBe(503);
    expect(counts(d)).toEqual({ all: 2, open: 2, public: 0, guest: 2 });
    expect((await handleMatch(post(versus, '203.0.113.4', w.a.cookie), w.env, NOW)).status).toBe(201);
    expect(counts(d)).toEqual({ all: 3, open: 2, public: 0, guest: 2 });
    expect(w.created).toHaveLength(3);
  });

  it('GH-3004: the refusal says which limit: a member at their own says so with the limit, the day\'s total says so, the address\'s keeps today\'s answer', async () => {
    const d = db();
    const w = await world(d);
    const day = Math.floor(NOW / 86_400_000);
    // the member's own five
    d.raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('rooms-member', ?, ?, 5)").run(w.a.memberId, day);
    const mine = await handleMatch(post(versus, '203.0.113.1', w.a.cookie), w.env, NOW);
    expect([mine.status, await mine.json(), mine.headers.get('retry-after')]).toEqual([503, { refused: 'mine', limit: 5 }, String(secondsToReset(NOW))]);
    // the day's total
    d.raw.prepare("DELETE FROM rate_day WHERE scope = 'rooms-member'").run();
    d.raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('rooms', 'member', ?, 37)").run(day);
    const full = await handleMatch(post(versus, '203.0.113.1', w.a.cookie), w.env, NOW);
    expect([full.status, await full.json(), full.headers.get('retry-after')]).toEqual([503, { refused: 'day' }, String(secondsToReset(NOW))]);
    // an address past its own count: any other reason keeps today's answer
    d.raw.prepare("DELETE FROM rate_day WHERE scope = 'rooms'").run();
    const ipTwo = { ...w.env, ROOM_DAY_IP_CAP: '2' } as Env;
    for (let i = 0; i < 2; i++) expect((await handleMatch(post(versus, '203.0.113.9', w.a.cookie), ipTwo, NOW)).status).toBe(201);
    const other = await handleMatch(post(versus, '203.0.113.9', w.a.cookie), ipTwo, NOW);
    expect([other.status, await other.text()]).toEqual([503, 'rooms are full for today']);
  });

  it('GH-3004: a guest refused by the guests\' share while the day has room is told so, only when accounts are open; the whole day full is the general answer', async () => {
    const d = db();
    const w = await world(d);   // the guests' share is 2 here
    const open = (v: string | null) => {
      d.raw.prepare("DELETE FROM flags WHERE name = 'accounts'").run();
      if (v !== null) d.raw.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('accounts', ?, 0)").run(v);
    };
    for (const ip of ['203.0.113.1', '203.0.113.2']) expect((await handleMatch(post(versus, ip), w.env, NOW)).status).toBe(201);
    open('open');
    const guests = await handleMatch(post(versus, '203.0.113.3'), w.env, NOW);
    expect([guests.status, await guests.json(), guests.headers.get('retry-after')]).toEqual([503, { refused: 'guests' }, String(secondsToReset(NOW))]);
    // accounts closed or absent: a guest cannot sign in, so the general answer
    open('closed');
    expect(await (await handleMatch(post(versus, '203.0.113.4'), w.env, NOW)).json()).toEqual({ refused: 'day' });
    open(null);
    expect(await (await handleMatch(post(versus, '203.0.113.5'), w.env, NOW)).json()).toEqual({ refused: 'day' });
    // the whole day full: the general answer, accounts open or not
    open('open');
    d.raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('rooms', 'member', ?, 35)").run(Math.floor(NOW / 86_400_000));
    expect(await (await handleMatch(post(versus, '203.0.113.6'), w.env, NOW)).json()).toEqual({ refused: 'day' });
    // a member is never told the guests' share
    expect(await (await handleMatch(post(versus, '203.0.113.7', w.a.cookie), w.env, NOW)).json()).toEqual({ refused: 'day' });
  });

  it('GH-3004: the open places spent by the queue while the guests\' own share is not: a guest is told the guests\' share (signing in still opens a room)', async () => {
    const d = db();
    const w = await world(d);
    d.raw.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('accounts', 'open', 0)").run();
    d.raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('rooms', 'public', ?, 30)").run(Math.floor(NOW / 86_400_000));
    expect(await (await handleMatch(post(versus, '203.0.113.1'), w.env, NOW)).json()).toEqual({ refused: 'guests' });
    expect((await handleMatch(post(versus, '203.0.113.2', w.a.cookie), w.env, NOW)).status).toBe(201);
  });

  it('a body that names a member makes nobody a member: with the guest places spent it is still a 503', async () => {
    const d = db();
    const w = await world(d);
    for (const ip of ['203.0.113.1', '203.0.113.2']) expect((await handleMatch(post(versus, ip), w.env, NOW)).status).toBe(201);
    const forged = { ...versus, member: 'PUB-idA', memberId: w.a.memberId, publicId: 'PUB-idA', kind: 'human', account: true, signedIn: true };
    expect((await handleMatch(post(forged, '203.0.113.5'), w.env, NOW)).status).toBe(503);
    expect(counts(d)).toEqual({ all: 2, open: 2, public: 0, guest: 2 });
    expect(w.created).toHaveLength(2);
  });

  it('a guest refused at its per-address 3 (GH-2891) is three D1 statements (the room switch read and the day pre-read, GH-3004, then the address), and asks no Durable Object; an IPv6 /64 the same (GH-2901)', async () => {
    const d = db();
    const meter = newMeter();
    const w = await world(metered(d, meter));
    Object.assign(w.env, { ROOM_DAY_GUEST_CAP: '8' });
    for (let i = 0; i < 3; i++) expect((await handleMatch(post(versus, '203.0.113.1'), w.env, NOW)).status).toBe(201);
    Object.assign(meter, newMeter());
    expect((await handleMatch(post(versus, '203.0.113.1'), w.env, NOW)).status).toBe(503);
    expect(meter.n).toBe(3);   // the room switch's read, the day's pre-read (GH-3004), then the address
    expect(meter.over).toBe(0);
    expect(w.created).toHaveLength(3);
    // The same through an IPv6 /64, every create from a new address in it: the fourth costs the same three statements.
    const d6 = db();
    const meter6 = newMeter();
    const w6 = await world(metered(d6, meter6));
    Object.assign(w6.env, { ROOM_DAY_GUEST_CAP: '8' });
    for (let i = 1; i <= 3; i++) expect((await handleMatch(post(versus, `2001:db8:6:6::${i}`), w6.env, NOW)).status).toBe(201);
    Object.assign(meter6, newMeter());
    expect((await handleMatch(post(versus, '2001:db8:6:6::4'), w6.env, NOW)).status).toBe(503);
    expect(meter6.n).toBe(3);
    expect(w6.created).toHaveLength(3);
    // A second address is not held by the first's three.
    expect((await handleMatch(post(versus, '203.0.113.2'), w.env, NOW)).status).toBe(201);
    expect(counts(d)).toEqual({ all: 4, open: 4, public: 0, guest: 4 });
  });

  it('the D1 budget of a create, metered: a guest refused at the total 2 statements, a member 8, far under 50', async () => {
    // Measured here: a guest refused by the total and a member's create. Not metered, derived: a member's create that fails after
    // admission adds 3 give-backs (the total, the address, the member's own count), a stale cookie 1 session read, and a session
    // that slides on its first request a 2-statement batch, so the widest path (a sliding member whose create fails) is 13.
    // Every path is at most 13 of the 50.
    const d = db();
    const meter = newMeter();
    const w = await world(metered(d, meter));
    Object.assign(w.env, { ROOM_DAY_CAP: '1', ROOM_DAY_GUEST_CAP: '8' });
    await admitRoom({ ACCOUNTS: d }, 'member', NOW);   // the total spent, unmetered
    Object.assign(meter, newMeter());
    expect((await handleMatch(post(versus, '203.0.113.1'), w.env, NOW)).status).toBe(503);
    expect(meter.n).toBe(2);   // the room switch's read, then the day's pre-read refuses with nothing written (GH-3004)
    expect(meter.over).toBe(0);
    expect(counts(d)).toEqual({ all: 1, open: 0, public: 0, guest: 0 });
    // A member's create: the room switch's read, the session, seat and record reads, the day's pre-read, then the address, the
    // member's own count and the total.
    const d2 = db();
    const meter2 = newMeter();
    const w2 = await world(metered(d2, meter2));
    Object.assign(meter2, newMeter());
    expect((await handleMatch(post(versus, '203.0.113.1', w2.a.cookie), w2.env, NOW)).status).toBe(201);
    expect(meter2.n).toBe(8);
    expect(meter2.over).toBe(0);
  });
});

describe('a member\'s own day count (GH-3004)', () => {
  const mine = (d: Db, member: string): number => (d.raw.prepare("SELECT n FROM rate_day WHERE scope = 'rooms-member' AND key = ?").get(member) as { n: number } | undefined)?.n ?? 0;

  it('one member makes 5 friend rooms a day and a 6th is refused holding nothing; another member still makes one', async () => {
    const d = db();
    const env = { ACCOUNTS: d };
    const got: boolean[] = [];
    for (let i = 0; i < 6; i++) got.push((await admitRoom(env, 'member', NOW, undefined, { member: 'm1' })).ok);
    expect(got).toEqual([true, true, true, true, true, false]);
    expect(mine(d, 'm1')).toBe(5);
    expect(counts(d)).toEqual({ all: 5, open: 0, public: 0, guest: 0 });
    expect((await admitRoom(env, 'member', NOW, undefined, { member: 'm2' })).ok).toBe(true);
    expect(mine(d, 'm2')).toBe(1);
  });

  it('a room the total refuses gives the member\'s count back, and a refund of an admitted room does too', async () => {
    const d = db();
    const env = { ACCOUNTS: d, ROOM_DAY_CAP: '1' };
    const first = await admitRoom(env, 'member', NOW, undefined, { member: 'm1' });
    expect(first.ok).toBe(true);
    expect((await admitRoom(env, 'member', NOW, undefined, { member: 'm2' })).ok).toBe(false);
    expect(mine(d, 'm2')).toBe(0);
    await refundRoom(env, first.ticket, NOW);
    expect(mine(d, 'm1')).toBe(0);
    expect(counts(d)).toEqual({ all: 0, open: 0, public: 0, guest: 0 });
  });

  it('two creates racing past the read at 4: the guarded count admits one, and the loser gives its address back', async () => {
    const d = db();
    d.raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('rooms-member', 'm1', ?, 4)").run(Math.floor(NOW / 86_400_000));
    const env = { ACCOUNTS: d, TICKET_SECRET: 'secret' };
    const both = await Promise.all([0, 1].map(() => admitRoom(env, 'member', NOW, '203.0.113.5', { member: 'm1' })));
    expect(both.map((r) => r.ok).sort()).toEqual([false, true]);
    expect(mine(d, 'm1')).toBe(5);
    expect(counts(d)).toEqual({ all: 1, open: 0, public: 0, guest: 0 });
    expect((d.raw.prepare("SELECT SUM(n) AS n FROM rate_day WHERE scope = 'rooms-ip'").get() as { n: number }).n).toBe(1);
  });

  it('two members racing past the read for the day\'s last room: the one the total refuses gets its own count back', async () => {
    const d = db();
    const env = { ACCOUNTS: d, ROOM_DAY_CAP: '1' };
    const both = await Promise.all(['m1', 'm2'].map((m) => admitRoom(env, 'member', NOW, undefined, { member: m })));
    expect(both.map((r) => r.ok)).toEqual([true, false]);
    expect(both[1]?.refused).toBe('day');   // told the day is full, not that their own rooms are used
    expect([mine(d, 'm1'), mine(d, 'm2')]).toEqual([1, 0]);
  });

  it('a guest\'s room is never counted against a member, whatever it is passed', async () => {
    const d = db();
    expect((await admitRoom({ ACCOUNTS: d }, 'guest', NOW, undefined, { member: 'm1' })).ok).toBe(true);
    expect(mine(d, 'm1')).toBe(0);
  });
});
