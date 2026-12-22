/**
 * GH-687 slice 1, the ROOM side (casual queue design §3.1, §3.4, §5.2, §5.3, §9 slice 1): `POST https://room/create-public`, the
 * refusals a public room makes at the room, the face-off and the no-show, and the `public` block of `GET /state` the queue object reads (the room never calls the object).
 * Oracles take literals (the contract's numbers and paths are written out here, never imported): a changed contract fails
 * these first. Each check names its one-line mutation in a comment; the falsification log is in the commit message.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Seat, ServerMsg } from '@lions/net';
import type { D1Like, Env } from '../d1';
import { openTestD1 } from '../test-d1';
import { ACCOUNTS_MIGRATIONS, seedWalletMember } from '../account/test-kit';
import { FakeState, deliverAlarm, openSocket, type FakeSocket } from './fake-do';
import { MatchRoom } from './match-room';
import { signTicket } from './ticket';

const NOW = 1_790_000_000_000;
const SECRET = 'room-test-secret';
const CODE = 'PQRSTU';
const INST = '0123456789abcdef0123456789abcdef';
const BUILD = 'b1';
const OFFER = 'offer-1';
const P0 = 'player-aaaa';
const P1 = 'player-bbbb';
const baseEnv = { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET } as unknown as Env;
const info = (id: string) => ({ memberId: id, publicId: `PUB${id}`, name: `Name${id}`, showRecord: true, record: { won: 0, lost: 0, drawn: 0 } });

const body = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  code: CODE, matchId: CODE, inst: INST, offerId: OFFER, map: 'tel_marum', matchup: 'mirror', build: BUILD,
  seats: [{ player: P0, member: info('A') }, { player: P1, member: info('B') }], ...over,
});
const post = (path: string, b: unknown): Request => new Request(`https://room${path}`, { method: 'POST', body: JSON.stringify(b) });
const ticket = (seat: Seat, extra: { player?: string; role?: 'advisor'; scope?: 'advise' | 'assist'; inst?: string } = {}): Promise<string> =>
  signTicket(SECRET, { matchId: CODE, inst: extra.inst ?? INST, seat, player: extra.player ?? (seat === 0 ? P0 : P1), exp: NOW + 3600_000, ...(extra.role ? { role: extra.role, scope: extra.scope } : {}) });
const msgs = (ws: FakeSocket): ServerMsg[] => ws.messages() as ServerMsg[];
const ofType = <T extends ServerMsg['t']>(ws: FakeSocket, t: T): Extract<ServerMsg, { t: T }>[] => msgs(ws).filter((m): m is Extract<ServerMsg, { t: T }> => m.t === t);
const say = (room: MatchRoom, ws: FakeSocket, msg: unknown): Promise<void> => room.webSocketMessage(ws.asSocket(), JSON.stringify(msg));
async function hello(room: MatchRoom, seat: Seat, t?: string): Promise<FakeSocket> {
  const ws = openSocket(room);
  await say(room, ws, { t: 'hello', ticket: t ?? (await ticket(seat)), build: BUILD });
  return ws;
}
const at = (ms: number): void => { vi.setSystemTime(NOW + ms); };

interface Opts { env?: Partial<Env>; state?: FakeState; body?: Record<string, unknown> }
async function publicRoom(o: Opts = {}) {
  const state = o.state ?? new FakeState();
  const room = new MatchRoom(state, { ...baseEnv, ...o.env } as Env);
  const res = await room.fetch(post('/create-public', body(o.body)));
  return { state, room, res };
}
/** A public room with both seats said hello at `NOW`, the face-off running. */
async function faceoff(o: Opts = {}) {
  const r = await publicRoom(o);
  expect(r.res.status).toBe(201);
  const ws0 = await hello(r.room, 0);
  const ws1 = await hello(r.room, 1);
  return { ...r, ws0, ws1 };
}
/** A public room whose match has started (the face-off over, the alarm delivered). */
async function started(o: Opts = {}) {
  const r = await faceoff(o);
  at(10_000);
  await deliverAlarm(r.room, r.state.storage);
  return r;
}

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('POST /create-public', () => {
  it('makes a public versus room with both seats pre-assigned, standard kit, realtime, and answers 201', async () => {
    const { state, res } = await publicRoom();
    expect(res.status).toBe(201);
    const meta = await state.storage.get<Record<string, unknown>>('meta');
    expect(meta).toMatchObject({ map: 'tel_marum', build: BUILD, mode: 'versus', kit: 'matched', pace: { kind: 'realtime' }, kinds: ['human', 'human'], public: true, offerId: OFFER, players: [P0, P1], inst: INST, seat1Reserved: false });
    expect((meta?.members as { memberId: string }[]).map((m) => m.memberId)).toEqual(['A', 'B']);
    expect(await state.storage.get('state')).toMatchObject({ code: CODE, status: 'lobby', factions: ['kdf', 'kdf'] });
    expect(state.storage.alarmAt).toBe(NOW + 30_000);   // the no-show deadline, not the six-hour TTL
  });

  it('a matchup other than the mirror seats seat 0 as the named faction, on a map that allows it only', async () => {
    const ok = await publicRoom({ body: { matchup: 'sarim', map: 'wadi_tarfan' } });
    expect(ok.res.status).toBe(201);
    expect(await ok.state.storage.get('state')).toMatchObject({ factions: ['sarim', 'kdf'] });
    // matchupAllowed: KDF v Sarim only on the matchup maps. Mutation: `matchupAllowed` replaced by `() => true`: this goes red.
    expect((await publicRoom({ body: { matchup: 'sarim', map: 'beit_sahwan_outskirts' } })).res.status).toBe(400);
  });

  const BAD: [string, Record<string, unknown>][] = [
    ['no code', { code: undefined }],
    ['a code that is not a code', { code: 'abc' }],
    ['no matchId', { matchId: undefined }],
    ['no inst', { inst: undefined }],
    ['a malformed inst', { inst: 'xyz' }],
    ['no offerId', { offerId: undefined }],
    ['an empty offerId', { offerId: '' }],
    ['no build', { build: '' }],
    ['a map outside the casual pool', { map: 'qarn_hadid' }],
    ['a casual map the room does not offer for versus', { map: 'not_a_map' }],
    ['an unknown matchup', { matchup: 'fire' }],
    ['no matchup', { matchup: undefined }],
    ['one seat', { seats: [{ player: P0, member: info('A') }] }],
    ['three seats', { seats: [{ player: P0, member: info('A') }, { player: P1, member: info('B') }, { player: 'c', member: info('C') }] }],
    ['seats that are not a list', { seats: 'AB' }],
    ['an empty player', { seats: [{ player: '', member: info('A') }, { player: P1, member: info('B') }] }],
    ['no member', { seats: [{ player: P0 }, { player: P1, member: info('B') }] }],
    ['a member that is not a member', { seats: [{ player: P0, member: { memberId: 'A' } }, { player: P1, member: info('B') }] }],
    ['one player in both seats', { seats: [{ player: P0, member: info('A') }, { player: P0, member: info('B') }] }],
    ['one member in both seats', { seats: [{ player: P0, member: info('A') }, { player: P1, member: info('A') }] }],
  ];
  it.each(BAD)('refuses %s with 400 and makes nothing', async (_name, over) => {
    const { state, res } = await publicRoom({ body: over });
    expect(res.status).toBe(400);
    expect(state.storage.kv.size).toBe(0);
    expect(state.storage.alarmAt).toBeNull();
    expect(state.storage.hasTable).toBe(false);
  });
  it('refuses a body that is not JSON with 400', async () => {
    const room = new MatchRoom(new FakeState(), baseEnv);
    expect((await room.fetch(new Request('https://room/create-public', { method: 'POST', body: '{nope' }))).status).toBe(400);
  });

  it('a taken code answers 409 naming the room\'s offer, and a retry with the same offer makes no second room and resets nothing', async () => {
    const { state, room } = await faceoff();
    const before = JSON.stringify([...state.storage.kv.entries()]);
    // The retry: same code, same offer, and even other seats' data (a client-visible difference must change nothing).
    const retry = await room.fetch(post('/create-public', body({ seats: [{ player: 'zzz', member: info('Z') }, { player: 'yyy', member: info('Y') }] })));
    expect(retry.status).toBe(409);
    expect(await retry.json()).toEqual({ offerId: OFFER });
    expect(JSON.stringify([...state.storage.kv.entries()])).toBe(before);
    // ...and the room still seats the original players: the retry reset nothing.
    const other = await room.fetch(post('/create-public', body({ offerId: 'offer-2' })));
    expect(other.status).toBe(409);
    expect(await other.json()).toEqual({ offerId: OFFER });   // another offer sees the EXISTING room's offer, never its own
  });
  // Mutation (create-public): delete `if (this.st) return Response.json(..., { status: 409 })`: the retry answers 201 and rebuilds
  // the room (new tokens, new createdMs), so the stored entries differ and the status check goes red.

  it('a friend room holding the code answers 409 with no offer', async () => {
    const state = new FakeState();
    const room = new MatchRoom(state, baseEnv);
    expect((await room.fetch(post('/create', { code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'p', mode: 'versus' }))).status).toBe(200);
    const res = await room.fetch(post('/create-public', body()));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({});
  });

  it('A3: the members reach the record: a started, agreed public room writes both members', async () => {
    const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS, foreignKeys: true });
    await seedWalletMember(db, 'A', NOW);
    await seedWalletMember(db, 'B', NOW);
    const r = await started({ env: { ACCOUNTS: db as D1Like } });
    await vi.advanceTimersByTimeAsync(22 * 50);
    await say(r.room, r.ws0, { t: 'hash', tick: 19, h: 1 });
    await say(r.room, r.ws1, { t: 'hash', tick: 19, h: 1 });
    await say(r.room, r.ws0, { t: 'over', tick: 19, result: { winner: 0, by: 'annihilation' } });
    await say(r.room, r.ws1, { t: 'over', tick: 19, result: { winner: 0, by: 'annihilation' } });
    await vi.advanceTimersByTimeAsync(130_000);
    const seats = db.raw.prepare('SELECT member_id AS m, seat FROM match_seat ORDER BY seat').all() as { m: string; seat: number }[];
    expect(seats).toEqual([{ m: 'A', seat: 0 }, { m: 'B', seat: 1 }]);
  });
});

describe('a public room refuses, at the room (design §5.2)', () => {
  it('REFUSAL 1, /join: there is no free seat to take', async () => {
    const { state, room } = await publicRoom();
    const metaBefore = JSON.stringify(await state.storage.get('meta'));
    const res = await room.fetch(post('/join', { player: 'intruder', callsign: 'X' }));
    expect(res.status).toBe(403);
    expect(await res.text()).toBe('public room');
    expect(JSON.stringify(await state.storage.get('meta'))).toBe(metaBefore);
  });
  // Mutation: delete the `if (this.meta?.public === true) return new Response('public room', { status: 403 })` line in /join: it answers 200 with seat 1.

  it('REFUSAL 2, an advisor\'s hello, in both scopes: told bad_ticket and closed, never badged', async () => {
    const { room } = await faceoff();
    for (const scope of ['advise', 'assist'] as const) {
      const ws = await hello(room, 0, await ticket(0, { role: 'advisor', scope }));
      expect(msgs(ws)).toEqual([{ t: 'error', code: 'bad_ticket' }]);
      expect(ws.closed).toEqual({ code: 4001, reason: 'bad ticket' });
    }
    // The seats were never told an advisor is present.
    const seat = await hello(room, 0);
    expect(ofType(seat, 'advisors')).toEqual([]);
  });
  // Mutation: change `ticket.role !== 'seat' ||` in the public refusal at hello to `false ||`: the advisor is admitted, gets a lobby and the badge goes out.

  it('REFUSAL 2b, a hello whose ticket names a player other than the one the queue seated is refused (the ticket\'s player IS the seat identity)', async () => {
    const { room } = await publicRoom();
    const ws = await hello(room, 1, await ticket(1, { player: P0 }));   // seat 1 with seat 0's player
    expect(msgs(ws)).toEqual([{ t: 'error', code: 'bad_ticket' }]);
    expect(ws.closed).toEqual({ code: 4001, reason: 'bad ticket' });
    const stranger = await hello(room, 0, await ticket(0, { player: 'stranger' }));
    expect(ofType(stranger, 'lobby')).toEqual([]);
  });

  it('REFUSAL 3, a kit claim: kit brigade, any kit, tiers, picks and specials, on the body or a seat', async () => {
    for (const claim of [{ kit: 'brigade' }, { kit: 'matched' }, { tiers: { inf_squad: 2 } }, { picks: ['x'] }, { specials: ['x'] }]) {
      expect((await publicRoom({ body: claim })).res.status, JSON.stringify(claim)).toBe(400);
      const seats = [{ player: P0, member: info('A'), ...claim }, { player: P1, member: info('B') }];
      expect((await publicRoom({ body: { seats } })).res.status, `seat ${JSON.stringify(claim)}`).toBe(400);
    }
    // A clean body is still made (the refusal is the claim, not the shape).
    expect((await publicRoom()).res.status).toBe(201);
  });
  // Mutation: delete the `if (kitClaimRefusal(holder) !== null || ...) return bad('kit not offered')` line: every claim is made.

  it('REFUSAL 4, a bot seat: kind bot or a declared model, on the body or a seat, is refused; both seats are human', async () => {
    const model = { model: 'x' };
    for (const claim of [{ kind: 'bot' }, { botModel: model }]) {
      expect((await publicRoom({ body: claim })).res.status, JSON.stringify(claim)).toBe(400);
      const seats = [{ player: P0, member: info('A') }, { player: P1, member: info('B'), ...claim }];
      expect((await publicRoom({ body: { seats } })).res.status, `seat ${JSON.stringify(claim)}`).toBe(400);
    }
    const ok = await publicRoom({ body: { seats: [{ player: P0, member: info('A'), kind: 'human' }, { player: P1, member: info('B'), kind: 'human' }] } });
    expect(ok.res.status).toBe(201);
    expect((await ok.state.storage.get<{ kinds: string[] }>('meta'))?.kinds).toEqual(['human', 'human']);
  });
  // Mutation: delete the `if ((h.kind !== undefined && h.kind !== 'human') || h.botModel !== undefined) return bad('bot seat not offered')` line.

  it('REFUSAL 5, free-text chat is dropped and quick chat still passes, to both seats', async () => {
    const { room, ws0, ws1 } = await faceoff();
    await say(room, ws0, { t: 'chat', text: 'hello stranger' });
    expect(ofType(ws0, 'chat')).toEqual([]);
    expect(ofType(ws1, 'chat')).toEqual([]);
    await say(room, ws0, { t: 'quick', id: 'gl' });
    expect(ofType(ws0, 'quick')).toEqual([{ t: 'quick', seat: 0, id: 'gl' }]);
    expect(ofType(ws1, 'quick')).toEqual([{ t: 'quick', seat: 0, id: 'gl' }]);
  });
  // Mutation: delete `|| msg.t === 'chat'` from the public gate in webSocketMessage: the chat is relayed to both seats.

  it('the lobby has no Ready step: both seats\' ready changes nothing before the face-off ends', async () => {
    const { state, room, ws0, ws1 } = await faceoff();
    await say(room, ws0, { t: 'ready' });
    await say(room, ws1, { t: 'ready' });
    expect(ofType(ws0, 'start')).toEqual([]);
    expect((await state.storage.get<{ status: string }>('state'))?.status).toBe('lobby');
  });
  // Mutation: delete `msg.t === 'ready' ||` from the public gate: both ready starts the match at once.
});

describe('the face-off and the no-show (design §5.3)', () => {
  it('both seats said hello: the match starts 10 s later and not before, with the alarm aimed at it', async () => {
    const { state, room, ws0, ws1 } = await faceoff();
    expect(state.storage.alarmAt).toBe(NOW + 10_000);
    at(9_999);
    await deliverAlarm(room, state.storage);
    expect(ofType(ws0, 'start')).toEqual([]);
    expect(state.storage.alarmAt).toBe(NOW + 10_000);   // re-aimed, not lost
    at(10_000);
    await deliverAlarm(room, state.storage);
    for (const ws of [ws0, ws1]) {
      const [start] = ofType(ws, 'start');
      expect(start?.config.mode).toBe('versus');
      expect(start?.config.seats.map((s) => s.kind)).toEqual(['human', 'human']);
      expect(start?.config.seats.map((s) => s.kit)).toEqual(['matched', 'matched']);
      expect(start?.config.pace).toEqual({ kind: 'realtime' });
    }
    // The clock runs: frames follow.
    await vi.advanceTimersByTimeAsync(200);
    expect(ofType(ws0, 'frame').length).toBeGreaterThan(0);
  });
  // Mutation: start without waiting (`nowMs < faceoffAtMs + PUBLIC_FACEOFF_MS` -> `false`): the 9_999 alarm starts it.

  it('the face-off counts from the SECOND hello, and a reconnect does not restart it', async () => {
    const { room, state } = await publicRoom();
    await hello(room, 0);
    expect(state.storage.alarmAt).toBe(NOW + 30_000);
    at(20_000);
    await hello(room, 1);
    expect(state.storage.alarmAt).toBe(NOW + 30_000);   // 20 s + 10 s
    at(25_000);
    await hello(room, 0);   // seat 0 reconnects
    expect((await state.storage.get<{ faceoffAtMs: number }>('meta'))?.faceoffAtMs).toBe(NOW + 20_000);
  });

  it('a pair that arrives late but whole is no no-show: the face-off runs past 30 s', async () => {
    const { room, state } = await publicRoom();
    const ws0 = await hello(room, 0);
    at(29_000);
    const ws1 = await hello(room, 1);
    at(31_000);
    await deliverAlarm(room, state.storage);
    expect(ws0.closed).toBeNull();
    expect((await state.storage.get<{ status: string }>('state'))?.status).toBe('lobby');
    at(39_000);
    await deliverAlarm(room, state.storage);
    expect(ofType(ws1, 'start')).toHaveLength(1);
  });

  it('NO-SHOW: a seat with no hello 30 s after the room was made ends the room expired', async () => {
    const { room, state } = await publicRoom();
    const ws0 = await hello(room, 0);
    at(29_999);
    await deliverAlarm(room, state.storage);
    expect((await state.storage.get<{ status: string }>('state'))?.status).toBe('lobby');
    at(30_000);
    await deliverAlarm(room, state.storage);
    expect(await state.storage.get('state')).toMatchObject({ status: 'ended', endedReason: 'expired' });
    expect(ofType(ws0, 'ended')).toEqual([{ t: 'ended', reason: 'expired' }]);
  });
  // Mutation: delete the no-show call in `publicDue`: the room is still a lobby at 30 s and the status check goes red.
});

describe('GET /state of a public room (what the queue object reads; the room tells nobody)', () => {
  const stateOf = async (room: MatchRoom): Promise<unknown> => (await room.fetch(new Request('https://room/state'))).json();

  it('before anyone says hello: not started, not over, both seats missing, nobody left', async () => {
    const { room } = await publicRoom();
    expect(await stateOf(room)).toEqual({ status: 'lobby', seats: 0, public: { offerId: OFFER, started: false, over: false, missing: [0, 1], left: [] } });
  });

  it('started flips only at the face-off start, not at the second hello and not at 9.999 s', async () => {
    const { room, state } = await faceoff();
    expect(await stateOf(room)).toEqual({ status: 'lobby', seats: 2, public: { offerId: OFFER, started: false, over: false, missing: [], left: [] } });
    at(9_999);
    expect(await stateOf(room)).toMatchObject({ public: { started: false } });
    at(10_000);
    await deliverAlarm(room, state.storage);
    expect(await stateOf(room)).toEqual({ status: 'running', seats: 2, public: { offerId: OFFER, started: true, over: false, missing: [], left: [] } });
  });
  // Mutation: `started: st.startedMs !== null` -> `started: meta.faceoffAtMs !== undefined`: the first expectation reads started true.

  it('a poll after the deadline applies it: a no-show reads over, with the seats that never came', async () => {
    const { room } = await publicRoom();
    await hello(room, 1);
    at(30_000);
    expect(await stateOf(room)).toEqual({ status: 'ended', seats: 1, public: { offerId: OFFER, started: false, over: true, missing: [0], left: [] } });
  });
  // Mutation: `missing: missingSeats(st)` -> `missing: []`: red.

  it('a bye in the face-off reads over, not started, nobody missing, and names the seat that left', async () => {
    const { room, ws1 } = await faceoff();
    await say(room, ws1, { t: 'bye' });
    expect(await stateOf(room)).toEqual({ status: 'ended', seats: 2, public: { offerId: OFFER, started: false, over: true, missing: [], left: [1] } });
  });
  // Mutation: `left: meta.left ?? []` -> `left: []`: red. Mutation: `over: st.status === 'ended'` -> `over: false`: red.

  it('a bye from the only seat that arrived names it as left and nobody as missing (one seat cannot hand the other a no-show)', async () => {
    const { room, res } = await publicRoom();
    expect(res.status).toBe(201);
    at(1_000);
    const ws0 = await hello(room, 0);
    at(2_000);
    await say(room, ws0, { t: 'bye' });
    expect(await stateOf(room)).toEqual({ status: 'ended', seats: 1, public: { offerId: OFFER, started: false, over: true, missing: [], left: [0] } });
  });
  // Mutation: `missing: left.length > 0 ? [] : missingSeats(st)` -> `missing: missingSeats(st)`: red (missing [1]).

  it('an ended room is wiped PURGE_AFTER_MS later and then answers 404 (the object reads a 404 as over)', async () => {
    const { room, state } = await publicRoom();
    at(30_000);
    await deliverAlarm(room, state.storage);
    at(30_000 + 120_000);
    await deliverAlarm(room, state.storage);
    expect(state.storage.kv.size).toBe(0);
    expect((await room.fetch(new Request('https://room/state'))).status).toBe(404);
  });

  it('a friend room\'s /state is byte-identical: no public key', async () => {
    const room = new MatchRoom(new FakeState(), baseEnv);
    await room.fetch(post('/create', { code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: P0, mode: 'versus' }));
    const res = await room.fetch(new Request('https://room/state'));
    expect(await res.text()).toBe('{"status":"lobby","seats":0}');
  });
  // Mutation: drop the `meta?.public !== true` early return in /state: the friend room's answer gains `public` (or throws).

  it('the room never reads env.QUEUE and never calls out: a bound QUEUE that throws on touch changes nothing', async () => {
    const trap = new Proxy({}, { get: () => { throw new Error('the room touched QUEUE'); } });
    const r = await started({ env: { QUEUE: trap } as Partial<Env> });
    await vi.advanceTimersByTimeAsync(500);
    expect(ofType(r.ws0, 'frame').length).toBeGreaterThan(0);
  });
});
