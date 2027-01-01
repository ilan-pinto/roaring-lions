// GH-687 slice 1: the Matchmaker object, whole: a real object over a real SQLite storage and the real ACCOUNTS schema, a fake relay,
// and a clock the test drives. Oracles are literals.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { afterEach } from 'vitest';
import { makeQueue, hangOn, lastOf, matchedOf, said, seedMember, setFlag, T0, fakeRooms, until, SqliteStorage, type Queue } from './test-kit';
import { COOLDOWN_KEEP_MS, DODGE_KEEP_MS, QueueStore } from './store';
import { QUEUE_COOLDOWN_LADDER_MS } from '@lions/net';
import { verifyTicket } from '../match/ticket';
import { memberHash, signRequeue } from './keys';
import { QUEUE_LIMITS } from './protocol';
import { resetCasualCache } from './casual-mode';
import { Matchmaker, POLL_AFTER_MS, WAKE_CALLS, type Att } from './matchmaker';
import { FakeSocket } from '../match/fake-do';
import type { D1Like, Env } from '../d1';

beforeEach(() => resetCasualCache());
const att = (ws: FakeSocket): Att | null => ws.deserializeAttachment() as Att | null;
/** The waiting token a socket was last given. */
const tokenIn = (ws: FakeSocket): string => (lastOf(ws, 'queued') as { requeue?: string } | undefined)?.requeue ?? '';
const keys = (m: object | undefined): string[] => Object.keys(m ?? {}).sort();
/** GH-2250: the members' free missed Accept of today is spent, so the next one is a decline, as every one was before. */
async function missSpent(q: Queue, ...members: number[]): Promise<void> {
  for (const n of members) {
    q.mm['store'].started('');                                      // the object makes its tables at the first statement
    q.state.storage.sql.exec('INSERT INTO member (h, at, missed_day) VALUES (?, 0, ?)', await memberHash(q.secret, `member-${n}`), Math.floor(q.clock.t / 86_400_000));
  }
}
/** Two players, found, both accepted, minted. */
async function matchPair(q: Queue, a: number, b: number) {
  const A = await q.join(a);
  const B = await q.join(b);
  await q.send(A.ws, { t: 'accept' });
  await q.send(B.ws, { t: 'accept' });
  return { A, B };
}

describe('accept before the room', () => {
  it('found is blind and carries only its deadline; no room exists until BOTH accept', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    expect(said(A.ws).map((m) => ({ ...m, requeue: undefined }))).toEqual([{ t: 'queued', position: 'few', others: 0, requeue: undefined }]);
    const B = await q.join(2);
    expect(keys(lastOf(A.ws, 'found'))).toEqual(['deadline', 't']);
    expect(lastOf(A.ws, 'found')?.deadline).toBe(T0 + 15_000);
    expect(lastOf(B.ws, 'found')?.deadline).toBe(T0 + 15_000);
    expect(q.rooms.requests).toHaveLength(0);
    await q.send(A.ws, { t: 'accept' });
    expect(q.rooms.requests).toHaveLength(0);          // one accept is not a match
    await q.send(B.ws, { t: 'accept' });
    expect(q.rooms.requests).toHaveLength(1);
    expect(lastOf(A.ws, 'matched')).toBeDefined();
    expect(lastOf(B.ws, 'matched')).toBeDefined();
    expect(A.ws.closed).not.toBeNull();
    expect(B.ws.closed).not.toBeNull();
  });

  it('a decline makes NO room, closes the decliner with the 1-minute cooldown and requeues the other with the wait KEPT', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    q.clock.t += 5000;
    const B = await q.join(2);
    q.clock.t += 2000;
    await q.send(B.ws, { t: 'decline' });
    expect(q.rooms.requests).toHaveLength(0);
    expect(lastOf(B.ws, 'closed')).toEqual({ t: 'closed', reason: 'cooldown', until: q.clock.t + 60_000, ms: 60_000 });
    expect(lastOf(A.ws, 'requeued')).toEqual({ t: 'requeued' });
    expect(att(A.ws)?.q?.at).toBe(T0);                  // the enqueue time is the one A first had
    expect(att(A.ws)?.offer).toBeUndefined();
    // A pairs with the next arrival, still holding its old wait.
    const C = await q.join(3);
    expect(lastOf(A.ws, 'found')).toBeDefined();
    expect(lastOf(C.ws, 'found')).toBeDefined();
    // The decliner may not rejoin inside the minute, and may after it.
    const B2 = await q.join(2);
    expect(lastOf(B2.ws, 'closed')?.reason).toBe('cooldown');
    q.clock.t += 61_000;
    const B3 = await q.join(2);
    expect(lastOf(B3.ws, 'queued')).toBeDefined();
  });

  it('an accept window that lapses declines the silent seat and requeues the one who accepted, wait kept', async () => {
    const q = await makeQueue();
    await missSpent(q, 2);
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.advance(15_001);
    expect(lastOf(B.ws, 'closed')?.reason).toBe('cooldown');
    expect(lastOf(A.ws, 'requeued')).toBeDefined();
    expect(att(A.ws)?.q?.at).toBe(T0);
    expect(q.rooms.requests).toHaveLength(0);
  });

  it('an accept after the deadline does not count', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    q.clock.t += 15_001;
    await q.send(B.ws, { t: 'accept' });
    expect(q.rooms.requests).toHaveLength(0);
  });

  it('leaving at found (a first time) carries no cooldown and requeues the other', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(B.ws, { t: 'leave' });
    expect(lastOf(A.ws, 'requeued')).toBeDefined();
    const B2 = await q.join(2);
    expect(lastOf(B2.ws, 'queued')).toBeDefined();
  });
});

describe('the count of other searchers is pushed when it changes', () => {
  const counts = (ws: Parameters<typeof said>[0]): unknown[] => said(ws).filter((m) => m.t === 'queued' || m.t === 'count').map((m) => m.others);
  /** Players who can never be paired with each other: each on a build of their own. */
  const alone = (q: Awaited<ReturnType<typeof makeQueue>>, who: number) => q.join(who, { build: `b${who}` });

  it('the first is told 0; each one who comes or goes tells the others, and nobody asks', async () => {
    const q = await makeQueue();
    const A = await alone(q, 1);
    const B = await alone(q, 2);
    expect(counts(A.ws)).toEqual([0, 1]);
    expect(counts(B.ws)).toEqual([1]);
    const C = await alone(q, 3);
    expect(counts(A.ws)).toEqual([0, 1, 2]);
    await q.send(C.ws, { t: 'leave' });
    C.ws.disconnected = true;
    B.ws.disconnected = true;
    await q.mm.webSocketClose(B.ws as unknown as WebSocket);
    expect(counts(A.ws)).toEqual([0, 1, 2, 1, 0]);
    // Each player sent one message in all: the join.
    expect(att(A.ws)?.msgs).toBe(1);
  });

  it('time passing with nobody coming or going says nothing more', async () => {
    const q = await makeQueue();
    const A = await alone(q, 1);
    await alone(q, 2);
    for (let i = 0; i < 9; i++) await q.advance(10_000);
    expect(counts(A.ws)).toEqual([0, 1]);
  });

  it('a second tab of one player is not another player', async () => {
    const q = await makeQueue();
    await alone(q, 1);
    const again = await alone(q, 1);
    expect(counts(again.ws)).toEqual([0]);
  });

  it('players on the same connection are not counted for each other; one elsewhere is counted by both', async () => {
    const q = await makeQueue();
    const A = await q.join(1, { net: 'home' });
    const B = await q.join(2, { net: 'home' });
    expect(counts(A.ws)).toEqual([0]);
    expect(counts(B.ws)).toEqual([0]);
    const C = await q.join(3, { build: 'another', net: 'away' });
    expect(counts(A.ws)).toEqual([0, 1]);
    expect(counts(B.ws)).toEqual([0, 1]);
    expect(counts(C.ws)).toEqual([2]);
    await q.send(C.ws, { t: 'leave' });
    expect(counts(A.ws)).toEqual([0, 1, 0]);
    expect(counts(B.ws)).toEqual([0, 1, 0]);
  });

  it('it stops at 10: past that, a player who joins tells nobody', async () => {
    const q = await makeQueue();
    const first = await alone(q, 1);
    for (let n = 2; n <= 11; n++) await alone(q, n);
    expect(counts(first.ws)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const before = said(first.ws).length;
    const twelfth = await alone(q, 12);
    expect(counts(twelfth.ws)).toEqual([10]);
    expect(said(first.ws)).toHaveLength(before);
  });

  it('a pair that is matched has left the count of the one still searching', async () => {
    const q = await makeQueue();
    const C = await alone(q, 3);
    const A = await q.join(1);
    const B = await q.join(2);
    expect(counts(C.ws)).toEqual([0, 1, 2]);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(A.ws, 'matched')).toBeDefined();
    expect(counts(C.ws)).toEqual([0, 1, 2, 0]);
  });

  it('it writes no row: the same joins and leaves cost what they cost without it', async () => {
    const q = await makeQueue();
    await alone(q, 1);
    const one = q.state.storage.rowsWritten;
    const B = await alone(q, 2);
    await q.send(B.ws, { t: 'leave' });
    expect(q.state.storage.rowsWritten).toBe(one);
  });
});

describe('the mint', () => {
  it('makes one room with both seats\' members, tells each player their own seat, closes both, and marks both busy', async () => {
    const q = await makeQueue();
    const { A, B } = await matchPair(q, 1, 2);
    expect(q.rooms.requests).toHaveLength(1);
    const body = q.rooms.requests[0]?.body;
    expect(body?.map).toBe('beit_sahwan_outskirts');
    expect(body?.matchup).toBe('mirror');
    expect(body?.build).toBe('b1');
    expect(body?.matchId).toBe(body?.code);
    expect(body?.seats.map((s) => s.member.memberId).sort()).toEqual(['member-1', 'member-2']);
    const ma = matchedOf(A.ws);
    const mb = matchedOf(B.ws);
    expect(ma.code).toBe(body?.code);
    expect([ma.seat, mb.seat].sort()).toEqual([0, 1]);
    expect(ma.requeue).not.toBe(mb.requeue);
    const ta = await verifyTicket(q.secret, ma.ticket, T0);
    expect(ta).toMatchObject({ matchId: body?.code, inst: body?.inst, seat: ma.seat, role: 'seat' });
    expect(ta?.exp).toBe(T0 + 6 * 3600 * 1000);
    // A new queue socket for a member in a live room is told busy.
    const A2 = await q.join(1);
    expect(lastOf(A2.ws, 'closed')?.reason).toBe('busy');
    // ONE place was spent.
    expect((await q.db.prepare("SELECT n FROM rate_day WHERE scope = 'rooms' AND key = 'public'").first<{ n: number }>())?.n).toBe(1);
  });

  it("a ticket's player is never the member id (decode it): a fresh random value, the same one the room was told", async () => {
    const q = await makeQueue();
    const { A, B } = await matchPair(q, 1, 2);
    const body = q.rooms.requests[0]?.body;
    for (const [w, id] of [[A, 'member-1'], [B, 'member-2']] as const) {
      const m = matchedOf(w.ws);
      const payload = JSON.parse(atob(m.ticket.split('.')[0]?.replace(/-/g, '+').replace(/_/g, '/') ?? '')) as { player: string };
      expect(payload.player).not.toBe(id);
      expect(payload.player).toMatch(/^[0-9a-f]{32}$/);
      expect(payload.player).toBe(body?.seats[m.seat]?.player);
      expect(atob(m.ticket.split('.')[0]?.replace(/-/g, '+').replace(/_/g, '/') ?? '')).not.toContain(id);
    }
    expect(body?.seats[0].player).not.toBe(body?.seats[1].player);
  });

  it('a retried mint after a lost answer makes ONE room, with the same code and offer, and spends ONE place', async () => {
    const rooms = fakeRooms({ loseFirstAnswer: true });
    const q = await makeQueue({ rooms });
    await matchPair(q, 1, 2);
    expect(rooms.requests).toHaveLength(2);
    expect(rooms.requests[1]?.body.code).toBe(rooms.requests[0]?.body.code);
    expect(rooms.requests[1]?.body.offerId).toBe(rooms.requests[0]?.body.offerId);
    expect(rooms.made.size).toBe(1);
    expect((await q.db.prepare("SELECT n FROM rate_day WHERE scope = 'rooms' AND key = 'public'").first<{ n: number }>())?.n).toBe(1);
  });

  it('a code another room holds is a NEW code with the same offer, inst and players; a 400 is never retried and gives the place back', async () => {
    const rooms = fakeRooms({ foreignFirst: true });
    const q = await makeQueue({ rooms });
    const { A } = await matchPair(q, 1, 2);
    expect(rooms.requests).toHaveLength(2);
    expect(rooms.requests[1]?.body.code).not.toBe(rooms.requests[0]?.body.code);
    expect(rooms.requests[1]?.body.offerId).toBe(rooms.requests[0]?.body.offerId);
    expect(rooms.requests[1]?.body.inst).toBe(rooms.requests[0]?.body.inst);
    expect(rooms.requests[1]?.body.seats).toEqual(rooms.requests[0]?.body.seats);
    expect(lastOf(A.ws, 'matched')).toBeDefined();

    const bad = fakeRooms({ badRequest: true });
    const q2 = await makeQueue({ rooms: bad });
    const { A: A2 } = await matchPair(q2, 1, 2);
    expect(bad.requests).toHaveLength(1);
    expect(lastOf(A2.ws, 'closed')?.reason).toBe('unavailable');
    expect((await q2.db.prepare("SELECT n FROM rate_day WHERE scope = 'rooms' AND key = 'public'").first<{ n: number }>())?.n).toBe(0);
  });

  it('five failed attempts give up, refund the place and close both', async () => {
    const rooms = fakeRooms({ serverError: 9 });
    const q = await makeQueue({ rooms });
    const { A } = await matchPair(q, 1, 2);
    expect(rooms.requests).toHaveLength(5);
    expect(new Set(rooms.requests.map((r) => r.body.code)).size).toBe(1);
    expect(lastOf(A.ws, 'closed')?.reason).toBe('unavailable');
    expect((await q.db.prepare("SELECT n FROM rate_day WHERE scope = 'rooms' AND key = 'public'").first<{ n: number }>())?.n).toBe(0);
  });

  it('the day\'s public cap closes both with the time it resets', async () => {
    const q = await makeQueue();
    // GH-2879: the queue's own 22 places (public rooms' row) are spent.
    await q.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('rooms', 'public', ?1, 22)").bind(Math.floor(T0 / 86_400_000)).run();
    const { A } = await matchPair(q, 1, 2);
    expect(lastOf(A.ws, 'closed')).toEqual({ t: 'closed', reason: 'cap', until: (Math.floor(T0 / 86_400_000) + 1) * 86_400_000 });
    expect(q.rooms.requests).toHaveLength(0);
  });

  it('a closed switch at the wake drains the queue with closed{switch} and mints nothing; so does an unreadable one', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    await setFlag(q.db, 'closed');
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(q.rooms.requests).toHaveLength(0);
    expect(lastOf(A.ws, 'closed')?.reason).toBe('switch');
    expect(lastOf(B.ws, 'closed')?.reason).toBe('switch');

    const q2 = await makeQueue();
    const C = await q2.join(1);
    const D = await q2.join(2);
    q2.exec('DROP TABLE flags');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await q2.send(C.ws, { t: 'accept' });
    await q2.send(D.ws, { t: 'accept' });
    expect(q2.rooms.requests).toHaveLength(0);
    expect(lastOf(C.ws, 'closed')?.reason).toBe('unavailable');   // review F4: an unreadable switch is not a closed one
  });

  it("a tester removed while waiting is closed{switch} at the mint; the other is requeued, and no room is made", async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    await q.db.prepare("DELETE FROM queue_tester WHERE member_id = 'member-2'").run();
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(B.ws, 'closed')?.reason).toBe('switch');
    expect(lastOf(A.ws, 'requeued')).toBeDefined();
    expect(q.rooms.requests).toHaveLength(0);
  });

  it('a deleted member is closed{switch} at the mint', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    q.exec('PRAGMA foreign_keys = ON');
    await q.db.prepare("DELETE FROM member WHERE id = 'member-1'").run();
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(A.ws, 'closed')?.reason).toBe('switch');
    expect(q.rooms.requests).toHaveLength(0);
  });
});

describe('a wake with 20 feasible pairs', () => {
  it('mints 8 for at most 34 D1 statements; the ninth waits for the next alarm, which is set at once', async () => {
    const { openTestD1 } = await import('../test-d1');
    const { ACCOUNTS_MIGRATIONS } = await import('../account/test-kit');
    const { metered, newMeter } = await import('../test-d1-meter');
    const raw = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const meter = newMeter();
    const q = await makeQueue({ db: metered(raw, meter, { limit: 1_000_000 }) });
    const pairs: [FakeSocket, FakeSocket][] = [];
    for (let i = 0; i < 20; i++) {
      const A = await q.join(2 * i + 1, { net: `na${i}` });
      const B = await q.join(2 * i + 2, { net: `nb${i}` });
      pairs.push([A.ws, B.ws]);
    }
    // Both seats of every pair have accepted, as 20 pairs whose accepts all landed before the wake.
    for (const [a, b] of pairs) for (const ws of [a, b]) { const x = att(ws) as Att; (x.offer as { accepted: boolean }).accepted = true; ws.serializeAttachment(x); }
    meter.n = 0; meter.calls = 0; meter.log.length = 0;
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();
    expect(q.rooms.requests).toHaveLength(8);
    expect(meter.n).toBe(17);                  // 1 flag + 8 x (1 re-check + 1 bump)
    expect(meter.n).toBeLessThanOrEqual(34);
    expect(q.state.storage.alarmAt).toBe(T0);  // set at once for the rest
    meter.n = 0;
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();
    expect(q.rooms.requests).toHaveLength(16);
    expect(meter.n).toBe(17);
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();
    expect(q.rooms.requests).toHaveLength(20);
    expect(new Set(q.rooms.requests.map((r) => r.body.code)).size).toBe(20);
    expect((await raw.prepare("SELECT n FROM rate_day WHERE scope = 'rooms' AND key = 'public'").first<{ n: number }>())?.n).toBe(20);
  });
});

describe('a wake in which EVERY create-public fails', () => {
  // What it measures: the worst case for the 34-statement bound when nothing succeeds. Each mint is still the re-check (1), the
  // rooms/public guarded bump (1, GH-2879) and now the GIVE-BACK of that place (1): 3 a mint, so 1 flag + 8 x 3 = 25, under 34 and under 50.
  it.each([['a 400', { badRequest: true }, 25], ['a 503 on every attempt', { serverError: 1_000_000 }, 16]] as const)('%s: at most 34 D1 statements, the measured figure, and every place is given back', async (_name, fail, measured) => {
    const { openTestD1 } = await import('../test-d1');
    const { ACCOUNTS_MIGRATIONS } = await import('../account/test-kit');
    const { metered, newMeter } = await import('../test-d1-meter');
    const raw = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const meter = newMeter();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await makeQueue({ db: metered(raw, meter, { limit: 1_000_000 }), rooms: fakeRooms(fail) });
    const pairs: [FakeSocket, FakeSocket][] = [];
    for (let i = 0; i < 20; i++) {
      const A = await q.join(2 * i + 1, { net: `na${i}` });
      const B = await q.join(2 * i + 2, { net: `nb${i}` });
      pairs.push([A.ws, B.ws]);
    }
    for (const [a, b] of pairs) for (const ws of [a, b]) { const x = att(ws) as Att; (x.offer as { accepted: boolean }).accepted = true; ws.serializeAttachment(x); }
    meter.n = 0; meter.calls = 0; meter.log.length = 0;
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();
    expect(meter.n).toBe(measured);   // 25 for a 400 (one create a mint, all 8 mints); 16 for a 503 (five creates a mint: the wake's call cap stops at 5 mints, GH-2234 N3)
    expect(meter.n).toBeLessThanOrEqual(34);
    expect((await raw.prepare("SELECT n FROM rate_day WHERE scope = 'rooms' AND key = 'public'").first<{ n: number }>())?.n ?? 0).toBe(0);
  });
});

describe('the room is POLLED: the post-mint check and the busy rejoin', () => {
  const POLL = 45_000;
  async function playOne(q: Queue, who: number, partner: number, opts: { newcomer?: boolean } = {}) {
    const A = await q.join(who, { newcomer: opts.newcomer ?? true });
    const B = await q.join(partner, { newcomer: opts.newcomer ?? true });
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    return { body: q.rooms.requests.at(-1)?.body as NonNullable<(typeof q.rooms.requests)[number]>['body'], A, B };
  }
  const startedOf = (q: Queue, h: string): number => q.mm['store'].started(h);

  it('the room never calls the object: its old event path is gone', async () => {
    const q = await makeQueue();
    expect((await q.mm.fetch(new Request('https://mm/room-event', { method: 'POST', body: '{}' }))).status).toBe(404);
  });

  it('the check fires about 45 s after the mint, asks the room once, and credits BOTH members\' started count', async () => {
    const q = await makeQueue();
    const { body } = await playOne(q, 1, 2);
    q.rooms.setPublic(body.code, { started: true });
    await q.advance(POLL - 1);
    expect(q.rooms.stateCalls).toEqual([]);
    await q.advance(2);
    expect(q.rooms.stateCalls).toEqual([body.code]);
    expect([startedOf(q, await memberHash(q.secret, 'member-1')), startedOf(q, await memberHash(q.secret, 'member-2'))]).toEqual([1, 1]);
    await q.advance(60 * 60_000);                                      // done once: never credited twice, never asked again
    expect(q.rooms.stateCalls).toEqual([body.code]);
    expect(startedOf(q, await memberHash(q.secret, 'member-1'))).toBe(1);
  });

  it('a member leaves the pool after 5 STARTED public matches even though every one was voided (no agreed game exists)', async () => {
    const q = await makeQueue();
    const newcomerNow = async (): Promise<boolean | undefined> => { const c = await q.join(1, { newcomer: true }); const r = att(c.ws)?.q?.newcomer; await q.send(c.ws, { t: 'leave' }); return r; };
    for (let i = 0; i < 5; i++) {
      expect(await newcomerNow(), `before match ${i + 1}`).toBe(true);
      const { body } = await playOne(q, 1, 100 + i);
      q.rooms.setPublic(body.code, { started: true, over: true });
      await q.advance(POLL + 1);
    }
    expect(await newcomerNow()).toBe(false);
    expect((await q.db.prepare("SELECT COUNT(*) AS n FROM match_seat WHERE member_id = 'member-1'").first<{ n: number }>())?.n).toBe(0);
  });

  it('a no-show penalises ONLY the missing seat; the member who came is free, not busy, and rejoins with the wait kept', async () => {
    const q = await makeQueue();
    const { body, A, B } = await playOne(q, 1, 2);
    const missingSeat = matchedOf(B.ws).seat;
    const tokenA = matchedOf(A.ws).requeue;
    q.rooms.setPublic(body.code, { over: true, missing: [missingSeat] });
    await q.advance(POLL + 1);
    const A2 = await q.join(1, { requeue: tokenA });
    expect(lastOf(A2.ws, 'queued')).toBeDefined();
    expect(att(A2.ws)?.q?.at).toBe(T0);
    const B2 = await q.join(2);
    expect(lastOf(B2.ws, 'closed')?.reason).toBe('cooldown');
  });

  it('a face-off leave clears busy for BOTH and penalises only the leaver', async () => {
    const q = await makeQueue();
    const { body, A, B } = await playOne(q, 1, 2);
    const leaver = matchedOf(A.ws).seat;
    q.rooms.setPublic(body.code, { over: true, left: [leaver] });
    await q.advance(POLL + 1);
    q.rooms.setUnreachable(true);                                       // so only a busy flag the poll cleared can admit
    expect(lastOf((await q.join(2)).ws, 'queued')).toBeDefined();      // the one who stayed: not busy, no cooldown
    expect(lastOf((await q.join(1)).ws, 'closed')?.reason).toBe('cooldown');
    void B;
  });

  it('F1: a face-off leaver who rejoins 1 s after the bye, before any poll, is closed{cooldown} with the time it ends', async () => {
    const q = await makeQueue();
    const { body, A } = await playOne(q, 1, 2);
    q.rooms.setPublic(body.code, { over: true, left: [matchedOf(A.ws).seat] });
    await q.advance(1000);
    const again = await q.join(1);
    const closed = lastOf(again.ws, 'closed');
    expect(closed?.reason).toBe('cooldown');
    expect(closed?.until).toBe(T0 + 1000 + 60_000);
    expect(lastOf(again.ws, 'queued')).toBeUndefined();
  });

  it('F1: a no-show who rejoins between 30 s and the poll is closed{cooldown}; the member who came is admitted', async () => {
    const q = await makeQueue();
    const { body, A, B } = await playOne(q, 1, 2);
    q.rooms.setPublic(body.code, { over: true, missing: [matchedOf(B.ws).seat] });
    await q.advance(35_000);
    expect(lastOf((await q.join(2)).ws, 'closed')?.reason).toBe('cooldown');
    expect(lastOf((await q.join(1)).ws, 'queued')).toBeDefined();
    void A;
  });

  it('F2: a room that reports missing [1] and left [0] penalises seat 0\'s member ONLY', async () => {
    const q = await makeQueue();
    const { body, A, B } = await playOne(q, 1, 2);
    q.rooms.setPublic(body.code, { over: true, missing: [1], left: [0] });
    await q.advance(POLL + 1);
    const [seat0, seat1] = matchedOf(A.ws).seat === 0 ? [A, B] : [B, A];
    expect(lastOf((await q.join(seat0 === A ? 1 : 2)).ws, 'closed')?.reason).toBe('cooldown');
    expect(lastOf((await q.join(seat1 === A ? 1 : 2)).ws, 'queued')).toBeDefined();
  });

  it('GH-2761 (A17): when NEITHER seat turns up, BOTH members hold the no-show cooldown, and neither may queue', async () => {
    const q = await makeQueue();
    const { body, A, B } = await playOne(q, 1, 2);
    expect([matchedOf(A.ws).seat, matchedOf(B.ws).seat].sort(), 'both seats were told: a no-show is penalised only then (N1)').toEqual([0, 1]);
    q.rooms.setPublic(body.code, { over: true, missing: [0, 1] });
    await q.advance(POLL + 1);
    expect(q.rooms.stateCalls, 'the settle ran: the room was asked once').toEqual([body.code]);
    const store = q.mm['store'];
    const h1 = await memberHash(q.secret, 'member-1');
    const h2 = await memberHash(q.secret, 'member-2');
    // The settle runs at T0 + 45 001 ms, and the first rung of the ladder is 60 s.
    expect(store.standing(h1).cooldownUntil, 'member-1 (one of the two no-shows)').toBe(T0 + 45_001 + 60_000);
    expect(store.standing(h2).cooldownUntil, 'member-2 (the other no-show)').toBe(T0 + 45_001 + 60_000);
    for (const n of [1, 2]) expect(lastOf((await q.join(n)).ws, 'closed')?.reason, `member-${n} rejoins`).toBe('cooldown');
  });

  it('GH-2761: when BOTH seats leave the face-off, both members hold the cooldown; with both missing and one left, only the leaver does', async () => {
    const both = await makeQueue();
    const one = await playOne(both, 1, 2);
    both.rooms.setPublic(one.body.code, { over: true, left: [0, 1] });
    await both.advance(POLL + 1);
    for (const n of [1, 2]) {
      expect(both.mm['store'].standing(await memberHash(both.secret, `member-${n}`)).cooldownUntil, `member-${n} left`).toBe(T0 + 45_001 + 60_000);
    }
    // Both missing and seat 0 left: `left` wins (review F2), so seat 0's member alone is penalised, never the seat that stayed away.
    const q = await makeQueue();
    const { body, A } = await playOne(q, 1, 2);
    q.rooms.setPublic(body.code, { over: true, missing: [0, 1], left: [0] });
    await q.advance(POLL + 1);
    const leaver = matchedOf(A.ws).seat === 0 ? 1 : 2;
    const stayed = 3 - leaver;
    expect(q.mm['store'].standing(await memberHash(q.secret, `member-${leaver}`)).cooldownUntil, 'the leaver').toBe(T0 + 45_001 + 60_000);
    expect(q.mm['store'].standing(await memberHash(q.secret, `member-${stayed}`)).cooldownUntil, 'the seat that never came, while another left').toBe(0);
  });

  it('F7: the check is claimed once: a poll and a busy rejoin that both read a started room credit each member ONCE', async () => {
    const q = await makeQueue();
    const { body } = await playOne(q, 1, 2);
    q.rooms.setPublic(body.code, { started: true });
    const h1 = await memberHash(q.secret, 'member-1');
    const row = q.mm['store'].busyOffer(h1, q.clock.t);
    if (row === null) throw new Error('no offer row');
    const st = { status: 'running', seats: 2, public: { offerId: row.id, started: true, over: false, missing: [], left: [] } };
    const apply = (): boolean => q.mm['applyState'](row, st, q.clock.t, true);   // the SAME stale row twice: the race
    apply();
    apply();
    expect(startedOf(q, h1)).toBe(1);
    expect(startedOf(q, await memberHash(q.secret, 'member-2'))).toBe(1);
  });

  it('F3: after a match that was PLAYED, a requeue token does not restore the wait: the same two are not offered to each other at once', async () => {
    const q = await makeQueue();
    const { body, A, B } = await playOne(q, 1, 2);
    const [ta, tb] = [matchedOf(A.ws).requeue, matchedOf(B.ws).requeue];
    q.rooms.setPublic(body.code, { started: true, over: true });
    await q.advance(61_000);                                          // past the poll, and past the 60 s a restored wait would have
    const a2 = await q.join(1, { requeue: ta });
    const b2 = await q.join(2, { requeue: tb });
    expect(att(a2.ws)?.q?.at).toBe(q.clock.t);
    expect(lastOf(a2.ws, 'found')).toBeUndefined();
    expect(lastOf(b2.ws, 'found')).toBeUndefined();
  });

  it('F8: after an eviction (no in-memory timer) the ALARM is set for the poll\'s moment and does the check', async () => {
    const q = await makeQueue();
    const { body } = await playOne(q, 1, 2);
    q.timers.splice(0);                                                 // the isolate was evicted: its timers are gone
    expect(q.state.storage.alarmAt).toBe(T0 + POLL);
    q.rooms.setPublic(body.code, { started: true });
    q.clock.t = T0 + POLL;
    q.state.storage.alarmAt = null;
    await q.mm.alarm();
    expect(q.rooms.stateCalls).toEqual([body.code]);
    expect(startedOf(q, await memberHash(q.secret, 'member-1'))).toBe(1);
  });

  it('unreachable, 404, a stranger\'s room or not begun: no credit and no penalty; unreachable is retried ONCE at the next wake, then dropped', async () => {
    const q = await makeQueue();
    const { body } = await playOne(q, 1, 2);
    q.rooms.setUnreachable(true);
    await q.advance(POLL + 1);
    expect(q.rooms.stateCalls).toHaveLength(1);
    await q.advance(31_000);
    expect(q.rooms.stateCalls).toHaveLength(2);
    await q.advance(2 * 60 * 60_000);
    expect(q.rooms.stateCalls).toHaveLength(2);                        // dropped
    const h = await memberHash(q.secret, 'member-1');
    expect(startedOf(q, h)).toBe(0);
    expect(q.mm['store'].cooldownUntil(h)).toBe(0);
    // a room that is not this offer's reads as gone
    const q2 = await makeQueue();
    const p2 = await playOne(q2, 1, 2);
    q2.rooms.setPublic(p2.body.code, { offerId: 'someone-else', started: true });
    await q2.advance(POLL + 1);
    expect(startedOf(q2, await memberHash(q2.secret, 'member-1'))).toBe(0);
    void body;
  });
});

describe('a busy member joins: the room is asked, and only an over room admits', () => {
  async function inRoom() {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    return { q, code: q.rooms.requests[0]?.body.code as string };
  }
  it('a live room: closed{busy}, with one /state', async () => {
    const { q, code } = await inRoom();
    expect(lastOf((await q.join(1)).ws, 'closed')?.reason).toBe('busy');
    expect(q.rooms.stateCalls).toEqual([code]);
  });
  it('an over room admits, and clears busy for the partner too', async () => {
    const { q, code } = await inRoom();
    q.rooms.setPublic(code, { over: true });
    expect(lastOf((await q.join(1)).ws, 'queued')).toBeDefined();
    expect(lastOf((await q.join(2)).ws, 'queued')).toBeDefined();
  });
  it('a room that is gone (404) admits', async () => {
    const { q, code } = await inRoom();
    q.rooms.made.delete(code);
    expect(lastOf((await q.join(1)).ws, 'queued')).toBeDefined();
  });
  it('an unreachable room is refused, FAIL CLOSED; and 35 minutes after the mint it admits anyway', async () => {
    const { q } = await inRoom();
    q.rooms.setUnreachable(true);
    expect(lastOf((await q.join(1)).ws, 'closed')?.reason).toBe('busy');
    q.clock.t += 35 * 60_000 - 1;
    expect(lastOf((await q.join(1)).ws, 'closed')?.reason).toBe('busy');
    q.clock.t += 2;
    expect(lastOf((await q.join(1)).ws, 'queued')).toBeDefined();
  });
  it('no immediate rematch: after a played match the same two do not pair inside 60 s of waiting', async () => {
    const { q, code } = await inRoom();
    q.rooms.setPublic(code, { over: true });
    const A = await q.join(1);
    const B = await q.join(2);
    expect(lastOf(A.ws, 'found')).toBeUndefined();
    expect(lastOf(B.ws, 'found')).toBeUndefined();
    await q.advance(61_000);
    expect(lastOf(A.ws, 'found')).toBeDefined();
  });
});

describe('the requeue token', () => {
  it('restores the enqueue time once: a replay, another member\'s join, a forged token and an expired one start afresh', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    q.clock.t += 9000;
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    const tok = matchedOf(A.ws).requeue;
    q.rooms.setPublic(q.rooms.requests[0]?.body.code ?? '', { over: true });
    q.clock.t += 60_000;
    const used = await q.join(1, { requeue: tok });
    expect(att(used.ws)?.q?.at).toBe(T0);
    await q.send(used.ws, { t: 'leave' });
    const replay = await q.join(1, { requeue: tok });
    expect(att(replay.ws)?.q?.at).toBe(q.clock.t);                 // the nonce was spent
    await q.send(replay.ws, { t: 'leave' });
    const tokB = matchedOf(B.ws).requeue;
    const other = await q.join(1, { requeue: tokB });               // B's token, A's join
    expect(att(other.ws)?.q?.at).toBe(q.clock.t);
    await q.send(other.ws, { t: 'leave' });
    const forged = await q.join(1, { requeue: tok.replace(/\.[^.]+$/, '.AAAA') });
    expect(att(forged.ws)?.q?.at).toBe(q.clock.t);
    await q.send(forged.ws, { t: 'leave' });
    // 10 minutes after issue it is dead.
    const q2 = await makeQueue();
    const a = await q2.join(1);
    const b = await q2.join(2);
    await q2.send(a.ws, { t: 'accept' });
    await q2.send(b.ws, { t: 'accept' });
    const t2 = matchedOf(a.ws).requeue;
    q2.rooms.setPublic(q2.rooms.requests[0]?.body.code ?? '', { over: true });
    q2.clock.t += 10 * 60_000 + 1;
    const late = await q2.join(1, { requeue: t2 });
    expect(att(late.ws)?.q?.at).toBe(q2.clock.t);
  });
  it('the token holds no member id', async () => {
    const q = await makeQueue();
    const { A } = await matchPair(q, 1, 2);
    const tok = matchedOf(A.ws).requeue;
    expect(tok).not.toContain('member-1');
    expect(tok.split('.')).toHaveLength(5);
  });
});

describe('entries are never stored, and the limits', () => {
  it('joining, waiting, being offered, declining and leaving write no row but the cooldown: the entry is in the socket attachment', async () => {
    const q = await makeQueue();
    const sets0 = q.state.storage.alarmsSet;
    const rows0 = q.state.storage.rowsWritten;
    const A = await q.join(1);
    const B = await q.join(2);
    const C = await q.join(3);
    await q.send(C.ws, { t: 'leave' });
    await q.send(B.ws, { t: 'decline' });                          // the cooldown is the one row
    await q.send(A.ws, { t: 'leave' });
    expect(q.state.storage.rowsWritten - rows0 - (q.state.storage.alarmsSet - sets0)).toBe(1);
    expect(q.state.storage.kv.size).toBe(0);
    const dump = q.state.storage.dump();
    expect(dump.offer).toEqual([]);
    expect(dump.nonce).toEqual([]);
    expect(JSON.stringify(dump)).not.toContain('member-');
  });

  it('an entry fits its socket attachment (2 KiB at most) with the longest name', async () => {
    const q = await makeQueue();
    const c = await q.connect(1);
    const a = att(c.ws) as Att;
    a.head.member.name = 'x'.repeat(200);
    expect(JSON.stringify({ ...a, q: { build: 'b'.repeat(64), sides: ['kdf', 'sarim'], maps: ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats'], at: T0, newcomer: true, last: 'L'.repeat(22), stage: 3 }, offer: { id: 'o'.repeat(16), deadline: T0, accepted: true, map: 'milh_flats', matchup: 'mirror', seat: 1 } }).length).toBeLessThan(2048);
  });

  it('a second join of one member replaces the first: one live entry', async () => {
    const q = await makeQueue();
    const first = await q.join(1);
    const second = await q.join(1);
    expect(lastOf(first.ws, 'closed')?.reason).toBe('replaced');
    expect(lastOf(second.ws, 'queued')).toBeDefined();
    expect(q.state.getWebSockets().filter((w) => (w as unknown as FakeSocket).deserializeAttachment() !== null)).toHaveLength(1);
  });

  it('the 501st entry is closed{full}', async () => {
    const q = await makeQueue();
    for (let i = 1; i <= QUEUE_LIMITS.queueSize; i++) await q.join(i, { net: 'one-line' });   // one address: nobody pairs
    expect(QUEUE_LIMITS.queueSize).toBe(500);
    const last = await q.join(501, { net: 'one-line' });
    expect(lastOf(last.ws, 'closed')?.reason).toBe('full');
  }, 60_000);

  it('a burst of 8 messages is allowed, the 9th closes the socket, and one more is allowed a second later', async () => {
    const q = await makeQueue();
    const { ws } = await q.join(1);                                  // 1 message
    for (let i = 0; i < 7; i++) await q.send(ws, { t: 'accept' });   // 8 in all
    expect(lastOf(ws, 'closed')).toBeUndefined();
    await q.send(ws, { t: 'accept' });
    expect(lastOf(ws, 'closed')?.reason).toBe('rate');
    const q2 = await makeQueue();
    const c = await q2.join(1);
    for (let i = 0; i < 7; i++) await q2.send(c.ws, { t: 'accept' });
    q2.clock.t += 1000;
    await q2.send(c.ws, { t: 'accept' });
    expect(lastOf(c.ws, 'closed')).toBeUndefined();
  });

  it('a message over 4,096 bytes closes the socket; one of exactly 4,096 is read', async () => {
    const q = await makeQueue();
    const c = await q.join(1);
    const pad = (n: number): string => JSON.stringify({ t: 'accept', pad: 'x'.repeat(n - 23) });
    expect(new TextEncoder().encode(pad(4096)).length).toBe(4096);
    await q.mm.webSocketMessage(c.ws as unknown as WebSocket, pad(4096));
    expect(lastOf(c.ws, 'closed')).toBeUndefined();
    await q.mm.webSocketMessage(c.ws as unknown as WebSocket, pad(4097));
    expect(lastOf(c.ws, 'closed')?.reason).toBe('bad');
  });

  it('40 messages over an entry\'s life, then the socket is closed', async () => {
    const q = await makeQueue();
    const c = await q.join(1);                                       // 1
    for (let i = 0; i < 39; i++) { q.clock.t += 1000; await q.send(c.ws, { t: 'accept' }); }   // 40
    expect(lastOf(c.ws, 'closed')).toBeUndefined();
    q.clock.t += 1000;
    await q.send(c.ws, { t: 'accept' });
    expect(lastOf(c.ws, 'closed')?.reason).toBe('rate');
  });

  it('every client message is rebuilt field by field: junk closes the socket', async () => {
    for (const junk of ['not json', '[]', '{"t":"nope"}', '{"t":"join"}', '{"t":"join","build":"b","sides":[],"maps":["tel_marum"]}', '{"t":"join","build":"b","sides":["kdf"],"maps":["not_a_map"]}', '{"t":"join","build":"b","sides":["kdf","kdf","kdf"],"maps":["tel_marum"]}', '{"t":"join","build":"","sides":["kdf"],"maps":["tel_marum"]}']) {
      const q = await makeQueue();
      const c = await q.connect(1);
      await q.mm.webSocketMessage(c.ws as unknown as WebSocket, junk);
      expect(lastOf(c.ws, 'closed')?.reason, junk).toBe('bad');
    }
  });

  it('a search past 10 minutes ends closed{idle}, from the alarm', async () => {
    const q = await makeQueue();
    const c = await q.join(1);
    await q.advance(10 * 60_000);
    expect(lastOf(c.ws, 'closed')?.reason).toBe('idle');
  });

  it('the same address is never paired, however long both wait', async () => {
    const q = await makeQueue();
    const A = await q.join(1, { net: 'same' });
    const B = await q.join(2, { net: 'same' });
    await q.advance(5 * 60_000);
    expect(lastOf(A.ws, 'found')).toBeUndefined();
    expect(lastOf(B.ws, 'found')).toBeUndefined();
  });

  it('a newcomer is held to newcomers for 30 s, then offered to a veteran by the clock alone (a timer, not a join)', async () => {
    const q = await makeQueue();
    const V = await q.join(1, { newcomer: false });
    const N = await q.join(2, { newcomer: true });
    expect(lastOf(V.ws, 'found')).toBeUndefined();
    await q.advance(30_000);
    expect(lastOf(V.ws, 'found')).toBeDefined();
    expect(lastOf(N.ws, 'found')).toBeDefined();
  });

  it('a join with sides and maps nobody else shares waits, and reports its band stage as time passes', async () => {
    const q = await makeQueue();
    const A = await q.join(1, { sides: ['kdf'], maps: ['milh_flats'] });
    const B = await q.join(2, { sides: ['kdf'], maps: ['tel_marum'] });
    await q.advance(31_000);
    expect(lastOf(A.ws, 'found')).toBeUndefined();
    expect(lastOf(B.ws, 'found')).toBeUndefined();
    await q.join(3, { sides: ['kdf'], maps: ['wadi_tarfan'] });   // any event is a wake: the stage is told then
    expect(lastOf(A.ws, 'band')).toEqual({ t: 'band', stage: 2 });
  });
});

describe('seat and map draws', () => {
  it('both seats and both factions occur, and a player is only ever on a side they ticked', async () => {
    const seats = new Set<number>();
    const matchups = new Set<string>();
    for (let seed = 1; seed <= 24; seed++) {
      const q = await makeQueue({ seed });
      const A = await q.join(1, { sides: ['kdf', 'sarim'], maps: ['tel_marum'] });
      const B = await q.join(2, { sides: ['sarim'], maps: ['tel_marum'] });
      await q.send(A.ws, { t: 'accept' });
      await q.send(B.ws, { t: 'accept' });
      const body = q.rooms.requests[0]?.body;
      const sb = matchedOf(B.ws).seat;
      seats.add(sb);
      matchups.add(body?.matchup ?? '');
      // B ticked Sarim only, so B's seat is on the Sarim side: seat 0 when the matchup is `sarim`, seat 1 when it is `kdf`.
      expect(sb).toBe(body?.matchup === 'sarim' ? 0 : 1);
      expect(body?.matchup).not.toBe('mirror');
    }
    expect([...seats].sort()).toEqual([0, 1]);
    expect([...matchups].sort()).toEqual(['kdf', 'sarim']);
  });
});

void seedMember;

describe('review F5: the mint is atomic against socket events during its awaits', () => {
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  it('(a) A declines while the room is being made: no matched goes to B, B is requeued, and no row is left', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    q.rooms.setBeforeCreate(async () => { void q.send(A.ws, { t: 'decline' }); await tick(); });
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(A.ws, 'closed')?.reason).toBe('cooldown');
    expect(lastOf(A.ws, 'matched')).toBeUndefined();
    expect(lastOf(B.ws, 'matched')).toBeUndefined();
    expect(lastOf(B.ws, 'requeued')).toBeDefined();
    expect(B.ws.closed).toBeNull();
    expect(q.state.storage.dump().offer).toEqual([]);
  });
  it('(b) A opens a second socket while the room is being made: it meets busy, and the first socket is told matched', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    let second: Awaited<ReturnType<typeof q.join>> | null = null;
    q.rooms.setBeforeCreate(async () => { void q.join(1).then((c) => { second = c; }); await tick(); });
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    await q.mm.idle();
    expect(lastOf((second as unknown as Awaited<ReturnType<typeof q.join>>).ws, 'closed')?.reason).toBe('busy');
    expect(matchedOf(A.ws).code).toBe(q.rooms.requests[0]?.body.code);
    expect(matchedOf(B.ws).code).toBe(q.rooms.requests[0]?.body.code);
    expect(q.rooms.requests).toHaveLength(1);
  });
});

describe('GH-2715: the room row\'s moments are when both seats were told, not when the wake began (the R5 read of PR 2244)', () => {
  it('a mint whose create takes 10 s: busy_until and poll_at count from the moment `matched` went out', async () => {
    const q = await makeQueue();
    q.rooms.setBeforeCreate(async () => { q.clock.t += 10_000; });
    const { A } = await matchPair(q, 1, 2);
    const told = T0 + 10_000;
    expect(q.clock.t, 'the create really took the clock forward').toBe(told);
    expect(lastOf(A.ws, 'matched'), 'a run with no room proves nothing').toBeDefined();
    const rows = q.state.storage.sql.exec('SELECT busy_until, keep_until, poll_at FROM offer').toArray();
    expect(rows).toEqual([{ busy_until: told + QUEUE_LIMITS.busyMs, keep_until: told + QUEUE_LIMITS.busyMs, poll_at: told + POLL_AFTER_MS }]);
  });
});

describe('GH-2234 N1: a restart that lands mid-mint never penalises a seat that was never told', () => {
  it('the room is made, `matched` never goes out (the object dies signing), and the check 45 s later finds no row to penalise', async () => {
    const q = await makeQueue({ signRequeue: () => new Promise<string>(() => undefined) });   // the object dies here: after the room, before `matched`
    const A = await q.join(1);
    const B = await q.join(2);
    void q.send(A.ws, { t: 'accept' });
    void q.send(B.ws, { t: 'accept' });
    await until(() => q.rooms.made.size > 0, 'the room was made');   // GH-2692: wait for the event, not ten turns
    expect(q.rooms.made.size, 'the room was made: a run with no room proves nothing').toBe(1);
    const code = [...q.rooms.made.keys()][0] as string;
    expect(lastOf(A.ws, 'matched')).toBeUndefined();
    // The deploy: both sockets drop, a NEW object starts over the same storage, and nobody ever reached the room.
    A.ws.disconnected = true; B.ws.disconnected = true;
    q.rooms.setPublic(code, { over: true, missing: [0, 1] });
    q.clock.t += 46_000;
    const mm2 = new Matchmaker(q.state, q.env, { now: () => q.clock.t, setTimer: () => undefined, clearTimer: () => undefined });
    await mm2.alarm();
    const store = mm2['store'];
    for (const h of [A.h, B.h]) {
      expect(store.standing(h).cooldownUntil, 'a seat that was never told matched takes no no-show cooldown').toBe(0);
      expect(store.busyOffer(h, q.clock.t), 'and is not left busy').toBeNull();
    }
  });
});

describe('review F4: every outside await is bounded and fails closed', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
  afterEach(() => { vi.useRealTimers(); });
  const flush = async (ms: number): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); };
  async function pairAccepting(q: Queue) {
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    return { A, B };
  }
  it('a hung switch read at the wake closes both entries unavailable (not switch) within the timeout', async () => {
    const q = await makeQueue();
    const { A, B } = await pairAccepting(q);
    hangOn(q, 'flags');
    let done = false;
    void q.send(B.ws, { t: 'accept' }).then(() => { done = true; });
    await flush(2500);
    expect(done).toBe(true);
    expect(lastOf(A.ws, 'closed')?.reason).toBe('unavailable');
    expect(lastOf(B.ws, 'closed')?.reason).toBe('unavailable');
    expect(q.rooms.requests).toEqual([]);
  });
  it('a hung mint re-check closes both unavailable within the timeout', async () => {
    const q = await makeQueue();
    const { A, B } = await pairAccepting(q);
    hangOn(q, 'queue_tester');
    let done = false;
    void q.send(B.ws, { t: 'accept' }).then(() => { done = true; });
    await flush(2500);
    expect(done).toBe(true);
    expect(lastOf(A.ws, 'closed')?.reason).toBe('unavailable');
    expect(q.rooms.requests).toEqual([]);
  });
  it('a hung create-public is five lost answers: both closed unavailable after 5 x 2.5 s, and no row is left', async () => {
    const q = await makeQueue();
    const { A, B } = await pairAccepting(q);
    q.rooms.setHangCreate(true);
    let done = false;
    void q.send(B.ws, { t: 'accept' }).then(() => { done = true; });
    await flush(12_500);
    expect(done).toBe(true);
    expect(lastOf(A.ws, 'closed')?.reason).toBe('unavailable');
    expect(lastOf(B.ws, 'closed')?.reason).toBe('unavailable');
    expect(q.state.storage.dump().offer).toEqual([]);
  });
  /** GH-2570, GH-2635: the rejoin hashes the member first (`crypto.subtle`, on the thread pool), and only then reaches its
   *  /state. A count of macrotasks (one, then 500) was a guess at how long that takes, and a loaded runner outran both. So the
   *  wait is for the call ITSELF: `nextState` resolves in the synchronous step that pushes it, which is the step that arms the
   *  timeout (`fetchState` -> `withTimeout`), so the timer is armed before the flush. If the join instead FINISHES without the
   *  call, the race says so; nothing here reads the wall clock. The answer is read from the rejoin's own socket. */
  async function hungBusyRejoin(q: Queue): Promise<unknown> {
    const { B } = await pairAccepting(q);
    await q.send(B.ws, { t: 'accept' });
    q.rooms.setHangState(true);
    const before = q.rooms.stateCalls.length;
    const arrived = q.rooms.nextState().then(() => 'state' as const);
    const joined = q.join(1).then(() => 'finished' as const);
    expect(await Promise.race([arrived, joined]), 'the join never reached its /state').toBe('state');
    expect(q.rooms.stateCalls.length).toBe(before + 1);
    const ws = q.sockets.get('member-1');
    await flush(2500);
    return ws === undefined ? undefined : lastOf(ws, 'closed')?.reason;
  }
  it('a hung /state for a busy member is closed{busy} within the timeout', async () => {
    expect(await hungBusyRejoin(await makeQueue())).toBe('busy');
  });
  it('the same when hashing is slow, as under load (GH-2570: the wait is for the /state call, not one macrotask)', async () => {
    const q = await makeQueue();
    const sign = crypto.subtle.sign.bind(crypto.subtle);
    const spy = vi.spyOn(crypto.subtle, 'sign').mockImplementation(async (...a: Parameters<typeof crypto.subtle.sign>) => {
      for (let i = 0; i < 2000; i++) await new Promise((r) => setImmediate(r));
      return sign(...a);
    });
    try {
      expect(await hungBusyRejoin(q)).toBe('busy');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('GH-2234 eviction gap: a member of a mint the object died in is free at once, and is busy while it lives', () => {
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  /** A fresh object over the same storage (the restart), and a socket for `who` on it that has sent `join`. */
  async function rejoinAfterRestart(q: Queue, who: number) {
    const mm2 = new Matchmaker(q.state, q.env, { now: () => q.clock.t, setTimer: () => undefined, clearTimer: () => undefined });
    const ws = new FakeSocket();
    const id = `member-${who}`;
    const head = { memberId: id, netKey: `net-${who}`, band: 0, newcomer: false, member: { memberId: id, publicId: `PUB${String(who).padStart(5, '0')}`, name: `Name ${who}`, showRecord: true, record: { won: 0, lost: 0, drawn: 0 } } };
    mm2.acceptSocket(ws.asSocket(), head, await memberHash(q.secret, id));
    await mm2.webSocketMessage(ws as unknown as WebSocket, JSON.stringify({ t: 'join', build: 'b1', sides: ['kdf'], maps: ['beit_sahwan_outskirts'] }));
    return ws;
  }
  it('the window: the object restarts after the room is made and before `matched`; a rejoin before the 45 s check was refused busy for the rest of the 35 minutes, though nobody was ever told', async () => {
    const q = await makeQueue({ signRequeue: () => new Promise<string>(() => undefined) });
    const A = await q.join(1);
    const B = await q.join(2);
    void q.send(A.ws, { t: 'accept' });
    void q.send(B.ws, { t: 'accept' });
    await until(() => q.rooms.made.size > 0, 'the room was made');   // GH-2692: wait for the event, not ten turns
    expect(q.rooms.made.size, 'the room was made').toBe(1);
    A.ws.disconnected = true; B.ws.disconnected = true;
    q.clock.t += 5_000;
    const again = await rejoinAfterRestart(q, 1);
    expect(lastOf(again, 'closed'), 'not busy: no `matched` ever went to this member').toBeUndefined();
    expect(lastOf(again, 'queued')).toBeDefined();
  });
  it('control: while the mint is alive, a second socket of a seat is busy, and the first socket is told matched', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    let second: Awaited<ReturnType<typeof q.join>> | null = null;
    q.rooms.setBeforeCreate(async () => { void q.join(2).then((c) => { second = c; }); await tick(); });
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    await q.mm.idle();
    expect(lastOf((second as unknown as Awaited<ReturnType<typeof q.join>>).ws, 'closed')?.reason).toBe('busy');
    expect(matchedOf(B.ws).code).toBe(q.rooms.requests[0]?.body.code);
  });
});

describe('GH-2234 6b: the same address either side of the UTC midnight is never paired', () => {
  it('two waiting entries from one address, keyed on different days, stay unpaired; a different address pairs', async () => {
    const q = await makeQueue();
    const A = await q.join(1, { net: 'd1', netPrev: 'd0' });
    const B = await q.join(2, { net: 'd2', netPrev: 'd1' });
    q.clock.t += 61_000;
    await q.advance(0);
    expect(lastOf(A.ws, 'found'), 'one address a day apart').toBeUndefined();
    expect(lastOf(B.ws, 'found')).toBeUndefined();
    const C = await q.join(3, { net: 'e2', netPrev: 'e1' });
    expect(lastOf(C.ws, 'found'), 'control: another address pairs').toBeDefined();
  });
});

describe('GH-2234 6c: a player who was only WAITING gets a token at queue time, and a deploy does not cost the wait', () => {
  const tokenOf = (ws: FakeSocket): string => (lastOf(ws, 'queued')?.requeue as string | undefined) ?? '';
  const WAIT_ID = '0'.repeat(32);
  /** The deploy: every queue socket drops, the entry with it. */
  const deploy = (...all: { ws: FakeSocket }[]): void => { for (const c of all) { c.ws.disconnected = true; c.ws.serializeAttachment(null); } };

  it('`queued` carries a token; after the deploy a join with it keeps the ORIGINAL enqueue time', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const tok = tokenOf(A.ws);
    expect(tok, '`queued` carries the token').not.toBe('');
    q.clock.t += 20_000;
    deploy(A);
    const A2 = await q.join(1, { requeue: tok });
    expect(att(A2.ws)?.q?.at, 'the wait is kept').toBe(T0);
    expect(att((await q.join(1, { requeue: tok })).ws)?.q?.at, 'a replay returns the same wait and spends no row (GH-2234 review)').toBe(T0);
  });

  it('S2 binding: a waiting token is not a matched one, and a matched token is not a waiting one', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const tokW = tokenOf(A.ws);
    expect(tokW.split('.')[3], 'a waiting token names no offer').toBe(WAIT_ID);
    q.clock.t += 5_000;
    // (1) a waiting token dressed as the token of a real room is dead: its MAC covers the marker.
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    const tokM = matchedOf(A.ws).requeue;
    q.rooms.setPublic(q.rooms.requests[0]?.body.code ?? '', { over: true });
    q.clock.t += 60_000;
    const asMatched = tokW.split('.').slice(0, 3).concat(tokM.split('.')[3] as string, tokW.split('.')[4] as string).join('.');
    expect(att((await q.join(1, { requeue: asMatched })).ws)?.q?.at, 'waiting token as a matched one').toBe(q.clock.t);
    // (2) a matched token dressed as a waiting one is dead too.
    const asWaiting = tokM.split('.').slice(0, 3).concat(WAIT_ID, tokM.split('.')[4] as string).join('.');
    expect(att((await q.join(1, { requeue: asWaiting })).ws)?.q?.at, 'matched token as a waiting one').toBe(q.clock.t);
    // (3) the real matched token still works (unchanged), and the waiting token cannot jump a room the member has since shared.
    expect(att((await q.join(1, { requeue: tokM })).ws)?.q?.at).toBe(T0);
    expect(att((await q.join(1, { requeue: tokW })).ws)?.q?.at, 'a waiting token is void once a room has been shared').toBe(q.clock.t);
  });

  // GH-2715 (the R5 read of PR 2244): the member's kept room row that does not read back was read as "no room", so a waiting
  // token restored the wait past a room the member had shared.
  it('a kept room row that does not read back restores no wait: the join starts afresh', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const tok = tokenOf(A.ws);
    q.clock.t += 20_000;
    deploy(A);
    // A room this member shared, kept for the rematch hold, no longer busy, whose outcome does not read back (text in an integer column).
    q.state.storage.sql.exec("INSERT INTO offer (id, code, s0, s1, busy_until, keep_until, poll_at, tries, outcome, absent) VALUES ('o1', 'ABCDEF', ?, 'other', 0, ?, 0, 0, 'garbled', 0)", A.h, q.clock.t + 600_000);
    expect(att((await q.join(1, { requeue: tok })).ws)?.q?.at, 'a room it cannot read is still a room').toBe(q.clock.t);
    // Control: the same row readable, a room ended without starting, still restores no WAITING token's wait (a room was shared).
    q.state.storage.sql.exec("UPDATE offer SET outcome = 2 WHERE id = 'o1'");
    expect(att((await q.join(1, { requeue: tok })).ws)?.q?.at).toBe(q.clock.t);
    // And with no row at all the token does restore it, so the two reads above are not vacuous.
    q.state.storage.sql.exec("DELETE FROM offer WHERE id = 'o1'");
    expect(att((await q.join(1, { requeue: tok })).ws)?.q?.at, 'control: no row, the wait is kept').toBe(T0);
  });

  it('another member\'s waiting token, a forged one and an expired one start afresh', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2, { net: 'other', newcomer: true });
    void B;
    const tokA = tokenOf(A.ws);
    const tokB = tokenOf((q.sockets.get('member-2') as FakeSocket));
    expect(tokA, 'a run with no tokens proves nothing').not.toBe('');
    expect(tokB).not.toBe('');
    q.clock.t += 5_000;
    deploy(A);
    expect(att((await q.join(1, { requeue: tokB })).ws)?.q?.at, 'B\'s token on A\'s join').toBe(q.clock.t);
    expect(att((await q.join(1, { requeue: tokA.replace(/\.[^.]+$/, '.AAAA') })).ws)?.q?.at, 'forged').toBe(q.clock.t);
    q.clock.t += 10 * 60_000;
    expect(att((await q.join(1, { requeue: tokA })).ws)?.q?.at, 'expired').toBe(q.clock.t);
  });
});

describe('GH-2234 review of PR 2244: the waiting token', () => {
  const tokenOf = (ws: FakeSocket): string => (lastOf(ws, 'queued')?.requeue as string | undefined) ?? '';
  const joinMsg = (requeue: string) => ({ t: 'join', build: 'b1', sides: ['kdf'], maps: ['beit_sahwan_outskirts'], requeue });

  it('1: re-sending join with each fresh waiting token writes no nonce row, and the wait is kept', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    expect(tokenOf(A.ws), 'a run with no token proves nothing').not.toBe('');
    q.clock.t += 5_000;
    for (let i = 0; i < 5; i++) await q.send(A.ws, joinMsg(tokenOf(A.ws)));
    expect(att(A.ws)?.q?.at, 'the wait is kept').toBe(T0);
    expect(q.state.storage.dump().nonce, 'a waiting token spends no row').toEqual([]);
  });

  it('2: a decliner and a lapser do not get the wait back with their waiting token', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const tokA = tokenOf(A.ws);
    const B = await q.join(2);
    const tokB = tokenOf(B.ws);
    expect(tokA).not.toBe('');
    q.clock.t += 2_000;
    await q.send(A.ws, { t: 'decline' });                       // A takes the 60 s cooldown
    await q.advance(70_000);                                     // B is requeued meanwhile; its offer lapses nothing
    const A2 = await q.join(1, { requeue: tokA });
    expect(att(A2.ws)?.q?.at, 'a decliner starts afresh').toBe(q.clock.t);
    // A lapser: both offered, B silent past 15 s.
    const q2 = await makeQueue();
    await missSpent(q2, 4);
    const C = await q2.join(3);
    const tokC = tokenOf(C.ws);
    const D = await q2.join(4);
    await q2.send(C.ws, { t: 'accept' });                       // D never answers
    await q2.advance(15_001);
    expect(lastOf(D.ws, 'closed')?.reason).toBe('cooldown');
    void tokB;
    const D2 = await q2.join(4, { requeue: tokenOf(D.ws) });
    await q2.advance(61_000);
    const D3 = await q2.join(4, { requeue: tokenOf(D.ws) });
    expect(att(D3.ws)?.q?.at, 'a lapser starts afresh').toBe(q2.clock.t);
    void D2; void tokC;
  });

  it('3: a join that is refused after its awaits does not burn a matched token', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    q.clock.t += 9_000;
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    const tok = matchedOf(A.ws).requeue;
    q.rooms.setPublic(q.rooms.requests[0]?.body.code ?? '', { over: true });
    q.clock.t += 60_000;
    const doomed = await q.connect(1);
    queueMicrotask(() => { void q.mm.webSocketClose(doomed.ws as unknown as WebSocket); });   // closed during the join's awaits
    await q.send(doomed.ws, joinMsg(tok));
    expect(att(doomed.ws), 'the closed socket is not an entry').toBeNull();
    const again = await q.join(1, { requeue: tok });
    expect(att(again.ws)?.q?.at, 'the token survived the refused join').toBe(T0);
  });

  it('5: a waiting token signed for another queue name does not verify here', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const [at, exp, nonce, marker] = tokenOf(A.ws).split('.') as [string, string, string, string];
    // The token as the casual queue signed it BEFORE the queue name entered the MAC: a literal oracle, built here.
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(`queue-requeue-wait:${q.secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const raw = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`member-1.${at}.${exp}.${nonce}`)));
    const sig = btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const legacy = `${at}.${exp}.${nonce}.${marker}.${sig}`;
    q.clock.t += 5_000;
    expect(att((await q.join(1, { requeue: legacy })).ws)?.q?.at).toBe(q.clock.t);
    expect(att((await q.join(1, { requeue: tokenOf(A.ws) })).ws)?.q?.at, 'control: the real one restores').toBe(T0);
  });
});

describe('GH-2234 review of PR 2244: a create whose 409 body never arrives is bounded as one attempt', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  it('five attempts of at most 2.5 s each: the mint is over in 12.5 s, not 25 s', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await makeQueue({ wall: () => Date.now(), rooms: fakeRooms({ hangConflictJson: true }) });
    const a = (await q.join(1)).ws; const b = (await q.join(2)).ws;
    for (const ws of [a, b]) { const x = att(ws) as Att; (x.offer as { accepted: boolean }).accepted = true; ws.serializeAttachment(x); }
    q.rooms.setBeforeCreate(() => new Promise<void>((r) => setTimeout(r, 2_000)));   // the answer comes at 2 s, its body never
    await q.state.storage.deleteAlarm();
    let done = false;
    void q.mm.alarm().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(12_600);
    expect(done, 'one attempt is bounded as a whole: over in 12.5 s').toBe(true);
    expect(q.rooms.createCalls(), 'a run that tried nothing proves nothing').toBe(5);
  });
});

describe('GH-2234 6a: how late an accept lapse and a newcomer release can be after an eviction that lost the timers', () => {
  // The backstop is the ALARM, armed lazily (armAlarm): the earliest search ceiling (enqueue + 10 min), the post-mint check and the
  // hourly sweep. An offer's deadline and a newcomer's release are NOT alarm moments (the lead's ruling: both pins stay). So with no
  // socket event, the first wake after the timers are lost is the earliest ceiling: at most 600 s after the earliest entry joined.
  it('the alarm pending after the timers are lost is no later than the earliest enqueue + 10 min: a lapse is at most 585 s late, a release at most 570 s', async () => {
    const q = await makeQueue();
    const A = await q.join(1, { newcomer: true });
    const B = await q.join(2);
    expect(lastOf(A.ws, 'found'), 'newcomer held among newcomers').toBeUndefined();
    q.timers.length = 0;                                           // the eviction: every in-memory timer is gone
    const at = q.state.storage.alarmAt as number;
    expect(at).toBeLessThanOrEqual(T0 + 600_000);
    expect(at - (T0 + 30_000), 'the release (30 s) is late by at most').toBeLessThanOrEqual(570_000);
    q.clock.t = at;
    q.state.storage.alarmAt = null;
    await q.mm.alarm();
    expect(lastOf(A.ws, 'closed')?.reason ?? lastOf(A.ws, 'found')?.t, 'the wake at the ceiling does the work').toBeDefined();
    void B;
  });
});

describe('GH-2234 N3: one wake is bounded in time and in outside calls', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  /** `pairs` pairs, found and both-accepted by hand (no wake runs: the attachments are written directly). */
  async function readyPairs(q: Queue, pairs: number) {
    const all: FakeSocket[] = [];
    for (let i = 0; i < pairs; i++) {
      all.push((await q.join(2 * i + 1, { net: `na${i}` })).ws);
      all.push((await q.join(2 * i + 2, { net: `nb${i}` })).ws);
    }
    for (const ws of all) { const x = att(ws) as Att; (x.offer as { accepted: boolean }).accepted = true; ws.serializeAttachment(x); }
    return all;
  }

  it('a relay that hangs every create: the wake ends within 45 s (not 8 x 12.5 s), starts no mint it cannot finish, and re-arms the alarm for the rest', async () => {
    const q = await makeQueue({ wall: () => Date.now() });
    await readyPairs(q, 8);
    q.rooms.setHangCreate(true);
    await q.state.storage.deleteAlarm();
    const t0 = Date.now();
    let doneAt: number | null = null;
    void q.mm.alarm().then(() => { doneAt = Date.now() - t0; });
    for (let i = 0; i < 130 && doneAt === null; i++) await vi.advanceTimersByTimeAsync(1000);
    expect(doneAt, 'the wake ends').not.toBeNull();
    expect(doneAt as unknown as number, 'one wake with a hung relay: at most 45 s').toBeLessThanOrEqual(45_000);
    expect(q.rooms.createCalls(), 'three mints of five tries, no more').toBeLessThanOrEqual(15);
    expect(q.rooms.createCalls(), 'a run that tried nothing proves nothing').toBeGreaterThan(0);
    expect(q.state.storage.alarmAt, 'the rest waits for an alarm that is set at once').not.toBeNull();
    expect(q.state.storage.alarmAt as number).toBeLessThanOrEqual(q.clock.t);
  });

  it('a relay that answers 503 every time: at most 45 outside calls (creates and D1 statements) in a wake, under Free\'s 50 subrequests', async () => {
    const { openTestD1 } = await import('../test-d1');
    const { ACCOUNTS_MIGRATIONS } = await import('../account/test-kit');
    const { metered, newMeter } = await import('../test-d1-meter');
    const meter = newMeter();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await makeQueue({ wall: () => Date.now(), db: metered(openTestD1({ dir: ACCOUNTS_MIGRATIONS }), meter, { limit: 1_000_000 }), rooms: fakeRooms({ serverError: 1_000_000 }) });
    await readyPairs(q, 8);
    meter.n = 0; meter.calls = 0; meter.log.length = 0;
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();
    expect(q.rooms.requests.length, 'a run that tried nothing proves nothing').toBeGreaterThan(0);
    expect(q.rooms.requests.length + meter.n, 'creates + D1 statements in one wake').toBeLessThanOrEqual(45);
    expect(q.state.storage.alarmAt as number).toBeLessThanOrEqual(q.clock.t);
  });

  // GH-2715 (the R5 read of PR 2244): the room polls are outside calls too, and the test above has none due. Here the same wake
  // also owes eight post-mint checks: creates, D1 statements AND `/state` polls together stay within WAKE_CALLS.
  it('with eight checks due as well, creates + D1 statements + room polls in one wake stay within 45', async () => {
    const { openTestD1 } = await import('../test-d1');
    const { ACCOUNTS_MIGRATIONS } = await import('../account/test-kit');
    const { metered, newMeter } = await import('../test-d1-meter');
    const meter = newMeter();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await makeQueue({ wall: () => Date.now(), db: metered(openTestD1({ dir: ACCOUNTS_MIGRATIONS }), meter, { limit: 1_000_000 }), rooms: fakeRooms({ serverError: 1_000_000 }) });
    await readyPairs(q, 8);
    for (let i = 0; i < 8; i++) {
      q.state.storage.sql.exec('INSERT INTO offer (id, code, s0, s1, busy_until, keep_until, poll_at, tries, outcome, absent) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0)', `due${i}`, `GONE${String(i).padStart(2, '0')}`, `x${i}`, `y${i}`, q.clock.t + 60_000, q.clock.t + 60_000, q.clock.t - 1);
    }
    meter.n = 0; meter.calls = 0; meter.log.length = 0;
    await q.state.storage.deleteAlarm();
    await q.mm.alarm();
    expect(q.rooms.requests.length, 'a run that tried no mint proves nothing').toBeGreaterThan(0);
    expect(q.rooms.stateCalls.length, 'a run that polled nothing proves nothing').toBeGreaterThan(0);
    expect(q.rooms.requests.length + meter.n + q.rooms.stateCalls.length, 'creates + D1 statements + polls in one wake').toBeLessThanOrEqual(WAKE_CALLS);
  });

  it('a refund that never answers does not hold the wake: both are closed unavailable within the timeout', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await makeQueue({ wall: () => Date.now(), rooms: fakeRooms({ badRequest: true }) });
    const all = await readyPairs(q, 1);
    hangOn(q, 'SET n = n - 1');
    let done = false;
    void q.mm.alarm().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(2600);
    expect(done, 'the refund is bounded by the 2.5 s timeout').toBe(true);
    expect(lastOf(all[0] as FakeSocket, 'closed')?.reason).toBe('unavailable');
  });
});

describe('GH-2234 steward: nothing awaits between the join\'s last read and the entry being written', () => {
  it('a socket closed while the same member\'s OTHER socket (holding an offer) is replaced is not written as an entry', async () => {
    const q = await makeQueue();
    const A1 = await q.join(1);
    const B = await q.join(2);
    expect(att(A1.ws)?.offer, 'A1 holds a live offer').toBeDefined();
    const A2 = await q.connect(1);
    // The replace loop cancels A1's offer, and B is told `requeued` inside it. A microtask queued at that moment runs before the join
    // resumes IF the loop yields (an `await` of the cancel): it closes A2 between the last read and the write.
    B.ws.onSend((t) => { if (t.includes('requeued')) queueMicrotask(() => { void q.mm.webSocketClose(A2.ws as unknown as WebSocket); }); });
    await q.send(A2.ws, { t: 'join', build: 'b1', sides: ['kdf'], maps: ['beit_sahwan_outskirts'] });
    await q.mm.idle();
    expect(att(A2.ws), 'a closed socket is nobody\'s entry').toBeNull();
    expect(lastOf(B.ws, 'requeued'), 'the partner of the cancelled offer is requeued').toBeDefined();
  });
});

describe('review S1: join() reads the world again after its awaits', () => {
  it('a socket that closes during the busy rejoin\'s /state await is not resurrected as an entry', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    const code = q.rooms.requests[0]?.body.code as string;
    q.rooms.setPublic(code, { over: true });
    const again = await q.connect(1);
    q.rooms.setBeforeState(async () => { q.rooms.setBeforeState(null); await q.mm.webSocketClose(again.ws as unknown as WebSocket); });
    await q.send(again.ws, { t: 'join', build: 'b1', sides: ['kdf'], maps: ['beit_sahwan_outskirts'] });
    expect(lastOf(again.ws, 'queued')).toBeUndefined();
    expect(att(again.ws)).toBeNull();
    expect(q.mm['entries']().filter((e) => e.att.q !== undefined)).toEqual([]);
  });
});

describe('review S2: the requeue token is bound to its room and to a seat that came', () => {
  const POLL = 45_000;
  async function pairUp(q: Queue) {
    const A = await q.join(1, { newcomer: true });
    const B = await q.join(2, { newcomer: true });
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    return { A, B, code: q.rooms.requests.at(-1)?.body.code as string };
  }
  it('a token from a PLAYED room R1, spent after a later UNSTARTED room R2, does not restore the wait', async () => {
    const q = await makeQueue();
    const r1 = await pairUp(q);
    const tokenA1 = matchedOf(r1.A.ws).requeue;
    q.rooms.setPublic(r1.code, { started: true, over: true });
    await q.advance(POLL + 1);
    const A2 = await q.join(1, { newcomer: true });
    const B2 = await q.join(2, { newcomer: true });
    await q.advance(61_000);                                          // the rematch hold ends by waiting
    await q.send(A2.ws, { t: 'accept' });
    await q.send(B2.ws, { t: 'accept' });
    const code2 = q.rooms.requests.at(-1)?.body.code as string;
    expect(code2).not.toBe(r1.code);
    q.rooms.setPublic(code2, { over: true, missing: [matchedOf(B2.ws).seat] });
    await q.advance(POLL + 1);
    const A3 = await q.join(1, { requeue: tokenA1 });
    expect(att(A3.ws)?.q?.at).toBe(q.clock.t);
  });
  it('the no-show\'s OWN token does not restore its wait; the member who came gets theirs back', async () => {
    const q = await makeQueue();
    const { A, B, code } = await pairUp(q);
    const [tokA, tokB] = [matchedOf(A.ws).requeue, matchedOf(B.ws).requeue];
    q.rooms.setPublic(code, { over: true, missing: [matchedOf(B.ws).seat] });
    await q.advance(POLL + 1);
    await q.advance(61_000);                                          // the cooldown the poll wrote ends
    const B2 = await q.join(2, { requeue: tokB });
    expect(att(B2.ws)?.q?.at).toBe(q.clock.t);
    const A2 = await q.join(1, { requeue: tokA });
    expect(att(A2.ws)?.q?.at).toBe(T0);
  });
});

describe('review S3: both tokens are signed before either seat is told', () => {
  it('a signing failure on seat 1 tells nobody matched, closes both unavailable and leaves no row', async () => {
    let calls = 0;
    const q = await makeQueue({ signRequeue: async (...a: Parameters<typeof signRequeue>) => { if (++calls === 2) throw new Error('sign failed'); return signRequeue(...a); } });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(A.ws, 'matched')).toBeUndefined();
    expect(lastOf(B.ws, 'matched')).toBeUndefined();
    expect(lastOf(A.ws, 'closed')?.reason).toBe('unavailable');
    expect(lastOf(B.ws, 'closed')?.reason).toBe('unavailable');
    expect(q.state.storage.dump().offer).toEqual([]);
  });
});

describe('GH-2668: a dodge at found (a close, a second socket, a leave) costs the wait, and a first one no cooldown (GH-2763)', () => {
  const tokenOf = (ws: FakeSocket): string => (lastOf(ws, 'queued')?.requeue as string | undefined) ?? '';
  /** A waits from T0; B joins 5 s later, both are offered, and 2 s pass. B's waiting token carries B's enqueue time, T0 + 5 s. */
  async function offered() {
    const q = await makeQueue();
    const A = await q.join(1);
    q.clock.t += 5_000;
    const B = await q.join(2);
    const tokB = tokenOf(B.ws);
    expect(tokB, 'a run with no token proves nothing').not.toBe('');
    expect(lastOf(B.ws, 'found'), 'B holds an open offer').toBeDefined();
    q.clock.t += 2_000;
    return { q, A, B, tokB };
  }
  /** B is back: queued, never refused, at `now`, its partner A requeued with its own wait kept. */
  function noWaitBack(q: Queue, A: { ws: FakeSocket }, B2: { ws: FakeSocket }): void {
    expect(lastOf(B2.ws, 'closed'), 'no cooldown: a first leave at found is not penalised').toBeUndefined();
    expect(lastOf(B2.ws, 'queued')).toBeDefined();
    expect(att(B2.ws)?.q?.at, 'no wait back').toBe(q.clock.t);
    expect(lastOf(A.ws, 'requeued')).toBeDefined();
    expect(att(A.ws)?.q?.at, 'the partner keeps its wait').toBe(T0);
  }

  it('close and rejoin: the waiting token restores no wait', async () => {
    const { q, A, B, tokB } = await offered();
    await q.mm.webSocketClose(B.ws as unknown as WebSocket);
    q.clock.t += 1_000;
    noWaitBack(q, A, await q.join(2, { requeue: tokB }));
  });

  it('a second socket: the join that replaces the offered entry gets no wait back, and the old token is void after it', async () => {
    const { q, A, B, tokB } = await offered();
    const B2 = await q.join(2, { requeue: tokB });
    expect(lastOf(B.ws, 'closed')?.reason).toBe('replaced');
    noWaitBack(q, A, B2);
    expect(lastOf(B2.ws, 'queued')?.requeue, 'no token is handed out for the wait it did not get').toBeUndefined();
    // The second socket without a token, then that socket dropped with no close callback (as a deploy drops it, so only the replace
    // can have voided anything), and a rejoin with the first socket's token: still no wait back.
    const r = await offered();
    const B3 = await r.q.join(2);
    B3.ws.disconnected = true;
    B3.ws.serializeAttachment(null);
    r.q.clock.t += 1_000;
    expect(att((await r.q.join(2, { requeue: r.tokB })).ws)?.q?.at, 'the first socket\'s token is void').toBe(r.q.clock.t);
  });

  it('a leave or a junk message at found: no wait back either (the same dodge by another door)', async () => {
    const l = await offered();
    await l.q.send(l.B.ws, { t: 'leave' });
    l.q.clock.t += 1_000;
    noWaitBack(l.q, l.A, await l.q.join(2, { requeue: l.tokB }));
    const j = await offered();
    await j.q.send(j.B.ws, { t: 'nonsense' });
    expect(lastOf(j.B.ws, 'closed')?.reason).toBe('bad');
    j.q.clock.t += 1_000;
    noWaitBack(j.q, j.A, await j.q.join(2, { requeue: j.tokB }));
  });

  it('controls: a close while only WAITING keeps the wait (the deploy case), and an error while offered voids it', async () => {
    const q = await makeQueue();
    const C = await q.join(3);
    const tokC = tokenOf(C.ws);
    q.clock.t += 5_000;
    await q.mm.webSocketClose(C.ws as unknown as WebSocket);
    expect(att((await q.join(3, { requeue: tokC })).ws)?.q?.at, 'no offer, nothing dodged').toBe(T0);
    const e = await offered();
    await e.q.mm.webSocketError(e.B.ws as unknown as WebSocket);
    e.q.clock.t += 1_000;
    noWaitBack(e.q, e.A, await e.q.join(2, { requeue: e.tokB }));
  });

  it('a dodger who already has a row (an earlier decline) is voided too: the write UPDATES `at`', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(B.ws, { t: 'decline' });                        // B's row now exists: the cooldown, at = T0
    await q.advance(61_000);
    const B2 = await q.join(2);
    const tokB2 = tokenOf(B2.ws);
    expect(lastOf(B2.ws, 'found'), 'B is offered again (to A)').toBeDefined();
    expect(tokB2).not.toBe('');
    q.clock.t += 2_000;
    await q.mm.webSocketClose(B2.ws as unknown as WebSocket);
    q.clock.t += 1_000;
    noWaitBack(q, A, await q.join(2, { requeue: tokB2 }));
  });

  it('a race: a join awaiting its token check while the offered socket closes gets no wait back (Opus read)', async () => {
    const { q, A, B, tokB } = await offered();
    const C = await q.connect(2);
    // C's join runs to its first await (the token's MAC); the offered socket B closes meanwhile; then C resumes.
    const pending = q.send(C.ws, { t: 'join', build: 'b1', sides: ['kdf'], maps: ['beit_sahwan_outskirts'], requeue: tokB });
    await q.mm.webSocketClose(B.ws as unknown as WebSocket);
    await pending;
    noWaitBack(q, A, C);
    expect(lastOf(C.ws, 'queued')?.requeue, 'no token is handed out for the old wait').toBeUndefined();
  });

  it('the same millisecond: a token issued in the very ms of the dodge is void too', async () => {
    const q = await makeQueue();
    const B = await q.join(2);                                    // B waits from T0
    q.clock.t += 5_000;
    const B2 = await q.join(2, { requeue: tokenOf(B.ws) });       // a second socket while only WAITING: the wait is kept
    expect(att(B2.ws)?.q?.at).toBe(T0);
    const tok = tokenOf(B2.ws);                                   // issued now, carrying T0
    const A = await q.join(1);                                    // the same ms: A and B2 are offered
    expect(lastOf(B2.ws, 'found')).toBeDefined();
    await q.mm.webSocketClose(B2.ws as unknown as WebSocket);    // the same ms again
    const B3 = await q.join(2, { requeue: tok });
    expect(att(B3.ws)?.q?.at, 'no wait back, even with no clock tick between').toBe(q.clock.t);
    void A;
  });

  it('a matched token kept back is no way round: join without it, dodge, then rejoin with it, and no wait back (Opus re-read)', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    q.clock.t += 5_000;
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    const tokM = matchedOf(A.ws).requeue;                         // A's wait from T0, for a room that never starts
    q.rooms.setPublic(q.rooms.requests[0]?.body.code ?? '', { over: true });
    q.clock.t += 60_000;
    const A2 = await q.join(1);                                    // A keeps the token back: admitted at now
    await q.join(3);
    expect(lastOf(A2.ws, 'found'), 'A is offered to C').toBeDefined();
    q.clock.t += 2_000;
    await q.mm.webSocketClose(A2.ws as unknown as WebSocket);     // the dodge
    q.clock.t += 1_000;
    const A3 = await q.join(1, { requeue: tokM });
    expect(lastOf(A3.ws, 'closed'), 'no cooldown').toBeUndefined();
    expect(att(A3.ws)?.q?.at, 'no wait back from the matched token either').toBe(q.clock.t);
  });

  it('the matched token in the race: a join awaiting its token check while the offered socket closes gets no wait back', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    q.clock.t += 5_000;
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    const tokM = matchedOf(A.ws).requeue;
    q.rooms.setPublic(q.rooms.requests[0]?.body.code ?? '', { over: true });
    q.clock.t += 60_000;
    const A2 = await q.join(1);
    await q.join(3);
    expect(lastOf(A2.ws, 'found')).toBeDefined();
    q.clock.t += 2_000;
    const A3 = await q.connect(1);
    const pending = q.send(A3.ws, { t: 'join', build: 'b1', sides: ['kdf'], maps: ['beit_sahwan_outskirts'], requeue: tokM });
    await q.mm.webSocketClose(A2.ws as unknown as WebSocket);
    await pending;
    expect(lastOf(A3.ws, 'queued'), 'admitted, no cooldown').toBeDefined();
    expect(att(A3.ws)?.q?.at, 'no wait back').toBe(q.clock.t);
  });

  it('a sweep that deletes the member row during a join is no write: an innocent keeps the wait (re-read is `>`, not `!==`)', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(B.ws, { t: 'decline' });                        // B's row: at = T0, the cooldown 60 s
    void A;
    q.clock.t += 2 * 3_600_000;                                   // the row is sweepable (started 0, cooldown over, an hour old)
    await q.send(A.ws, { t: 'leave' });
    const B2 = await q.join(2);
    const tok = tokenOf(B2.ws);
    expect(att(B2.ws)?.q?.at).toBe(q.clock.t);
    const waitFrom = q.clock.t;
    q.clock.t += 5_000;
    const B3 = await q.connect(2);
    const pending = q.send(B3.ws, { t: 'join', build: 'b1', sides: ['kdf'], maps: ['beit_sahwan_outskirts'], requeue: tok });
    // The alarm's sweep lands during the join's awaits (reached directly: the store is the object's own).
    expect((q.mm as unknown as { store: { sweep(now: number): boolean } }).store.sweep(q.clock.t)).toBeDefined();
    expect(q.state.storage.dump().member ?? [], 'the row is gone').toEqual([]);
    await pending;
    expect(att(B3.ws)?.q?.at, 'the wait is kept').toBe(waitFrom);
  });

  it('a dodge writes ONE member row, and its cooldown is 0', async () => {
    const { q, B } = await offered();
    const rows0 = q.state.storage.rowsWritten - q.state.storage.alarmsSet;
    await q.mm.webSocketClose(B.ws as unknown as WebSocket);
    expect(q.state.storage.rowsWritten - q.state.storage.alarmsSet - rows0).toBe(1);
    const member = (q.state.storage.dump().member ?? []) as { cd_until: number }[];
    expect(member.map((m) => m.cd_until)).toEqual([0]);
  });
});

describe('GH-2668 (final read): the partner of a dodger is released at once, not at the next settle', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
  afterEach(() => { vi.useRealTimers(); });
  it('while a hung mint holds the settle chain, the partner is requeued by the dodge itself, and its own drop then is no dodge', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);                                    // A and B are offered
    const C = await q.join(3);
    const D = await q.join(4);                                    // C and D are offered
    expect(lastOf(A.ws, 'found')).toBeDefined();
    expect(lastOf(C.ws, 'found')).toBeDefined();
    await q.send(C.ws, { t: 'accept' });
    q.rooms.setHangCreate(true);
    void q.send(D.ws, { t: 'accept' });                          // C and D's mint hangs: the next settle waits behind it
    void q.mm.webSocketClose(B.ws as unknown as WebSocket);      // B dodges
    expect(att(A.ws)?.offer, 'A is released by the dodge itself').toBeUndefined();
    expect(lastOf(A.ws, 'requeued')).toBeDefined();
    void q.mm.webSocketClose(A.ws as unknown as WebSocket);      // A, innocent, drops in the window
    const rows = (q.state.storage.dump().member ?? []) as { h: string }[];
    expect(rows.map((r) => r.h), 'only the dodger has a row').toEqual([(await q.connect(2)).h]);
    await vi.advanceTimersByTimeAsync(12_500);                    // the mint gives up; nothing is left hanging
  });
});

describe('GH-2703: a second tab\'s join re-reads the cooldown after its awaits', () => {
  const joinMsg = { t: 'join', build: 'b1', sides: ['kdf'], maps: ['beit_sahwan_outskirts'] };
  const tokenOf = (ws: FakeSocket): string => (lastOf(ws, 'queued')?.requeue as string | undefined) ?? '';
  it('tab A declines while tab B\'s join is awaiting: B is refused closed{cooldown}, not queued', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    await q.join(2);
    expect(lastOf(A.ws, 'found'), 'A holds an offer').toBeDefined();
    const B = await q.connect(1);
    const pending = q.send(B.ws, joinMsg);                        // runs to its first await (the token's signing)
    await q.send(A.ws, { t: 'decline' });                         // the cooldown is written meanwhile
    await pending;
    expect(lastOf(B.ws, 'queued'), 'B is not queued').toBeUndefined();
    expect(lastOf(B.ws, 'closed')).toEqual({ t: 'closed', reason: 'cooldown', until: q.clock.t + 60_000, ms: 60_000 });
  });

  it('tab A\'s offer lapses while tab B\'s join is awaiting: B is refused closed{cooldown}, not queued', async () => {
    const q = await makeQueue();
    await missSpent(q, 1);
    const A = await q.join(1);
    await q.join(2);
    expect(lastOf(A.ws, 'found')).toBeDefined();
    const B = await q.connect(1);
    const pending = q.send(B.ws, joinMsg);
    await q.advance(15_001);                                       // the lapse: A never answered
    expect(lastOf(A.ws, 'closed')?.reason).toBe('cooldown');
    await pending;
    expect(lastOf(B.ws, 'queued'), 'B is not queued').toBeUndefined();
    expect(lastOf(B.ws, 'closed')).toEqual({ t: 'closed', reason: 'cooldown', until: q.clock.t + 60_000, ms: 60_000 });
  });

  it('the lapse writes the silent seat\'s cooldown row (pinned), and only that seat\'s', async () => {
    const q = await makeQueue();
    await missSpent(q, 2);
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.advance(15_001);
    const rows = (q.state.storage.dump().member ?? []) as { h: string; cd_until: number; at: number }[];
    expect(rows.map((r) => ({ h: r.h, cd_until: r.cd_until, at: r.at }))).toEqual([{ h: (await q.connect(2)).h, cd_until: T0 + 15_001 + 60_000, at: T0 + 15_001 }]);
    void B;
  });

  it('pinned: an offered socket closed for its RATE or for an OVERSIZE message gets no wait back (GH-2668 doors)', async () => {
    for (const door of ['rate', 'oversize'] as const) {
      const q = await makeQueue();
      const A = await q.join(1);
      q.clock.t += 5_000;
      const B = await q.join(2);
      const tokB = tokenOf(B.ws);
      expect(tokB).not.toBe('');
      expect(lastOf(B.ws, 'found')).toBeDefined();
      q.clock.t += 2_000;
      if (door === 'rate') { for (let i = 0; i < 40 && lastOf(B.ws, 'closed') === undefined; i++) await q.send(B.ws, { t: 'accept' }); }
      else await q.send(B.ws, { t: 'accept', pad: 'x'.repeat(5_000) });
      expect(lastOf(B.ws, 'closed')?.reason, door).toBe(door === 'rate' ? 'rate' : 'bad');
      expect(lastOf(A.ws, 'requeued'), `${door}: the partner is released`).toBeDefined();
      q.clock.t += 1_000;
      const B2 = await q.join(2, { requeue: tokB });
      expect(lastOf(B2.ws, 'closed'), `${door}: no cooldown`).toBeUndefined();
      expect(att(B2.ws)?.q?.at, `${door}: no wait back`).toBe(q.clock.t);
    }
  });

  it('the matched token\'s boundary: a dodge written in the very millisecond the token was issued voids it (`<`, not `<=`)', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    q.clock.t += 5_000;
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    const tokM = matchedOf(A.ws).requeue;                          // issued now, carrying A's wait from T0
    q.rooms.setPublic(q.rooms.requests[0]?.body.code ?? '', { over: true });
    const A2 = await q.join(1);                                    // the same ms: the over room admits A at now
    await q.join(3);
    expect(lastOf(A2.ws, 'found')).toBeDefined();
    await q.mm.webSocketClose(A2.ws as unknown as WebSocket);     // the dodge, still the same ms
    const A3 = await q.join(1, { requeue: tokM });
    expect(att(A3.ws)?.q?.at, 'no wait back, even with no clock tick').toBe(q.clock.t);
  });
});

describe('GH-2703 (R5 reads): the race with each token kind, and what a refusal leaves behind', () => {
  const joinMsg = (requeue?: string) => ({ t: 'join', build: 'b1', sides: ['kdf'], maps: ['beit_sahwan_outskirts'], ...(requeue === undefined ? {} : { requeue }) });
  const tokenOf = (ws: FakeSocket): string => (lastOf(ws, 'queued')?.requeue as string | undefined) ?? '';
  const rows = (q: Queue, t: string): Record<string, unknown>[] => (q.state.storage.dump()[t] ?? []) as Record<string, unknown>[];
  /** Member 1's tab A waits from T0 and is offered to member 2 at T0 + 5 s; A's waiting token. */
  async function offeredWaiting(q: Queue) {
    const A = await q.join(1);
    const tok = tokenOf(A.ws);
    expect(tok, 'a run with no token proves nothing').not.toBe('');
    q.clock.t += 5_000;
    const P = await q.join(2);
    expect(lastOf(A.ws, 'found')).toBeDefined();
    return { A, P, tok };
  }
  /** Member 1 holds a MATCHED token from a room that ended unstarted; then tab A is offered to member 3. */
  async function offeredMatched(q: Queue) {
    const A0 = await q.join(1);
    q.clock.t += 5_000;
    const B0 = await q.join(2);
    await q.send(A0.ws, { t: 'accept' });
    await q.send(B0.ws, { t: 'accept' });
    const tok = matchedOf(A0.ws).requeue;
    q.rooms.setPublic(q.rooms.requests[0]?.body.code ?? '', { over: true });
    q.clock.t += 1_000;
    const A = await q.join(1);
    const P = await q.join(3);
    expect(lastOf(A.ws, 'found')).toBeDefined();
    return { A, P, tok };
  }

  for (const kind of ['waiting', 'matched'] as const) {
    for (const how of ['decline', 'lapse'] as const) {
      it(`${how} in tab A while tab B's join carries a ${kind} token: refused, nothing written, no nonce spent, no other tab touched`, async () => {
        const q = await makeQueue();
        const { A, P, tok } = kind === 'waiting' ? await offeredWaiting(q) : await offeredMatched(q);
        if (how === 'lapse') { q.state.storage.sql.exec('DELETE FROM member WHERE started = 0 AND cd_until = 0'); await missSpent(q, 1); }
        if (how === 'lapse') await q.send(P.ws, { t: 'accept' });   // only A is silent
        const idle = await q.connect(1);                             // a third tab of member 1, connected, not joined
        const B = await q.connect(1);
        const pending = q.send(B.ws, joinMsg(tok));
        if (how === 'decline') await q.send(A.ws, { t: 'decline' }); else await q.advance(15_001);
        const cdAt = q.clock.t;
        expect(lastOf(A.ws, 'closed')?.reason).toBe('cooldown');
        const written = q.state.storage.rowsWritten;
        const nonces = rows(q, 'nonce').length;
        await pending;
        expect(lastOf(B.ws, 'queued'), 'B is not queued').toBeUndefined();
        expect(lastOf(B.ws, 'closed')).toEqual({ t: 'closed', reason: 'cooldown', until: cdAt + 60_000, ms: 60_000 });
        expect(q.state.storage.rowsWritten, 'the refusal writes no row').toBe(written);
        expect(rows(q, 'nonce').length, 'a refused join spends no nonce').toBe(nonces);
        expect(att(B.ws), 'B is disowned').toBeNull();
        expect(idle.ws.closed, 'the refusal comes before the replace loop: the idle tab is untouched').toBeNull();
        expect(lastOf(P.ws, 'requeued')).toBeDefined();
        expect(att(P.ws)?.offer).toBeUndefined();
        if (kind === 'matched') {
          // The token was not burned by the refusal: after the cooldown it is still refused for the decline (no wait back), by `at`,
          // not by a spent nonce, and its nonce is spent only by that admitted join.
          q.clock.t = cdAt + 60_000;
          const C = await q.join(1, { requeue: tok });
          expect(att(C.ws)?.q?.at).toBe(q.clock.t);
        }
      });
    }
  }
});

describe('GH-2726: a failure the queue logs carries no stored text', () => {
  /** A real `JSON.parse` failure on a stored row that names a member: V8 quotes the row in its message. */
  const STORED = 'dana@x.com, Herzl 12';
  const parseFailure = (): Error => { try { JSON.parse(STORED); } catch (e) { if (e instanceof Error) return e; } throw new Error('it parsed'); };
  /** What `errorSummary` keeps of it: the name, and the message up to its first quote. A literal, not the helper's answer. */
  const SUMMARY = 'SyntaxError: Unexpected token …';
  /** Every statement whose SQL contains `text` rejects with `err` (`hangOn`'s throwing twin). */
  const throwOn = (q: { env: Env; db: D1Like }, text: string, err: Error): void => {
    const fail = (): Promise<never> => Promise.reject(err);
    const bad = { bind: () => bad, first: fail, all: fail, run: fail };
    const real = q.db;
    (q.env as { ACCOUNTS?: unknown }).ACCOUNTS = { ...real, prepare: (sql: string) => (sql.includes(text) ? bad : real.prepare(sql)), batch: real.batch.bind(real) };
  };
  const linesOf = (spy: { mock: { calls: unknown[][] } }, head: string): unknown[][] => spy.mock.calls.filter((c) => c[0] === head);
  const logs = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);
  afterEach(() => { vi.restoreAllMocks(); });

  it('the fixture is a real leak: the raw message quotes the stored row', () => {
    expect(parseFailure().message).toContain('dana@x.com');
  });

  it('a wake that fails', async () => {
    const q = await makeQueue();
    const err = logs();
    vi.spyOn(q.mm as unknown as { settle(fromAlarm: boolean): Promise<void> }, 'settle').mockRejectedValueOnce(parseFailure());
    await q.join(1);
    await q.advance(0);
    expect(linesOf(err, 'matchmaker: a wake failed')).toEqual([['matchmaker: a wake failed', SUMMARY]]);
  });

  it('a waiting token that cannot be signed', async () => {
    const q = await makeQueue();
    const err = logs();
    // Only the waiting token's key is refused, picked out by its MAC prefix (keys.ts): every other key still imports.
    const real = crypto.subtle.importKey.bind(crypto.subtle) as (...a: unknown[]) => Promise<CryptoKey>;
    vi.spyOn(crypto.subtle, 'importKey').mockImplementation(((...a: unknown[]) => {
      const raw = a[1];
      if (raw instanceof Uint8Array && new TextDecoder().decode(raw).startsWith('queue-requeue-wait:')) return Promise.reject(parseFailure());
      return real(...a);
    }) as typeof crypto.subtle.importKey);
    await q.join(1);
    expect(linesOf(err, 'matchmaker: a waiting token could not be signed')).toEqual([['matchmaker: a waiting token could not be signed', SUMMARY]]);
  });

  it('a switch that cannot be read at the wake', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    const err = logs();
    throwOn(q, 'flags', parseFailure());
    resetCasualCache();
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(A.ws, 'closed')?.reason).toBe('unavailable');
    expect(linesOf(err, 'matchmaker: the switch could not be read, entries refused')).toEqual([['matchmaker: the switch could not be read, entries refused', SUMMARY]]);
  });

  it('a mint re-check that fails', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    const err = logs();
    throwOn(q, 'queue_tester', parseFailure());
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(A.ws, 'closed')?.reason).toBe('unavailable');
    expect(linesOf(err, 'matchmaker: the mint re-check failed, both refused')).toEqual([['matchmaker: the mint re-check failed, both refused', SUMMARY]]);
  });

  it('a requeue token that cannot be signed', async () => {
    const q = await makeQueue({ signRequeue: async () => { throw parseFailure(); } });
    const err = logs();
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(A.ws, 'closed')?.reason).toBe('unavailable');
    expect(linesOf(err, 'matchmaker: a requeue token could not be signed, both refused')).toEqual([['matchmaker: a requeue token could not be signed, both refused', SUMMARY]]);
  });

  it('a room that cannot be recorded', async () => {
    const q = await makeQueue();
    const err = logs();
    vi.spyOn((q.mm as unknown as { store: { putOffer(o: unknown): void } }).store, 'putOffer').mockImplementation(() => { throw parseFailure(); });
    const A = await q.join(1);
    const B = await q.join(2);
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(A.ws, 'closed')?.reason).toBe('unavailable');
    expect(linesOf(err, 'matchmaker: the room could not be recorded, both refused')).toEqual([['matchmaker: the room could not be recorded, both refused', SUMMARY]]);
  });

  // `refundRoom` (match/room-budget.ts) catches and logs its own failures, so what reaches mint.ts's catch is the timeout:
  // its line is the summary too (the name first), not the raw message.
  it('a place that is not given back in time (mint.ts)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const q = await makeQueue({ rooms: fakeRooms({ badRequest: true }) });
      const all: FakeSocket[] = [(await q.join(1, { net: 'na0' })).ws, (await q.join(2, { net: 'nb0' })).ws];
      for (const ws of all) { const x = att(ws) as Att; (x.offer as { accepted: boolean }).accepted = true; ws.serializeAttachment(x); }
      const err = logs();
      hangOn(q, 'SET n = n - 1');
      const done = q.mm.alarm();
      await vi.advanceTimersByTimeAsync(2600);
      await done;
      expect(lastOf(all[0] as FakeSocket, 'closed')?.reason).toBe('unavailable');
      expect(linesOf(err, 'queue: the place could not be given back in time')).toEqual([['queue: the place could not be given back in time', 'Error: timeout']]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('GH-2713: a close after the deadline is a lapse, a partner already gone leaves nothing to dodge, and the mint-window dodge', () => {
  const tokenOf = (ws: FakeSocket): string => (lastOf(ws, 'queued')?.requeue as string | undefined) ?? '';
  const row = (q: Queue, h: string): { cd_until: number; at: number } | undefined => ((q.state.storage.dump().member ?? []) as { h: string; cd_until: number; at: number }[]).find((r) => r.h === h);
  /** A (member 1) waits from T0, B (member 2) from T0 + 5 s; both are offered then. */
  async function offered() {
    const q = await makeQueue();
    const A = await q.join(1);
    const tokA = tokenOf(A.ws);
    q.clock.t += 5_000;
    const B = await q.join(2);
    const tokB = tokenOf(B.ws);
    expect(tokA !== '' && tokB !== '', 'a run with no token proves nothing').toBe(true);
    expect(lastOf(A.ws, 'found')).toBeDefined();
    return { q, A, B, tokA, tokB };
  }
  /** Past the deadline with NO settle: the clock moves, no timer fires. */
  const pastDeadline = (q: Queue): void => { q.clock.t += 15_001; };

  it('(1) B accepted, A silent, A closes after the deadline before any settle: a lapse (A cooled down), B requeued with its wait', async () => {
    const { q, A, B } = await offered();
    await missSpent(q, 1);
    await q.send(B.ws, { t: 'accept' });
    pastDeadline(q);
    const now = q.clock.t;
    await q.mm.webSocketClose(A.ws as unknown as WebSocket);
    expect(row(q, A.h)?.cd_until, 'the lapse writes the cooldown').toBe(now + 60_000);
    expect(lastOf(B.ws, 'requeued')).toBeDefined();
    expect(att(B.ws)?.q?.at, 'the honest seat keeps its wait').toBe(T0 + 5_000);
    q.clock.t += 1_000;
    expect(lastOf((await q.join(1)).ws, 'closed')?.reason, 'the lapser is refused').toBe('cooldown');
  });

  it('(1) neither answered, A closes after the deadline: both lapse, as the settle would have lapsed them', async () => {
    const { q, A, B } = await offered();
    await missSpent(q, 1, 2);
    pastDeadline(q);
    const now = q.clock.t;
    await q.mm.webSocketClose(A.ws as unknown as WebSocket);
    expect(row(q, A.h)?.cd_until).toBe(now + 60_000);
    expect(lastOf(B.ws, 'closed')).toEqual({ t: 'closed', reason: 'cooldown', until: now + 60_000, ms: 60_000 });
    expect(row(q, B.h)?.cd_until).toBe(now + 60_000);
  });

  it('(1) A accepted, B silent, A closes after the deadline: no cooldown and A keeps its wait (B lapsed, not A)', async () => {
    const { q, A, B, tokA } = await offered();
    await missSpent(q, 2);
    await q.send(A.ws, { t: 'accept' });
    pastDeadline(q);
    const now = q.clock.t;
    await q.mm.webSocketClose(A.ws as unknown as WebSocket);
    expect(row(q, A.h)?.cd_until ?? 0, 'no cooldown for the seat that accepted').toBe(0);
    expect(lastOf(B.ws, 'closed')).toEqual({ t: 'closed', reason: 'cooldown', until: now + 60_000, ms: 60_000 });
    q.clock.t += 1_000;
    expect(att((await q.join(1, { requeue: tokA })).ws)?.q?.at, 'its wait comes back').toBe(T0);
  });

  it('(1) every other door after the deadline is the same lapse, and tells the client its cooldown; a second tab is refused', async () => {
    for (const door of ['leave', 'junk', 'oversize', 'rate', 'error', 'tab'] as const) {
      const { q, A, B } = await offered();
      await missSpent(q, 1);
      await q.send(B.ws, { t: 'accept' });
      pastDeadline(q);
      const now = q.clock.t;
      const cooldown = { t: 'closed', reason: 'cooldown', until: now + 60_000, ms: 60_000 };
      if (door === 'leave') await q.send(A.ws, { t: 'leave' });
      else if (door === 'junk') await q.send(A.ws, { t: 'nonsense' });
      else if (door === 'oversize') await q.send(A.ws, { t: 'accept', pad: 'x'.repeat(5_000) });
      else if (door === 'rate') {
        const a = att(A.ws) as Att;                                  // the message budget already spent (40 messages)
        A.ws.serializeAttachment({ ...a, msgs: QUEUE_LIMITS.maxMessages });
        await q.send(A.ws, { t: 'accept' });
      } else if (door === 'error') await q.mm.webSocketError(A.ws as unknown as WebSocket);
      else {
        const A2 = await q.join(1);
        expect(lastOf(A2.ws, 'closed'), `${door}: the second tab is refused`).toEqual(cooldown);
        expect(att(A2.ws), `${door}: and holds no entry`).toBeNull();
      }
      if (door !== 'error') expect(lastOf(A.ws, 'closed'), `${door}: the closing socket is told its cooldown`).toEqual(cooldown);
      expect(row(q, A.h)?.cd_until, door).toBe(now + 60_000);
      expect(att(B.ws)?.q?.at, `${door}: B keeps its wait`).toBe(T0 + 5_000);
      expect(att(B.ws)?.offer, `${door}: B holds no offer`).toBeUndefined();
    }
  });

  it('(1) a close in the deadline\'s own millisecond is the lapse too (the settle lapses at `deadline <= now`)', async () => {
    const { q, A, B } = await offered();
    await missSpent(q, 1);
    const deadline = lastOf(A.ws, 'found')?.deadline as number;
    await q.send(B.ws, { t: 'accept' });
    q.clock.t = deadline;
    await q.mm.webSocketClose(A.ws as unknown as WebSocket);
    expect(row(q, A.h)?.cd_until).toBe(deadline + 60_000);
  });

  it('(2) the partner already dropped (no close callback, as at a deploy), then A closes before the settle: A keeps its wait', async () => {
    for (const door of ['close', 'tab'] as const) {
      const { q, A, B, tokA } = await offered();
      B.ws.disconnected = true;
      B.ws.serializeAttachment(null);
      q.clock.t += 2_000;
      if (door === 'close') {
        await q.mm.webSocketClose(A.ws as unknown as WebSocket);
        q.clock.t += 1_000;
        expect(att((await q.join(1, { requeue: tokA })).ws)?.q?.at, `${door}: nothing was dodged`).toBe(T0);
      } else {
        const A2 = await q.join(1, { requeue: tokA });
        expect(lastOf(A.ws, 'closed')?.reason).toBe('replaced');
        expect(att(A2.ws)?.q?.at, `${door}: nothing was dodged`).toBe(T0);
      }
      expect(row(q, A.h)?.at ?? 0, `${door}: no row written`).toBe(0);
    }
  });

  it('(1)+(2) the partner already dropped AND the deadline passed: the silent closer still lapses, with the cooldown', async () => {
    const { q, A, B } = await offered();
    await missSpent(q, 1);
    B.ws.disconnected = true;
    B.ws.serializeAttachment(null);
    pastDeadline(q);
    const now = q.clock.t;
    await q.mm.webSocketClose(A.ws as unknown as WebSocket);
    expect(row(q, A.h)?.cd_until).toBe(now + 60_000);
  });

  it('(3) F1: a dodge during the mint stays a dodge AFTER the deadline too: no wait back (both accepted, the mint in flight)', async () => {
    const { q, A, B, tokA } = await offered();
    const deadline = lastOf(A.ws, 'found')?.deadline as number;
    q.clock.t = deadline - 10;
    let closedAt = 0;
    q.rooms.setBeforeCreate(async () => { q.clock.t = deadline + 1; closedAt = q.clock.t; void q.mm.webSocketClose(A.ws as unknown as WebSocket); });
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(closedAt, 'the mint began').toBe(deadline + 1);
    q.rooms.setBeforeCreate(null);
    await q.advance(0);
    expect(lastOf(B.ws, 'matched'), 'nobody is told matched').toBeUndefined();
    expect(att(B.ws)?.q?.at, 'the partner keeps its wait').toBe(T0 + 5_000);
    expect({ cd_until: row(q, A.h)?.cd_until, at: row(q, A.h)?.at }, 'no cooldown, the wait voided').toEqual({ cd_until: 0, at: closedAt });
    q.clock.t += 1_000;
    expect(att((await q.join(1, { requeue: tokA })).ws)?.q?.at, 'no wait back').toBe(q.clock.t);
  });

  it('(3) pinned: a dodge after both accepted, during the mint: nobody is matched, the partner keeps its wait, the dodger gets none back and no cooldown', async () => {
    const { q, A, B, tokA } = await offered();
    let closedAt = 0;
    q.rooms.setBeforeCreate(async () => { closedAt = q.clock.t; void q.mm.webSocketClose(A.ws as unknown as WebSocket); });
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(closedAt, 'the mint began').toBeGreaterThan(0);
    q.rooms.setBeforeCreate(null);
    await q.advance(0);
    expect(lastOf(A.ws, 'matched')).toBeUndefined();
    expect(lastOf(B.ws, 'matched'), 'nobody is told matched').toBeUndefined();
    expect(lastOf(B.ws, 'requeued')).toBeDefined();
    expect(att(B.ws)?.q?.at, 'the partner keeps its wait').toBe(T0 + 5_000);
    expect({ cd_until: row(q, A.h)?.cd_until, at: row(q, A.h)?.at }, 'no cooldown, the wait voided').toEqual({ cd_until: 0, at: closedAt });
    q.clock.t += 1_000;
    expect(att((await q.join(1, { requeue: tokA })).ws)?.q?.at, 'no wait back').toBe(q.clock.t);
  });
});

describe('GH-2723: the decline/lapse cooldown climbs the ladder 1, 2, 4, 8, then 15 minutes, forgiven an hour after the last one', () => {
  const MIN = 60_000;
  let partner = 100;
  /** Member 1 is offered (to a fresh partner if none is waiting) and answers `how`; returns the cooldown's end it was told. */
  async function penalise(q: Queue, how: 'decline' | 'lapse' = 'decline'): Promise<number> {
    const A = await q.join(1);
    if (lastOf(A.ws, 'found') === undefined) await q.join(partner++);
    expect(lastOf(A.ws, 'found'), 'member 1 is offered').toBeDefined();
    if (how === 'decline') await q.send(A.ws, { t: 'decline' }); else await q.advance(15_001);
    const c = lastOf(A.ws, 'closed');
    expect(c?.reason).toBe('cooldown');
    return c?.until as number;
  }
  const rung = (q: Queue): number | undefined => ((q.state.storage.dump().member ?? []) as { rung?: number }[])[0]?.rung;

  it('each penalty within the hour takes the next rung: 1, 2, 4, 8, 15 minutes, and stays at 15 (the cap)', async () => {
    const q = await makeQueue();
    const got: number[] = [];
    for (let i = 0; i < 7; i++) {
      const before = q.clock.t;
      const until = await penalise(q);
      got.push((until - before) / MIN);
      q.clock.t = until;                                            // back at the very end of the cooldown
    }
    expect(got).toEqual([1, 2, 4, 8, 15, 15, 15]);
  });

  it('forgiven an hour after the last penalty: at 60 min - 1 ms it still climbs, at 60 min it starts again at 1 minute', async () => {
    for (const [gap, want] of [[3_600_000 - 1, 4], [3_600_000, 1]] as const) {
      const q = await makeQueue();
      await penalise(q);                                            // rung 1
      q.clock.t += MIN;
      const t2 = q.clock.t;
      await penalise(q);                                            // rung 2, the last penalty at t2
      q.clock.t = t2 + gap;
      const before = q.clock.t;
      expect((await penalise(q) - before) / MIN, `${gap} ms after the last penalty`).toBe(want);
    }
  });

  it('a decline and a lapse climb the SAME ladder; a dodge between them neither climbs nor forgives', async () => {
    const q = await makeQueue();
    await missSpent(q, 1);
    q.clock.t = await penalise(q, 'lapse');
    expect(rung(q), 'a lapse takes rung 1').toBe(1);
    // A dodge: offered, then the socket closes before the deadline.
    const A = await q.join(1);
    if (lastOf(A.ws, 'found') === undefined) await q.join(partner++);
    await q.mm.webSocketClose(A.ws as unknown as WebSocket);
    expect(rung(q), 'a dodge leaves the rung').toBe(1);
    q.clock.t += 1_000;
    const before = q.clock.t;
    expect((await penalise(q, 'decline') - before) / MIN, 'the decline climbs from the lapse').toBe(2);
    expect(rung(q)).toBe(2);
  });

  it('a member row written before the ladder (no `rung` column) is migrated, and its next penalty is rung 1', async () => {
    const storage = new SqliteStorage();
    storage.sql.exec('CREATE TABLE member (h TEXT PRIMARY KEY, started INTEGER NOT NULL DEFAULT 0, cd_until INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL) WITHOUT ROWID');
    storage.sql.exec('INSERT INTO member (h, started, cd_until, at) VALUES (?, 2, 0, ?)', 'old', T0 - 7_200_000);
    const store = new QueueStore(storage);
    expect(store.setCooldown('old', T0)).toBe(T0 + MIN);
    expect(store.setCooldown('old', T0 + MIN)).toBe(T0 + MIN + 2 * MIN);
    expect(store.started('old'), 'the old row\'s count survives').toBe(2);
  });

  it('the ladder is one constant both ends read, pinned by its literal; the client never holds a search past its top rung', () => {
    expect(QUEUE_COOLDOWN_LADDER_MS).toEqual([60_000, 120_000, 240_000, 480_000, 900_000]);
    expect(QUEUE_LIMITS.cooldownLadderMs).toBe(QUEUE_COOLDOWN_LADDER_MS);
  });
});

describe('GH-2723 (R5 reads): the relative `ms`, a corrupt rung, the sweep, the migration and a repeat no-show', () => {
  const MIN = 60_000;
  const POLL = 45_000;
  /** As the polled-room describe's: both accept, one room is made. */
  async function playOne(q: Queue, who: number, partner: number) {
    const A = await q.join(who, { newcomer: true });
    const B = await q.join(partner, { newcomer: true });
    await q.send(A.ws, { t: 'accept' });
    await q.send(B.ws, { t: 'accept' });
    expect(lastOf(B.ws, 'matched'), 'the room was made').toBeDefined();
    return { body: q.rooms.requests.at(-1)?.body as NonNullable<(typeof q.rooms.requests)[number]>['body'], A, B };
  }
  const rowOf = (q: Queue, h: string): { rung: number; cd_until: number; at: number } | undefined =>
    ((q.state.storage.dump().member ?? []) as { h: string; rung: number; cd_until: number; at: number }[]).find((r) => r.h === h);

  it('closed{cooldown} carries `ms`, the cooldown left when it was sent, so a client clock that is off still holds the rung', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    await q.join(2);
    await q.send(A.ws, { t: 'decline' });
    expect(lastOf(A.ws, 'closed')).toEqual({ t: 'closed', reason: 'cooldown', until: q.clock.t + MIN, ms: MIN });
    q.clock.t += 10_000;
    expect(lastOf((await q.join(1)).ws, 'closed'), 'a refused join: the cooldown LEFT').toEqual({ t: 'closed', reason: 'cooldown', until: q.clock.t - 10_000 + MIN, ms: MIN - 10_000 });
  });

  it('a corrupt rung fails CLOSED: a non-integer or negative one starts again at rung 1, one above the top stays at the top', () => {
    for (const [stored, want] of [[2.5, MIN], [-1, MIN], [99, 15 * MIN]] as const) {
      const storage = new SqliteStorage();
      const store = new QueueStore(storage);
      store.dodge('m', T0 - MIN);                                     // make the table and the row (a first dodge: free)
      storage.sql.exec('UPDATE member SET rung = ?, cd_until = ? WHERE h = ?', stored, T0 - MIN, 'm');
      expect(store.setCooldown('m', T0) - T0, `stored rung ${stored}`).toBe(want);
    }
  });

  it('a sweep (the alarm) between two penalties inside the hour forgives nothing: the second climbs', async () => {
    const storage = new SqliteStorage();
    const store = new QueueStore(storage);
    expect(store.setCooldown('m', T0) - T0).toBe(MIN);
    store.sweep(T0 + 30 * MIN);
    expect(store.setCooldown('m', T0 + 30 * MIN) - (T0 + 30 * MIN)).toBe(2 * MIN);
  });

  it('the migration: a fresh table issues no ALTER; an old one is altered once; any ALTER failure is thrown, never swallowed', () => {
    const wrap = (inner: SqliteStorage, failAlter: boolean) => {
      const seen: string[] = [];
      const s = Object.create(inner) as SqliteStorage;
      Object.defineProperty(s, 'sql', { value: { exec: (query: string, ...b: unknown[]) => {
        seen.push(query);
        if (failAlter && /^ALTER/i.test(query)) throw new Error('SQLITE_IOERR: disk I/O error');
        return inner.sql.exec(query, ...b);
      } } });
      return { s, seen };
    };
    const fresh = wrap(new SqliteStorage(), false);
    new QueueStore(fresh.s).setCooldown('m', T0);
    expect(fresh.seen.filter((x) => /^ALTER/i.test(x)), 'no ALTER on a table that has the column').toEqual([]);
    const oldTable = (): SqliteStorage => {
      const inner = new SqliteStorage();
      inner.sql.exec('CREATE TABLE member (h TEXT PRIMARY KEY, started INTEGER NOT NULL DEFAULT 0, cd_until INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL) WITHOUT ROWID');
      return inner;
    };
    const old = wrap(oldTable(), false);
    const st = new QueueStore(old.s);
    st.setCooldown('m', T0);
    st.setCooldown('m', T0 + MIN);
    // GH-2763: a table from before the ladder lacks both columns, and is altered once for each, on its first statement only.
    expect(old.seen.filter((x) => /^ALTER/i.test(x)), 'altered once a column').toEqual([
      'ALTER TABLE member ADD COLUMN rung INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE member ADD COLUMN dodged_at INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE member ADD COLUMN missed_day INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE member ADD COLUMN started_day INTEGER NOT NULL DEFAULT 0',
    ]);
    // The table deployed with GH-2723 has `rung` and lacks `dodged_at`: one ALTER, and its rows read as never having dodged.
    const ladderTable = new SqliteStorage();
    ladderTable.sql.exec('CREATE TABLE member (h TEXT PRIMARY KEY, started INTEGER NOT NULL DEFAULT 0, cd_until INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, rung INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID');
    ladderTable.sql.exec('INSERT INTO member (h, at) VALUES (?, ?)', 'm', T0 - MIN);
    const ladder = wrap(ladderTable, false);
    expect(new QueueStore(ladder.s).dodge('m', T0), 'an old row has never dodged: its first dodge is free').toBe(0);
    expect(ladder.seen.filter((x) => /^ALTER/i.test(x))).toEqual(['ALTER TABLE member ADD COLUMN dodged_at INTEGER NOT NULL DEFAULT 0', 'ALTER TABLE member ADD COLUMN missed_day INTEGER NOT NULL DEFAULT 0', 'ALTER TABLE member ADD COLUMN started_day INTEGER NOT NULL DEFAULT 0']);
    const bad = wrap(oldTable(), true);
    expect(() => new QueueStore(bad.s).setCooldown('m', T0)).toThrow(/disk I\/O/);
  });

  it('two no-shows inside the hour climb: 1 minute, then 2', async () => {
    const q = await makeQueue();
    const one = await playOne(q, 1, 2);
    q.rooms.setPublic(one.body.code, { over: true, missing: [matchedOf(one.B.ws).seat] });
    await q.advance(POLL + 1);
    const h2 = one.B.h;
    const r1 = rowOf(q, h2);
    expect(r1 && { rung: r1.rung, len: r1.cd_until - r1.at }).toEqual({ rung: 1, len: MIN });
    q.clock.t = (r1?.cd_until ?? 0) + 1;
    const two = await playOne(q, 3, 2);
    q.rooms.setPublic(two.body.code, { over: true, missing: [matchedOf(two.B.ws).seat] });
    await q.advance(POLL + 1);
    const r2 = rowOf(q, h2);
    expect(r2 && { rung: r2.rung, len: r2.cd_until - r2.at }).toEqual({ rung: 2, len: 2 * MIN });
  });
});

describe('GH-2763: a second dodge at found within the hour takes the decline cooldown (the lead, 19 Dec); the first stays free', () => {
  const MIN = 60_000;
  const H1 = (q: Queue): Promise<string> => memberHash(q.secret, 'member-1');
  /** Member 1 joins; a fresh partner joins if none is waiting; member 1 holds `found`. Returns member 1's socket, or null when refused. */
  async function holdOffer(q: Queue, partner: number): Promise<{ ws: FakeSocket } | null> {
    const me = await q.join(1);
    if (lastOf(me.ws, 'closed') !== undefined) return null;
    if (lastOf(me.ws, 'found') === undefined) await q.join(partner);
    expect(lastOf(me.ws, 'found'), 'member 1 holds an open offer').toBeDefined();
    return me;
  }

  it('20 close-before-accept cycles: the 1st dodge is free, the 2nd takes 1 minute, and every join after it is refused; 2 member rows written, not 20', async () => {
    const q = await makeQueue();
    const before = q.state.storage.rowsWritten;
    const outcomes: string[] = [];
    let memberRows = 0;
    for (let i = 0; i < 20; i++) {
      const me = await holdOffer(q, 100 + i);
      if (me === null) { outcomes.push('refused'); q.clock.t += 1_000; continue; }
      const w = q.state.storage.rowsWritten;
      await q.mm.webSocketClose(me.ws as unknown as WebSocket);
      memberRows += q.state.storage.rowsWritten - w;
      outcomes.push('dodged');
      q.clock.t += 1_000;
    }
    expect(outcomes).toEqual(['dodged', 'dodged', ...Array<string>(18).fill('refused')]);
    const until = q.mm['store'].standing(await H1(q)).cooldownUntil;
    expect(until, 'the 2nd dodge, at T0 + 1 s, took the first rung').toBe(T0 + 1_000 + MIN);
    const refused = await q.join(1);
    expect(lastOf(refused.ws, 'closed')).toEqual({ t: 'closed', reason: 'cooldown', until: T0 + 1_000 + MIN, ms: T0 + 1_000 + MIN - q.clock.t });
    expect(memberRows, 'each dodge is ONE write of the member row (the cooldown rides in it)').toBe(2);
    expect(q.state.storage.dump().member, 'one row, for the dodger').toHaveLength(1);
    expect(q.state.storage.rowsWritten - before, 'the whole run: two dodge writes and one alarm (queue-budget.test.ts pins it too)').toBe(3);
  });

  it('a second dodge by `leave` is told the cooldown it took; its partner is released at once with its wait kept', async () => {
    const q = await makeQueue();
    const first = await q.join(1);
    const partner = await q.join(2);                                   // waits from T0, offered with member 1 at once
    expect(lastOf(first.ws, 'found')).toBeDefined();
    await q.send(first.ws, { t: 'leave' });
    expect(lastOf(first.ws, 'closed'), 'the first leave is free').toBeUndefined();
    q.clock.t += 5_000;
    const second = await q.join(1);                                    // pairs with the requeued partner again
    expect(lastOf(second.ws, 'found'), 'the same partner, offered again').toBeDefined();
    partner.ws.sent.length = 0;
    await q.send(second.ws, { t: 'leave' });
    expect(lastOf(second.ws, 'closed')).toEqual({ t: 'closed', reason: 'cooldown', until: T0 + 5_000 + MIN, ms: MIN });
    expect(lastOf(partner.ws, 'requeued'), 'the partner is released at once').toBeDefined();
    expect(att(partner.ws)?.q?.at, 'and keeps its wait').toBe(T0);
  });

  it('a second dodge by a second socket refuses the new join and closes the old entry, both with the cooldown', async () => {
    const q = await makeQueue();
    const first = await holdOffer(q, 2);
    if (first === null) throw new Error('refused');
    await q.mm.webSocketClose(first.ws as unknown as WebSocket);
    q.clock.t += 1_000;
    const held = await holdOffer(q, 3);
    if (held === null) throw new Error('refused');
    const tab2 = await q.join(1);
    const told = { t: 'closed', reason: 'cooldown', until: T0 + 1_000 + MIN, ms: MIN };
    expect(lastOf(tab2.ws, 'closed'), 'the new tab').toEqual(told);
    expect(lastOf(held.ws, 'closed'), 'the offered tab').toEqual(told);
  });

  it('an hour after the last dodge, a dodge is free again; 1 ms short of the hour, it is not', async () => {
    for (const [gap, cost] of [[60 * MIN, 0], [60 * MIN - 1, MIN]] as const) {
      const q = await makeQueue();
      const a = await holdOffer(q, 2);
      if (a === null) throw new Error('refused');
      await q.mm.webSocketClose(a.ws as unknown as WebSocket);
      q.clock.t += gap;
      const b = await holdOffer(q, 3);
      if (b === null) throw new Error(`refused at ${gap}`);
      await q.mm.webSocketClose(b.ws as unknown as WebSocket);
      const until = q.mm['store'].standing(await H1(q)).cooldownUntil;
      expect(until === 0 ? 0 : until - q.clock.t, `a dodge ${gap} ms after the last`).toBe(cost);
    }
  });

  it('the hour runs from the LAST dodge, free or not: every dodge, on a new row or an old one, is recorded', async () => {
    const q = await makeQueue();
    const dodgeNow = async (partner: number): Promise<number> => {
      const me = await holdOffer(q, partner);
      if (me === null) throw new Error(`refused at ${q.clock.t - T0}`);
      await q.mm.webSocketClose(me.ws as unknown as WebSocket);
      const until = q.mm['store'].standing(await H1(q)).cooldownUntil;
      return until > q.clock.t ? until - q.clock.t : 0;
    };
    const costs: number[] = [await dodgeNow(2)];                       // T0: a new row, free
    q.clock.t = T0 + 60 * MIN;                                         // an hour on: the row is there (no sweep), the dodge free
    costs.push(await dodgeNow(3));
    q.clock.t = T0 + 119 * MIN;                                        // 59 minutes after the LAST dodge (not the first): it costs
    costs.push(await dodgeNow(4));
    q.clock.t = T0 + 178 * MIN;                                        // 59 minutes after that PENALISED dodge: it costs again,
    costs.push(await dodgeNow(5));                                     // and climbs (the last penalty was inside the hour too)
    expect(costs).toEqual([0, 0, MIN, 2 * MIN]);
  });

  it('dodges inside the hour climb the decline ladder: 1 minute, then 2; and a decline after them climbs on', async () => {
    const q = await makeQueue();
    const costs: number[] = [];
    for (let i = 0; i < 3; i++) {
      const me = await holdOffer(q, 10 + i);
      if (me === null) throw new Error(`refused at ${i}`);
      await q.mm.webSocketClose(me.ws as unknown as WebSocket);
      const until = q.mm['store'].standing(await H1(q)).cooldownUntil;
      costs.push(until > q.clock.t ? until - q.clock.t : 0);
      q.clock.t = Math.max(q.clock.t, until) + 1_000;
    }
    expect(costs).toEqual([0, MIN, 2 * MIN]);
    const me = await holdOffer(q, 20);
    if (me === null) throw new Error('refused');
    await q.send(me.ws, { t: 'decline' });
    expect(lastOf(me.ws, 'closed')?.ms, 'the decline takes the next rung').toBe(4 * MIN);
  });

  it('the sweep never forgives a dodge still inside its hour: the dodge window is no longer than the row\'s keep', () => {
    // The row is swept an hour after `at` (COOLDOWN_KEEP_MS), and every dodge sets `at`: a dodge window longer than that would
    // be forgiven by the sweep, silently (the review of 83994e1a5, F1). Literals, not the constants: both are an hour.
    expect([DODGE_KEEP_MS, COOLDOWN_KEEP_MS]).toEqual([60 * MIN, 60 * MIN]);
    const store = new QueueStore(new SqliteStorage());
    expect(store.dodge('m', T0)).toBe(0);
    store.sweep(T0 + 60 * MIN - 1);
    expect(store.dodge('m', T0 + 60 * MIN - 1) - (T0 + 60 * MIN - 1), 'a sweep 1 ms inside the hour kept the row').toBe(MIN);
  });

  it('a corrupt dodged_at fails CLOSED: it reads as a dodge just now, so the dodge costs the first rung', () => {
    for (const stored of [2.5, -1, 'x']) {
      const storage = new SqliteStorage();
      const store = new QueueStore(storage);
      expect(store.dodge('m', T0 - 2 * 60 * MIN), 'a first dodge, long ago').toBe(0);
      storage.sql.exec('UPDATE member SET dodged_at = ? WHERE h = ?', stored, 'm');
      expect(store.dodge('m', T0) - T0, `stored dodged_at ${String(stored)}`).toBe(MIN);
    }
  });
});

describe('GH-2250: the first missed Accept of a day carries no wait (the lead, 27 Dec)', () => {
  const MIN = 60_000;
  const DAY = 86_400_000;
  const midnight = Math.ceil(T0 / DAY) * DAY;
  type Row = { h: string; started: number; cd_until: number; at: number; rung: number; missed_day: number };
  const rowOf = async (q: Queue, n: number): Promise<Row | undefined> => {
    const h = await memberHash(q.secret, `member-${n}`);
    return ((q.state.storage.dump().member ?? []) as Row[]).find((r) => r.h === h);
  };
  let partner = 500;
  /** Member 1 is offered and says nothing, while the partner accepts: what member 1 is told, and the two sockets. */
  async function miss(q: Queue, j: { old?: boolean } = {}) {
    const A = await q.join(1, j);
    const P = lastOf(A.ws, 'found') === undefined ? await q.join(partner++) : null;
    expect(lastOf(A.ws, 'found'), 'member 1 is offered').toBeDefined();
    if (P !== null) await q.send(P.ws, { t: 'accept' });
    await q.advance(15_001);
    if (P !== null) { expect(lastOf(P.ws, 'requeued'), 'the partner is back in the queue').toBeDefined(); await q.mm.webSocketClose(P.ws as unknown as WebSocket); }
    return { A, told: lastOf(A.ws, 'closed') };
  }

  it('the first is told `missed`, with no time to wait, and the member may search again at once, from the back', async () => {
    const q = await makeQueue();
    const { A, told } = await miss(q);
    expect(told).toEqual({ t: 'closed', reason: 'missed' });
    expect(A.ws.closed, 'out of the queue until Search is pressed').not.toBeNull();
    expect(await rowOf(q, 1)).toMatchObject({ cd_until: 0, rung: 0, at: q.clock.t });
    q.clock.t += 5_000;
    const again = await q.join(1, { requeue: tokenIn(A.ws) });
    expect(lastOf(again.ws, 'closed')).toBeUndefined();
    expect(att(again.ws)?.q?.at, 'the wait before the miss is not given back').toBe(q.clock.t);
  });

  it('a page opened before the reason existed is told a cooldown with no time, and may search again at once', async () => {
    const q = await makeQueue();
    const { A, told } = await miss(q, { old: true });
    expect(told).toEqual({ t: 'closed', reason: 'cooldown' });
    expect(A.ws.closed).not.toBeNull();
    const again = await q.join(1, { old: true });
    expect(lastOf(again.ws, 'closed')).toBeUndefined();
    expect(await rowOf(q, 1)).toMatchObject({ cd_until: 0, rung: 0 });
  });

  it('the second that day waits 1 minute and the third 2; the next day has a free one again', async () => {
    const q = await makeQueue();
    await miss(q);
    q.clock.t += 1_000;
    expect((await miss(q)).told).toMatchObject({ reason: 'cooldown', ms: MIN });
    q.clock.t += MIN;
    expect((await miss(q)).told).toMatchObject({ reason: 'cooldown', ms: 2 * MIN });
    q.clock.t = midnight + 1_000;
    expect((await miss(q)).told).toEqual({ t: 'closed', reason: 'missed' });
  });

  it('a Decline is never free, whether or not the day has had a miss, and spends no free miss', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    await q.join(2);
    await q.send(A.ws, { t: 'decline' });
    expect(lastOf(A.ws, 'closed')).toMatchObject({ reason: 'cooldown', ms: MIN });
    q.clock.t += MIN;
    expect((await miss(q)).told, 'the miss after it is still the first').toEqual({ t: 'closed', reason: 'missed' });
    q.clock.t += 1_000;
    const B = await q.join(1);
    if (lastOf(B.ws, 'found') === undefined) await q.join(3);
    await q.send(B.ws, { t: 'decline' });
    expect(lastOf(B.ws, 'closed'), 'the free miss did not climb the ladder, nor forgive it').toMatchObject({ reason: 'cooldown', ms: 2 * MIN });
  });

  it('every way out after the deadline is the same free miss, and a second tab is the member searching again', async () => {
    for (const door of ['leave', 'junk', 'tab'] as const) {
      const q = await makeQueue();
      const A = await q.join(1);
      const tok = tokenIn(A.ws);
      const P = await q.join(2);
      await q.send(P.ws, { t: 'accept' });
      q.clock.t = (lastOf(A.ws, 'found')?.deadline as number) + 1;   // before any settle
      if (door === 'leave') await q.send(A.ws, { t: 'leave' });
      else if (door === 'junk') await q.send(A.ws, { t: 'nonsense' });
      else {
        const A2 = await q.join(1, { requeue: tok });
        expect(lastOf(A2.ws, 'closed')).toBeUndefined();
        expect(att(A2.ws)?.q?.at, 'from the back').toBe(q.clock.t);
      }
      expect(lastOf(A.ws, 'closed'), door).toEqual({ t: 'closed', reason: 'missed' });
      expect((await rowOf(q, 1))?.cd_until, door).toBe(0);
      expect(att(P.ws)?.q?.at, `${door}: the other keeps its place`).toBe(T0);
    }
  });

  it('it is remembered for its day and no longer: the sweep keeps the row until midnight, then drops it, or the day from a row that stays', () => {
    const storage = new SqliteStorage();
    const store = new QueueStore(storage);
    const rows = (): Row[] => (storage.dump().member ?? []) as Row[];
    expect(store.miss('new', T0)).toBe(0);
    store.addStarted('played', T0, 5);
    expect(store.miss('played', T0)).toBe(0);
    store.sweep(midnight - 1);
    expect(rows().map((r) => r.missed_day), 'over an hour later, the same day').toEqual([Math.floor(T0 / DAY), Math.floor(T0 / DAY)]);
    expect(store.miss('new', midnight - 1), 'so the second still waits').toBe(midnight - 1 + MIN);
    store.sweep(midnight + 2 * 3_600_000);
    expect(rows().map((r) => ({ h: r.h, started: r.started, missed_day: r.missed_day }))).toEqual([{ h: 'played', started: 1, missed_day: 0 }]);
  });

  it('a corrupt day, or one that has not come yet, fails closed: no free miss', () => {
    for (const stored of [1.5, -1, 'x', Math.floor(T0 / DAY) + 1]) {
      const storage = new SqliteStorage();
      const store = new QueueStore(storage);
      store.addStarted('m', T0, 5);
      storage.sql.exec('UPDATE member SET missed_day = ? WHERE h = ?', stored, 'm');
      expect(store.miss('m', T0) - T0, `stored ${String(stored)}`).toBe(MIN);
    }
  });

  it('a free miss writes ONE member row, as a miss with a wait does', async () => {
    const q = await makeQueue();
    const A = await q.join(1);
    const P = await q.join(2);
    await q.send(P.ws, { t: 'accept' });
    q.clock.t = (lastOf(A.ws, 'found')?.deadline as number) + 1;
    const before = q.state.storage.rowsWritten - q.state.storage.alarmsSet;
    await q.mm.webSocketClose(A.ws as unknown as WebSocket);
    expect(q.state.storage.rowsWritten - q.state.storage.alarmsSet - before).toBe(1);
  });
});

describe('GH-2250: the hourly clean-up drops miss and cooldown times once they have run out', () => {
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const day0 = Math.floor(T0 / DAY);
  const midnight = (day0 + 1) * DAY;
  type Row = { h: string; started: number; cd_until: number; at: number; rung: number; dodged_at: number; missed_day: number; started_day: number };
  const open = () => {
    const storage = new SqliteStorage();
    const store = new QueueStore(storage);
    return { storage, store, row: (h = 'm'): Row | undefined => ((storage.dump().member ?? []) as unknown as Row[]).find((r) => r.h === h) };
  };
  /** A row that holds a count of `n` from a match on day `d`, and nothing else. */
  const only = (n: number, d: number) => ({ h: 'm', started: n, cd_until: 0, at: d * DAY, rung: 0, dodged_at: 0, missed_day: 0, started_day: d });

  it('a miss, the end of its day, a sweep: the whole row of a member who has played tells no time of the miss', () => {
    const { store, row } = open();
    store.addStarted('m', T0 - 3 * DAY, 5);
    store.miss('m', T0);
    store.sweep(midnight + HOUR);
    expect(Object.values(row() ?? {}), 'the time of the miss, or its day').not.toEqual(expect.arrayContaining([T0]));
    expect(Object.values(row() ?? {})).not.toContain(day0);
    expect(row()).toEqual(only(1, day0 - 3));
  });

  it('the time of the miss goes after an hour and the day stays until it is over, with or without a match played', () => {
    const { store, row } = open();
    store.addStarted('m', T0 - 3 * DAY, 5);
    store.miss('m', T0);
    store.miss('new', T0);
    store.sweep(T0 + HOUR - 1);
    expect([row()?.at, row('new')?.at], 'inside the hour').toEqual([T0, T0]);
    store.sweep(T0 + HOUR);
    expect(row()).toEqual({ ...only(1, day0 - 3), missed_day: day0 });
    expect(row('new')).toEqual({ ...only(0, 0), h: 'new', missed_day: day0 });
    expect(store.miss('new', T0 + 2 * HOUR), 'the second that day still waits').toBe(T0 + 2 * HOUR + MIN);
  });

  it.each(['cooldown', 'dodge'] as const)('a %s is whole for its hour, and then gone', (what) => {
    const { store, row } = open();
    store.addStarted('m', T0 - 3 * DAY, 5);
    const penalty = (now: number): number => (what === 'cooldown' ? store.setCooldown('m', now) : store.dodge('m', now));
    penalty(T0 - MIN);
    penalty(T0);
    const held = row();
    store.sweep(T0 + HOUR - 1);
    expect(row(), 'a millisecond before its hour is up').toEqual(held);
    expect(held?.at).toBe(T0);
    store.sweep(T0 + HOUR);
    expect(row()).toEqual(only(1, day0 - 3));
  });

  it('the ladder climbs for the full hour from the last penalty, whatever was swept in between', () => {
    const { store } = open();
    store.addStarted('m', T0, 5);
    store.setCooldown('m', T0);
    store.setCooldown('m', T0 + 10 * MIN);
    store.sweep(T0 + HOUR);   // an hour from the first penalty, 50 minutes from the last
    store.sweep(T0 + 70 * MIN - 1);
    const last = T0 + 70 * MIN - 1;
    expect(store.setCooldown('m', last) - last, 'the third rung').toBe(4 * MIN);
    store.sweep(last + HOUR);
    expect(store.setCooldown('m', last + HOUR) - last - HOUR, 'forgiven').toBe(MIN);
  });

  it('a later match keeps no older cooldown, nor a later miss', () => {
    for (const later of ['started', 'miss'] as const) {
      const { store, row } = open();
      store.addStarted('m', T0 - DAY, 5);
      store.setCooldown('m', T0);
      store.dodge('m', T0 + 1);
      const t = T0 + 50 * MIN;
      if (later === 'started') store.addStarted('m', t, 5); else store.miss('m', t);
      store.sweep(T0 + HOUR + 1);
      expect(row(), later).toMatchObject({ cd_until: 0, rung: 0, dodged_at: 0, at: t });
    }
  });

  it('the count ages by the day of its last match, 180 days, and by nothing after it', () => {
    const { store, row } = open();
    store.addStarted('m', T0, 5);
    store.addStarted('m', T0 + DAY, 5);
    for (const d of [40, 100, 170, 180]) store.miss('m', T0 + d * DAY);
    store.sweep(T0 + 180 * DAY + 2 * HOUR);
    expect(row(), 'the 180th day after the first match, 179 after the last').toMatchObject({ started: 2, started_day: day0 + 1 });
    const end = (day0 + 181) * DAY;
    store.miss('m', end);
    store.sweep(end + 1);
    expect(row(), 'the count goes; the miss of that day is still held').toEqual({ ...only(0, 0), at: end, missed_day: day0 + 181 });
    store.sweep(end + DAY + 1);
    expect(row()).toBeUndefined();
  });

  it('a count with nothing beside it goes on its day, in one write', () => {
    const { storage, store, row } = open();
    store.addStarted('m', T0, 5);
    store.sweep(T0 + HOUR);
    const before = storage.rowsWritten;
    store.sweep((day0 + 180) * DAY - 1);
    expect([row(), storage.rowsWritten - before], 'the day before: kept, and not written again').toEqual([only(1, day0), 0]);
    store.sweep((day0 + 180) * DAY);
    expect([row(), storage.rowsWritten - before]).toEqual([undefined, 1]);
  });

  it('a waiting token does not outlive the time that voids it', () => {
    expect(QUEUE_LIMITS.tokenMs).toBeLessThan(COOLDOWN_KEEP_MS);
  });

  // The table as the release before this one made it, and the statements that release writes and sweeps with, as they stand there.
  const LAST = {
    table: 'CREATE TABLE IF NOT EXISTS member (h TEXT PRIMARY KEY, started INTEGER NOT NULL DEFAULT 0, cd_until INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, rung INTEGER NOT NULL DEFAULT 0, dodged_at INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID',
    started: 'INSERT INTO member (h, started, at) VALUES (?, 1, ?) ON CONFLICT (h) DO UPDATE SET started = MIN(started + 1, ?), at = ?',
    cooldown: 'INSERT INTO member (h, cd_until, at, rung) VALUES (?, ?, ?, ?) ON CONFLICT (h) DO UPDATE SET cd_until = ?, at = ?, rung = ?',
    sweep: 'DELETE FROM member WHERE (started = 0 AND cd_until <= ? AND at <= ?) OR at <= ?',
  };
  const firstDay = Date.UTC(2026, 11, 16) / DAY;

  it('rows of the release before are cleaned too: the count stays, and no time of a cooldown does', () => {
    const storage = new SqliteStorage();
    storage.sql.exec(LAST.table);
    storage.sql.exec(LAST.started, 'm', T0 - DAY, 5, T0 - DAY);
    storage.sql.exec(LAST.cooldown, 'm', T0 + MIN, T0, 1, T0 + MIN, T0, 1);
    storage.sql.exec(LAST.cooldown, 'new', T0 + MIN, T0, 1, T0 + MIN, T0, 1);
    const store = new QueueStore(storage);
    expect(store.standing('m')).toEqual({ started: 1, cooldownUntil: T0 + MIN, at: T0 });
    store.sweep(T0 + HOUR);
    expect(storage.dump().member).toEqual([only(1, firstDay)]);
  });

  it('a rollback still works, and what it wrote is cleaned when this build is back', () => {
    const { storage, store, row } = open();
    store.addStarted('m', T0, 5);
    store.miss('m', T0 + MIN);
    store.sweep(T0 + HOUR + MIN);
    const back = (now: number) => storage.sql.exec(LAST.sweep, now, now - HOUR, now - 180 * DAY);
    back(T0 + 2 * HOUR);
    expect(row()?.started, 'the count is there for the older build').toBe(1);
    storage.sql.exec(LAST.started, 'm', T0 + 2 * HOUR, 5, T0 + 2 * HOUR);
    storage.sql.exec(LAST.started, 'other', T0 + 2 * HOUR, 5, T0 + 2 * HOUR);
    storage.sql.exec(LAST.cooldown, 'other', T0 + 3 * HOUR + MIN, T0 + 3 * HOUR, 1, T0 + 3 * HOUR + MIN, T0 + 3 * HOUR, 1);
    new QueueStore(storage).sweep(midnight + 4 * HOUR);
    expect(row()).toEqual(only(2, day0));
    expect(row('other')).toEqual({ ...only(1, firstDay), h: 'other' });
  });
});
