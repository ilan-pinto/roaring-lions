// GH-2892 (casual queue design sections 3.4 and 6, slice 2): the public mint fails CLOSED, a room that never started gives its place back,
// and a member has 6 public matches a day (counted in the object's rows, by member only: the lead's ruling of 21 Dec). GH-2910: an address has 6
// a day too, counted in D1 in the public charge's own statement (the fold-in, ruled 21 Dec). The real object over a real SQLite storage and the real ACCOUNTS schema.
// Oracles are literals; each check names its one-line mutation in the commit message.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cookieFor, fakeRooms, hangOn, lastOf, matchedOf, makeQueue, said, seedMember, T0, type Queue } from './test-kit';
import { handleQueue, QUEUE_PATH } from './upgrade';
import { resetCasualCache } from './casual-mode';
import { memberHash } from './keys';
import { mintRoom } from './mint';
import type { Env } from '../d1';
import type { FakeSocket } from '../match/fake-do';
import { PUBLIC_PLACE_KEY, PUBLIC_PLACE_SCOPE } from './public-place';

beforeEach(() => { resetCasualCache(); vi.restoreAllMocks(); });
const DAY = 86_400_000;
const POLL = 45_000;
const TODAY = Math.floor(T0 / DAY);
const placesUsed = async (q: Queue, day = TODAY): Promise<number> => (await q.db.prepare("SELECT n FROM rate_day WHERE scope = 'rooms' AND key = 'public' AND day = ?1").bind(day).first<{ n: number }>())?.n ?? 0;

async function play(q: Queue, a: number, b: number, o: { netA?: string; netB?: string } = {}) {
  const A = await q.join(a, { ...(o.netA === undefined ? {} : { net: o.netA }) });
  const B = await q.join(b, { ...(o.netB === undefined ? {} : { net: o.netB }) });
  await q.send(A.ws, { t: 'accept' });
  await q.send(B.ws, { t: 'accept' });
  return { A, B, body: q.rooms.requests.at(-1)?.body };
}

/** Makes every ACCOUNTS statement whose SQL contains `text` THROW when it runs. */
function throwOn(q: Queue, text: string): void {
  const boom = { bind: () => boom, first: () => Promise.reject(new Error('D1 is over its write quota')), all: () => Promise.reject(new Error('D1 is over its write quota')), run: () => Promise.reject(new Error('D1 is over its write quota')) };
  const real = q.db;
  (q.env as { ACCOUNTS?: unknown }).ACCOUNTS = { ...real, prepare: (sql: string) => (sql.includes(text) ? boom : real.prepare(sql)), batch: real.batch.bind(real) };
}

describe('the public mint fails CLOSED (design 3.4)', () => {
  it('a count that THROWS refuses the mint: no room is made, both players are requeued with their wait, nobody is closed, nothing is held', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await makeQueue();
    throwOn(q, 'INSERT INTO rate_day');
    const { A, B } = await play(q, 1, 2);
    expect(q.rooms.requests, 'no create-public was sent').toHaveLength(0);
    expect(lastOf(A.ws, 'requeued')).toBeDefined();
    expect(lastOf(B.ws, 'requeued')).toBeDefined();
    expect(lastOf(A.ws, 'closed')).toBeUndefined();
    expect(lastOf(B.ws, 'closed')).toBeUndefined();
    expect((q.mm['store'] as { busyOffer(h: string, now: number): unknown }).busyOffer(await memberHash(q.secret, 'member-1'), q.clock.t), 'no row: nobody is busy').toBeNull();
  });

  it('a count that TIMES OUT refuses the same way', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await makeQueue();
    hangOn(q, 'INSERT INTO rate_day');
    const { A, B } = await play(q, 1, 2);
    expect(q.rooms.requests).toHaveLength(0);
    expect(lastOf(A.ws, 'requeued')).toBeDefined();
    expect(lastOf(B.ws, 'requeued')).toBeDefined();
  });

  it('the requeued pair is offered again and mints once the database is back: nothing was spent or lost', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await makeQueue();
    const real = q.env.ACCOUNTS;
    throwOn(q, 'INSERT INTO rate_day');
    const { A, B } = await play(q, 1, 2);
    (q.env as { ACCOUNTS?: unknown }).ACCOUNTS = real;
    await q.send(A.ws, { t: 'accept' });            // no offer is open: a settle that pairs them again
    expect(said(A.ws).filter((m) => m.t === 'found')).toHaveLength(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(q.rooms.requests).toHaveLength(1);
    expect(matchedOf(A.ws).code).toBe(q.rooms.requests[0]?.body.code);
    expect(await placesUsed(q)).toBe(1);
  });

  it('mintRoom itself: no accounts database is a refusal (why count), and the relay is never asked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const rooms = fakeRooms();
    const env = { TICKET_SECRET: 's', ROOMS: rooms.ns } as unknown as Env;
    const q = await makeQueue();
    const res = await mintRoom(env, T0, { offerId: 'a'.repeat(32), code: 'ABCDEF', map: 'beit_sahwan_outskirts', matchup: 'mirror', build: 'b', nets: ['na', 'nb'], netsPrev: ['pa', 'pb'], seats: [(await q.join(1)).ws && { memberId: 'member-1', publicId: 'P1', name: 'n', showRecord: false, record: { won: 0, lost: 0, drawn: 0 } }, { memberId: 'member-2', publicId: 'P2', name: 'n', showRecord: false, record: { won: 0, lost: 0, drawn: 0 } }] as never });
    expect(res).toEqual({ ok: false, why: 'count' });
    expect(rooms.requests).toHaveLength(0);
  });

  it('control: the same mint with a healthy database makes one room and charges one place', async () => {
    const q = await makeQueue();
    await play(q, 1, 2);
    expect(q.rooms.requests).toHaveLength(1);
    expect(await placesUsed(q)).toBe(1);
  });
});

describe('a public room that ends before tick 0 gives its place back (design 3.4)', () => {
  const ended = async (patch: Parameters<Queue['rooms']['setPublic']>[1]) => {
    const q = await makeQueue();
    const { body } = await play(q, 1, 2);
    expect(await placesUsed(q), 'charged at the mint').toBe(1);
    q.rooms.setPublic(body!.code, patch);
    await q.advance(POLL + 1);
    return q;
  };
  it('a room that EXPIRED (nobody arrived) gives its place back', async () => {
    const q = await ended({ over: true, missing: [0, 1] });
    expect(await placesUsed(q)).toBe(0);
  });
  it('a no-show gives it back', async () => {
    expect(await placesUsed(await ended({ over: true, missing: [1] }))).toBe(0);
  });
  it('a face-off leave gives it back', async () => {
    expect(await placesUsed(await ended({ over: true, left: [0] }))).toBe(0);
  });
  it('a room that reached tick 0 does NOT: started and still running, and started and over', async () => {
    expect(await placesUsed(await ended({ started: true }))).toBe(1);
    expect(await placesUsed(await ended({ started: true, over: true }))).toBe(1);
  });
  it('a room still waiting at the check (not over, not started) keeps its place: it may yet start', async () => {
    expect(await placesUsed(await ended({}))).toBe(1);
  });
  it('exactly once: the poll and a busy rejoin that race, and later wakes, give back ONE place', async () => {
    const q = await makeQueue();
    const { body } = await play(q, 1, 2);
    await play(q, 3, 4);                                     // another room holds a place too, so a double refund reads as 0, not 1
    expect(await placesUsed(q)).toBe(2);
    q.rooms.setPublic(body!.code, { over: true, missing: [0] });
    await q.join(1);                                          // a busy rejoin finds the room over and claims the check
    await q.advance(POLL + 1);                                // the poll finds it already done
    await q.advance(2 * 3_600_000);
    expect(await placesUsed(q)).toBe(1);
  });
  it('the place goes back to the day it was CHARGED to, not to the day the room was found over', async () => {
    const q = await makeQueue();
    q.clock.t = T0 + 11 * 3_600_000 + 59 * 60_000;           // 23:59 UTC on the 20th
    const { body } = await play(q, 1, 2);
    expect(await placesUsed(q, TODAY)).toBe(1);
    await q.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('rooms', 'public', ?1, 5)").bind(TODAY + 1).run();
    q.rooms.setPublic(body!.code, { over: true, missing: [0, 1] });
    await q.advance(POLL + 61_000);                          // found over after midnight
    expect(q.clock.t).toBeGreaterThan((TODAY + 1) * DAY);
    expect(await placesUsed(q, TODAY)).toBe(0);
    expect(await placesUsed(q, TODAY + 1), "the new day's count is untouched").toBe(5);
  });
  it('a refund that throws is logged and costs nothing else: the room is still over and the members free', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await makeQueue();
    const { body } = await play(q, 1, 2);
    throwOn(q, 'UPDATE rate_day');
    q.rooms.setPublic(body!.code, { over: true, missing: [0, 1] });
    await q.advance(POLL + 1);
    expect(spy.mock.calls.some((c) => String(c[0]).includes('a public place could not be given back'))).toBe(true);
    expect(await placesUsed(q)).toBe(1);   // an over-count: the safe direction
  });
  it('a room made and charged but never announced (a seat left during the mint) gives its place back', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    q.rooms.setBeforeCreate(async () => { B.ws.disconnected = true; });   // the socket is gone with no close callback (a deploy)
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(q.rooms.requests.length, 'the room was made').toBeGreaterThan(0);
    expect(lastOf(A.ws, 'matched')).toBeUndefined();
    expect(await placesUsed(q)).toBe(0);
  });
});

describe('the refund is claimed once, and a poll that may owe one needs room for both calls', () => {
  type Inner = { applyState(o: unknown, st: unknown, now: number, final: boolean): boolean; refundOwed(w?: unknown): Promise<void>; pollDue(now: number, w: { end: number; calls: number; mode: string }): Promise<boolean>; store: { dueOffers(now: number, n: number): { due: unknown[] } } };
  it('two checks that both find the room over (the poll and a busy rejoin, racing) give back ONE place: only the claimant queues it', async () => {
    const q = await makeQueue();
    await play(q, 1, 2);
    await play(q, 3, 4);                                                       // a second room, so a double refund cannot read as the same 0 as a single
    const inner = q.mm as unknown as Inner;
    q.clock.t += POLL + 1;
    const [row] = inner.store.dueOffers(q.clock.t, 1).due;
    const state = { status: 'closed', seats: 2, public: { offerId: (row as { id: string }).id, started: false, over: true, missing: [0, 1], left: [] } };
    expect(inner.applyState(row, state, q.clock.t, true)).toBe(true);
    expect(inner.applyState(row, state, q.clock.t, true), 'the loser of the claim still sees the room over').toBe(true);
    await inner.refundOwed();
    expect(await placesUsed(q)).toBe(1);
  });
  it('at 44 calls a due check waits: its poll and its possible refund would be the 45th and the 46th', async () => {
    const q = await makeQueue();
    const { body } = await play(q, 1, 2);
    q.rooms.setPublic(body!.code, { over: true, missing: [0, 1] });
    const inner = q.mm as unknown as Inner;
    q.clock.t += POLL + 1;
    const wake = { end: Number.MAX_SAFE_INTEGER, calls: 44, mode: 'testers' };
    expect(await inner.pollDue(q.clock.t, wake)).toBe(true);                   // more is due, the next wake takes it
    expect(wake.calls).toBe(44);
    expect(q.rooms.stateCalls).toEqual([]);
    wake.calls = 43;
    await inner.pollDue(q.clock.t, wake);
    expect(wake.calls).toBe(45);                                               // a poll and its refund: exactly the allowance
    expect(await placesUsed(q)).toBe(0);
  });
});

describe('6 public matches a member a day (design 6; per member only, the lead\'s ruling of 21 Dec)', () => {
  /** Plays `n` public matches to the end of the day's count: each a started room (so none is given back). */
  async function started(q: Queue, pairs: [number, number][], o: { net?: (who: number) => string } = {}) {
    for (const [a, b] of pairs) {
      const A = await q.join(a, o.net === undefined ? {} : { net: o.net(a) });
      const B = await q.join(b, o.net === undefined ? {} : { net: o.net(b) });
      await q.send(A.ws, { t: 'accept' });
      await q.send(B.ws, { t: 'accept' });
      q.rooms.setPublic(q.rooms.requests.at(-1)!.body.code, { started: true, over: true });
      await q.advance(POLL + 1);
    }
  }
  it('a member\'s 7th public match of the day is closed{daily} with the day\'s reset; the 6th is admitted', async () => {
    const q = await makeQueue({ env: { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999' } });
    await started(q, [1, 2, 3, 4, 5, 6].map((i) => [1, 100 + i] as [number, number]));
    expect(q.rooms.requests).toHaveLength(6);
    const seventh = await q.join(1);
    expect(lastOf(seventh.ws, 'closed')).toEqual({ t: 'closed', reason: 'daily', until: (TODAY + 1) * DAY });
    expect(lastOf((await q.join(300)).ws, 'queued'), 'another member is not affected').toBeDefined();
  });
  it('five matches leave the member a sixth', async () => {
    const q = await makeQueue({ env: { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999' } });
    await started(q, [1, 2, 3, 4, 5].map((i) => [1, 100 + i] as [number, number]));
    expect(lastOf((await q.join(1)).ws, 'queued')).toBeDefined();
  });
  it('a new UTC day starts the count at 0: yesterday\'s six matches are not today\'s', async () => {
    const q = await makeQueue({ env: { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999' } });
    await started(q, [1, 2, 3, 4, 5, 6].map((i) => [1, 100 + i] as [number, number]));
    expect(lastOf((await q.join(1)).ws, 'closed')?.reason).toBe('daily');
    q.clock.t = (TODAY + 1) * DAY + 60_000;
    expect(lastOf((await q.join(1)).ws, 'queued')).toBeDefined();
  });
  it('a refunded room (never started) is not one of the 6: six rooms that expired leave the member a seventh', async () => {
    const q = await makeQueue({ env: { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999' } });
    for (let i = 1; i <= 6; i++) {
      const { body } = await play(q, 1, 100 + i);
      q.rooms.setPublic(body!.code, { over: true, missing: [0, 1] });
      await q.advance(POLL + 1);
      q.clock.t += 20 * 60_000;                                                // past the cooldown ladder's top
    }
    expect(q.rooms.requests).toHaveLength(6);
    expect(lastOf((await q.join(1)).ws, 'queued')).toBeDefined();
  });
  it('the mint re-checks: a room recorded for the member after the entry joined (5 of 6 then) makes the 7th, and the mint refuses it', async () => {
    const q = await makeQueue({ env: { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999' } });
    await started(q, [1, 2, 3, 4, 5].map((i) => [1, 100 + i] as [number, number]));                  // 5 of 6 spent
    const A = await q.join(1);                                                   // the count says 5, under 6: queued
    expect(lastOf(A.ws, 'queued')).toBeDefined();
    const B = await q.join(200);
    // A sixth room for member 1 is recorded meanwhile (another socket's match, already over and started): written straight to the store.
    const h = await memberHash(q.secret, 'member-1');
    (q.mm['store'] as { putOffer(o: unknown): void }).putOffer({ id: 'elsewhere', code: 'ELSEWHERE', s0: h, s1: 'someone', busyUntil: 0, keepUntil: q.clock.t + DAY, pollAt: 0, tries: 1, outcome: 1, absent: 0, day: TODAY });
    for (const w of [A, B]) await q.send(w.ws, { t: 'accept' });
    expect(q.rooms.requests, 'no 7th room is made').toHaveLength(5);
    expect(lastOf(A.ws, 'closed')).toEqual({ t: 'closed', reason: 'daily', until: (TODAY + 1) * DAY });
    expect(lastOf(B.ws, 'requeued'), 'the other player keeps the queue').toBeDefined();
  });
  it('no stored row carries an address key (the lead\'s ruling of 21 Dec): not at the mint, not after a start, a refund or a refused mint', async () => {
    const q = await makeQueue({ env: { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999' } });
    const keys: string[] = [];
    const net = (who: number) => { const o = { net: `addr-key-${who}-today`, netPrev: `addr-key-${who}-yesterday` }; keys.push(o.net, o.netPrev); return o; };
    const stored = () => JSON.stringify(q.state.storage.dump()) + JSON.stringify([...((q.state.storage as unknown as { kv: Map<string, unknown> }).kv)]);
    const holds = (when: string) => { const all = stored(); for (const k of keys) expect(all.includes(k), `${when}: ${k} is stored`).toBe(false); };
    // A room that starts: stored at the mint, read at its check.
    let A = await q.join(1, net(1)); let B = await q.join(2, net(2));
    await q.send(A.ws, { t: 'accept' }); await q.send(B.ws, { t: 'accept' });
    expect(q.state.storage.dump().offer, 'the room is recorded').toHaveLength(1);
    holds('after the mint');
    q.rooms.setPublic(q.rooms.requests.at(-1)!.body.code, { started: true, over: true });
    await q.advance(POLL + 1);
    holds('after a started room\'s check');
    // A room that never starts (both no-shows): the refund.
    A = await q.join(3, net(3)); B = await q.join(4, net(4));
    await q.send(A.ws, { t: 'accept' }); await q.send(B.ws, { t: 'accept' });
    q.rooms.setPublic(q.rooms.requests.at(-1)!.body.code, { over: true, missing: [0, 1] });
    await q.advance(POLL + 1);
    holds('after a refund');
    // A failed count (requeued) and the remint that follows.
    throwOn(q, 'INSERT INTO rate_day');
    A = await q.join(5, net(5)); B = await q.join(6, net(6));
    await q.send(A.ws, { t: 'accept' }); await q.send(B.ws, { t: 'accept' });
    holds('after a refused mint');
    expect(q.state.storage.dump().offer.length, 'the rows the count reads are there').toBeGreaterThanOrEqual(2);
  });
  it('the day\'s rows are swept the day after: an alarm is wanted just after midnight, and the sweep empties the table', async () => {
    const q = await makeQueue();
    const { body } = await play(q, 1, 2);
    q.rooms.setPublic(body!.code, { started: true, over: true });
    await q.advance(POLL + 1);
    await q.advance(2 * 3_600_000);                                              // past the rematch hold and an hourly sweep: the row is kept for the count
    expect(q.state.storage.dump().offer).toHaveLength(1);
    // With nothing else to wake for (no started-count rows are dirty, no search, no poll) the day's rows alone arm the sweep for midnight.
    q.state.storage.alarmAt = null;
    (q.mm['store'] as { dirty: boolean }).dirty = false;
    await (q.mm as unknown as { armAlarm(now: number, overflow: boolean): Promise<void> }).armAlarm(q.clock.t, false);
    expect(q.state.storage.alarmAt, 'a sweep is armed for the next midnight').toBe((TODAY + 1) * DAY);
    q.clock.t = (TODAY + 1) * DAY;
    q.state.storage.alarmAt = null;
    await q.mm.alarm();
    expect(q.state.storage.dump().offer).toEqual([]);
  });
});

describe('GH-2910: 6 public matches an address a day, counted in the public charge itself (the fold-in)', () => {
  const env = { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999', ROOM_DAY_OPEN_CAP: '9999' };
  const netCount = async (q: Queue, key: string, day = TODAY): Promise<number> => (await q.db.prepare("SELECT n FROM rate_day WHERE scope = 'queue-ip' AND key = ?1 AND day = ?2").bind(key, day).first<{ n: number }>())?.n ?? 0;
  /** Six started matches, each a different member on the line `one-line` against a member on a line of its own. */
  async function sixOnOneLine(q: Queue, o: { start: boolean } = { start: true }) {
    for (let i = 1; i <= 6; i++) {
      const { body } = await play(q, i, 100 + i, { netA: 'one-line', netB: `own-line-${100 + i}` });
      q.rooms.setPublic(body!.code, o.start ? { started: true, over: true } : { over: true, missing: [0, 1] });
      await q.advance(POLL + 1);
      q.clock.t += 20 * 60_000;
    }
  }
  it('six members on one line play one match each; the seventh member on it is refused AT THE MINT: that seat closed{daily}, the other requeued, no room, nothing charged', async () => {
    const q = await makeQueue({ env });
    await sixOnOneLine(q);
    expect(q.rooms.requests).toHaveLength(6);
    expect(await netCount(q, 'one-line')).toBe(6);
    expect(await placesUsed(q)).toBe(6);
    const { A, B } = await play(q, 7, 200, { netA: 'one-line', netB: 'line-200' });
    expect(q.rooms.requests, 'no 7th room is made').toHaveLength(6);
    expect(lastOf(A.ws, 'closed')).toEqual({ t: 'closed', reason: 'daily', until: (TODAY + 1) * DAY });
    expect(lastOf(B.ws, 'requeued'), 'the other player keeps the queue').toBeDefined();
    expect(lastOf(B.ws, 'closed')).toBeUndefined();
    expect(await netCount(q, 'one-line'), 'the refusal wrote nothing').toBe(6);
    expect(await netCount(q, 'line-200')).toBe(0);
    expect(await placesUsed(q)).toBe(6);
  });
  it('the over seat is found whichever seat it holds', async () => {
    const q = await makeQueue({ env });
    await sixOnOneLine(q);
    const { A, B } = await play(q, 200, 7, { netA: 'line-200', netB: 'one-line' });
    expect(lastOf(B.ws, 'closed')?.reason).toBe('daily');
    expect(lastOf(A.ws, 'requeued')).toBeDefined();
  });
  it('five on the line leave it a sixth', async () => {
    const q = await makeQueue({ env });
    await sixOnOneLine(q);
    await q.db.prepare("UPDATE rate_day SET n = 5 WHERE scope = 'queue-ip' AND key = 'one-line'").run();
    await play(q, 7, 200, { netA: 'one-line', netB: 'line-200' });
    expect(q.rooms.requests).toHaveLength(7);
    expect(await netCount(q, 'one-line')).toBe(6);
  });
  it('matches MADE, not started (the lead accepted it): six rooms that never started give their places back but NOT the address counts', async () => {
    const q = await makeQueue({ env });
    await sixOnOneLine(q, { start: false });
    expect(await placesUsed(q), 'every place given back').toBe(0);
    expect(await netCount(q, 'one-line'), 'the address keeps its six').toBe(6);
    expect(await netCount(q, 'own-line-101')).toBe(1);
    const { A } = await play(q, 7, 200, { netA: 'one-line', netB: 'line-200' });
    expect(lastOf(A.ws, 'closed')?.reason).toBe('daily');
    expect(q.rooms.requests).toHaveLength(6);
  });
  it('a room that could not be made gives back all three rows in the same wake (the keys are still in memory there)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await makeQueue({ env, rooms: fakeRooms({ badRequest: true }) });
    const { A, B } = await play(q, 1, 2, { netA: 'line-1', netB: 'line-2' });
    expect(lastOf(A.ws, 'closed')?.reason).toBe('unavailable');
    expect(lastOf(B.ws, 'closed')?.reason).toBe('unavailable');
    expect([await placesUsed(q), await netCount(q, 'line-1'), await netCount(q, 'line-2')]).toEqual([0, 0, 0]);
  });
  it("the midnight edge (disclosed): an entry that joined before 00:00 carries yesterday's key, so a mint after it counts under that key and does not see today's", async () => {
    const q = await makeQueue({ env });
    q.clock.t = (TODAY + 1) * DAY - 5_000;                                       // 23:59:55
    const A = await q.join(1, { net: 'key-of-day-1' });
    const B = await q.join(2, { net: 'line-2' });
    q.clock.t = (TODAY + 1) * DAY + 5_000;                                       // 00:00:05 the next day, inside the 15 s to accept
    await q.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('queue-ip', 'key-of-day-2', ?1, 6)").bind(TODAY + 1).run();   // the same address, today's key: at its limit
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(q.rooms.requests, 'made: the one extra match the edge allows that entry').toHaveLength(1);
    expect(await netCount(q, 'key-of-day-1', TODAY + 1), "counted under yesterday's key, on today's row, which the door sums (upgrade.test.ts)").toBe(1);
  });
  it("after 00:00, six mints today under yesterday's key count against a fresh entry of that address (its netPrev; the Opus read's S1): closed{daily}, the other requeued", async () => {
    const seatsHeld = new Set<number>();
    for (const [first, seed] of [[true, 7], [false, 7], [true, 8], [false, 8], [true, 9], [false, 9]] as [boolean, number][]) {   // the seat is drawn: several draws, so the entry holds each seat
      const q = await makeQueue({ env, seed });
      await q.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('queue-ip', 'key-of-yesterday', ?1, 6)").bind(TODAY).run();
      const join = (): Promise<[Awaited<ReturnType<Queue['join']>>, Awaited<ReturnType<Queue['join']>>]> => (first
        ? (async () => { const a = await q.join(1, { net: 'key-of-today', netPrev: 'key-of-yesterday' }); return [a, await q.join(2, { net: 'line-2', netPrev: 'line-2-prev' })]; })()
        : (async () => { const b = await q.join(2, { net: 'line-2', netPrev: 'line-2-prev' }); return [await q.join(1, { net: 'key-of-today', netPrev: 'key-of-yesterday' }), b]; })());
      const [A, B] = await join();
      const offered = A.ws.deserializeAttachment() as { offer?: { seat: number } };
      if (offered.offer !== undefined) seatsHeld.add(offered.offer.seat);
      await q.send(A.ws, { t: 'accept' });
      await q.send(B.ws, { t: 'accept' });
      expect(q.rooms.requests).toHaveLength(0);
      expect(lastOf(A.ws, 'closed')).toEqual({ t: 'closed', reason: 'daily', until: (TODAY + 1) * DAY });
      expect(lastOf(B.ws, 'requeued')).toBeDefined();
    }
    expect([...seatsHeld].sort(), 'the entry held seat 0 in some runs and seat 1 in others').toEqual([0, 1]);
  });
  it("a refusal that finds no address over and no cap full (the counts moved between the charge and the read; the Opus read's S2) closes nobody: both requeued", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await makeQueue({ env });
    const real = q.db;
    // The charge answers "refused" (no row back) though nothing is full: what a late charge given back in between looks like to the read.
    (q.env as { ACCOUNTS?: unknown }).ACCOUNTS = { ...real, prepare: (sql: string) => {
      const st = real.prepare(sql);
      if (!sql.includes('UNION SELECT ?8, ?9')) return st;
      const none = { bind: () => none, first: async () => null, all: async () => ({ results: [] }), run: async () => ({}) };
      return none as unknown as typeof st;
    }, batch: real.batch.bind(real) };
    const { A, B } = await play(q, 1, 2, { netA: 'line-1', netB: 'line-2' });
    expect(q.rooms.requests).toHaveLength(0);
    expect(lastOf(A.ws, 'closed')).toBeUndefined();
    expect(lastOf(B.ws, 'closed')).toBeUndefined();
    expect(lastOf(A.ws, 'requeued')).toBeDefined();
    expect(lastOf(B.ws, 'requeued')).toBeDefined();
  });
  it('a refusal with the public places full is the day\'s cap for both, as before', async () => {
    const q = await makeQueue();
    await q.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('rooms', 'public', ?1, 22)").bind(TODAY).run();
    const { A, B } = await play(q, 1, 2, { netA: 'line-1', netB: 'line-2' });
    expect(lastOf(A.ws, 'closed')).toEqual({ t: 'closed', reason: 'cap', until: (TODAY + 1) * DAY });
    expect(lastOf(B.ws, 'closed')?.reason).toBe('cap');
  });
  it("no D1 row pairs an address key with a member: the address rows are (queue-ip, key, day, n) alone, and no row of rate_day names a member", async () => {
    const q = await makeQueue({ env });
    await sixOnOneLine(q);
    const all = (await q.db.prepare('SELECT scope, key FROM rate_day').all<{ scope: string; key: string }>()).results;
    const hashes = await Promise.all([1, 2, 3, 4, 5, 6, 101, 102].map((i) => memberHash(q.secret, `member-${i}`)));
    for (const r of all) {
      expect(['queue-ip', 'rooms'], JSON.stringify(r)).toContain(r.scope);
      for (const h of hashes) expect(r.key.includes(h), JSON.stringify(r)).toBe(false);
      for (const i of [1, 2, 101]) expect(r.key.includes(`member-${i}`), JSON.stringify(r)).toBe(false);
    }
    expect(all.filter((r) => r.scope === 'queue-ip').map((r) => r.key).sort()).toEqual(['one-line', 'own-line-101', 'own-line-102', 'own-line-103', 'own-line-104', 'own-line-105', 'own-line-106']);
  });
  it('the refused mint costs the charge and ONE read: 2 statements, no create, and the wake pins hold (below)', async () => {
    const { openTestD1 } = await import('../test-d1');
    const { ACCOUNTS_MIGRATIONS } = await import('../account/test-kit');
    const { metered, newMeter } = await import('../test-d1-meter');
    const raw = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const meter = newMeter();
    const q = await makeQueue({ db: metered(raw, meter, { limit: 1_000_000 }), env });
    await raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('queue-ip', 'full-line', ?1, 6)").bind(TODAY).run();
    const A = await q.join(1, { net: 'full-line' });
    const B = await q.join(2, { net: 'line-2' });
    await q.send(A.ws, { t: 'accept' });
    meter.n = 0; meter.log.length = 0;
    await q.send(B.ws, { t: 'accept' });
    expect(q.rooms.requests).toHaveLength(0);
    expect(meter.log.filter((l) => /rate_day/.test(l)), meter.log.join('\n')).toHaveLength(2);
  });
});

describe('the cap read, the charge and the refund name ONE row', () => {
  it('a mint charges the place the upgrade then reads as spent; the refund frees it for the same upgrade', async () => {
    const q = await makeQueue({ env: { ROOM_DAY_PUBLIC_CAP: '1' } });
    const { body } = await play(q, 1, 2);
    expect(await placesUsed(q)).toBe(1);
    await seedMember(q.db, 50);
    const QUEUE = { idFromName: (n: string) => n, get: () => ({ fetch: async () => new Response('forwarded') }) };
    const env = { ...q.env, QUEUE, QUEUE_LIMIT: { limit: async () => ({ success: true }) } } as unknown as Env;
    const ask = async (): Promise<string> => {
      resetCasualCache();
      const res = await handleQueue(new Request(`https://x.test${QUEUE_PATH}`, { headers: { origin: 'https://x.test', upgrade: 'websocket', cookie: await cookieFor(q.db, 'member-50', q.clock.t) } }), env, q.clock.t, { refuse: (reason) => Response.json({ refused: reason }) });
      return res.headers.get('content-type')?.includes('json') === true ? ((await res.json()) as { refused: string }).refused : 'admitted';
    };
    expect(await ask(), 'the charge is what the upgrade reads').toBe('cap');
    q.rooms.setPublic(body!.code, { over: true, missing: [0, 1] });
    await q.advance(POLL + 1);
    expect(await ask(), 'the refund frees the same place').toBe('admitted');
    expect([PUBLIC_PLACE_SCOPE, PUBLIC_PLACE_KEY]).toEqual(['rooms', 'public']);   // GH-2879 (PR 2890) makes the key 'public': this literal is the one to change
  });
});

describe('a wake that mints AND gives places back stays inside 34 D1 statements and 45 outside calls (GH-2892)', () => {
  type Att2 = { offer?: { accepted: boolean; deadline: number } };
  async function wake(failCreates: boolean) {
    const { openTestD1 } = await import('../test-d1');
    const { ACCOUNTS_MIGRATIONS } = await import('../account/test-kit');
    const { metered, newMeter } = await import('../test-d1-meter');
    const raw = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const meter = newMeter();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const rooms = fakeRooms({});
    const q = await makeQueue({ db: metered(raw, meter, { limit: 1_000_000 }), rooms, env: { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999' } });
    const pairs: [FakeSocket, FakeSocket][] = [];
    for (let i = 0; i < 20; i++) {
      const A = await q.join(2 * i + 1, { net: `na${i}` });
      const B = await q.join(2 * i + 2, { net: `nb${i}` });
      pairs.push([A.ws, B.ws]);
    }
    const accept = (list: typeof pairs): void => { for (const [a, b] of list) for (const ws of [a, b]) { const x = ws.deserializeAttachment() as Att2; (x.offer as { accepted: boolean; deadline: number }).accepted = true; (x.offer as { deadline: number }).deadline = T0 + 10 * 60_000; ws.serializeAttachment(x); } };
    accept(pairs.slice(0, 8));
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();                                      // wake 1: 8 rooms made, their checks due in 45 s
    expect(q.rooms.requests).toHaveLength(8);
    for (const r of q.rooms.requests) q.rooms.setPublic(r.code, { over: true, missing: [0, 1] });   // all 8 ended before tick 0
    accept(pairs.slice(8));
    let bad: ReturnType<typeof fakeRooms> | null = null;
    if (failCreates) {
      bad = fakeRooms({ badRequest: true });
      const failing = bad;
      // The second wake's creates all answer 400; the checks still reach the first wake's rooms.
      (q.env as { ROOMS?: unknown }).ROOMS = { idFromName: rooms.ns.idFromName, get: (id: string) => ({ fetch: (req: Request) => (new URL(req.url).pathname === '/state' ? rooms.ns.get(id) : failing.ns.get(id)).fetch(req) }) };
    }
    q.clock.t += 45_001;
    meter.n = 0; meter.calls = 0; meter.log.length = 0;
    const creates0 = rooms.createCalls();
    const states0 = rooms.stateCalls.length;
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();                                      // wake 2: the checks (refunds) and the mints
    const creates = rooms.createCalls() - creates0 + (bad?.createCalls() ?? 0);
    const states = rooms.stateCalls.length - states0;
    return { meter, outside: meter.n + creates + states, raw, q, creates, states };
  }
  it('8 mints and 8 refunds in one wake: at most 34 D1 statements and 45 outside calls', async () => {
    const w = await wake(false);
    expect(w.q.rooms.requests.length - 8, 'the second wake minted').toBe(8);
    expect(w.states, 'and polled the first eight').toBe(8);
    expect(w.meter.n, w.meter.log.join('\n')).toBe(25);      // 1 flag + 8 x (re-check + charge) + 8 refunds
    expect(w.meter.n).toBeLessThanOrEqual(34);
    expect(w.outside).toBeLessThanOrEqual(45);
    expect((await w.raw.prepare("SELECT n FROM rate_day WHERE scope = 'rooms' AND key = 'public'").first<{ n: number }>())?.n, '8 + 8 charged, 8 given back').toBe(8);
  });
  it('the worst case: every create of the wake fails (3 statements a mint) and the checks still refund: at most 34 statements, at most 45 calls', async () => {
    const w = await wake(true);
    expect(w.meter.n, w.meter.log.join('\n')).toBe(31);      // 1 flag + 8 x (re-check + charge + give-back) + 6 checks' refunds
    expect(w.meter.n).toBeLessThanOrEqual(34);
    expect(w.creates).toBe(8);
    expect(w.states, 'the checks that did not fit wait for the next wake').toBe(6);
    expect(w.outside, 'the wake used its whole allowance').toBe(45);
  });
});

describe('GH-2910: a wake whose every mint an address refuses stays inside 34 statements and 45 outside calls', () => {
  it('8 mints refused by an address (charge + read each) and 8 refunds: 1 flag + 8 x 3 + 8 = 33 statements, no create', async () => {
    const { openTestD1 } = await import('../test-d1');
    const { ACCOUNTS_MIGRATIONS } = await import('../account/test-kit');
    const { metered, newMeter } = await import('../test-d1-meter');
    const raw = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const meter = newMeter();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const rooms = fakeRooms({});
    const q = await makeQueue({ db: metered(raw, meter, { limit: 1_000_000 }), rooms, env: { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999', ROOM_DAY_OPEN_CAP: '9999' } });
    const pairs: [FakeSocket, FakeSocket][] = [];
    for (let i = 0; i < 16; i++) pairs.push([(await q.join(2 * i + 1, { net: `na${i}` })).ws, (await q.join(2 * i + 2, { net: `nb${i}` })).ws]);
    const accept = (list: typeof pairs): void => { for (const [a, b] of list) for (const ws of [a, b]) { const x = ws.deserializeAttachment() as { offer: { accepted: boolean; deadline: number } }; x.offer.accepted = true; x.offer.deadline = T0 + 10 * 60_000; ws.serializeAttachment(x); } };
    accept(pairs.slice(0, 8));
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();                                                         // wake 1: 8 rooms, their checks due in 45 s
    expect(q.rooms.requests).toHaveLength(8);
    for (const r of q.rooms.requests) q.rooms.setPublic(r.code, { over: true, missing: [0, 1] });
    for (let i = 8; i < 16; i++) await raw.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('queue-ip', ?1, ?2, 6)").bind(`na${i}`, TODAY).run();
    accept(pairs.slice(8));
    q.clock.t += 45_001;
    meter.n = 0; meter.log.length = 0;
    const creates0 = rooms.createCalls();
    const states0 = rooms.stateCalls.length;
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();                                                         // wake 2: 8 refunds and 8 refused mints
    const creates = rooms.createCalls() - creates0;
    const states = rooms.stateCalls.length - states0;
    expect(creates).toBe(0);
    expect(states).toBe(8);
    expect(meter.n, meter.log.join('\n')).toBe(33);
    expect(meter.n).toBeLessThanOrEqual(34);
    expect(meter.n + creates + states).toBeLessThanOrEqual(45);
    for (let i = 8; i < 16; i++) expect((pairs[i]![0].sent as string[]).some((m) => m.includes('"daily"')), `na${i}`).toBe(true);
  });
});

describe('a count that times out and lands LATER is an outside call the wake reserves (GH-2892 security review S1)', () => {
  it('slow counts, failing creates and due refunds in one wake: the calls the fakes and the meter really received stay within 45', async () => {
    const { openTestD1 } = await import('../test-d1');
    const { ACCOUNTS_MIGRATIONS } = await import('../account/test-kit');
    const { metered, newMeter } = await import('../test-d1-meter');
    const raw = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const meter = newMeter();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const rooms = fakeRooms({});
    const q = await makeQueue({ db: metered(raw, meter, { limit: 1_000_000 }), rooms, env: { ROOM_DAY_CAP: '9999', ROOM_DAY_PUBLIC_CAP: '9999' } });
    const pairs: [FakeSocket, FakeSocket][] = [];
    for (let i = 0; i < 20; i++) { pairs.push([(await q.join(2 * i + 1, { net: `na${i}` })).ws, (await q.join(2 * i + 2, { net: `nb${i}` })).ws]); }
    const accept = (list: typeof pairs): void => { for (const [a, b] of list) for (const ws of [a, b]) { const x = ws.deserializeAttachment() as { offer: { accepted: boolean; deadline: number } }; x.offer.accepted = true; x.offer.deadline = T0 + 10 * 60_000; ws.serializeAttachment(x); } };
    accept(pairs.slice(0, 8));
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();                                                         // wake 1: 8 rooms, their checks due
    for (const r of q.rooms.requests) q.rooms.setPublic(r.code, { over: true, missing: [0, 1] });
    accept(pairs.slice(8));
    // Wake 2: the first 3 counts are slow (they time out at 800 ms and land at 1.1 s); every create answers 503.
    const bad = fakeRooms({ serverError: 1_000_000 });
    (q.env as { ROOMS?: unknown }).ROOMS = { idFromName: rooms.ns.idFromName, get: (id: string) => ({ fetch: (req: Request) => (new URL(req.url).pathname === '/state' ? rooms.ns.get(id) : bad.ns.get(id)).fetch(req) }) };
    let slow = 3;
    const real = meter;
    const inner = q.env.ACCOUNTS as typeof q.db;
    (q.env as { ACCOUNTS?: unknown }).ACCOUNTS = { ...inner, prepare: (sql: string) => {
      const st = inner.prepare(sql);
      if (!sql.includes('INSERT INTO rate_day (scope, key, day, n) SELECT') || slow === 0) return st;
      slow--;
      const late = (f: () => Promise<unknown>) => async () => { await new Promise((r) => setTimeout(r, 1100)); return f(); };
      const wrap = (s: typeof st): typeof st => ({ ...s, bind: (...v: unknown[]) => wrap(s.bind(...v)), first: late(() => s.first()), all: late(() => s.all()), run: late(() => s.run()) }) as never;
      return wrap(st);
    }, batch: inner.batch.bind(inner) };
    q.clock.t += 45_001;
    real.n = 0; real.calls = 0;
    const creates0 = bad.createCalls();
    const states0 = rooms.stateCalls.length;
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();
    await new Promise((r) => setTimeout(r, 1500));                              // the slow counts land, and their give-backs are made
    const outside = real.n + (bad.createCalls() - creates0) + (rooms.stateCalls.length - states0);
    expect(outside, `D1 ${real.n}, creates ${bad.createCalls() - creates0}, checks ${rooms.stateCalls.length - states0}`).toBeLessThanOrEqual(45);
    expect(real.n).toBeLessThanOrEqual(34);
  }, 30_000);
});
