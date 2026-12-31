/**
 * The real `MatchRoom` over a fake Durable Object runtime (`fake-do.ts`, R19):
 * it replaces the plan's `wrangler dev` smoke. Sockets enter through
 * `acceptSocket`, the half of `/ws` that runs under node -- a
 * `WebSocketPair` and a 101 `Response` exist only in workerd.
 */
import { setImmediate as realImmediate } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLAG_SETUP_MAPS, FORFEIT_MS, OVER_CLOSE_MS, WIN_MODE_FAIR_MAPS, parseServerMsg, sha256Hex, validateConfig, type AdvisorMsg, type AdvisorScope, type ServerMsg, type Seat } from '@lions/net';
import type { D1Like, Env } from '../d1';
import { openTestD1 } from '../test-d1';
import { ACCOUNTS_MIGRATIONS, recordingD1, seedWalletMember } from '../account/test-kit';
import { memberRecord } from '../account/seat-member';
import { FakeState, deliverAlarm, deliverClose, deliverError, openSocket, type FakeSocket } from './fake-do';
import { ADVISOR_MIN_GAP_MS, CHAT_FLAG_STORAGE_KEY, CHAT_FLAG_TTL_MS, HELLO_TIMEOUT_MS, MAX_ROOM_SOCKETS, MAX_WATCHERS, MatchRoom, PURGE_AFTER_MS, RESTART_CLOSE_CODE, SOCKET_BUDGET, TICK_MS, WATCHDOG_MS } from './match-room';
import type { RoomState } from './room-core';
import { signTicket } from './ticket';
import { gzip, maxSizeBomb, snapshotBytes } from './snapshot-fixture';
import type { PendingBook, ReservationBook } from './snapshot-intake';

const NOW = 1_790_000_000_000;
/** The tests run on fake timers, which never fire the inflate's zero-delay timer turn: a real event-loop turn stands in. */
const YIELD = { inflateYield: (): Promise<void> => realImmediate() };
/** Where a lobby made at NOW keeps its alarm while nothing else wants one (#559 H-1): its own end, 30 minutes on
 *  (`LOBBY_MAX_MS`, GH-2958 part 2), no longer the six-hour TTL. */
const LOBBY_END_AT = NOW + 30 * 60_000 + 1;
/** ...and a match started at NOW: its hard end, 53 minutes on for a 25-minute map (`matchWallMs`). */
const MATCH_END_AT = NOW + 53 * 60_000 + 1;
const SECRET = 'room-test-secret';
const CODE = 'ABCDEF';
const BUILD = 'b1';
const env = { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET } as unknown as Env;

/** The ticket's `player` is the anonymous player id; the callsign is the room's (N1a task 8). */
const ticket = (seat: Seat, matchId = CODE, player = seat === 0 ? 'p-host' : 'p-guest'): Promise<string> =>
  signTicket(SECRET, { matchId, seat, player, exp: NOW + 3600 * 1000 });
const msgs = (ws: FakeSocket): ServerMsg[] => ws.messages() as ServerMsg[];
const last = (ws: FakeSocket): ServerMsg | undefined => msgs(ws).at(-1);
const ofType = <T extends ServerMsg['t']>(ws: FakeSocket, t: T): Extract<ServerMsg, { t: T }>[] =>
  msgs(ws).filter((m): m is Extract<ServerMsg, { t: T }> => m.t === t);

interface CreateOpts { map?: string; winMode?: unknown; flagSetup?: unknown; fieldWorks?: unknown; missileStock?: unknown; mode?: string; join?: boolean; code?: string; db?: D1Like; matchup?: string; snapshotEveryTicks?: number; kind?: string; pace?: unknown; joinKind?: string; kit?: unknown; tiers?: unknown; joinTiers?: unknown; specials?: unknown; joinSpecials?: unknown; accounts?: D1Like; member?: unknown; joinMember?: unknown; joinPlayer?: string; joinCallsign?: string; joinBotModel?: unknown; envExtra?: Partial<Env>; pacedWaitMs?: number }
/** Creates the room and, unless `join: false`, has the guest reserve seat 1 as the Worker does. */
async function created(state = new FakeState(), opts: CreateOpts = {}): Promise<{ state: FakeState; room: MatchRoom }> {
  const room = new MatchRoom(state, { ...env, ...(opts.db ? { DB: opts.db } : {}), ...(opts.accounts ? { ACCOUNTS: opts.accounts } : {}), ...(opts.envExtra ?? {}) } as Env, { ...YIELD, ...(opts.snapshotEveryTicks === undefined ? {} : { snapshotEveryTicks: opts.snapshotEveryTicks }), ...(opts.pacedWaitMs === undefined ? {} : { pacedWaitMs: opts.pacedWaitMs }) });
  const res = await room.fetch(new Request('https://room/create', {
    method: 'POST',
    body: JSON.stringify({ code: opts.code ?? CODE, matchId: opts.code ?? CODE, map: opts.map ?? 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Host', ...(opts.winMode !== undefined ? { winMode: opts.winMode } : {}), ...(opts.flagSetup !== undefined ? { flagSetup: opts.flagSetup } : {}), ...(opts.fieldWorks !== undefined ? { fieldWorks: opts.fieldWorks } : {}), ...(opts.missileStock !== undefined ? { missileStock: opts.missileStock } : {}), ...(opts.mode ? { mode: opts.mode } : {}), ...(opts.matchup ? { matchup: opts.matchup } : {}), ...(opts.kind ? { kind: opts.kind } : {}), ...(opts.pace ? { pace: opts.pace } : {}), ...(opts.kit !== undefined ? { kit: opts.kit } : {}), ...(opts.tiers !== undefined ? { tiers: opts.tiers } : {}), ...(opts.specials !== undefined ? { specials: opts.specials } : {}), ...(opts.member !== undefined ? { member: opts.member } : {}) }),
  }));
  expect(res.status).toBe(200);
  if (opts.join !== false) {
    const join = await room.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: opts.joinPlayer ?? 'p-guest', callsign: opts.joinCallsign ?? 'Guest', ...(opts.joinMember !== undefined ? { member: opts.joinMember } : {}), ...(opts.joinKind ? { kind: opts.joinKind } : {}), ...(opts.joinBotModel !== undefined ? { botModel: opts.joinBotModel } : {}), ...(opts.joinTiers !== undefined ? { tiers: opts.joinTiers } : {}), ...(opts.joinSpecials !== undefined ? { specials: opts.joinSpecials } : {}) }) }));
    expect(join.status).toBe(200);
  }
  return { state, room };
}
async function say(room: MatchRoom, ws: FakeSocket, msg: unknown): Promise<void> {
  await room.webSocketMessage(ws.asSocket(), typeof msg === 'string' ? msg : JSON.stringify(msg));
}
async function hello(room: MatchRoom, seat: Seat, t?: string, build = BUILD): Promise<FakeSocket> {
  const ws = openSocket(room);
  await say(room, ws, { t: 'hello', ticket: t ?? (await ticket(seat)), build });
  return ws;
}
async function running(opts: CreateOpts = {}): Promise<{ state: FakeState; room: MatchRoom; ws0: FakeSocket; ws1: FakeSocket }> {
  const { state, room } = await created(new FakeState(), opts);
  const ws0 = await hello(room, 0);
  const ws1 = await hello(room, 1);
  await say(room, ws0, { t: 'ready' });
  await say(room, ws1, { t: 'ready' });
  return { state, room, ws0, ws1 };
}
/** `n` room ticks, every seat acking each tenth as a client does (a seat 40 ticks behind stalls the room). */
async function play(room: MatchRoom, socks: FakeSocket[], n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    await vi.advanceTimersByTimeAsync(TICK_MS);
    for (const ws of socks) {
      const tick = ofType(ws, 'frame').at(-1)?.tick;
      if (tick !== undefined && tick % 10 === 9) await say(room, ws, { t: 'ack', tick });
    }
  }
}
/** Both players come back to a restarted room (GH-2958), each saying the first frame it lacks. */
async function comeBack(room: MatchRoom, from?: number): Promise<[FakeSocket, FakeSocket]> {
  const back: FakeSocket[] = [];
  for (const seat of [0, 1] as const) {
    const ws = openSocket(room);
    await say(room, ws, { t: 'hello', ticket: await ticket(seat), build: BUILD, ...(from === undefined ? {} : { from }) });
    back.push(ws);
  }
  return [back[0], back[1]];
}
/** One persisted batch row, parsed. */
const row = (state: FakeState, firstTick: number): { tick: number; cmds: unknown[] }[] =>
  JSON.parse(state.storage.batches.get(firstTick) ?? 'null') as { tick: number; cmds: unknown[] }[];
/** Lets the room's unawaited desync write (a few microtasks) settle. */
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const persisted = async (state: FakeState): Promise<RoomState> => {
  const st = await state.storage.get<RoomState>('state');
  if (!st) throw new Error('no persisted state');
  return st;
};

/** The isolate dies: its timers go, storage and the hibernated sockets
 *  survive. `vi.clearAllTimers()` also rewinds the fake clock to its start,
 *  which would hide a revived room's stale times, so the time is kept. */
function evict(): void {
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now);
}
// Captured at import, before any test fakes the timers: a wait that must run on REAL time (`settlesWithin`).
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
/** Waits in real time, never on the fake clock, for `p` to settle; false if it has not within `ms`. */
async function settlesWithin(p: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => { timer = realSetTimeout(() => resolve(false), ms); });
  try {
    return await Promise.race([p.then(() => true, () => true), late]);
  } finally {
    realClearTimeout(timer);
  }
}

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe('MatchRoom', () => {
  it('a hello with a valid ticket joins the lobby, and each socket is told its own seat', async () => {
    const { room } = await created();
    const ws0 = await hello(room, 0);
    expect(last(ws0)).toEqual({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'Host', connected: true, ready: false, kind: 'human' }], you: 0, map: 'tel_marum', factions: ['kdf', 'kdf'] });
    const ws1 = await hello(room, 1);
    const seats = [{ seat: 0, callsign: 'Host', connected: true, ready: false, kind: 'human' }, { seat: 1, callsign: 'Guest', connected: true, ready: false, kind: 'human' }];
    expect(last(ws0)).toEqual({ t: 'lobby', config: null, seats, you: 0, map: 'tel_marum', factions: ['kdf', 'kdf'] });
    expect(last(ws1)).toEqual({ t: 'lobby', config: null, seats, you: 1, map: 'tel_marum', factions: ['kdf', 'kdf'] });
  });

  it('answers a seated socket\'s malformed message with one bad_message and carries on', async () => {
    const { room } = await created();
    const ws = await hello(room, 0);
    await say(room, ws, '{not json');
    expect(last(ws)).toEqual({ t: 'error', code: 'bad_message' });
    expect(ws.closed).toBeNull();
    await say(room, ws, { t: 'ready' });
    expect(last(ws)?.t).toBe('lobby');
  });

  describe('#559 M-1: socket limits', () => {
    it('a socket with no seat whose first message is garbage is told once and closed', async () => {
      const { room } = await created();
      const ws = openSocket(room);
      await say(room, ws, '{not json');
      expect(msgs(ws)).toEqual([{ t: 'error', code: 'bad_message' }]);
      expect(ws.closed).toEqual({ code: 1008, reason: 'bad message' });
    });

    it('a socket with no hello after 10 s is closed by the next thing that wakes the room; a quicker one is seated', async () => {
      const { room } = await created();
      const lurker = openSocket(room);
      vi.setSystemTime(Date.now() + HELLO_TIMEOUT_MS - 1);
      const quick = openSocket(room);
      expect(lurker.closed).toBeNull();
      vi.setSystemTime(Date.now() + 1);
      await say(room, quick, { t: 'hello', ticket: await ticket(0), build: BUILD });
      expect(lurker.closed).toEqual({ code: 1008, reason: 'no hello' });
      expect(quick.closed).toBeNull();
      expect(last(quick)?.t).toBe('lobby');
    });

    it('a running clock sweeps them too', async () => {
      const { room } = await running();
      const lurker = openSocket(room);
      await vi.advanceTimersByTimeAsync(HELLO_TIMEOUT_MS + 2000);
      expect(lurker.closed?.code).toBe(1008);
    });

    it('a room serves at most 8 live sockets; the ninth is closed at once, and a closed one frees its place', async () => {
      const { state, room } = await created();
      const socks = Array.from({ length: MAX_ROOM_SOCKETS }, () => openSocket(room));
      expect(socks.every((w) => w.closed === null)).toBe(true);
      const ninth = openSocket(room);
      expect(ninth.closed).toEqual({ code: 1008, reason: 'too many sockets' });
      await deliverClose(room, socks[0]);
      expect(openSocket(room).closed).toBeNull();
      expect(state.getWebSockets().length).toBeLessThanOrEqual(MAX_ROOM_SOCKETS + 1);
    });

    it('a seat flooding the room is closed with 1008 once its budget runs out', async () => {
      const { room, ws0 } = await running();   // its hello and ready spent two
      for (let i = 0; i < SOCKET_BUDGET.burst - 2; i++) await say(room, ws0, { t: 'chat', text: 'x' });
      expect(ws0.closed).toBeNull();
      await say(room, ws0, { t: 'chat', text: 'x' });
      expect(ws0.closed).toEqual({ code: 1008, reason: 'rate' });
    });

    // 4,000 ticks minted on the fake clock, then a 600-message replay (3.75x
    // the socket burst, which is the claim). Measured single-file, Apple M3
    // Pro, 2026-10-15: 0.11-0.12 s in three runs at a load average of 12-20 on
    // 12 cores, 0.57-0.98 s in three at 31-78 (two other test loops running).
    // The 5 s crossing was reported from agents' full parallel `pnpm test` runs
    // on a loaded machine, not reproduced single-file (0.98 s at most). The
    // margin is for contention only.
    it('a rejoining seat replaying its log may ack and hash every minted tick at once: advancing acks and hashes are free', async () => {
      const { room, ws0, ws1 } = await running();
      for (let tick = 9; tick < 4000; tick += 10) {
        await vi.advanceTimersByTimeAsync(10 * TICK_MS);
        await say(room, ws0, { t: 'ack', tick });
        await say(room, ws1, { t: 'ack', tick });
      }
      const again = await hello(room, 1);
      for (let tick = 9; tick < 4000; tick += 10) {
        await say(room, again, { t: 'ack', tick });
        if (tick % 20 === 19) await say(room, again, { t: 'hash', tick, h: 7 });
      }
      expect(again.closed).toBeNull();
      // ...but the same ack over and over is not progress, and is charged.
      for (let i = 0; i <= SOCKET_BUDGET.burst; i++) await say(room, again, { t: 'ack', tick: 9 });
      expect(again.closed?.code).toBe(1008);
      expect(ws1.closed?.code).toBe(4000);   // the replaced socket
    }, 30_000);
  });

  it('closes a socket whose first message is not a hello', async () => {
    const { room } = await created();
    const ws = openSocket(room);
    await say(room, ws, { t: 'ready' });
    expect(msgs(ws)).toEqual([{ t: 'error', code: 'bad_ticket' }]);
    expect(ws.closed?.code).toBe(4001);
  });

  it('refuses a ticket signed for another match, and seats nobody', async () => {
    const { state, room } = await created();
    const ws = await hello(room, 0, await ticket(0, 'ZZZZZZ'));
    expect(msgs(ws)).toEqual([{ t: 'error', code: 'bad_ticket' }]);
    expect(ws.closed?.code).toBe(4001);
    expect((await persisted(state)).seats).toEqual([null, null]);
  });

  it('refuses a client built from something else, and tells a verified seat which build the room runs (GH-954)', async () => {
    const { room } = await created();
    const ws = await hello(room, 0, undefined, 'b2');
    expect(msgs(ws)).toEqual([{ t: 'error', code: 'build_mismatch', build: BUILD }]);
    expect(ws.closed?.code).toBe(4002);
  });

  it('does not tell the room\'s build to a hello whose ticket does not verify', async () => {
    const { room } = await created();
    const ws = await hello(room, 0, 'not.a.ticket', 'b2');
    expect(msgs(ws)).toEqual([{ t: 'error', code: 'bad_ticket' }]);
  });

  describe('/join with a build (GH-954)', () => {
    const joinWith = (room: MatchRoom, body: Record<string, unknown>): Promise<Response> =>
      room.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: 'p-guest', callsign: 'Guest', ...body }) }));
    it('refuses a mismatching build with 412 naming the room\'s, BEFORE reserving the seat', async () => {
      const { room } = await created(new FakeState(), { join: false });
      const bad = await joinWith(room, { build: 'other' });
      expect(bad.status).toBe(412);
      expect(await bad.json()).toEqual({ error: 'build_mismatch', build: BUILD });
      // The seat is still free: the retry on the right build (or a browser that names none) gets it.
      expect((await joinWith(room, { build: BUILD })).status).toBe(200);
    });
    it('a browser that names no build joins as before, and so does an empty one', async () => {
      const a = await created(new FakeState(), { join: false });
      expect((await joinWith(a.room, {})).status).toBe(200);
      const b = await created(new FakeState(), { join: false });
      expect((await joinWith(b.room, { build: '' })).status).toBe(200);
    });
    it('a full room says 409 and does not disclose its build', async () => {
      const { room } = await created();
      const r = await joinWith(room, { build: 'other' });
      expect(r.status).toBe(409);
      expect(await r.text()).toBe('full');
    });
  });

  it('starts when both seats are ready: one start, to both, with the map and build /create fixed', async () => {
    const { ws0, ws1 } = await running();
    for (const ws of [ws0, ws1]) {
      const starts = ofType(ws, 'start');
      expect(starts).toHaveLength(1);
      expect(starts[0].config).toMatchObject({ matchId: CODE, code: CODE, map: 'tel_marum', build: BUILD, mode: 'sandbox' });
      expect(starts[0].config.seats.map((s) => s.callsign)).toEqual(['Host', 'Guest']);
    }
  });

  it('a versus room puts seat 1 on side 1, both on kdf, with the callsigns sent at create and join', async () => {
    const { ws0, ws1 } = await running({ mode: 'versus' });
    for (const ws of [ws0, ws1]) {
      const [start] = ofType(ws, 'start');
      expect(start.config.mode).toBe('versus');
      expect(start.config.seats.map((s) => s.side)).toEqual([0, 1]);
      expect(start.config.seats.map((s) => s.faction)).toEqual(['kdf', 'kdf']);
      expect(start.config.seats.map((s) => s.callsign)).toEqual(['Host', 'Guest']);
    }
  });

  it('the host picks its faction: sarim puts seat 0 on Sarim and seat 1 on the KDF, in the lobby and in the config (2026-10-14); the KDF seat is side 0 (LD1, N3)', async () => {
    for (const [matchup, factions, sides] of [['sarim', ['sarim', 'kdf'], [1, 0]], ['kdf', ['kdf', 'sarim'], [0, 1]], ['mirror', ['kdf', 'kdf'], [0, 1]], ['nonsense', ['kdf', 'kdf'], [0, 1]]] as const) {
      const { room } = await created(new FakeState(), { mode: 'versus', matchup });
      const ws0 = await hello(room, 0);
      const ws1 = await hello(room, 1);
      expect(ofType(ws1, 'lobby').at(-1)?.factions).toEqual(factions);
      await say(room, ws0, { t: 'ready' });
      await say(room, ws1, { t: 'ready' });
      for (const ws of [ws0, ws1]) {
        const [start] = ofType(ws, 'start');
        expect(start.config.seats.map((s) => s.faction)).toEqual(factions);
        expect(start.config.seats.map((s) => s.side)).toEqual(sides);
      }
    }
  });

  it('the room refuses a non-mirror matchup on any map but Tel Marum and Wadi Tarfan, and makes no room (the lead, 2026-10-14)', async () => {
    for (const [map, matchup, status] of [
      ['beit_sahwan_outskirts', 'sarim', 400], ['qarn_hadid', 'kdf', 400], ['milh_flats', 'sarim', 400], ['milh_flats', 'kdf', 400],
      ['beit_sahwan_outskirts', 'mirror', 200], ['milh_flats', 'mirror', 200], ['tel_marum', 'sarim', 200], ['wadi_tarfan', 'sarim', 200], ['wadi_tarfan', 'kdf', 200],
    ] as const) {
      const state = new FakeState();
      const room = new MatchRoom(state, env, YIELD);
      const res = await room.fetch(new Request('https://room/create', {
        method: 'POST',
        body: JSON.stringify({ code: CODE, matchId: CODE, map, build: BUILD, player: 'p-host', callsign: 'Host', mode: 'versus', matchup }),
      }));
      expect(res.status).toBe(status);
      expect((await state.storage.get('state')) === undefined).toBe(status === 400);
    }
  });

  it('the room refuses a versus create on any map not measured fair, and makes no room (#561, the lead, 2026-10-14)', async () => {
    for (const [map, mode, status] of [
      ['qarn_hadid', 'versus', 400], ['wadi_halam_basin', 'versus', 400], ['tel_marum_3', 'versus', 400],
      ['beit_sahwan_outskirts', 'versus', 200], ['tel_marum', 'versus', 200], ['wadi_tarfan', 'versus', 200], ['milh_flats', 'versus', 200],
      // A sandbox room is two humans on one side: not limited.
      ['qarn_hadid', 'sandbox', 200],
    ] as const) {
      const state = new FakeState();
      const room = new MatchRoom(state, env, YIELD);
      const res = await room.fetch(new Request('https://room/create', {
        method: 'POST',
        body: JSON.stringify({ code: CODE, matchId: CODE, map, build: BUILD, player: 'p-host', callsign: 'Host', mode }),
      }));
      expect(res.status, `${map} ${mode}`).toBe(status);
      expect((await state.storage.get('state')) === undefined, `${map} ${mode}`).toBe(status === 400);
      if (status === 400) expect(await res.text()).toBe('map not offered for versus');
    }
  });

  it('a sandbox room is the KDF mirror whatever the create asked for', async () => {
    const { ws0 } = await running({ matchup: 'sarim' });
    expect(ofType(ws0, 'lobby').at(-1)?.factions).toEqual(['kdf', 'kdf']);
    expect(ofType(ws0, 'start')[0].config.seats.map((s) => s.faction)).toEqual(['kdf', 'kdf']);
  });

  it('a room persisted before the matchup existed revives as the mirror', async () => {
    const { state, room } = await created(new FakeState(), { mode: 'versus', matchup: 'sarim' });
    await hello(room, 0);
    const stored = (await state.storage.get<Record<string, unknown>>('state')) ?? {};
    delete stored.factions;
    await state.storage.put('state', stored);
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    const ws = await hello(revived, 1);
    expect(ofType(ws, 'lobby').at(-1)?.factions).toEqual(['kdf', 'kdf']);
  });

  it('start carries per-match seat tokens: 16 hex, one per seat, never either player id (N1b task 12)', async () => {
    for (const mode of ['versus', 'sandbox']) {
      const { ws0, ws1 } = await running({ mode });
      for (const ws of [ws0, ws1]) {
        const raw = JSON.stringify(ofType(ws, 'start')[0]);
        expect(raw.includes('p-host')).toBe(false);
        expect(raw.includes('p-guest')).toBe(false);
        const [a, b] = ofType(ws, 'start')[0].config.seats.map((s) => s.player);
        expect(a).toMatch(/^[0-9a-f]{16}$/);
        expect(b).toMatch(/^[0-9a-f]{16}$/);
        expect(a).not.toBe(b);
      }
      // Both seats of one match see the same two tokens.
      expect(ofType(ws1, 'start')[0].config.seats.map((s) => s.player)).toEqual(ofType(ws0, 'start')[0].config.seats.map((s) => s.player));
    }
  });

  it('two rooms mint different tokens, and the real ids stay inside the room', async () => {
    const a = await running({ mode: 'versus' });
    const b = await running({ mode: 'versus' });
    const tokens = (r: { ws0: FakeSocket }): string[] => ofType(r.ws0, 'start')[0].config.seats.map((s) => s.player);
    expect(tokens(a).some((t) => tokens(b).includes(t))).toBe(false);
    // The tickets' ids are still what the room seats on.
    const st = await persisted(a.state);
    expect(st.seats.map((s) => s?.player)).toEqual(['p-host', 'p-guest']);
  });

  it('a reconnecting seat gets the SAME tokens in its log, and a late hello never sees an id', async () => {
    const { state, ws0 } = await running({ mode: 'versus' });
    const tokens = ofType(ws0, 'start')[0].config.seats.map((s) => s.player);
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    const back = await hello(revived, 1);
    const [log] = ofType(back, 'log');
    expect(log.config.seats.map((s) => s.player)).toEqual(tokens);
    expect(JSON.stringify(log).includes('p-guest')).toBe(false);
    expect(JSON.stringify(log).includes('p-host')).toBe(false);
  });

  it('a room persisted before tokens existed mints them lazily at start, stable in the log', async () => {
    const { state, room } = await created(new FakeState(), { mode: 'versus' });
    await hello(room, 0);
    await hello(room, 1);
    const meta = state.storage.kv.get('meta') as Record<string, unknown>;
    expect(meta.tokens).toHaveLength(2);
    delete meta.tokens;
    state.storage.kv.set('meta', meta);
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    const ws0 = await hello(revived, 0);
    const ws1 = await hello(revived, 1);
    await say(revived, ws0, { t: 'ready' });
    await say(revived, ws1, { t: 'ready' });
    const tokens = ofType(ws0, 'start')[0].config.seats.map((s) => s.player);
    expect(tokens.every((t) => /^[0-9a-f]{16}$/.test(t))).toBe(true);
    expect(JSON.stringify(ofType(ws0, 'start')[0]).includes('p-host')).toBe(false);
    evict();
    const again = new MatchRoom(state, env, YIELD);
    const back = await hello(again, 0);
    expect(ofType(back, 'log')[0].config.seats.map((s) => s.player)).toEqual(tokens);
  });

  it('two versus rooms created in a row mint different seeds, and both seeds are valid config seeds', async () => {
    const a = await running({ mode: 'versus' });
    const b = await running({ mode: 'versus' });
    const seedA = ofType(a.ws0, 'start')[0].config.seed;
    const seedB = ofType(b.ws0, 'start')[0].config.seed;
    expect(Number.isInteger(seedA) && Number.isInteger(seedB)).toBe(true);
    expect(seedA).not.toBe(seedB);
    // Both seats of one match carry the one seed.
    expect(ofType(a.ws1, 'start')[0].config.seed).toBe(seedA);
  });

  // N4b task 11: the local relay passes a third argument; workerd never does,
  // so a room built with two must keep the 50 ms clock and the crypto seed.
  it('a room built without options ticks every TICK_MS and seeds a versus room from crypto.getRandomValues', async () => {
    const intervals = vi.spyOn(globalThis, 'setInterval');
    const real = crypto.getRandomValues.bind(crypto);
    const rnd = vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(a: T): T => {
      if (a instanceof Uint32Array) { a.fill(0x9e3779b9); return a; }
      return real(a as unknown as Uint8Array<ArrayBuffer>) as unknown as T;
    });
    try {
      const { ws0 } = await running({ mode: 'versus' });
      expect(ofType(ws0, 'start')[0].config.seed).toBe(0x9e3779b9 | 0);
      expect(rnd.mock.calls.some(([a]) => a instanceof Uint32Array)).toBe(true);
      const delays = intervals.mock.calls.map((c) => c[1]);
      expect(delays.length).toBeGreaterThan(0);
      expect(delays.every((d) => d === TICK_MS)).toBe(true);
    } finally {
      intervals.mockRestore();
      rnd.mockRestore();
    }
  });
  it('options (the local relay\'s, never workerd\'s): tickMs sets the clock and seed() replaces the crypto seed, given the code', async () => {
    const intervals = vi.spyOn(globalThis, 'setInterval');
    const rnd = vi.spyOn(crypto, 'getRandomValues');
    const codes: string[] = [];
    try {
      const state = new FakeState();
      const room = new MatchRoom(state, env, { ...YIELD, tickMs: 7, seed: (code) => { codes.push(code); return 7; } });
      const res = await room.fetch(new Request('https://room/create', {
        method: 'POST', body: JSON.stringify({ code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Host', mode: 'versus' }),
      }));
      expect(res.status).toBe(200);
      expect((await room.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: 'p-guest' }) }))).status).toBe(200);
      const ws0 = await hello(room, 0);
      const ws1 = await hello(room, 1);
      await say(room, ws0, { t: 'ready' });
      await say(room, ws1, { t: 'ready' });
      expect(ofType(ws0, 'start')[0].config.seed).toBe(7);
      expect(codes).toEqual([CODE]);
      expect(rnd.mock.calls.some(([a]) => a instanceof Uint32Array)).toBe(false);
      expect(intervals.mock.calls.map((c) => c[1])).toContain(7);
      expect(intervals.mock.calls.map((c) => c[1])).not.toContain(TICK_MS);
    } finally {
      intervals.mockRestore();
      rnd.mockRestore();
    }
  });

  it('a sandbox room keeps N0: both seats on side 0, seed 20260727', async () => {
    const { ws0 } = await running();
    const [start] = ofType(ws0, 'start');
    expect(start.config.mode).toBe('sandbox');
    expect(start.config.seats.map((s) => s.side)).toEqual([0, 0]);
    expect(start.config.seed).toBe(20260727);
    const explicit = await running({ mode: 'sandbox' });
    expect(ofType(explicit.ws0, 'start')[0].config.seed).toBe(20260727);
  });

  it('an unknown mode is a sandbox, and /create refuses an empty player', async () => {
    const { ws0 } = await running({ mode: 'conquest' });
    expect(ofType(ws0, 'start')[0].config.mode).toBe('sandbox');
    const room = new MatchRoom(new FakeState(), env, YIELD);
    for (const player of [undefined, '', 7]) {
      const res = await room.fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ code: CODE, matchId: CODE, build: BUILD, ...(player === undefined ? {} : { player }) }) }));
      expect(res.status).toBe(400);
    }
    expect((await room.fetch(new Request('https://room/state'))).status).toBe(404);
  });

  it('a rejoin shows the callsign the room holds, whatever player id the new ticket carries', async () => {
    const { room } = await created(new FakeState(), { mode: 'versus' });
    await hello(room, 1);
    const again = await hello(room, 1, await ticket(1, CODE, 'p-guest-other-tab'));
    expect(ofType(again, 'lobby').at(-1)?.seats).toEqual([{ seat: 1, callsign: 'Guest', connected: true, ready: false, kind: 'human' }]);
  });

  it('a callsign handed to the room directly is cleaned too: the lobby and the config never carry a control or bidi character', async () => {
    const room = new MatchRoom(new FakeState(), env, YIELD);
    await room.fetch(new Request('https://room/create', {
      method: 'POST',
      body: JSON.stringify({ code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Ho\u202Est\u0000', mode: 'versus' }),
    }));
    await room.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: 'p-guest', callsign: ' Gu\u200Best\n' + 'z'.repeat(40) }) }));
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    expect(ofType(ws0, 'lobby').at(-1)?.seats.map((s) => s.callsign)).toEqual(['Host', 'Guest '+'z'.repeat(18)]);
    await say(room, ws0, { t: 'ready' });
    await say(room, ws1, { t: 'ready' });
    const start = ofType(ws0, 'start')[0];
    expect(start.config.seats.map((s) => s.callsign)).toEqual(['Host', 'Guest '+'z'.repeat(18)]);
  });

  it('two concurrent /join calls: exactly one gets seat 1, the other 409 (the check-and-set is synchronous)', async () => {
    const { room } = await created(new FakeState(), { join: false });
    // A body that yields before it is read, so an await between the check and the write cannot go unnoticed.
    const join = (callsign: string) => {
      const req = new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: `p-${callsign}`, callsign }) });
      const json = req.json.bind(req);
      req.json = async () => { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); return json(); };
      return room.fetch(req);
    };
    const settled = Promise.all([join('A'), join('B')]);
    await vi.advanceTimersByTimeAsync(5);
    const statuses = (await settled).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);
  });

  it('two concurrent /create calls: exactly one makes the room, the other 409 (N1a final review)', async () => {
    const room = new MatchRoom(new FakeState(), env, YIELD);
    // As the /join case: a body that yields before it is read, so a check made before the read cannot pass.
    const create = (callsign: string) => {
      const req = new Request('https://room/create', {
        method: 'POST',
        body: JSON.stringify({ code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: `p-${callsign}`, callsign }),
      });
      const json = req.json.bind(req);
      req.json = async () => { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); return json(); };
      return room.fetch(req);
    };
    const settled = Promise.all([create('A'), create('B')]);
    await vi.advanceTimersByTimeAsync(5);
    const statuses = (await settled).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);
  });

  it('a versus room keeps its seed across an eviction: the revived room starts the same match', async () => {
    const { state, room } = await created(new FakeState(), { mode: 'versus' });
    const meta = state.storage.kv.get('meta') as { seed: number; mode: string };
    expect(meta.mode).toBe('versus');
    await hello(room, 0);
    await hello(room, 1);
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    const ws0 = await hello(revived, 0);
    const ws1 = await hello(revived, 1);
    await say(revived, ws0, { t: 'ready' });
    await say(revived, ws1, { t: 'ready' });
    const [start] = ofType(ws0, 'start');
    expect(start.config.seed).toBe(meta.seed);
    expect(start.config.seats.map((s) => s.side)).toEqual([0, 1]);
  });

  it('the largest random draw mints seed -1, and that config still passes validateConfig', async () => {
    const spy = vi.spyOn(crypto, 'getRandomValues').mockImplementation(((a: Uint32Array) => { a[0] = 0xFFFFFFFF; return a; }) as never);
    try {
      const { ws0 } = await running({ mode: 'versus' });
      const [start] = ofType(ws0, 'start');
      expect(start.config.seed).toBe(-1);
      expect(validateConfig(start.config)).not.toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('a lobby persisted by N0 (no mode, seed or callsigns in its meta) revives as a sandbox, keeping the callsigns its seats held', async () => {
    const { state, room } = await created();
    await hello(room, 0);
    await hello(room, 1);
    state.storage.kv.set('meta', { map: 'tel_marum', build: BUILD, seat1Reserved: true });
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    const ws0 = await hello(revived, 0);
    const ws1 = await hello(revived, 1);
    expect(ofType(ws0, 'lobby').at(-1)?.seats.map((s) => s.callsign)).toEqual(['Host', 'Guest']);
    await say(revived, ws0, { t: 'ready' });
    await say(revived, ws1, { t: 'ready' });
    const [start] = ofType(ws0, 'start');
    expect(start.config).toMatchObject({ mode: 'sandbox', seed: 20260727 });
    expect(start.config.seats.map((s) => [s.side, s.callsign])).toEqual([[0, 'Host'], [0, 'Guest']]);
  });

  it('the clock sends a frame per 50 ms to both seats; a command frame closes its batch at once (R36), an empty batch closes at 100 ticks', async () => {
    const { state, room, ws0, ws1 } = await running();
    const halt = [{ seat: 0, seq: 0, cmd: { kind: 'halt', ids: [3] } }];
    await say(room, ws0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [3] } });
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    for (const ws of [ws0, ws1]) {
      expect(ofType(ws, 'frame').map((f) => f.tick)).toEqual([0, 1, 2]);
      expect(ofType(ws, 'frame')[0].cmds).toEqual(halt);
    }
    // Tick 0 carried an order: its batch closed at it, and 1..2 are memory only.
    expect([...state.storage.batches.keys()]).toEqual([0]);
    expect(row(state, 0)).toEqual([{ tick: 0, cmds: halt }]);
    await play(room, [ws0, ws1], 97);   // ticks 3..99
    expect([...state.storage.batches.keys()]).toEqual([0]);
    await play(room, [ws0, ws1], 1);   // tick 100, the hundredth since the order
    expect([...state.storage.batches.keys()]).toEqual([0, 1]);
    expect(row(state, 1).map((f) => f.tick)).toEqual([...Array(100).keys()].map((i) => i + 1));
    expect((await persisted(state)).tick).toBe(0);   // the state is written at the start, not per tick
  });

  it('write-through: the frame carrying an order is in a persisted row after one clock tick (R36)', async () => {
    const { state, room, ws0 } = await running();
    await vi.advanceTimersByTimeAsync(5 * TICK_MS);   // ticks 0..4, empty, memory only
    expect(state.storage.batches.size).toBe(0);
    await say(room, ws0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [7] } });
    await vi.advanceTimersByTimeAsync(TICK_MS);
    const frames = [...state.storage.batches.values()].flatMap((t) => JSON.parse(t) as { tick: number; cmds: unknown[] }[]);
    expect(frames.filter((f) => f.cmds.length > 0)).toEqual([{ tick: 5, cmds: [{ seat: 0, seq: 0, cmd: { kind: 'halt', ids: [7] } }] }]);
  });

  it('a revived room re-mints only empty frames: its log holds every tick once, and the one order at the tick it was first minted', async () => {
    const { state, room, ws0, ws1 } = await running();
    await play(room, [ws0, ws1], 22);
    await say(room, ws0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [9] } });
    await vi.advanceTimersByTimeAsync(4 * TICK_MS);   // 22 carries it and closes 0..22; 23..25 memory only
    const sent = ofType(ws0, 'frame').map((f) => ({ tick: f.tick, cmds: f.cmds }));
    expect(sent.map((f) => f.tick)).toEqual([...Array(26).keys()]);
    evict();   // the isolate dies; storage and the hibernated sockets survive
    const revived = new MatchRoom(state, env, YIELD);
    await comeBack(revived, 26);
    await vi.advanceTimersByTimeAsync(6 * TICK_MS);
    const [log] = ofType(await hello(revived, 0), 'log');
    const ticks = log.frames.map((f) => f.tick);
    expect(ticks).toEqual([...Array(ticks.length).keys()]);   // no tick twice, none missing
    expect(ticks.length).toBeGreaterThan(sent.length);
    expect(log.frames.filter((f) => f.cmds.length > 0)).toEqual([{ tick: 22, cmds: [{ seat: 0, seq: 0, cmd: { kind: 'halt', ids: [9] } }] }]);
    expect(log.frames.slice(0, sent.length)).toEqual(sent);   // the re-minted 23..25 equal the originals
  });

  it('the watchdog alarm runs only while the match runs, re-arms itself, and a bye aims it at the wipe (R38, #559 H-1)', async () => {
    const { state, room } = await created();
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    expect(state.storage.alarmAt).toBe(LOBBY_END_AT);   // a lobby keeps only its end
    await say(room, ws0, { t: 'ready' });
    await say(room, ws1, { t: 'ready' });
    expect(state.storage.alarmAt).toBe(Date.now() + WATCHDOG_MS);
    await vi.advanceTimersByTimeAsync(WATCHDOG_MS);
    await deliverAlarm(room, state.storage);
    expect(state.storage.alarmAt).toBe(Date.now() + WATCHDOG_MS);
    await say(room, ws0, { t: 'bye' });
    expect(state.storage.alarmAt).toBe(Date.now() + PURGE_AFTER_MS);
  });

  it('after an eviction the alarm alone wakes the room: it sends the players to come back, and goes on from the newest frame they had (R38, GH-2958)', async () => {
    const { state, room, ws0, ws1 } = await running();
    await play(room, [ws0, ws1], 102);   // 0..99 saved, 100..101 memory only
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    await vi.advanceTimersByTimeAsync(4 * TICK_MS);
    expect(ofType(ws1, 'frame')).toHaveLength(102);   // no handler, no clock
    expect(ws1.closed).toBeNull();
    await deliverAlarm(revived, state.storage);
    for (const ws of [ws0, ws1]) expect(ws.closed).toEqual({ code: RESTART_CLOSE_CODE, reason: 'restarted' });
    expect(state.storage.alarmAt).toBe(MATCH_END_AT);   // nobody connected: no clock, and the end is aimed at
    const [back0, back1] = await comeBack(revived, 102);
    expect(state.storage.alarmAt).toBe(Date.now() + WATCHDOG_MS);
    await vi.advanceTimersByTimeAsync(2 * TICK_MS);
    for (const ws of [back0, back1]) expect(ofType(ws, 'frame').map((f) => f.tick)).toEqual([102, 103]);
  });

  it('an abandoned match (both sockets closed, no bye) runs no clock and keeps only its TTL alarm; a hello brings the watchdog back', async () => {
    const { state, room, ws0, ws1 } = await running();
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    await deliverClose(room, ws0, 1006, 'abnormal');
    await deliverClose(room, ws1, 1006, 'abnormal');
    expect((await persisted(state)).seats.map((s) => s?.connected)).toEqual([false, false]);
    expect(state.storage.alarmAt).toBe(MATCH_END_AT);
    expect(vi.getTimerCount()).toBe(0);
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    await deliverAlarm(revived, state.storage);
    expect(state.storage.alarmAt).toBe(MATCH_END_AT);   // no watchdog: the room may sleep until its end
    expect(vi.getTimerCount()).toBe(0);
    const back = await hello(revived, 0);
    expect(state.storage.alarmAt).toBe(Date.now() + WATCHDOG_MS);
    expect(vi.getTimerCount()).toBe(1);
    expect(ofType(back, 'log')).toHaveLength(1);
  });

  it('a match evicted while armed, then abandoned in the revived instance: its alarm fires once and stops', async () => {
    const { state, ws0, ws1 } = await running();
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    await deliverClose(revived, ws0, 1006, 'abnormal');
    await deliverClose(revived, ws1, 1006, 'abnormal');
    await deliverAlarm(revived, state.storage);
    expect(state.storage.alarmAt).toBe(MATCH_END_AT);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('after a deploy drops every socket (no close delivered), the revived room marks both seats gone, writes the state and its TTL alarm, and wakes nothing', async () => {
    const { state, ws0, ws1 } = await running();
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    expect(state.storage.alarmAt).not.toBeNull();
    state.vanish(ws0, ws1);
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    const before = state.storage.rowsWritten;
    await deliverAlarm(revived, state.storage);
    expect((await persisted(state)).seats.map((s) => s?.connected)).toEqual([false, false]);
    expect(state.storage.rowsWritten - before).toBe(2);   // the state write that records both seats gone, and the end's alarm
    expect(state.storage.alarmAt).toBe(MATCH_END_AT);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('after a reset that kept seat 0 hibernated, the revived room marks both gone until each says how far it had got, and waits on the one still missing (GH-2958)', async () => {
    const { state, ws0, ws1 } = await running();
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    state.vanish(ws1);
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    await deliverAlarm(revived, state.storage);
    expect((await persisted(state)).seats.map((s) => s?.connected)).toEqual([false, false]);
    expect(ws0.closed?.code).toBe(RESTART_CLOSE_CODE);
    const back = await hello(revived, 0);
    expect((await persisted(state)).seats.map((s) => s?.connected)).toEqual([true, false]);
    expect(ofType(back, 'stall').at(-1)).toEqual({ t: 'stall', reason: 'gone', seat: 1 });
    expect(state.storage.alarmAt).toBe(Date.now() + WATCHDOG_MS);   // seat 0 is there: the room serves it
  });

  it('a match that ends in a revived instance (no clock of its own) re-aims the old instance\'s alarm at the wipe', async () => {
    const { state, ws0 } = await running();
    expect(state.storage.alarmAt).not.toBeNull();
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    vi.setSystemTime(Date.now() + 6 * 3600 * 1000 + 1);
    await say(revived, ws0, { t: 'ready' });   // any handler: the TTL ends the room
    expect((await persisted(state)).status).toBe('ended');
    expect(state.storage.alarmAt).toBe(Date.now() + PURGE_AFTER_MS);
  });

  it('a refused setAlarm is logged, never an unhandled rejection, and the match runs on', async () => {
    const { state, room } = await created();
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    state.storage.setAlarm = (): Promise<void> => Promise.reject(new Error('over quota'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await say(room, ws0, { t: 'ready' });
      await say(room, ws1, { t: 'ready' });
      await vi.advanceTimersByTimeAsync(2 * TICK_MS);
      expect(logged).toHaveBeenCalledWith('MatchRoom: setAlarm failed', 'Error: over quota'); // GH-2738: the summary, never the error
      expect(ofType(ws1, 'frame').map((f) => f.tick)).toEqual([0, 1]);
    } finally {
      logged.mockRestore();
    }
  });

  it('#559 H-1/F2: a seat stuffing every command (a 4 KB pad, 32 a frame) leaves a few KB in storage, not megabytes', async () => {
    const { state, room, ws0, ws1 } = await running();
    const padded = (seq: number): string => {
      const base = { t: 'cmd', seq, cmd: { kind: 'halt', ids: [0], pad: '' } };
      base.cmd.pad = 'A'.repeat(4096 - JSON.stringify(base).length);
      return JSON.stringify(base);
    };
    let seq = 0;
    for (let tick = 0; tick < 20; tick++) {
      for (let i = 0; i < 32; i++) { await say(room, ws0, padded(seq)); await say(room, ws1, padded(seq)); seq++; }
      await vi.advanceTimersByTimeAsync(TICK_MS);
    }
    const bytes = [...state.storage.batches.values()].reduce((a, t) => a + t.length, 0);
    expect(bytes).toBeLessThan(16 * 1024);   // was 5.2 MiB for the same second of play
    expect([...state.storage.batches.values()].join('')).not.toContain('AAAA');
  });

  it('#559 H-1: a revived room counts the commands its log already holds against the cap', async () => {
    const { state, room, ws0 } = await running();
    await say(room, ws0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1, 2, 3] } });
    await vi.advanceTimersByTimeAsync(2 * TICK_MS);
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    await revived.fetch(new Request('https://room/state'));
    const st = (revived as unknown as { st: RoomState }).st;
    expect(st.cmdChars).toBe(JSON.stringify({ kind: 'halt', ids: [1, 2, 3] }).length);
  });

  describe('#559 H-1: storage exists only between /create and the wipe', () => {
    it('a probe of a code with no room -- /state, /join, a hello, a close, an alarm -- touches no storage at all', async () => {
      const state = new FakeState();
      const room = new MatchRoom(state, env, YIELD);
      expect((await room.fetch(new Request('https://room/state'))).status).toBe(404);
      expect((await room.fetch(new Request('https://room/join', { method: 'POST', body: '{}' }))).status).toBe(404);
      const ws = await hello(room, 0);
      expect(msgs(ws)).toEqual([{ t: 'ended', reason: 'expired' }]);   // told, so a client stops reconnecting
      expect(ws.closed?.code).toBe(4004);
      await deliverClose(room, openSocket(room));
      await deliverAlarm(room, state.storage);
      expect(state.storage.hasTable).toBe(false);
      expect(state.storage.kv.size).toBe(0);
      expect(state.storage.rowsWritten).toBe(0);
      expect(state.storage.alarmAt).toBeNull();
    });

    it('/create makes the table and arms the lobby\'s end as its alarm', async () => {
      const { state } = await created();
      expect(state.storage.hasTable).toBe(true);
      expect(state.storage.alarmAt).toBe(LOBBY_END_AT);
    });

    it('a lobby nobody comes back to is ended at its end by the alarm alone, and wiped two minutes later', async () => {
      const { state } = await created();
      evict();
      vi.setSystemTime(LOBBY_END_AT);
      await deliverAlarm(new MatchRoom(state, env, YIELD), state.storage);
      expect((await persisted(state))).toMatchObject({ status: 'ended', endedReason: 'expired', endedAtMs: LOBBY_END_AT });
      expect(state.storage.alarmAt).toBe(LOBBY_END_AT + PURGE_AFTER_MS);
      evict();
      vi.setSystemTime(LOBBY_END_AT + PURGE_AFTER_MS);
      await deliverAlarm(new MatchRoom(state, env, YIELD), state.storage);
      expect(state.storage.kv.size + state.storage.batches.size).toBe(0);
      expect(state.storage.hasTable).toBe(false);
      expect(state.storage.alarmAt).toBeNull();
    });

    it('a match that ends by a bye is wiped two minutes later, frames and all; until then a late hello is told', async () => {
      const { state, room, ws0, ws1 } = await running();
      await say(room, ws0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1] } });
      await vi.advanceTimersByTimeAsync(30 * TICK_MS);
      await say(room, ws1, { t: 'bye' });
      expect(state.storage.batches.size).toBeGreaterThan(0);
      const endedAt = Date.now();
      vi.setSystemTime(endedAt + PURGE_AFTER_MS - 1);
      const late = await hello(room, 0);
      expect(last(late)).toEqual({ t: 'ended', reason: 'left', seat: 1 });
      vi.setSystemTime(endedAt + PURGE_AFTER_MS);
      await deliverAlarm(room, state.storage);
      expect(state.storage.kv.size + state.storage.batches.size).toBe(0);
      expect(state.storage.hasTable).toBe(false);
      // The code can be minted again: a fresh /create makes a fresh room.
      const again = await room.fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ code: CODE, matchId: CODE, build: BUILD, player: 'p' }) }));
      expect(again.status).toBe(200);
      expect((await persisted(state)).status).toBe('lobby');
    });

    it('a desync writes its D1 row before the wipe, and the wipe keeps it', async () => {
      const db = openTestD1();
      const { state, room, ws0, ws1 } = await running({ db });
      await vi.advanceTimersByTimeAsync(25 * TICK_MS);
      await say(room, ws0, { t: 'hash', tick: 19, h: 1 });
      await say(room, ws1, { t: 'hash', tick: 19, h: 2 });
      vi.setSystemTime(Date.now() + PURGE_AFTER_MS);
      await deliverAlarm(room, state.storage);
      expect(state.storage.wipes).toBe(1);
      expect((db.raw.prepare('SELECT COUNT(*) AS n FROM match_desync').get() as { n: number }).n).toBe(1);
    });
  });

  it('a command frame is in storage before it is broadcast (R36: write, then send)', async () => {
    const { state, room, ws0, ws1 } = await running();
    const seen: [number, boolean][] = [];
    ws1.onSend((text) => {
      const m = JSON.parse(text) as ServerMsg;
      if (m.t === 'frame' && m.cmds.length > 0) {
        const stored = [...state.storage.batches.values()].some((t) => (JSON.parse(t) as { tick: number }[]).some((f) => f.tick === m.tick));
        seen.push([m.tick, stored]);
      }
    });
    await vi.advanceTimersByTimeAsync(2 * TICK_MS);
    await say(room, ws0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [4] } });
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(seen).toEqual([[2, true]]);
  });

  it('an alarm that reaches a lobby, an ended room or an expired one starts no clock, and aims at the room\'s end or the wipe', async () => {
    const { state, room } = await created();
    const ws0 = await hello(room, 0);
    await deliverAlarm(room, state.storage);
    expect(state.storage.alarmAt).toBe(LOBBY_END_AT);
    const ended = await running();
    await say(ended.room, ended.ws0, { t: 'bye' });
    const heard = ofType(ended.ws1, 'frame').length;
    const endedAt = Date.now();
    await deliverAlarm(ended.room, ended.state.storage);
    await vi.advanceTimersByTimeAsync(4 * TICK_MS);
    expect(ended.state.storage.alarmAt).toBe(endedAt + PURGE_AFTER_MS);
    expect(ofType(ended.ws1, 'frame')).toHaveLength(heard);
    // A running room whose instance was evicted, reached by its alarm after its hard end (GH-2958 part 2): void.
    const old = await running();
    evict();
    const revived = new MatchRoom(old.state, env, YIELD);
    vi.setSystemTime(Date.now() + 6 * 3600 * 1000 + 1);
    await deliverAlarm(revived, old.state.storage);
    expect((await persisted(old.state)).endedReason).toBe('void');
    expect(old.state.storage.alarmAt).toBe(Date.now() + PURGE_AFTER_MS);
    expect(last(await hello(revived, 0))).toEqual({ t: 'ended', reason: 'void' });
    expect(ofType(ws0, 'frame')).toEqual([]);
  });

  it('a versus seat gone 60 s forfeits, through an eviction too; a late hello with its ticket gets the log first, any other ticket the ending alone', async () => {
    const { state, room, ws0, ws1 } = await running({ mode: 'versus' });
    await vi.advanceTimersByTimeAsync(30 * TICK_MS);
    await deliverClose(room, ws1, 1006, 'gone');
    expect(last(ws0)).toMatchObject({ t: 'stall', reason: 'gone', seat: 1 });
    expect(ofType(ws0, 'dropped')).toEqual([{ t: 'dropped', seat: 1, remainingMs: 60_000 }]);
    evict();   // the clock dies with the isolate: the watchdog alarm brings it back, and the drop date was persisted
    const revived = new MatchRoom(state, env, YIELD);
    vi.setSystemTime(Date.now() + 60_000);
    await deliverAlarm(revived, state.storage);
    expect(last(ws0)).toEqual({ t: 'ended', reason: 'forfeit', seat: 1 });
    expect((await persisted(state))).toMatchObject({ status: 'ended', endedReason: 'forfeit', surrendered: 1 });
    const late = await hello(revived, 1);
    expect(ofType(late, 'log')).toHaveLength(1);
    expect(ofType(late, 'log')[0].frames.length).toBeGreaterThan(0);
    expect(last(late)).toEqual({ t: 'ended', reason: 'forfeit', seat: 1 });
    expect(late.closed).toEqual({ code: 1000, reason: 'ended' });
    const forged = await hello(revived, 1, await signTicket(SECRET, { matchId: 'OTHER1', seat: 1, player: 'p-guest', exp: NOW + 3600 * 1000 }));
    expect(msgs(forged)).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1 }]);
    const oldBuild = await hello(revived, 1, undefined, 'b0');
    expect(msgs(oldBuild)).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1 }]);
  });

  it('GH-2958 part 2 (the manager, 23 Dec): a finished versus match logs each seat\'s waits once, as numbers alone', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const { room, ws0, ws1 } = await running({ mode: 'versus' });
      await vi.advanceTimersByTimeAsync(30 * TICK_MS);
      await deliverClose(room, ws1, 1006, 'gone');
      await vi.advanceTimersByTimeAsync(FORFEIT_MS + 5 * TICK_MS);
      expect(last(ws0)).toEqual({ t: 'ended', reason: 'forfeit', seat: 1 });
      const lines = log.mock.calls.filter((c) => c[0] === 'MatchRoom: waits at the end');
      expect(lines).toHaveLength(1);
      const waits = JSON.parse(String(lines[0]?.[1])) as Record<string, unknown>;
      expect(Object.keys(waits).sort()).toEqual(['limitS', 'minutes', 'reason', 'reloadS', 'waitedS']);
      expect(waits).toMatchObject({ waitedS: [0, expect.any(Number)], reloadS: [0, 0], limitS: 120, reason: 'forfeit' });
      expect((waits.waitedS as number[])[1]).toBeGreaterThan(59);
      // Nothing that names the room or a player.
      expect(String(lines[0]?.[1])).not.toMatch(/ABCDEF|p-host|p-guest|Host|Guest|[0-9a-f]{16}/);
    } finally {
      log.mockRestore();
    }
  });

  it('both versus seats gone: no clock runs, the one alarm is aimed at the first forfeit, and it ends the match there (the seat gone longer loses)', async () => {
    const { state, room, ws0, ws1 } = await running({ mode: 'versus' });
    await vi.advanceTimersByTimeAsync(30 * TICK_MS);
    const firstDrop = Date.now();
    await deliverClose(room, ws0, 1006, 'gone');
    vi.setSystemTime(firstDrop + 10_000);
    await deliverClose(room, ws1, 1006, 'gone');
    expect(vi.getTimerCount()).toBe(0);
    expect(state.storage.alarmAt).toBe(firstDrop + 60_000);
    vi.setSystemTime(firstDrop + 60_000);
    await deliverAlarm(room, state.storage);
    expect((await persisted(state))).toMatchObject({ status: 'ended', endedReason: 'forfeit', surrendered: 0 });
    expect(state.storage.alarmAt).toBe(firstDrop + 60_000 + PURGE_AFTER_MS);   // then the wipe, as any ending
  });

  it('a surrender reaches both seats, survives an eviction, and a late hello is told who surrendered (N1b task 2)', async () => {
    const { state, room, ws0, ws1 } = await running();
    await say(room, ws1, { t: 'surrender' });
    expect(last(ws0)).toEqual({ t: 'ended', reason: 'surrender', seat: 1 });
    expect(last(ws1)).toEqual({ t: 'ended', reason: 'surrender', seat: 1 });
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    const late = await hello(revived, 0);
    expect(last(late)).toEqual({ t: 'ended', reason: 'surrender', seat: 1 });
  });

  it('a second hello for a seat replaces it: the old socket is closed, the new one gets the log, and the old close is ignored', async () => {
    const { state, room, ws0, ws1 } = await running();
    await vi.advanceTimersByTimeAsync(2 * TICK_MS);
    const again = await hello(room, 0);
    expect(ws0.closed).toEqual({ code: 4000, reason: 'replaced' });
    expect(again.closed).toBeNull();
    const [log] = ofType(again, 'log');
    expect(log.frames.map((f) => f.tick)).toEqual([0, 1]);
    expect(log.config.map).toBe('tel_marum');
    // The runtime delivers the replaced socket's close AFTER the new one is live.
    await deliverClose(room, ws0, 4000, 'replaced');
    expect((await persisted(state)).seats[0]?.connected).toBe(true);
    expect(ofType(ws1, 'stall')).toEqual([]);
    // The live socket's own close does mark the seat gone.
    await deliverClose(room, again, 1001, 'tab closed');
    expect((await persisted(state)).seats[0]?.connected).toBe(false);
    expect(ofType(ws1, 'stall')).toEqual([{ t: 'stall', reason: 'gone', seat: 0 }]);
  });

  it('a replaced socket still CLOSING neither counts as the seat nor receives its broadcasts', async () => {
    const { state, room, ws0, ws1 } = await running();
    const again = await hello(room, 0);
    expect(ws0.closed?.code).toBe(4000);   // closed by the room, its close event not yet delivered
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(ofType(again, 'frame')).toHaveLength(1);
    expect(ws0.sendsAfterClose).toBe(0);
    // The replacement goes away while the old socket is still in getWebSockets().
    await deliverClose(room, again, 1001, 'tab closed');
    expect((await persisted(state)).seats[0]?.connected).toBe(false);
    expect(ofType(ws1, 'stall')).toEqual([{ t: 'stall', reason: 'gone', seat: 0 }]);
    // ...and the old socket's late close changes nothing.
    await deliverClose(room, ws0, 4000, 'replaced');
    expect(ofType(ws1, 'stall')).toHaveLength(1);
  });

  it('an error then a close for one socket marks its seat gone once: a replacement seated between them stays live', async () => {
    const { state, room, ws0, ws1 } = await running();
    await deliverError(room, ws0);
    expect((await persisted(state)).seats[0]?.connected).toBe(false);
    expect(ofType(ws1, 'stall')).toEqual([{ t: 'stall', reason: 'gone', seat: 0 }]);
    const again = await hello(room, 0);
    expect((await persisted(state)).seats[0]?.connected).toBe(true);
    // The same socket's close, delivered after the replacement is seated.
    await deliverClose(room, ws0, 1006, 'abnormal');
    expect((await persisted(state)).seats[0]?.connected).toBe(true);
    expect(ofType(ws1, 'stall')).toHaveLength(1);
    expect(again.closed).toBeNull();
  });

  it('a close the runtime delivers is answered with a close of our own (M2)', async () => {
    const { state, room, ws0, ws1 } = await running();
    // The client's close frame arrived; the room has not closed its end yet.
    expect(ws1.closed).toBeNull();
    await room.webSocketClose(ws1.asSocket() as WebSocket);
    expect(ws1.closed).toEqual({ code: 1000, reason: 'closed' });
    expect((await persisted(state)).seats[1]?.connected).toBe(false);
    // An error event closes too (it runs the same path).
    await room.webSocketError(ws0.asSocket() as WebSocket);
    expect(ws0.closed).toEqual({ code: 1000, reason: 'closed' });
  });

  it('#559 F5: /create refuses a map the game does not ship, and stores nothing', async () => {
    const state = new FakeState();
    const room = new MatchRoom(state, env, YIELD);
    const res = await room.fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ code: CODE, matchId: CODE, build: BUILD, player: 'p', map: '__proto__' }) }));
    expect(res.status).toBe(400);
    expect(state.storage.rowsWritten).toBe(0);
  });

  it('/create refuses an empty build, so the hello build check can never be off', async () => {
    const room = new MatchRoom(new FakeState(), env, YIELD);
    const res = await room.fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ code: CODE, matchId: CODE, player: 'p-host' }) }));
    expect(res.status).toBe(400);
    expect((await room.fetch(new Request('https://room/state'))).status).toBe(404);
  });

  it('a room whose meta was never written refuses every hello on build, even an empty one', async () => {
    const { state } = await created();
    state.storage.kv.delete('meta');
    const revived = new MatchRoom(state, env, YIELD);
    for (const build of [BUILD, '']) {
      const ws = await hello(revived, 0, undefined, build);
      expect(msgs(ws)).toEqual([{ t: 'error', code: 'build_mismatch' }]);
    }
  });

  it('/join reserves seat 1 in storage: a second join is refused before any hello', async () => {
    const { state, room } = await created(new FakeState(), { join: false });
    const join = () => room.fetch(new Request('https://room/join', { method: 'POST', body: '{}' }));
    const first = await join();
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ seat: 1 });
    expect((await join()).status).toBe(409);
    // ...and the reservation outlives the instance.
    const revived = new MatchRoom(state, env, YIELD);
    expect((await revived.fetch(new Request('https://room/join', { method: 'POST', body: '{}' }))).status).toBe(409);
  });

  it('an expired lobby answers `ended expired` from any handler and refuses work (no clock, no alarm)', async () => {
    const { state, room } = await created(new FakeState(), { join: false });
    const ws0 = await hello(room, 0);
    vi.setSystemTime(NOW + 6 * 3600 * 1000 + 1);
    expect((await room.fetch(new Request('https://room/join', { method: 'POST', body: '{}' }))).status).toBe(410);
    expect(last(ws0)).toEqual({ t: 'ended', reason: 'expired' });
    const late = openSocket(room);
    await say(room, late, { t: 'hello', ticket: await ticket(1), build: BUILD });
    expect(msgs(late)).toEqual([{ t: 'ended', reason: 'expired' }]);
    expect(late.closed?.code).toBe(1000);
    await say(room, ws0, { t: 'ready' });
    expect((await persisted(state)).status).toBe('ended');
    expect(ofType(ws0, 'ended')).toHaveLength(1);
  });

  it('a lifecycle write flushes the open batch: a room evicted during a stall loses no frame', async () => {
    const { state, room, ws0, ws1 } = await running();
    const sent = 25;
    await vi.advanceTimersByTimeAsync(sent * TICK_MS);
    await deliverClose(room, ws1, 1006, 'abnormal');   // seat 1 gone: the room stalls and writes its state
    expect(ofType(ws0, 'stall')).toEqual([{ t: 'stall', reason: 'gone', seat: 1 }]);
    evict();   // the isolate dies; storage and the hibernated sockets survive
    const revived = new MatchRoom(state, env, YIELD);
    const back = await hello(revived, 1);
    const [log] = ofType(back, 'log');
    expect(log.frames.map((f) => f.tick)).toEqual([...Array(sent).keys()]);
    expect(ws0.closed).toBeNull();   // the room had stopped: nothing was unsaved, so nobody is asked
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(ofType(ws0, 'frame').slice(sent).map((f) => f.tick)).toEqual([sent]);   // resumed where it stalled
  });

  const wakers: [string, (room: MatchRoom, ws0: FakeSocket) => Promise<unknown>][] = [
    ['fetch /state', (room) => room.fetch(new Request('https://room/state'))],
    ['a malformed message (an early return)', (room, ws0) => say(room, ws0, 'nope')],
    ['the close of a seatless socket (an early return)', async (room) => {
      await deliverClose(room, openSocket(room));
    }],
  ];
  it.each(wakers)('after an eviction, %s wakes the room: the players are sent to come back, and it goes on from the newest frame they had', async (_name, wake) => {
    const { state, room, ws0, ws1 } = await running();
    const sent = 102;   // one closed batch, and two frames only memory held
    await play(room, [ws0, ws1], sent);
    expect(ofType(ws1, 'frame').map((f) => f.tick)).toEqual([...Array(sent).keys()]);
    evict();   // the isolate dies; storage and the hibernated sockets survive
    const revived = new MatchRoom(state, env, YIELD);
    await vi.advanceTimersByTimeAsync(4 * TICK_MS);
    expect(ofType(ws1, 'frame')).toHaveLength(sent);   // nothing runs a clock until a handler does
    await wake(revived, ws0);
    for (const ws of [ws0, ws1]) expect(ws.closed?.code).toBe(RESTART_CLOSE_CODE);
    const [back0, back1] = await comeBack(revived, sent);
    await vi.advanceTimersByTimeAsync(2 * TICK_MS);
    for (const ws of [back0, back1]) expect(ofType(ws, 'frame').map((f) => f.tick)).toEqual([sent, sent + 1]);
    expect(row(state, 0).map((f) => f.tick)).toEqual([...Array(100).keys()]);
  });

  describe('N1b: the map and the desync log', () => {
    it('a lobby message after /create carries the map the room was created with', async () => {
      const { room } = await created();
      const ws0 = await hello(room, 0);
      const lobby = ofType(ws0, 'lobby').at(-1);
      expect(lobby?.map).toBe('tel_marum');
    });

    it('a room persisted before the map was stored takes it from its meta on revive', async () => {
      const { state } = await created();
      const st = await persisted(state);
      const stale: Partial<RoomState> = st;
      delete stale.map;
      await state.storage.put('state', st);
      const revived = new MatchRoom(state, env, YIELD);
      const ws0 = await hello(revived, 0);
      expect(ofType(ws0, 'lobby').at(-1)?.map).toBe('tel_marum');
    });

    it('two different hashes for one tick write exactly one match_desync row naming it', async () => {
      const db = openTestD1();
      const { room, ws0, ws1 } = await running({ db });
      await vi.advanceTimersByTimeAsync(20 * TICK_MS);   // tick 19 minted: a hash may name it (#559 M-2)
      await say(room, ws0, { t: 'hash', tick: 19, h: 111 });
      await say(room, ws1, { t: 'hash', tick: 19, h: 222 });
      const rows = db.raw.prepare('SELECT code, tick, hash_a, hash_b, config, frames, frame_count FROM match_desync').all() as { code: string; tick: number; hash_a: number; hash_b: number; config: string; frames: string; frame_count: number }[];
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ code: CODE, tick: 19, hash_a: 111, hash_b: 222 });
      expect((JSON.parse(rows[0].config) as { code: string }).code).toBe(CODE);
      expect(JSON.parse(rows[0].frames)).toEqual({ last: 19, orders: [] });
      expect(rows[0].frame_count).toBe(20);
    });

    it('the row carries the order-bearing frames that came before the desync', async () => {
      const db = openTestD1();
      const { room, ws0, ws1 } = await running({ db });
      await say(room, ws0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [3] } });
      await vi.advanceTimersByTimeAsync(20 * TICK_MS);
      await say(room, ws0, { t: 'hash', tick: 19, h: 1 });
      await say(room, ws1, { t: 'hash', tick: 19, h: 2 });
      const r = db.raw.prepare('SELECT frames, frame_count FROM match_desync').get() as { frames: string; frame_count: number };
      const log = JSON.parse(r.frames) as { last: number; orders: { tick: number; cmds: { seat: number; cmd: { kind: string; ids: number[] } }[] }[] };
      expect(r.frame_count).toBeGreaterThanOrEqual(3);
      expect(log.last).toBe(r.frame_count - 1);
      expect(log.orders).toHaveLength(1);
      expect(log.orders[0].cmds[0]).toMatchObject({ seat: 0, cmd: { kind: 'halt', ids: [3] } });
    });

    it('the desync handler waits for the D1 write (an unawaited call can be cancelled on hibernation)', async () => {
      const db = openTestD1();
      let release: () => void = () => undefined;
      const gate = new Promise<void>((r) => { release = r; });
      const slow: D1Like = {
        ...db,
        prepare: (sql) => {
          const stmt = db.prepare(sql);
          const gated = (bound: ReturnType<D1Like['prepare']>): ReturnType<D1Like['prepare']> => ({
            ...bound, bind: (...v) => gated(bound.bind(...v)), run: async () => { await gate; return bound.run(); },
          });
          return gated(stmt);
        },
      };
      const { room, ws0, ws1 } = await running({ db: slow });
      await vi.advanceTimersByTimeAsync(20 * TICK_MS);
      await say(room, ws0, { t: 'hash', tick: 19, h: 1 });
      let done = false;
      const second = say(room, ws1, { t: 'hash', tick: 19, h: 2 }).then(() => { done = true; });
      await settle();
      expect(ofType(ws0, 'desync')).toHaveLength(1);   // the sends went out first
      expect(done).toBe(false);                        // ... but the handler is still waiting on D1
      release();
      await second;
      expect(db.raw.prepare('SELECT COUNT(*) AS n FROM match_desync').get()).toEqual({ n: 1 });
    });

    it('#559 M-2/L-2: a forged pair for a far-future tick voids nothing and writes no row', async () => {
      const db = openTestD1();
      const { state, room, ws0, ws1 } = await running({ db });
      await vi.advanceTimersByTimeAsync(20 * TICK_MS);
      await say(room, ws0, { t: 'hash', tick: 999_999, h: 1 });
      await say(room, ws1, { t: 'hash', tick: 999_999, h: 2 });
      await settle();
      expect(ofType(ws0, 'desync')).toEqual([]);
      expect((await persisted(state)).status).toBe('running');
      expect(db.raw.prepare('SELECT COUNT(*) AS n FROM match_desync').get()).toEqual({ n: 0 });
    });

    it('equal hashes write nothing', async () => {
      const db = openTestD1();
      const { room, ws0, ws1 } = await running({ db });
      await vi.advanceTimersByTimeAsync(20 * TICK_MS);
      await say(room, ws0, { t: 'hash', tick: 19, h: 5 });
      await say(room, ws1, { t: 'hash', tick: 19, h: 5 });
      await settle();
      expect(db.raw.prepare('SELECT COUNT(*) AS n FROM match_desync').get()).toEqual({ n: 0 });
    });

    it('a failing log write never breaks the room: both seats still hear the desync', async () => {
      const db = openTestD1();
      const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const broken: D1Like = { ...db, prepare: () => { throw new Error('d1 down'); } };
      const { room, ws0, ws1 } = await running({ db: broken });
      await vi.advanceTimersByTimeAsync(20 * TICK_MS);
      await say(room, ws0, { t: 'hash', tick: 19, h: 1 });
      await say(room, ws1, { t: 'hash', tick: 19, h: 2 });
      await settle();
      expect(ofType(ws0, 'desync')).toHaveLength(1);
      expect(ofType(ws1, 'desync')).toHaveLength(1);
      expect(err).toHaveBeenCalled();
      err.mockRestore();
    });
  });
});

describe('the room closes itself 2 minutes after the result (L-1, R-B26)', () => {
  /** A hash tick early in the match: the frames up to it are minted within 0.3 s. */
  const RESULT_TICK = 19;
  /** Both seats report the same result tick at the current time, once the room
   *  has minted it (a report of an unminted tick is ignored); returns the deadline. */
  async function bothOver(room: MatchRoom, ws0: FakeSocket, ws1: FakeSocket, tick = RESULT_TICK): Promise<number> {
    await vi.advanceTimersByTimeAsync((tick + 2) * TICK_MS);
    await say(room, ws0, { t: 'over', tick });
    await say(room, ws1, { t: 'over', tick });
    return Date.now() + OVER_CLOSE_MS;
  }

  it('closes at +120 s to the tick: ended over to both, both sockets shut normally, then no clock, one alarm at the wipe, and the wipe (#559 H-1)', async () => {
    const { state, room, ws0, ws1 } = await running();
    await vi.advanceTimersByTimeAsync(10 * TICK_MS);
    const closeAt = await bothOver(room, ws0, ws1);
    expect((await persisted(state)).closeAtMs).toBe(closeAt);   // armed, and written: it survives an eviction
    await vi.advanceTimersByTimeAsync(closeAt - Date.now() - TICK_MS);
    expect(ofType(ws0, 'ended')).toEqual([]);   // one tick before the deadline: still open
    expect(ws0.closed).toBeNull();
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(Date.now()).toBe(closeAt);
    for (const ws of [ws0, ws1]) {
      expect(last(ws)).toEqual({ t: 'ended', reason: 'over' });
      expect(ws.closed).toEqual({ code: 1000, reason: 'ended' });
    }
    expect((await persisted(state))).toMatchObject({ status: 'ended', endedReason: 'over', endedAtMs: closeAt });
    expect(state.storage.alarmAt).toBe(closeAt + PURGE_AFTER_MS);
    expect(vi.getTimerCount()).toBe(0);
    // After the close: the runtime delivers both closes, a stray early alarm and a late hello arrive.
    // The early alarm only re-aims at the wipe (one row); nothing else is written.
    const rows = state.storage.rowsWritten;
    const sent = [ws0.sent.length, ws1.sent.length];
    await deliverClose(room, ws0);
    await deliverClose(room, ws1);
    await deliverAlarm(room, state.storage);
    await vi.advanceTimersByTimeAsync(60 * 1000);
    expect(state.storage.rowsWritten - rows).toBe(1);
    expect([ws0.sent.length, ws1.sent.length]).toEqual(sent);
    expect(state.storage.alarmAt).toBe(closeAt + PURGE_AFTER_MS);
    expect(vi.getTimerCount()).toBe(0);
    const late = await hello(room, 1);
    expect(last(late)).toEqual({ t: 'ended', reason: 'over' });   // a seat that missed it is told, inside the grace
    expect(state.storage.rowsWritten - rows).toBe(1);
    // The wipe: every key and frame row, and the alarm. Then the code is no room at all.
    vi.setSystemTime(closeAt + PURGE_AFTER_MS);
    await deliverAlarm(room, state.storage);
    expect(state.storage.wipes).toBe(1);
    expect(state.storage.kv.size).toBe(0);
    expect(state.storage.batches.size).toBe(0);
    expect(state.storage.hasTable).toBe(false);
    expect(state.storage.alarmAt).toBeNull();
    expect(late.closed?.code).toBe(1000);
    const after = await hello(room, 1);
    expect(msgs(after)).toEqual([{ t: 'ended', reason: 'expired' }]);
    expect(after.closed?.code).toBe(4004);
    expect((await room.fetch(new Request('https://room/state'))).status).toBe(404);
  });

  it('one seat reports while the other is gone: the rejoined seat reports the same result and the close fires two minutes after it (#559 L-1)', async () => {
    const { room, ws0, ws1 } = await running();
    await vi.advanceTimersByTimeAsync((RESULT_TICK + 1) * TICK_MS);
    await deliverClose(room, ws1, 1006, 'abnormal');
    await say(room, ws0, { t: 'over', tick: RESULT_TICK });
    await vi.advanceTimersByTimeAsync(30_000);
    const back = await hello(room, 1);
    expect(ofType(back, 'log')).toHaveLength(1);
    await say(room, back, { t: 'over', tick: RESULT_TICK });   // as WsTransport repeats its report after a log
    const closeAt = Date.now() + OVER_CLOSE_MS;
    await vi.advanceTimersByTimeAsync(closeAt - Date.now() - TICK_MS);
    expect(ofType(ws0, 'ended')).toEqual([]);
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(last(ws0)).toEqual({ t: 'ended', reason: 'over' });
    expect(last(back)).toEqual({ t: 'ended', reason: 'over' });
  });

  it('#559 L-1: an early over from one seat and a one-second blip of the other end nothing', async () => {
    const { room, ws0, ws1 } = await running();
    await vi.advanceTimersByTimeAsync(TICK_MS * 25);
    await say(room, ws1, { t: 'over', tick: 19 });
    await deliverClose(room, ws0);
    const back = await hello(room, 0);
    await vi.advanceTimersByTimeAsync(121_000);
    expect(ofType(back, 'ended')).toEqual([]);
    expect(ofType(ws1, 'ended')).toEqual([]);
  });

  it('a deployed paced room ends with a realtime one; with the arena relay\'s option, at the six hours (GH-2958 part 2)', async () => {
    const PACED = { mode: 'versus', kind: 'bot', joinKind: 'bot', pace: { kind: 'paced', roundTicks: 20, roundWallMs: 600_000 } };
    for (const [opts, endAt] of [[{}, NOW + 3_180_000], [{ pacedWaitMs: 6 * 3600 * 1000 }, NOW + 6 * 3600 * 1000]] as const) {
      vi.setSystemTime(NOW);
      const { room, ws0 } = await running({ ...PACED, ...opts });
      vi.setSystemTime(endAt);
      await say(room, ws0, { t: 'ack', tick: 0 });
      expect(ofType(ws0, 'ended'), `${endAt - NOW}`).toEqual([]);
      vi.setSystemTime(endAt + 1);
      await say(room, ws0, { t: 'ack', tick: 0 });
      expect(ofType(ws0, 'ended'), `${endAt - NOW}`).toEqual([{ t: 'ended', reason: 'void' }]);
    }
  });

  it('two different ticks never close the room: the second report voids it at once (GH-2958 part 2)', async () => {
    const { state, room, ws0, ws1 } = await running();
    await vi.advanceTimersByTimeAsync(45 * TICK_MS);
    await say(room, ws0, { t: 'over', tick: RESULT_TICK });
    await say(room, ws1, { t: 'over', tick: RESULT_TICK + 20 });
    expect(ofType(ws0, 'ended')).toEqual([{ t: 'ended', reason: 'void' }]);
    expect((await persisted(state))).toMatchObject({ status: 'ended', endedReason: 'void', closeAtMs: null });
  });

  it('the alarm is aimed at the deadline: evicted with no clock, the room still closes at +120 s exactly, by the alarm alone', async () => {
    const { state, room, ws0, ws1 } = await running();
    // Off the watchdog's 5 s grid, so a watchdog that merely kept its period would miss the deadline.
    await vi.advanceTimersByTimeAsync(1234);
    const closeAt = await bothOver(room, ws0, ws1);
    expect((closeAt - NOW) % WATCHDOG_MS).not.toBe(0);
    const wakes: number[] = [];
    // The isolate dies after every wake: only the storage alarm brings the room back.
    for (let i = 0; i < 100 && state.storage.alarmAt !== null && ofType(ws0, 'ended').length === 0; i++) {
      evict();
      const instance = new MatchRoom(state, env, YIELD);
      vi.setSystemTime(state.storage.alarmAt);
      wakes.push(Date.now());
      await deliverAlarm(instance, state.storage);
    }
    expect(wakes.at(-1)).toBe(closeAt);   // the last wake is the deadline itself, not the next 5 s watchdog
    expect(wakes.every((t, i) => i === 0 || t - wakes[i - 1] <= WATCHDOG_MS)).toBe(true);
    expect(last(ws0)).toEqual({ t: 'ended', reason: 'over' });
    expect(last(ws1)).toEqual({ t: 'ended', reason: 'over' });
    expect((await persisted(state)).endedReason).toBe('over');
    expect(state.storage.alarmAt).toBe(closeAt + PURGE_AFTER_MS);   // the wipe, next
    evict();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('both seats gone after the result: no clock, one alarm at the deadline, and the room ends with nobody there', async () => {
    const { state, room, ws0, ws1 } = await running();
    const closeAt = await bothOver(room, ws0, ws1);
    await deliverClose(room, ws0, 1006, 'abnormal');
    await deliverClose(room, ws1, 1006, 'abnormal');
    expect(vi.getTimerCount()).toBe(0);   // abandoned: no clock
    expect(state.storage.alarmAt).toBe(closeAt);   // but the deadline still wakes it
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    // A wake before the deadline (an alarm left from before) re-aims it rather than losing it.
    vi.setSystemTime(closeAt - 10_000);
    await deliverAlarm(revived, state.storage);
    expect(state.storage.alarmAt).toBe(closeAt);
    expect((await persisted(state)).endedReason).toBeNull();
    const rows = state.storage.rowsWritten;
    vi.setSystemTime(closeAt);
    await deliverAlarm(revived, state.storage);
    expect((await persisted(state))).toMatchObject({ status: 'ended', endedReason: 'over' });
    expect(state.storage.rowsWritten - rows).toBe(2);   // the ended state, and the alarm re-aimed at the wipe
    expect(state.storage.alarmAt).toBe(closeAt + PURGE_AFTER_MS);
    expect(vi.getTimerCount()).toBe(0);
    const late = await hello(revived, 0);
    expect(last(late)).toEqual({ t: 'ended', reason: 'over' });
  });
});

/** N4a task 7: a seat's advisor rides a third socket that relays to its own seat only, and is never a seat. */
describe('advisor sockets (N4a task 7)', () => {
  const advisorTicket = (seat: Seat, scope: AdvisorScope, matchId = CODE): Promise<string> =>
    signTicket(SECRET, { matchId, seat, player: 'advisor', exp: NOW + 3600 * 1000, role: 'advisor', scope });
  const advisorHello = async (room: MatchRoom, seat: Seat, scope: AdvisorScope): Promise<FakeSocket> => hello(room, seat, await advisorTicket(seat, scope));
  const relays = (ws: FakeSocket): Extract<ServerMsg, { t: 'advisor' }>[] => ofType(ws, 'advisor');
  const PROPOSAL: AdvisorMsg = { kind: 'proposal', id: 1, cmd: { kind: 'halt', ids: [3] }, note: 'hold' };

  it('an advisor hello in a running match gets the log, leaves the seat\'s socket alone, writes nothing, and both seats see the badge', async () => {
    const { state, room, ws0, ws1 } = await running({ mode: 'versus' });
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    const before = state.storage.rowsWritten;
    const seatsBefore = (await persisted(state)).seats;
    const adv = await advisorHello(room, 0, 'assist');
    expect(adv.closed).toBeNull();
    const [log] = ofType(adv, 'log');
    expect(log.frames.map((f) => f.tick)).toEqual([0, 1, 2]);
    expect(log.config.seats[0].kind).toBe('human');
    expect(ws0.closed).toBeNull();
    expect(ofType(ws0, 'log')).toEqual([]);
    for (const ws of [ws0, ws1, adv]) expect(last(ws)).toEqual({ t: 'advisors', present: ['assist', null] });
    expect(state.storage.rowsWritten).toBe(before);
    expect((await persisted(state)).seats).toEqual(seatsBefore);
    // ...and the advisor hears what both seats hear: the next frame.
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(last(adv)).toMatchObject({ t: 'frame', tick: 3 });
    expect(last(ws0)).toMatchObject({ t: 'frame', tick: 3 });
  });

  it('a seat that rejoins gets its log alone: its advisor neither hears it again nor is replaced with the seat', async () => {
    const { room, ws1 } = await running({ mode: 'versus' });
    await vi.advanceTimersByTimeAsync(2 * TICK_MS);
    const adv = await advisorHello(room, 1, 'advise');
    const again = await hello(room, 1);
    expect(ws1.closed?.code).toBe(4000);
    expect(adv.closed).toBeNull();
    expect(ofType(adv, 'log')).toHaveLength(1);
    expect(ofType(again, 'log')).toHaveLength(1);
    // The rejoined seat is told the badge it already wears (GH-2736: its chat state, not awaited, may follow it).
    expect(msgs(again).filter((m) => m.t !== 'chatState').at(-1)).toEqual({ t: 'advisors', present: [null, 'advise'] });
  });

  it('an advisor in the lobby is told the lobby as its seat, and its ready readies nobody', async () => {
    const { state, room } = await created();
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    const adv = await advisorHello(room, 1, 'advise');
    expect(ofType(adv, 'lobby').at(-1)?.you).toBe(1);
    await say(room, ws0, { t: 'ready' });
    await say(room, adv, { t: 'ready' });
    expect((await persisted(state)).seats[1]?.ready).toBe(false);
    expect(ofType(ws0, 'start')).toEqual([]);
    expect(ofType(ws1, 'start')).toEqual([]);
  });

  it('an advisor\'s cmd, ready, pause, resume, surrender, chat, hash, ack, over, done and bye each change nothing', async () => {
    const { state, room, ws0, ws1 } = await running({ mode: 'versus' });
    await vi.advanceTimersByTimeAsync(25 * TICK_MS);
    const adv = await advisorHello(room, 0, 'assist');
    const before = state.storage.rowsWritten;
    const stBefore = await persisted(state);
    for (const m of [
      { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1] } }, { t: 'ready' }, { t: 'pause' }, { t: 'resume' }, { t: 'surrender' },
      { t: 'chat', text: 'gg' }, { t: 'quick', id: 'gg' }, { t: 'hash', tick: 19, h: 1 }, { t: 'ack', tick: 20 }, { t: 'over', tick: 10 }, { t: 'done', round: 0 }, { t: 'bye' },
    ]) await say(room, adv, m);
    expect(adv.closed).toBeNull();
    expect(state.storage.rowsWritten).toBe(before);
    await vi.advanceTimersByTimeAsync(10 * TICK_MS);
    const after = await persisted(state);
    expect(after.status).toBe('running');
    expect(after.pausesLeft).toEqual(stBefore.pausesLeft);
    expect(after.over).toEqual([-1, -1]);
    expect(after.surrendered).toBeNull();
    for (const ws of [ws0, ws1, adv]) {
      expect(ofType(ws, 'frame').every((f) => f.cmds.length === 0)).toBe(true);
      expect(ofType(ws, 'frame').at(-1)?.tick).toBe(34);
      for (const t of ['ended', 'paused', 'chat', 'desync', 'cmdRefused', 'error'] as const) expect(ofType(ws, t), t).toEqual([]);
    }
  });

  it('an assist advisor\'s proposal reaches its own seat alone; an advise advisor\'s reaches nobody; the human\'s accept reaches its advisor alone', async () => {
    const { room, ws0, ws1 } = await running({ mode: 'versus' });
    const adv0 = await advisorHello(room, 0, 'assist');
    const adv1 = await advisorHello(room, 1, 'advise');
    await say(room, adv0, { t: 'advisor', a: PROPOSAL });
    expect(relays(ws0)).toEqual([{ t: 'advisor', from: 'advisor', a: PROPOSAL }]);
    for (const ws of [ws1, adv0, adv1]) expect(relays(ws)).toEqual([]);
    await say(room, adv1, { t: 'advisor', a: PROPOSAL });
    for (const ws of [ws1, adv1, adv0]) expect(relays(ws)).toEqual([]);
    expect(relays(ws0)).toHaveLength(1);
    await say(room, ws0, { t: 'advisor', a: { kind: 'accept', id: 1 } });
    expect(relays(adv0)).toEqual([{ t: 'advisor', from: 'human', a: { kind: 'accept', id: 1 } }]);
    expect(relays(ws0)).toHaveLength(1);   // no echo to the human
    for (const ws of [ws1, adv1]) expect(relays(ws)).toEqual([]);
    // A seat's own proposal is relayed to nobody, and an advisor's accept is not relayed either.
    await say(room, ws1, { t: 'advisor', a: PROPOSAL });
    expect(relays(adv1)).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    await say(room, adv0, { t: 'advisor', a: { kind: 'veto', id: 1 } });
    expect(relays(ws0)).toHaveLength(1);
    // Text goes both ways at either scope, to the pair only.
    await say(room, adv1, { t: 'advisor', a: { kind: 'text', text: 'ridge' } });
    expect(relays(ws1)).toEqual([{ t: 'advisor', from: 'advisor', a: { kind: 'text', text: 'ridge' } }]);
    expect(relays(ws0)).toHaveLength(1);
  });

  it('an advisor hears neither chat nor quick chat from either seat, though both seats do and the frames and badge still reach it (GH-1822)', async () => {
    const { room, ws0, ws1 } = await running({ mode: 'versus' });
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    const adv0 = await advisorHello(room, 0, 'assist');
    const adv1 = await advisorHello(room, 1, 'advise');
    const frames0 = ofType(adv0, 'frame').length;
    await say(room, ws1, { t: 'chat', text: 'seat 1 says hi' });
    await vi.advanceTimersByTimeAsync(600);
    await say(room, ws1, { t: 'quick', id: 'gg' });
    await vi.advanceTimersByTimeAsync(600);
    await say(room, ws0, { t: 'chat', text: 'seat 0 says hi' });
    await vi.advanceTimersByTimeAsync(600);
    await say(room, ws0, { t: 'quick', id: 'wp' });
    // the seats heard the talk (control: the relay works) ...
    for (const ws of [ws0, ws1]) {
      expect(ofType(ws, 'chat').map((m) => m.text)).toEqual(['seat 1 says hi', 'seat 0 says hi']);
      expect(ofType(ws, 'quick').map((m) => m.id)).toEqual(['gg', 'wp']);
    }
    // ... neither advisor heard any of it ...
    for (const adv of [adv0, adv1]) {
      expect(ofType(adv, 'chat')).toEqual([]);
      expect(ofType(adv, 'quick')).toEqual([]);
    }
    // ... but both still hear the match: frames and the badge
    expect(ofType(adv0, 'frame').length).toBeGreaterThan(frames0);
    for (const adv of [adv0, adv1]) expect(last(adv)).toMatchObject({ t: 'frame' });
    expect(ofType(adv0, 'advisors').at(-1)).toEqual({ t: 'advisors', present: ['assist', 'advise'] });
    expect(ofType(adv1, 'advisors').at(-1)).toEqual({ t: 'advisors', present: ['assist', 'advise'] });
  });

  it('an advisor relays at most one message per ADVISOR_MIN_GAP_MS; a quicker one is dropped, not queued', async () => {
    const { room, ws0 } = await running({ mode: 'versus' });
    const adv = await advisorHello(room, 0, 'advise');
    const text = (n: number): unknown => ({ t: 'advisor', a: { kind: 'text', text: `t${n}` } });
    await say(room, adv, text(1));
    await say(room, adv, text(2));
    vi.setSystemTime(Date.now() + ADVISOR_MIN_GAP_MS - 1);
    await say(room, adv, text(3));
    vi.setSystemTime(Date.now() + 1);
    await say(room, adv, text(4));
    expect(relays(ws0).map((m) => (m.a.kind === 'text' ? m.a.text : ''))).toEqual(['t1', 't4']);
    expect(adv.closed).toBeNull();
  });

  it('closing an advisor mid-match stalls nothing, drops nobody, forfeits nothing, writes nothing, and clears the badge', async () => {
    const { state, room, ws0, ws1 } = await running({ mode: 'versus' });
    await vi.advanceTimersByTimeAsync(5 * TICK_MS);
    const adv = await advisorHello(room, 1, 'assist');
    const before = state.storage.rowsWritten;
    await deliverClose(room, adv, 1006, 'gone');
    expect(state.storage.rowsWritten).toBe(before);
    for (const ws of [ws0, ws1]) expect(last(ws)).toEqual({ t: 'advisors', present: [null, null] });
    // No forfeit clock started (`dropped` is its start), and the match runs on.
    await vi.advanceTimersByTimeAsync(10 * TICK_MS);
    expect(state.storage.alarmAt).not.toBeNull();
    for (const ws of [ws0, ws1]) {
      expect(ofType(ws, 'frame').at(-1)?.tick).toBe(14);
      for (const t of ['stall', 'dropped', 'ended'] as const) expect(ofType(ws, t), t).toEqual([]);
    }
    expect((await persisted(state)).seats.map((s) => s?.connected)).toEqual([true, true]);
  });

  it('a second advisor hello for a seat retires the first (4000); the retired one\'s late close changes nothing', async () => {
    const { room, ws0, ws1 } = await running({ mode: 'versus' });
    const first = await advisorHello(room, 0, 'assist');
    const second = await advisorHello(room, 0, 'advise');
    expect(first.closed).toEqual({ code: 4000, reason: 'replaced' });
    expect(second.closed).toBeNull();
    expect(last(ws1)).toEqual({ t: 'advisors', present: ['advise', null] });
    await deliverClose(room, first, 4000, 'replaced');
    expect(last(ws1)).toEqual({ t: 'advisors', present: ['advise', null] });
    // The live one is the advise advisor: its proposal is relayed to nobody, its text to the seat.
    await say(room, second, { t: 'advisor', a: PROPOSAL });
    expect(relays(ws0)).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    await say(room, second, { t: 'advisor', a: { kind: 'text', text: 'here' } });
    expect(relays(ws0)).toHaveLength(1);
    expect(first.sendsAfterClose).toBe(0);
  });

  it('through an eviction the advisor still relays: who it is lives in its attachment, not in storage', async () => {
    const { state, room, ws0 } = await running({ mode: 'versus' });
    const adv = await advisorHello(room, 0, 'assist');
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    const back = await hello(revived, 0);   // the seat comes back (GH-2958); its advisor never left
    expect(ws0.closed?.code).toBe(RESTART_CLOSE_CODE);
    expect(adv.closed).toBeNull();
    await say(revived, adv, { t: 'advisor', a: PROPOSAL });
    expect(relays(back)).toEqual([{ t: 'advisor', from: 'advisor', a: PROPOSAL }]);
    await say(revived, back, { t: 'advisor', a: { kind: 'veto', id: 1 } });
    expect(relays(adv)).toEqual([{ t: 'advisor', from: 'human', a: { kind: 'veto', id: 1 } }]);
    await deliverClose(revived, adv);
    expect(last(back)).toEqual({ t: 'advisors', present: [null, null] });
  });

  it('after a deploy drops the seat\'s socket, its surviving advisor does not hold the seat: the revived room marks it gone', async () => {
    const { state, room, ws0 } = await running({ mode: 'versus' });
    await advisorHello(room, 0, 'assist');
    evict();
    state.vanish(ws0);
    const revived = new MatchRoom(state, env, YIELD);
    const back = await hello(revived, 1);
    expect((await persisted(state)).seats[0]?.connected).toBe(false);
    expect(ofType(back, 'dropped').map((m) => m.seat)).toEqual([0]);
  });

  it('an advisor counts toward the 8: two seats, two advisors and four in flight fill the room, and the ninth is closed 1008', async () => {
    const { room } = await running({ mode: 'versus' });
    const a0 = await advisorHello(room, 0, 'assist');
    const a1 = await advisorHello(room, 1, 'advise');
    const flight = Array.from({ length: MAX_ROOM_SOCKETS - 4 }, () => openSocket(room));
    expect([a0, a1, ...flight].every((w) => w.closed === null)).toBe(true);
    expect(openSocket(room).closed).toEqual({ code: 1008, reason: 'too many sockets' });
  });

  it('an advisor floods its own socket\'s budget like any socket: closed 1008, the badge clears, and the seat plays on', async () => {
    const { state, room, ws0, ws1 } = await running({ mode: 'versus' });
    const adv = await advisorHello(room, 0, 'advise');   // its hello spent one
    for (const ws of [ws0, ws1]) expect(last(ws)).toEqual({ t: 'advisors', present: ['advise', null] });
    const before = state.storage.rowsWritten;
    for (let i = 0; i < SOCKET_BUDGET.burst - 1; i++) await say(room, adv, { t: 'ack', tick: 0 });
    expect(adv.closed).toBeNull();
    await say(room, adv, { t: 'ack', tick: 0 });
    expect(adv.closed).toEqual({ code: 1008, reason: 'rate' });
    expect(ws0.closed).toBeNull();
    // The rate close disowns the socket first, so its own close cannot clear the badge: the close here does.
    for (const ws of [ws0, ws1]) expect(last(ws)).toEqual({ t: 'advisors', present: [null, null] });
    await deliverClose(room, adv, 1008, 'rate');
    for (const ws of [ws0, ws1]) expect(last(ws)).toEqual({ t: 'advisors', present: [null, null] });
    expect(state.storage.rowsWritten).toBe(before);
  });

  it('an advisor ticket never replays an ended match as its seat: it hears the ending alone, while the seat\'s own ticket still gets the log', async () => {
    const { state, room, ws0 } = await running({ mode: 'versus' });
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    await say(room, ws0, { t: 'surrender' });
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    const adv = await advisorHello(revived, 0, 'assist');
    expect(msgs(adv)).toEqual([{ t: 'ended', reason: 'surrender', seat: 0 }]);
    const seat = await hello(revived, 0);
    expect(ofType(seat, 'log')).toHaveLength(1);
    expect(last(seat)).toEqual({ t: 'ended', reason: 'surrender', seat: 0 });
  });

  it('when the room closes itself after the result, the advisor is told and closed with the seats; its late close writes nothing', async () => {
    const { state, room, ws0, ws1 } = await running({ mode: 'versus' });
    const adv = await advisorHello(room, 1, 'assist');
    await vi.advanceTimersByTimeAsync(25 * TICK_MS);
    await say(room, ws0, { t: 'over', tick: 19 });
    await say(room, ws1, { t: 'over', tick: 19 });
    await vi.advanceTimersByTimeAsync(OVER_CLOSE_MS + TICK_MS);
    expect(last(adv)).toEqual({ t: 'ended', reason: 'over' });
    expect(adv.closed).toEqual({ code: 1000, reason: 'ended' });
    const rows = state.storage.rowsWritten;
    const sent = ws0.sent.length;
    await deliverClose(room, adv);
    expect(state.storage.rowsWritten).toBe(rows);
    expect(ws0.sent.length).toBe(sent);
  });

  it('refuses an advisor ticket for another match or another build, and seats nobody', async () => {
    const { room, ws0 } = await running({ mode: 'versus' });
    const other = await hello(room, 0, await advisorTicket(0, 'assist', 'ZZZZZZ'));
    expect(other.closed?.code).toBe(4001);
    const old = await hello(room, 0, await advisorTicket(0, 'assist'), 'b0');
    expect(old.closed?.code).toBe(4002);
    expect(ofType(ws0, 'advisors')).toEqual([]);
  });
});

describe('bot seats and the paced config (N4a task 7, D5)', () => {
  const PACED = { kind: 'paced', roundTicks: 5, roundWallMs: 2000 };
  it('a paced versus room with a bot join mints paced, with roundTicks clamped to 20; the same room with no bot mints realtime', async () => {
    const bot = await running({ mode: 'versus', pace: PACED, joinKind: 'bot' });
    const [start] = ofType(bot.ws0, 'start');
    expect(start.config.pace).toEqual({ kind: 'paced', roundTicks: 20, roundWallMs: 2000 });
    expect(start.config.seats.map((s) => s.kind)).toEqual(['human', 'bot']);
    const humans = await running({ mode: 'versus', pace: PACED });
    expect(ofType(humans.ws0, 'start')[0].config.pace).toEqual({ kind: 'realtime' });
    expect(ofType(humans.ws0, 'start')[0].config.seats.map((s) => s.kind)).toEqual(['human', 'human']);
    const host = await running({ mode: 'versus', kind: 'bot' });
    expect(ofType(host.ws0, 'start')[0].config.seats.map((s) => s.kind)).toEqual(['bot', 'human']);
    expect(ofType(host.ws0, 'start')[0].config.pace).toEqual({ kind: 'realtime' });
  });

  it('a room persisted before seat kinds and pace existed revives with two humans, realtime', async () => {
    const { state } = await created(new FakeState(), { mode: 'versus' });
    const meta = await state.storage.get<Record<string, unknown>>('meta');
    delete meta?.kinds;
    delete meta?.pace;
    await state.storage.put('meta', meta);
    const room = new MatchRoom(state, env, YIELD);
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    await say(room, ws0, { t: 'ready' });
    await say(room, ws1, { t: 'ready' });
    const [start] = ofType(ws0, 'start');
    expect(start.config.pace).toEqual({ kind: 'realtime' });
    expect(start.config.seats.map((s) => s.kind)).toEqual(['human', 'human']);
  });

  it('a bot that never sends done: the clock and the watchdog keep running through the wait, and roundWallMs releases the round (Review Focus 5)', async () => {
    const { state, ws0 } = await running({ mode: 'versus', pace: { kind: 'paced', roundTicks: 20, roundWallMs: 1000 }, joinKind: 'bot' });
    await vi.advanceTimersByTimeAsync(20 * TICK_MS);
    expect(ofType(ws0, 'frame').at(-1)?.tick).toBe(19);
    await vi.advanceTimersByTimeAsync(10 * TICK_MS);
    expect(ofType(ws0, 'frame').at(-1)?.tick).toBe(19);
    expect(ofType(ws0, 'stall')).toEqual([{ t: 'stall', reason: 'round', seat: 1 }]);
    expect(vi.getTimerCount()).toBeGreaterThan(0);   // the 50 ms clock still runs
    expect(state.storage.alarmAt).not.toBeNull();     // and so does the watchdog
    const before = state.storage.rowsWritten;
    await vi.advanceTimersByTimeAsync(5 * TICK_MS);
    expect(state.storage.rowsWritten).toBe(before);   // the wait writes nothing
    await vi.advanceTimersByTimeAsync(10 * TICK_MS);
    expect(ofType(ws0, 'frame').at(-1)?.tick).toBeGreaterThanOrEqual(20);
    expect(ofType(ws0, 'resume')).toHaveLength(1);
  });

  it('evicted mid-wait, the watchdog alarm alone wakes the room, and once both are back it releases the round', async () => {
    const { state, ws0 } = await running({ mode: 'versus', pace: { kind: 'paced', roundTicks: 20, roundWallMs: 600_000 }, joinKind: 'bot' });
    await vi.advanceTimersByTimeAsync(25 * TICK_MS);
    expect(ofType(ws0, 'stall')).toEqual([{ t: 'stall', reason: 'round', seat: 1 }]);
    const at = state.storage.alarmAt;
    expect(at).not.toBeNull();
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    vi.setSystemTime(at ?? 0);
    await deliverAlarm(revived, state.storage);
    const [back0] = await comeBack(revived, 20);
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    expect(ofType(back0, 'frame').map((f) => f.tick)).toEqual([20, 21, 22]);
  });
});

describe('win modes (GH-976 P2): the room records the host\'s pick and mints it into the config', () => {
  const POINTS = { mode: 'versus', map: 'wadi_tarfan', winMode: 'points' };
  it('a points room mints winMode into the start config of both seats, and the lobby names it to both', async () => {
    const { ws0, ws1 } = await running(POINTS);
    const [start] = ofType(ws0, 'start');
    expect(start.config.winMode).toBe('points');
    expect(ofType(ws1, 'start')[0].config.winMode).toBe('points');
    expect(validateConfig(JSON.parse(JSON.stringify(start.config)))?.winMode).toBe('points');
    const { room } = await created(new FakeState(), POINTS);
    const l0 = await hello(room, 0);
    const l1 = await hello(room, 1);
    expect([ofType(l0, 'lobby').at(-1)?.winMode, ofType(l1, 'lobby').at(-1)?.winMode]).toEqual(['points', 'points']);
  });
  it('an annihilation room names no mode anywhere: no config field, no lobby field', async () => {
    const { ws0 } = await running({ mode: 'versus', map: 'wadi_tarfan' });
    expect('winMode' in ofType(ws0, 'start')[0].config).toBe(false);
    expect(ofType(ws0, 'lobby').every((l) => !('winMode' in l))).toBe(true);
  });
  it('the room itself refuses an unknown mode and an unfair one (map, matchup), and makes no room', async () => {
    for (const [over, status] of [
      [{ winMode: 'points' }, 200],
      [{ winMode: 'rally' }, 400], [{ winMode: 'camp' }, 200], [{ winMode: 'camp', map: 'wadi_tarfan_l' }, 200], [{ winMode: 'camp', map: 'tel_marum' }, 400],
      // GH-976 P4: tel_marum plays the points race and the flag raid in the mirror now; KDF against Sarim plays no mode anywhere
      // (the review removed the one cell), and the room asks the same question the route does.
      // GH-976 relist (12 Nov): flag is offered on wadi_tarfan, rujm_sawda, wadi_tarfan_l and milh_flats_l in the mirror (milh_flats delisted 12 Nov), and the room refuses it on that one, tel_marum and in every faction pairing.
      [{ winMode: 'points', map: 'tel_marum' }, 200], [{ winMode: 'flag', map: 'milh_flats_l' }, 200], [{ winMode: 'flag', map: 'milh_flats' }, 400], [{ winMode: 'points', map: 'milh_flats_l' }, 200], [{ winMode: 'flag', map: 'wadi_tarfan_l' }, 200],
      [{ winMode: 'flag', map: 'tel_marum' }, 400], [{ winMode: 'flag', map: 'beit_sahwan_outskirts' }, 400],
      [{ winMode: 'points', matchup: 'sarim' }, 400], [{ winMode: 'points', matchup: 'kdf' }, 400], [{ winMode: 'flag', matchup: 'kdf' }, 400],
      [{ winMode: 'points', map: 'wadi_tarfan_l', matchup: 'kdf' }, 400], [{ winMode: 'points', map: 'wadi_tarfan_l', matchup: 'sarim' }, 400],
      [{ winMode: 'flag', map: 'wadi_tarfan_l', matchup: 'kdf' }, 400], [{ winMode: 'flag', map: 'wadi_tarfan_l', matchup: 'sarim' }, 400],
      [{ winMode: 'points', map: 'tel_marum', matchup: 'kdf' }, 400], [{ winMode: 'flag', map: 'tel_marum', matchup: 'sarim' }, 400],
      [{ winMode: 'points', mode: 'sandbox' }, 400],
    ] as const) {
      const state = new FakeState();
      const room = new MatchRoom(state, env, YIELD);
      const res = await room.fetch(new Request('https://room/create', {
        method: 'POST',
        body: JSON.stringify({ code: CODE, matchId: CODE, map: 'wadi_tarfan', build: BUILD, player: 'p-host', callsign: 'Host', mode: 'versus', ...over }),
      }));
      expect(res.status, JSON.stringify(over)).toBe(status);
      expect((await state.storage.get('state')) === undefined, JSON.stringify(over)).toBe(status === 400);
    }
  });
  it('a room persisted before win modes revives as annihilation, and a persisted points room revives as points', async () => {
    const { state } = await created(new FakeState(), POINTS);
    const meta = await state.storage.get<Record<string, unknown>>('meta');
    expect(meta?.winMode).toBe('points');
    evict();
    const ws = await hello(new MatchRoom(state, env, YIELD), 1);
    expect(ofType(ws, 'lobby').at(-1)?.winMode).toBe('points');
    delete meta?.winMode;
    await state.storage.put('meta', meta);
    evict();
    const old = await hello(new MatchRoom(state, env, YIELD), 1);
    expect(ofType(old, 'lobby').at(-1)?.winMode).toBeUndefined();
  });
});

describe('GH-3283: no room opens the missile stock', () => {
  it('a create that asks for it makes an ordinary room: the lobby, the start both seats get and the stored room name it nowhere', async () => {
    for (const matchup of ['mirror', 'kdf', 'sarim']) {
      const { state, ws0, ws1 } = await running({ mode: 'versus', map: 'tel_marum', matchup, missileStock: true });
      for (const ws of [ws0, ws1]) {
        expect(ofType(ws, 'start'), matchup).toHaveLength(1);
        expect(JSON.stringify(msgs(ws)), matchup).not.toContain('missileStock');
      }
      expect(JSON.stringify(await state.storage.get('meta')), matchup).not.toContain('missileStock');
    }
  });
});

describe('versus field works (the lead, 18 Nov 2026): the host\'s room option, annihilation KDF v KDF only', () => {
  const WORKS = { mode: 'versus', map: 'tel_marum', fieldWorks: true };
  it('a field-works room mints fieldWorks into both seats\' start config, and the lobby names it to both', async () => {
    const { ws0, ws1 } = await running(WORKS);
    expect(ofType(ws0, 'start')[0].config.fieldWorks).toBe(true);
    expect(ofType(ws1, 'start')[0].config.fieldWorks).toBe(true);
    expect(validateConfig(JSON.parse(JSON.stringify(ofType(ws0, 'start')[0].config)))?.fieldWorks).toBe(true);
    const { room } = await created(new FakeState(), WORKS);
    const l0 = await hello(room, 0);
    const l1 = await hello(room, 1);
    expect([ofType(l0, 'lobby').at(-1)?.fieldWorks, ofType(l1, 'lobby').at(-1)?.fieldWorks]).toEqual([true, true]);
  });
  it('a room without it names it nowhere', async () => {
    const { ws0 } = await running({ mode: 'versus', map: 'tel_marum' });
    expect('fieldWorks' in ofType(ws0, 'start')[0].config).toBe(false);
    expect(ofType(ws0, 'lobby').every((l) => !('fieldWorks' in l))).toBe(true);
  });
  it('the room refuses it outside an annihilation KDF-v-KDF room, and makes no room', async () => {
    for (const [over, status] of [
      [{}, 200], [{ fieldWorks: 'yes' }, 200],
      [{ matchup: 'kdf' }, 400], [{ matchup: 'sarim' }, 400], [{ winMode: 'points' }, 400], [{ mode: 'sandbox' }, 400],
    ] as const) {
      const state = new FakeState();
      const room = new MatchRoom(state, env, YIELD);
      const res = await room.fetch(new Request('https://room/create', {
        method: 'POST',
        body: JSON.stringify({ code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Host', mode: 'versus', fieldWorks: true, ...over }),
      }));
      expect(res.status, JSON.stringify(over)).toBe(status);
      expect((await state.storage.get('state')) === undefined, JSON.stringify(over)).toBe(status === 400);
    }
  });
  it('a room persisted before field works revives without them', async () => {
    const { state } = await created(new FakeState(), WORKS);
    const meta = await state.storage.get<Record<string, unknown>>('meta');
    expect(meta?.fieldWorks).toBe(true);
    delete meta?.fieldWorks;
    await state.storage.put('meta', meta);
    evict();
    const old = await hello(new MatchRoom(state, env, YIELD), 1);
    expect(ofType(old, 'lobby').at(-1)?.fieldWorks).toBeUndefined();
  });
});

describe('capture the flag v2 (GH-976 WP4): the room mints flagSetup from FLAG_SETUP_MAPS and its own winMode, never from a client', () => {
  const FLAG = { mode: 'versus', map: 'wadi_tarfan', winMode: 'flag' };
  const FIVE = ['wadi_tarfan', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'];   // four since the 12 Nov delist of milh_flats
  /** Takes `wadi_tarfan` out of FLAG_SETUP_MAPS for one test (the list is a const array, read at call time) to prove the minting follows it. */
  const unlisted = async (fn: () => Promise<void>): Promise<void> => {
    const list = FLAG_SETUP_MAPS as string[];
    const before = [...list]; // restored below
    list.splice(list.indexOf('wadi_tarfan'), 1);
    try { await fn(); } finally { list.splice(0, list.length, ...before); }
  };
  const listed = async (fn: () => Promise<void>): Promise<void> => fn();
  it('the four offered maps are offered the flag and minted flagSetup; the minting follows FLAG_SETUP_MAPS and not the lobby list', async () => {
    expect(FLAG_SETUP_MAPS).toEqual(FIVE);
    expect(WIN_MODE_FAIR_MAPS.flag).toEqual(FIVE);
    for (const map of FIVE) {
      const { ws0 } = await running({ ...FLAG, map });
      expect(ofType(ws0, 'start')[0].config.flagSetup, map).toBe(true);
    }
    await unlisted(async () => {
      const { ws0, ws1 } = await running(FLAG);
      expect('flagSetup' in ofType(ws0, 'start')[0].config).toBe(false);
      expect('flagSetup' in ofType(ws1, 'start')[0].config).toBe(false);
      expect(ofType(ws0, 'start')[0].config.winMode).toBe('flag');
    });
  });
  it('with the map listed, the room mints flagSetup: true into both seats\' configs, and the config validates', async () => {
    await listed(async () => {
      const { ws0, ws1 } = await running(FLAG);
      const [start] = ofType(ws0, 'start');
      expect(start.config.flagSetup).toBe(true);
      expect(ofType(ws1, 'start')[0].config).toEqual(start.config);
      expect(validateConfig(JSON.parse(JSON.stringify(start.config)))?.flagSetup).toBe(true);
    });
  });
  it('a listed map in any other mode mints none: the field needs the flag mode', async () => {
    await listed(async () => {
      for (const winMode of ['points', undefined]) {
        const { ws0 } = await running({ mode: 'versus', map: 'wadi_tarfan', ...(winMode === undefined ? {} : { winMode }) });
        expect('flagSetup' in ofType(ws0, 'start')[0].config, String(winMode)).toBe(false);
      }
    });
  });
  it('a create body that sends flagSetup decides nothing: unlisted, the room still mints none', async () => {
    const lie = { ...FLAG, flagSetup: true };
    await unlisted(async () => {
      const { ws0 } = await running(lie);
      expect('flagSetup' in ofType(ws0, 'start')[0].config).toBe(false);
    });
    // Listed, it is the room's own minting, not the body's: the same config as the honest body.
    const honest = (await running(FLAG)).ws0;
    const liar = (await running(lie)).ws0;
    expect(ofType(liar, 'start')[0].config.flagSetup).toBe(true);
    expect(ofType(honest, 'start')[0].config.flagSetup).toBe(true);
  });
});

describe('GH-2045: standard-kit rooms only: no brigade kit, no kit claim, nothing stored or minted for one', () => {
  const CLAIM = { mbt_lavi: { armour: 2 } };
  /** Nothing was written: no key, no table, no alarm, no row on the meter. */
  const untouched = (state: FakeState): boolean => state.storage.kv.size === 0 && !state.storage.hasTable && state.storage.alarmAt === null && state.storage.rowsWritten === 0;
  const createBody = (extra: Record<string, unknown>) => JSON.stringify({ code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Host', mode: 'versus', ...extra });
  const startOf = async (opts: CreateOpts) => {
    const { ws0, ws1 } = await running(opts);
    const [start] = ofType(ws0, 'start');
    expect(ofType(ws1, 'start')[0].config).toEqual(start.config);
    expect(validateConfig(JSON.parse(JSON.stringify(start.config)))).not.toBeNull();
    return start.config;
  };
  it('a versus room mints the standard kit on both seats: kit matched, no tiers, no picks, no unlocks', async () => {
    for (const matchup of ['mirror', 'kdf', 'sarim']) {
      const c = await startOf({ mode: 'versus', matchup });
      expect(c.seats.map((s) => [s.kit, s.tiers, s.unlocks, 'picks' in s]), matchup).toEqual([['matched', {}, [], false], ['matched', {}, [], false]]);
    }
    expect((await startOf({})).seats.map((s) => [s.kit, s.tiers, s.unlocks])).toEqual([['matched', {}, []], ['matched', {}, []]]);
  });
  it('/create refuses the brigade kit and every kind of claim with a 400 and creates NOTHING: no room, no storage', async () => {
    for (const extra of [{ kit: 'brigade' }, { kit: 'Brigade' }, { kit: 7 }, { tiers: CLAIM }, { picks: { mbt_lavi: { armour: 2 } } }, { specials: ['mbt_lavi_camo'] }, { specials: { 0: 'demo_tzav' } }, { kit: 'brigade', tiers: CLAIM, specials: ['demo_tzav'] }]) {
      const state = new FakeState();
      const room = new MatchRoom(state, env, YIELD);
      const res = await room.fetch(new Request('https://room/create', { method: 'POST', body: createBody(extra) }));
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect(untouched(state), JSON.stringify(extra)).toBe(true);
      // No room exists: the same code can still be created with a clean body (an existing room would answer 409).
      expect((await room.fetch(new Request('https://room/create', { method: 'POST', body: createBody({}) }))).status).toBe(200);
    }
  });
  it('/create reads own keys only: a JSON-parsed __proto__ claim is refused, not hidden', async () => {
    const state = new FakeState();
    const room = new MatchRoom(state, env, YIELD);
    const body = `{"code":"${CODE}","matchId":"${CODE}","map":"tel_marum","build":"${BUILD}","player":"p-host","mode":"versus","tiers":{"__proto__":{"armour":1}}}`;
    expect((await room.fetch(new Request('https://room/create', { method: 'POST', body }))).status).toBe(400);
    expect(untouched(state)).toBe(true);
  });
  it('/create still accepts an empty claim and kit matched (a build from before this sent them): the same standard room', async () => {
    const c = await startOf({ mode: 'versus', kit: 'matched', tiers: {}, specials: [], joinTiers: {}, joinSpecials: [] });
    expect(c.seats.map((s) => [s.kit, s.tiers, s.unlocks])).toEqual([['matched', {}, []], ['matched', {}, []]]);
  });
  it('/join refuses a claim with a 400 and the seat stays free and unwritten: a clean join then takes it', async () => {
    for (const bad of [{ tiers: CLAIM }, { specials: ['demo_tzav'] }, { picks: { mbt_lavi: { armour: 2 } } }, { kit: 'brigade' }]) {
      const { state, room } = await created(new FakeState(), { mode: 'versus', join: false });
      const before = JSON.stringify(await state.storage.get('meta'));
      const res = await room.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: 'p-guest', callsign: 'Guest', ...bad }) }));
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(JSON.stringify(await state.storage.get('meta')), JSON.stringify(bad)).toBe(before);
      expect((await room.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: 'p-guest', callsign: 'Guest' }) }))).status).toBe(200);
    }
  });
  it('the lobby names no kit rule and no seat carries a specials list', async () => {
    const { room } = await created(new FakeState(), { mode: 'versus' });
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    for (const ws of [ws0, ws1]) {
      const l = ofType(ws, 'lobby').at(-1);
      expect(l && 'kit' in l).toBe(false);
      expect(l?.seats.every((s) => !('specials' in s))).toBe(true);
    }
  });
  it('a room persisted with a brigade kit, claims, picks and specials revives as a standard room and mints none of them', async () => {
    const { state } = await created(new FakeState(), { mode: 'versus' });
    const meta = await state.storage.get<Record<string, unknown>>('meta');
    if (!meta) throw new Error('no meta');
    meta.kit = 'brigade';
    meta.claims = [CLAIM, { inf_squad: { sensors: 3 } }];
    meta.picks = [{ mbt_lavi: { firepower: 2 } }, {}];
    meta.owned = [['demo_tzav', 'ugv_recon_dog'], ['demo_tzav']];
    await state.storage.put('meta', meta);
    const room = new MatchRoom(state, env, YIELD);
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    await say(room, ws0, { t: 'ready' });
    await say(room, ws1, { t: 'ready' });
    const c = ofType(ws0, 'start')[0].config;
    expect(c.seats.map((s) => [s.kit, s.tiers, s.unlocks, 'picks' in s])).toEqual([['matched', {}, [], false], ['matched', {}, [], false]]);
    expect(validateConfig(c)).not.toBeNull();
    expect(ofType(ws0, 'lobby').every((l) => !('kit' in l))).toBe(true);
  });
});

describe('hello.from (D6, snapshot S3)', () => {
  type FrameT = { tick: number; cmds: unknown[] };
  const logOf = (ws: FakeSocket): ReturnType<typeof ofType<'log'>> => ofType(ws, 'log');
  const framesOf = (ws: FakeSocket): FrameT[] => logOf(ws).flatMap((l) => l.frames);
  /** A hello that may carry `from`. */
  async function helloFrom(room: MatchRoom, seat: Seat, from?: number, t?: string): Promise<FakeSocket> {
    const ws = openSocket(room);
    await say(room, ws, { t: 'hello', ticket: t ?? (await ticket(seat)), build: BUILD, ...(from === undefined ? {} : { from }) });
    return ws;
  }
  /** Both seats ack every 10 ticks, as clients do (a seat 40 ticks behind stalls the room). */
  const live = new Map<MatchRoom, FakeSocket[]>();
  async function step(n: number, room?: MatchRoom): Promise<void> {
    const r = room ?? [...live.keys()].at(-1);
    for (let left = n; left > 0; left -= 10) {
      await vi.advanceTimersByTimeAsync(Math.min(10, left) * TICK_MS);
      if (!r) continue;
      for (const ws of live.get(r) ?? []) {
        const tick = ofType(ws, 'frame').at(-1)?.tick;
        if (tick !== undefined && ws.closed === null) await say(r, ws, { t: 'ack', tick });
      }
    }
  }
  const halt = (id: number) => ({ kind: 'halt', ids: [id] });
  /** 56 ticks (0..55) with orders at tick 10 and tick 44. Batches: 0..10 and 11..30 (filled: 11..30), 31..44, 45..55 open... see the assertions. */
  async function played(): Promise<{ state: FakeState; room: MatchRoom; ws0: FakeSocket; ws1: FakeSocket }> {
    const r = await running();
    live.clear();
    live.set(r.room, [r.ws0, r.ws1]);
    await step(10);
    await say(r.room, r.ws0, { t: 'cmd', seq: 0, cmd: halt(1) });   // minted at tick 10
    await step(34);
    await say(r.room, r.ws1, { t: 'cmd', seq: 0, cmd: halt(2) });   // minted at tick 44
    await step(12);
    return r;
  }
  const full = async (room: MatchRoom): Promise<FrameT[]> => framesOf(await helloFrom(room, 1));

  it('1. a hello without from gets today\'s log, byte for byte, with no from key (G-5)', async () => {
    const { room } = await played();
    const ws = await helloFrom(room, 1);
    const [text] = ws.sent.filter((t) => t.startsWith('{"t":"log"'));
    const [log] = logOf(ws);
    expect(text).toBe(JSON.stringify({ t: 'log', config: log.config, frames: log.frames, part: 0, parts: 1 }));
    expect(text).not.toContain('"from"');
    expect(log.frames.map((f) => f.tick)).toEqual([...Array(log.frames.length).keys()]);
  });

  it('2. from 0 answers the full log, echoed', async () => {
    const { room } = await played();
    const all = await full(room);
    const ws = await helloFrom(room, 1, 0);
    expect(framesOf(ws)).toEqual(all);
    expect(logOf(ws).every((l) => l.from === 0)).toBe(true);
  });

  it('3. from inside a persisted batch gives exactly the full log from that tick, and echoes it', async () => {
    const { state, room } = await played();
    const all = await full(room);
    const from = 38;
    // The test needs a batch that really spans `from`, with orders on both sides of it.
    const spans = [...state.storage.batches.keys()].some((k) => k < from && from < k + row(state, k).length);
    expect(spans).toBe(true);
    expect(all.filter((f) => f.tick < from && f.cmds.length > 0).length).toBeGreaterThan(0);
    expect(all.filter((f) => f.tick >= from && f.cmds.length > 0).length).toBeGreaterThan(0);
    const ws = await helloFrom(room, 1, from);
    expect(framesOf(ws)).toEqual(all.filter((f) => f.tick >= from));
    expect(framesOf(ws)[0].tick).toBe(from);
    expect(logOf(ws).every((l) => l.from === from)).toBe(true);
  });

  it('4. from inside the open (unflushed) batch: no duplicate, even when a state write flushed a partial row', async () => {
    const { state, room } = await played();
    const all = await full(room);
    const seat1 = await helloFrom(room, 1);   // the live socket of seat 1
    const openFirst = 45;   // the order at tick 44 closed a batch, so 45..55 are open
    expect(state.storage.batches.has(openFirst)).toBe(false);
    await deliverClose(room, seat1, 1006, 'abnormal');   // a state write: it flushes the open batch's partial row
    expect(state.storage.batches.has(openFirst)).toBe(true);
    const from = 50;
    const ws = await helloFrom(room, 1, from);
    const ticks = framesOf(ws).map((f) => f.tick);
    expect(ticks).toEqual(all.filter((f) => f.tick >= from).map((f) => f.tick));
    expect(new Set(ticks).size).toBe(ticks.length);
  });

  it('5. from === st.tick and from > st.tick: one part with no frames', async () => {
    const { room, ws0 } = await played();
    const next = ofType(ws0, 'frame').at(-1)!.tick + 1;
    for (const from of [next, next + 500]) {
      const ws = await helloFrom(room, 1, from);
      expect(logOf(ws)).toHaveLength(1);
      expect(logOf(ws)[0]).toMatchObject({ frames: [], part: 0, parts: 1, from });
    }
  });

  it('6. after an eviction a player back at tick 30 is believed: the room fills up to it, answers one empty part, and goes on at 30 (GH-2958)', async () => {
    const { state, ws1 } = await running();
    await step(30);   // memory only
    expect(ofType(ws1, 'frame').at(-1)?.tick).toBe(29);
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    const back = await helloFrom(revived, 1, 30);
    expect(logOf(back)).toHaveLength(1);
    expect(logOf(back)[0]).toMatchObject({ frames: [], from: 30 });
    const other = await helloFrom(revived, 0, 28);   // it had received two fewer: they are in its log
    expect(framesOf(other)).toEqual([{ tick: 28, cmds: [] }, { tick: 29, cmds: [] }]);
    await step(12);
    for (const ws of [back, other]) expect(ofType(ws, 'frame').map((f) => f.tick)).toEqual([...Array(12).keys()].map((i) => 30 + i));
  });

  it('7. an advisor\'s hello with from, and an ended room\'s replay with from', async () => {
    const { room, ws0 } = await played();
    const all = await full(room);
    const ws1 = await helloFrom(room, 1);   // the live socket of seat 1
    const advTicket = await signTicket(SECRET, { matchId: CODE, seat: 0, player: 'advisor', exp: NOW + 3600 * 1000, role: 'advisor', scope: 'assist' });
    const adv = await helloFrom(room, 0, 38, advTicket);
    expect(framesOf(adv)).toEqual(all.filter((f) => f.tick >= 38));
    expect(logOf(adv).every((l) => l.from === 38)).toBe(true);
    // The ended-room replay: both seats report the same result tick, the room closes itself.
    const tick = 39;
    await say(room, ws0, { t: 'over', tick });
    await say(room, ws1, { t: 'over', tick });
    await vi.advanceTimersByTimeAsync(OVER_CLOSE_MS + TICK_MS);
    expect((await room.fetch(new Request('https://room/state'))).status).toBe(200);
    const late = await helloFrom(room, 1, 38);
    expect(last(late)).toEqual({ t: 'ended', reason: 'over' });
    expect(logOf(late).length).toBeGreaterThan(0);
    expect(framesOf(late).map((f) => f.tick)[0]).toBe(38);
    expect(framesOf(late).every((f) => f.tick >= 38)).toBe(true);
    expect(logOf(late).every((l) => l.from === 38)).toBe(true);
    const lateAll = framesOf(await helloFrom(room, 1));
    expect(lateAll[0].tick).toBe(0);
  });

  it('8. a rejoin half way through a long match reads only the batch rows that can hold its ticks', async () => {
    const { state, room, ws0, ws1 } = await running();
    live.clear();
    live.set(room, [ws0, ws1]);
    await step(2400);
    const from = 1500;
    const keys = [...state.storage.batches.keys()];
    expect(keys).toEqual([...Array(24).keys()].map((i) => i * 100));
    const readsOf = async (f?: number): Promise<{ delta: number; ws: FakeSocket }> => {
      const before = state.storage.rowsRead;
      const ws = await helloFrom(room, 1, f);
      return { delta: state.storage.rowsRead - before, ws };
    };
    const whole = await readsOf();
    const trimmed = await readsOf(from);
    expect(whole.delta).toBe(keys.length);
    expect(trimmed.delta).toBe(9);   // 1500..2300: a row holds at most 100 frames
    expect(trimmed.delta).toBeLessThan(whole.delta / 2);
    expect(framesOf(trimmed.ws).map((f) => f.tick)[0]).toBe(from);
    expect(framesOf(trimmed.ws).map((f) => f.tick)).toEqual(framesOf(whole.ws).filter((f) => f.tick >= from).map((f) => f.tick));
  }, 5_000);   // measured 0.2 s
});

describe('the room mints the snapshot cadence and learns agreed digests (snapshot S3)', () => {
  const startOf = (ws: FakeSocket): Extract<ServerMsg, { t: 'start' }> | undefined => ofType(ws, 'start').at(0);
  /** `n` ticks, both seats acking every ten as clients do (a seat 40 ticks behind stalls the room). */
  async function run(room: MatchRoom, socks: FakeSocket[], n: number): Promise<void> {
    for (let left = n; left > 0; left -= 10) {
      await vi.advanceTimersByTimeAsync(Math.min(10, left) * TICK_MS);
      for (const ws of socks) {
        const tick = ofType(ws, 'frame').at(-1)?.tick;
        if (tick !== undefined && ws.closed === null) await say(room, ws, { t: 'ack', tick });
      }
    }
  }
  const agreedOf = (room: MatchRoom): Map<number, number> => (room as unknown as { agreedDigests: Map<number, number> }).agreedDigests;

  it('the minted start config carries snapshotEveryTicks 1200', async () => {
    const { ws0 } = await running();
    expect(startOf(ws0)?.config.snapshotEveryTicks).toBe(1200);
  });

  it('the snapshotEveryTicks option makes it 40; 0 turns it off; an odd value falls back to 1200', async () => {
    expect(startOf((await running({ snapshotEveryTicks: 40 })).ws0)?.config.snapshotEveryTicks).toBe(40);
    expect(startOf((await running({ snapshotEveryTicks: 0 })).ws0)?.config.snapshotEveryTicks).toBe(0);
    expect(startOf((await running({ snapshotEveryTicks: 30 })).ws0)?.config.snapshotEveryTicks).toBe(1200);
    expect(startOf((await running({ snapshotEveryTicks: 72_020 })).ws0)?.config.snapshotEveryTicks).toBe(1200);
    expect(startOf((await running({ snapshotEveryTicks: -40 })).ws0)?.config.snapshotEveryTicks).toBe(1200);
  });

  it('an agreed effect leaves both seats\' sockets open and unretired, and writes no row', async () => {
    const { state, room, ws0, ws1 } = await running({ snapshotEveryTicks: 40 });
    await run(room, [ws0, ws1], 45);
    const before = state.storage.rowsWritten;
    await say(room, ws0, { t: 'hash', tick: 39, h: 5 });
    await say(room, ws1, { t: 'hash', tick: 39, h: 5 });
    expect(agreedOf(room).get(39)).toBe(5);   // the effect really arrived
    expect(state.storage.rowsWritten - before).toBe(0);
    for (const ws of [ws0, ws1]) expect(ws.closed).toBeNull();
    expect(ofType(ws0, 'hashOk').at(-1)).toEqual({ t: 'hashOk', tick: 39 });
    // A seat's socket still speaks for its seat: a later order is accepted, not dropped by a retired socket.
    await say(room, ws0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1] } });
    expect(ofType(ws0, 'error')).toEqual([]);
  });

  it('keeps the agreed digest of the two newest snapshot ticks only (memory, three agreements -> two entries)', async () => {
    const { room, ws0, ws1 } = await running({ snapshotEveryTicks: 40 });
    await run(room, [ws0, ws1], 125);
    for (const [tick, h] of [[39, 111], [79, -559038737], [119, 333]] as const) {
      await say(room, ws0, { t: 'hash', tick, h });
      await say(room, ws1, { t: 'hash', tick, h });
    }
    expect([...agreedOf(room).entries()]).toEqual([[79, -559038737], [119, 333]]);
  });
});

describe('snapshot upload (snapshot S3)', () => {
  // Every case below measured under 0.05 s (the room runs on fake timers), so each carries a 2 s bound.
  /** 0xdeadbeef: above 2^31 on purpose, so the signed hash and the u32 header word are different numbers. */
  const DIGEST = 3735928559;
  const HASH = -559038737;
  const OPTS = { ...YIELD, snapshotEveryTicks: 40 };
  type Rig = { state: FakeState; room: MatchRoom; ws0: FakeSocket; ws1: FakeSocket; db?: ReturnType<typeof openTestD1> };

  /** `n` ticks, both seats acking every ten as clients do (a seat 40 ticks behind stalls the room). */
  async function run(room: MatchRoom, socks: FakeSocket[], n: number): Promise<void> {
    for (let left = n; left > 0; left -= 10) {
      await vi.advanceTimersByTimeAsync(Math.min(10, left) * TICK_MS);
      for (const ws of socks) {
        const tick = ofType(ws, 'frame').at(-1)?.tick;
        if (tick !== undefined && ws.closed === null) await say(room, ws, { t: 'ack', tick });
      }
    }
  }
  /** Runs until the room has minted past `tick`. */
  async function reach(r: { room: MatchRoom; ws0: FakeSocket; ws1: FakeSocket }, tick: number): Promise<void> {
    while ((ofType(r.ws0, 'frame').at(-1)?.tick ?? -1) < tick + 2) await run(r.room, [r.ws0, r.ws1], 10);
  }
  /** The test D1 with every statement taking `hops` microtask turns, so a write the room forgot to await is still unwritten when its handler returns. */
  function slowD1(inner: ReturnType<typeof openTestD1>, hops = 200): D1Like {
    const slow = async (): Promise<void> => { for (let i = 0; i < hops; i++) await Promise.resolve(); };
    const wrap = (st: ReturnType<D1Like['prepare']>): ReturnType<D1Like['prepare']> => ({
      bind: (...v) => wrap(st.bind(...v)),
      run: async () => { await slow(); return st.run(); },
      all: async <T,>() => { await slow(); return st.all<T>(); },
      first: async <T,>() => { await slow(); return st.first<T>(); },
    });
    return { prepare: (sql) => wrap(inner.prepare(sql)), batch: (ss) => inner.batch(ss) };
  }
  async function rig(opts: CreateOpts & { slow?: boolean } = {}): Promise<Rig> {
    const db = openTestD1();
    const r = await running({ ...OPTS, db: opts.slow ? slowD1(db) : db, ...opts });
    return { ...r, db };
  }
  async function agree(r: Rig, tick: number, h = HASH): Promise<void> {
    await say(r.room, r.ws0, { t: 'hash', tick, h });
    await say(r.room, r.ws1, { t: 'hash', tick, h });
  }
  /** The compressed body for a tick; `fill` varies the inflated bytes, `digest` the header's match digest. */
  const bodyFor = (tick: number, fill = 1, digest = DIGEST): Promise<Uint8Array> => gzip(snapshotBytes({ frameTick: tick, matchDigest: digest, fill }));
  /** The same inflated bytes in a different gzip wrapper (the header's mtime word), so seat 0's and seat 1's bodies can be told apart. */
  const rewrapped = (gz: Uint8Array): Uint8Array => { const c = gz.slice(); c[4] = 1; return c; };
  interface PostOver { authorization?: string | null; tick?: string | null; headers?: Record<string, string> }
  async function post(room: MatchRoom, seat: Seat, tick: number, payload: BodyInit | Uint8Array, over: PostOver = {}): Promise<Response> {
    const authorization = over.authorization === undefined ? `Bearer ${await ticket(seat)}` : over.authorization;
    const headers: Record<string, string> = { ...(authorization === null ? {} : { authorization }), ...(over.tick === null ? {} : { 'x-snapshot-tick': over.tick ?? String(tick) }), ...over.headers };
    return room.fetch(new Request('https://room/snapshot', { method: 'POST', headers, body: payload as BodyInit, duplex: 'half' } as RequestInit));
  }
  const d1Rows = (r: Rig): unknown[] => r.db!.raw.prepare('SELECT code, tick, kind, sha_a, sha_b, digest FROM match_snap_mismatch ORDER BY tick').all();
  const shaOf = (tick: number, fill = 1): Promise<string> => sha256Hex(snapshotBytes({ frameTick: tick, matchDigest: DIGEST, fill }));
  const bookOf = (room: MatchRoom): PendingBook => (room as unknown as { pending: PendingBook }).pending;
  const reservedOf = (room: MatchRoom): ReservationBook => (room as unknown as { reserved: ReservationBook }).reserved;
  const text = async (res: Response): Promise<string> => res.text();
  /** Every refusal writes no row and keeps whatever snapshot was stored. */
  async function refused(r: Rig, tick: number, payload: BodyInit | Uint8Array, status: number, why: string, over: PostOver = {}, seat: Seat = 0): Promise<void> {
    const rows = r.state.storage.rowsWritten;
    const kept = r.state.storage.snapshotRow;
    const res = await post(r.room, seat, tick, payload, over);
    expect([res.status, await text(res)]).toEqual([status, why]);
    expect(r.state.storage.rowsWritten).toBe(rows);
    expect(r.state.storage.snapshotRow).toEqual(kept);
  }

  it('accept, agreed first: both seats hash tick 39, then both upload (202 then 201); one row with the tick, SHA, digest and seat 0\'s bytes', async () => {
    const r = await rig();
    await run(r.room, [r.ws0, r.ws1], 45);
    await agree(r, 39);
    const rows = r.state.storage.rowsWritten;
    const gz0 = await bodyFor(39);
    const gz1 = rewrapped(gz0);
    expect((await post(r.room, 0, 39, gz0)).status).toBe(202);
    expect(r.state.storage.snapshotRow).toBeNull();
    expect((await post(r.room, 1, 39, gz1)).status).toBe(201);
    const row = r.state.storage.snapshotRow;
    expect(row).toMatchObject({ frame_tick: 39, sha: await shaOf(39), digest: DIGEST });
    expect(new Uint8Array(row!.bytes)).toEqual(gz0);
    expect(new Uint8Array(row!.bytes)).not.toEqual(gz1);
    expect(r.state.storage.rowsWritten - rows).toBe(2);   // the frames up to it (GH-2958), then the snapshot
    expect(bookOf(r.room).ticks()).toEqual([]);
  }, 2_000);

  it('accept, agreed last: both upload (202, 202), then the hash pair agrees and the row is written inside apply', async () => {
    const r = await rig();
    await run(r.room, [r.ws0, r.ws1], 45);
    const rows = r.state.storage.rowsWritten;
    expect((await post(r.room, 0, 39, await bodyFor(39))).status).toBe(202);
    expect((await post(r.room, 1, 39, await bodyFor(39))).status).toBe(202);
    expect(r.state.storage.rowsWritten).toBe(rows);
    await say(r.room, r.ws0, { t: 'hash', tick: 39, h: HASH });
    expect(r.state.storage.snapshotRow).toBeNull();
    await say(r.room, r.ws1, { t: 'hash', tick: 39, h: HASH });
    expect(r.state.storage.snapshotRow).toMatchObject({ frame_tick: 39, sha: await shaOf(39), digest: DIGEST });
    expect(r.state.storage.rowsWritten - rows).toBe(2);   // the frames up to it (GH-2958), then the snapshot
  }, 2_000);

  it('one seat only: 202, then no row after 200 more ticks; the book never exceeds two ticks', async () => {
    const r = await rig();
    await run(r.room, [r.ws0, r.ws1], 45);
    const rows = r.state.storage.rowsWritten;
    expect((await post(r.room, 0, 39, await bodyFor(39))).status).toBe(202);
    expect(r.state.storage.rowsWritten).toBe(rows);
    for (const tick of [79, 119, 159, 199, 239]) {
      await reach(r, tick);
      await agree(r, tick - 40);
      expect((await post(r.room, 0, tick, await bodyFor(tick))).status).toBe(202);
      expect(bookOf(r.room).ticks().length).toBeLessThanOrEqual(2);
    }
    expect(bookOf(r.room).ticks()).toEqual([199, 239]);
    expect(r.state.storage.snapshotRow).toBeNull();
  }, 2_000);

  it('SHA mismatch: 409, no DO row, the previous row kept, one D1 row of kind sha with both SHAs; the fourth in one instance writes no D1 row', async () => {
    const r = await rig();
    await run(r.room, [r.ws0, r.ws1], 45);
    await agree(r, 39);
    await post(r.room, 0, 39, await bodyFor(39));
    expect((await post(r.room, 1, 39, await bodyFor(39))).status).toBe(201);
    const kept = r.state.storage.snapshotRow;
    await reach(r, 79);
    expect((await post(r.room, 0, 79, await bodyFor(79, 1))).status).toBe(202);
    const rows = r.state.storage.rowsWritten;
    const res = await post(r.room, 1, 79, await bodyFor(79, 2));
    expect([res.status, await text(res)]).toEqual([409, 'mismatch']);
    expect(r.state.storage.rowsWritten).toBe(rows);
    expect(r.state.storage.snapshotRow).toEqual(kept);
    expect(bookOf(r.room).ticks()).toEqual([]);
    expect(d1Rows(r)).toEqual([{ code: CODE, tick: 79, kind: 'sha', sha_a: await shaOf(79, 1), sha_b: await shaOf(79, 2), digest: DIGEST }]);
    for (const tick of [119, 159]) {
      await reach(r, tick);
      await post(r.room, 0, tick, await bodyFor(tick, 1));
      expect((await post(r.room, 1, tick, await bodyFor(tick, 2))).status).toBe(409);
    }
    expect(d1Rows(r).length).toBe(3);
    await reach(r, 199);
    await post(r.room, 0, 199, await bodyFor(199, 1));
    expect((await post(r.room, 1, 199, await bodyFor(199, 2))).status).toBe(409);
    expect(d1Rows(r).length).toBe(3);   // the bound is three a room, and the fourth is still refused
    expect(r.state.storage.snapshotRow).toEqual(kept);
  }, 2_000);

  it('digest mismatch (same bytes, header digest differs from the agreed one): 409 and a D1 row of kind digest', async () => {
    const r = await rig();
    await run(r.room, [r.ws0, r.ws1], 45);
    await agree(r, 39);
    const rows = r.state.storage.rowsWritten;
    const bad = await bodyFor(39, 1, 0x12345678);
    expect((await post(r.room, 0, 39, bad)).status).toBe(202);
    expect((await post(r.room, 1, 39, bad)).status).toBe(409);
    expect(r.state.storage.rowsWritten).toBe(rows);
    expect(r.state.storage.snapshotRow).toBeNull();
    const sha = await sha256Hex(snapshotBytes({ frameTick: 39, matchDigest: 0x12345678, fill: 1 }));
    expect(d1Rows(r)).toEqual([{ code: CODE, tick: 39, kind: 'digest', sha_a: sha, sha_b: sha, digest: 0x12345678 }]);
  }, 2_000);

  it('digest mismatch found when the hash pair agrees last: the D1 row is written before apply returns', async () => {
    const r = await rig({ slow: true });
    await run(r.room, [r.ws0, r.ws1], 45);
    const bad = await bodyFor(39, 1, 0x12345678);
    await post(r.room, 0, 39, bad);
    await post(r.room, 1, 39, bad);
    await say(r.room, r.ws0, { t: 'hash', tick: 39, h: HASH });
    await say(r.room, r.ws1, { t: 'hash', tick: 39, h: HASH });
    expect(d1Rows(r).map((x) => (x as { kind: string }).kind)).toEqual(['digest']);
    expect(r.state.storage.snapshotRow).toBeNull();
    expect(bookOf(r.room).ticks()).toEqual([]);
  }, 2_000);

  describe('sizes and bad bytes', () => {
    /** Valid gzip of exactly `size` bytes: incompressible filler from a fixed xorshift, its length tuned until the gzip is that long. */
    async function gzipOfSize(tick: number, size: number): Promise<Uint8Array> {
      let n = size - 80;
      for (let i = 0; i < 12; i++) {
        const raw = snapshotBytes({ frameTick: tick, matchDigest: DIGEST, length: n });
        let x = 0x9e3779b9;
        for (let j = 22; j < raw.length; j++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; raw[j] = x & 255; }
        const gz = await gzip(raw);
        if (gz.length === size) return gz;
        n += size - gz.length;
      }
      throw new Error('no gzip of that size');
    }

    it('a declared Content-Length of 64 KiB + 1 is 413 before the body is read; an undeclared 64 KiB + 1 is 413; exactly 64 KiB of valid gzip is admitted', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      let pulled = false;
      const unread = new ReadableStream<Uint8Array>({ pull(c) { pulled = true; c.enqueue(new Uint8Array(10)); c.close(); } }, { highWaterMark: 0 });
      // These steps test the size caps, not the one attempt a seat and tick gets: each starts with its slot free.
      await refused(r, 39, unread, 413, 'too_large', { headers: { 'content-length': '65537' } });
      expect(pulled).toBe(false);
      reservedOf(r.room).clear();
      await refused(r, 39, new Uint8Array(65537), 413, 'too_large');
      expect(bookOf(r.room).ticks()).toEqual([]);
      reservedOf(r.room).clear();
      const exact = await gzipOfSize(39, 65536);
      expect(exact.length).toBe(65536);
      expect((await post(r.room, 0, 39, exact, { headers: { 'content-length': '65536' } })).status).toBe(202);
      expect(bookOf(r.room).has(0, 39)).toBe(true);
    }, 2_000);

    it('a decompression bomb is 413; not gzip, an empty body, a wrong magic, a wrong format and a header tick that is not the declared one are 400', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      // These cases test what each body is refused for, not the one attempt a seat and tick gets: each starts with its slot free.
      const refusedFresh: typeof refused = (...a) => { reservedOf(r.room).clear(); return refused(...a); };
      // The largest bomb the 64 KiB compressed cap admits (about 64 MiB inflated), not a token one.
      const max = maxSizeBomb();
      expect(max.byteLength).toBeGreaterThan(60_000);
      expect(max.byteLength).toBeLessThanOrEqual(65_536);
      await refusedFresh(r, 39, max, 413, 'too_large');
      await refusedFresh(r, 39, new TextEncoder().encode('this is not gzip'), 400, 'bad_gzip');
      await refusedFresh(r, 39, new Uint8Array(0), 400, 'bad_gzip');
      const magic = snapshotBytes({ frameTick: 39, matchDigest: DIGEST }); magic[0] = 0x58;
      await refusedFresh(r, 39, await gzip(magic), 400, 'bad snapshot');
      const format = snapshotBytes({ frameTick: 39, matchDigest: DIGEST }); format[4] = 2;
      await refusedFresh(r, 39, await gzip(format), 400, 'bad snapshot');
      await refusedFresh(r, 39, await gzip(snapshotBytes({ frameTick: 79, matchDigest: DIGEST })), 400, 'bad snapshot');
      await refusedFresh(r, 39, await gzip(new Uint8Array(10)), 400, 'bad snapshot');
      expect(bookOf(r.room).ticks()).toEqual([]);
    }, 2_000);

    it('a missing, non-numeric, signed, fractional or padded X-Snapshot-Tick is 400', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      const gz = await bodyFor(39);
      for (const t of [null, '', 'abc', '-39', '39.0', '039', '0x27', '12345678901']) await refused(r, 39, gz, 400, 'bad request', { tick: t });
    }, 2_000);
  });

  describe('who may upload', () => {
    it('an advisor ticket, another match\'s seat ticket and an expired ticket are 403; no or a malformed Authorization is 401; a bad ticket is 403', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      const gz = await bodyFor(39);
      const advisor = await signTicket(SECRET, { matchId: CODE, seat: 0, player: 'advisor', exp: NOW + 3600 * 1000, role: 'advisor', scope: 'assist' });
      await refused(r, 39, gz, 403, 'forbidden', { authorization: `Bearer ${advisor}` });
      await refused(r, 39, gz, 403, 'forbidden', { authorization: `Bearer ${await ticket(0, 'ZZZZZZ')}` });
      await refused(r, 39, gz, 403, 'forbidden', { authorization: `Bearer ${await signTicket(SECRET, { matchId: CODE, seat: 0, player: 'p-host', exp: NOW - 1 })}` });
      await refused(r, 39, gz, 403, 'forbidden', { authorization: 'Bearer garbage' });
      await refused(r, 39, gz, 403, 'forbidden', { authorization: `Bearer ${await signTicket('another-secret', { matchId: CODE, seat: 0, player: 'p-host', exp: NOW + 3600 * 1000 })}` });
      await refused(r, 39, gz, 401, 'unauthorized', { authorization: null });
      await refused(r, 39, gz, 401, 'unauthorized', { authorization: `Basic ${await ticket(0)}` });
      await refused(r, 39, gz, 401, 'unauthorized', { authorization: await ticket(0) });
      await refused(r, 39, gz, 401, 'unauthorized', { authorization: 'Bearer' });
      // The scheme is `Bearer` and one space, exactly: the same valid ticket under another case is refused unread.
      await refused(r, 39, gz, 401, 'unauthorized', { authorization: `bearer ${await ticket(0)}` });
      await refused(r, 39, gz, 401, 'unauthorized', { authorization: `BEARER ${await ticket(0)}` });
      await refused(r, 39, gz, 403, 'forbidden', { authorization: `Bearer  ${await ticket(0)}` });
      expect(bookOf(r.room).ticks()).toEqual([]);
    }, 2_000);
  });

  describe('which tick', () => {
    it('a tick that is not on the cadence, not yet minted, equal to the stored one, older than the window, or a repeat from the same seat is 409', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      const gz = (t: number): Promise<Uint8Array> => bodyFor(t);
      await refused(r, 40, await gz(40), 409, 'stale');          // not a snapshot tick
      await refused(r, 79, await gz(79), 409, 'stale');          // not yet minted
      await refused(r, 45, await gz(45), 409, 'stale');          // the room's own tick, not on the cadence either
      // equal to the stored tick
      await agree(r, 39);
      await post(r.room, 0, 39, await gz(39));
      expect((await post(r.room, 1, 39, await gz(39))).status).toBe(201);
      await refused(r, 39, await gz(39), 409, 'stale');
      await refused(r, 39, await gz(39), 409, 'stale', {}, 1);
      // older than the window: the room is at ~130, so the window is 119 and 79
      await reach(r, 129);
      await refused(r, 39, await gz(39), 409, 'stale');
      // a duplicate from the same seat for a tick in the window
      expect((await post(r.room, 0, 79, await gz(79))).status).toBe(202);
      await refused(r, 79, await gz(79), 409, 'duplicate');
      // and the window's edge, 79, was in
      expect(bookOf(r.room).has(0, 79)).toBe(true);
    }, 2_000);
  });

  describe('lifecycle', () => {
    it('a lobby, an ended room and a room with cadence 0 are 409 not_running', async () => {
      const lobby = await created(new FakeState(), OPTS);
      const gz = await bodyFor(39);
      let res = await post(lobby.room, 0, 39, gz);
      expect([res.status, await text(res)]).toEqual([409, 'not_running']);
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      await say(r.room, r.ws1, { t: 'bye' });
      res = await post(r.room, 0, 39, gz);
      expect([res.status, await text(res)]).toEqual([409, 'not_running']);
      expect(r.state.storage.snapshotRow).toBeNull();
      const off = await rig({ snapshotEveryTicks: 0 });
      await run(off.room, [off.ws0, off.ws1], 45);
      res = await post(off.room, 0, 39, gz);
      expect([res.status, await text(res)]).toEqual([409, 'not_running']);
    }, 2_000);

    it('a code with no room is 404 and touches no storage at all', async () => {
      const state = new FakeState();
      const room = new MatchRoom(state, env, OPTS);
      const res = await post(room, 0, 39, await bodyFor(39));
      expect(res.status).toBe(404);
      expect(state.storage.hasTable).toBe(false);
      expect(state.storage.hasSnapshotTable).toBe(false);
      expect(state.storage.kv.size).toBe(0);
      expect(state.storage.rowsWritten).toBe(0);
      expect(state.storage.alarmAt).toBeNull();
    });

    it('a room made before the snapshot table gets it when it loads, and then accepts a snapshot; /create makes it for a new room', async () => {
      const r = await rig();
      expect(r.state.storage.hasSnapshotTable).toBe(true);
      (r.state.storage as unknown as { snapshotTable: boolean }).snapshotTable = false;
      evict();
      const revived = new MatchRoom(r.state, { ...env, DB: r.db } as Env, OPTS);
      await revived.fetch(new Request('https://room/state'));
      expect(r.state.storage.hasSnapshotTable).toBe(true);
      const [ws0, ws1] = await comeBack(revived);
      await run(revived, [ws0, ws1], 45);
      await say(revived, ws0, { t: 'hash', tick: 39, h: HASH });
      await say(revived, ws1, { t: 'hash', tick: 39, h: HASH });
      await post(revived, 0, 39, await bodyFor(39));
      expect((await post(revived, 1, 39, await bodyFor(39))).status).toBe(201);
    }, 2_000);

    it('the wipe clears the book, the agreed digests and the stored tick; the same instance can make the code again', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      await agree(r, 39);
      await post(r.room, 0, 39, await bodyFor(39));
      await post(r.room, 1, 39, await bodyFor(39));
      await say(r.room, r.ws1, { t: 'bye' });
      vi.setSystemTime(Date.now() + PURGE_AFTER_MS);
      await deliverAlarm(r.room, r.state.storage);
      expect(r.state.storage.hasSnapshotTable).toBe(false);
      expect(r.state.storage.snapshotRow).toBeNull();
      const inner = r.room as unknown as { storedTick: number; agreedDigests: Map<number, number>; snapshotStoreReady: boolean };
      expect([inner.storedTick, inner.agreedDigests.size, inner.snapshotStoreReady, bookOf(r.room).ticks()]).toEqual([-1, 0, false, []]);
      const again = await r.room.fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ code: CODE, matchId: CODE, build: BUILD, player: 'p' }) }));
      expect(again.status).toBe(200);
      expect(r.state.storage.hasSnapshotTable).toBe(true);
    }, 2_000);

    it('a Content-Length that is not a plain decimal within the cap (signed, hex, exponent, zero-padded, blank, a fraction, too long) is 413 before the body is read; plain decimals pass', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      for (const bad of ['-1', '+5', '0x10', '1e3', '', '1.5', '007', '12345678901', 'abc', '65537']) {
        let pulled = false;
        const unread = new ReadableStream<Uint8Array>({ pull(c) { pulled = true; c.enqueue(new Uint8Array(10)); c.close(); } }, { highWaterMark: 0 });
        reservedOf(r.room).clear();   // this loop tests the header, not the one attempt a seat and tick gets
        await refused(r, 39, unread, 413, 'too_large', { headers: { 'content-length': bad } });
        expect([bad, pulled]).toEqual([bad, false]);
      }
      const gz = await bodyFor(39);
      for (const ok of ['0', String(gz.length), '65536']) {
        const res = await post(r.room, 0, 39, gz, { headers: { 'content-length': ok } });
        expect([ok, res.status === 413]).toEqual([ok, false]);
        bookOf(r.room).clear();
        reservedOf(r.room).clear();
      }
    }, 2_000);
  });

  it('race: two uploads from the same seat for the same tick, started together, record one and refuse the other as a duplicate', async () => {
    const r = await rig();
    await run(r.room, [r.ws0, r.ws1], 45);
    await agree(r, 39);
    const gz = await bodyFor(39);
    const both = await Promise.all([post(r.room, 0, 39, gz), post(r.room, 0, 39, gz)]);
    expect(both.map((x) => x.status).sort()).toEqual([202, 409]);
    expect(await text(both.find((x) => x.status === 409)!)).toBe('duplicate');
    expect(bookOf(r.room).ticks()).toEqual([39]);
    expect((await post(r.room, 1, 39, gz)).status).toBe(201);
  }, 2_000);

  describe('one inflate a seat and tick (security review)', () => {
    /** Counts the decompressors the room builds while `fn` runs. */
    async function inflates<T>(fn: () => Promise<T>): Promise<{ result: T; n: number }> {
      const real = globalThis.DecompressionStream;
      let n = 0;
      globalThis.DecompressionStream = class Counting extends real { constructor(fmt: CompressionFormat) { super(fmt); n++; } } as typeof DecompressionStream;
      try { return { result: await fn(), n }; } finally { globalThis.DecompressionStream = real; }
    }

    it('ten uploads of one seat and tick, every body still unread when the rest have been admitted: one is inflated and held, nine are 409 duplicate', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      const gz = await bodyFor(39);
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      let pulled = 0;
      const parkedBody = (): ReadableStream<Uint8Array> => new ReadableStream<Uint8Array>({ async pull(c) { pulled++; await gate; c.enqueue(gz); c.close(); } }, { highWaterMark: 0 });
      const { result, n } = await inflates(async () => {
        const all = Array.from({ length: 10 }, () => post(r.room, 0, 39, parkedBody()));
        // The ticket check is a real (macrotask) await: let every upload reach the room before any body arrives.
        for (let i = 0; i < 200 && pulled < 1; i++) await realImmediate();
        for (let i = 0; i < 50; i++) await realImmediate();
        release();
        return Promise.all(all);
      });
      expect(n).toBe(1);
      expect(result.map((x) => x.status).sort()).toEqual([202, 409, 409, 409, 409, 409, 409, 409, 409, 409]);
      for (const x of result.filter((y) => y.status === 409)) expect(await text(x)).toBe('duplicate');
    }, 2_000);

    it('a refusal after the reservation spends it: a bad-header upload, then a good one for the same seat and tick, is 409 duplicate and is not inflated', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      await refused(r, 39, await gzip(snapshotBytes({ frameTick: 79, matchDigest: DIGEST })), 400, 'bad snapshot');
      const good = await bodyFor(39);
      const { result, n } = await inflates(() => post(r.room, 0, 39, good));
      expect([result.status, await text(result)]).toEqual([409, 'duplicate']);
      expect(n).toBe(0);
      // The other seat's slot for that tick is its own.
      expect((await post(r.room, 1, 39, await bodyFor(39))).status).toBe(202);
    }, 2_000);

    it('every kind of refusal spends the slot: not gzip, too large and a wrong format each make the next upload for that seat and tick a 409', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      await reach(r, 79);
      await refused(r, 39, new TextEncoder().encode('this is not gzip'), 400, 'bad_gzip');
      await refused(r, 39, await bodyFor(39), 409, 'duplicate');
      await refused(r, 79, new Uint8Array(65537), 413, 'too_large');
      await refused(r, 79, await bodyFor(79), 409, 'duplicate');
      const format = snapshotBytes({ frameTick: 39, matchDigest: DIGEST }); format[4] = 2;
      await refused(r, 39, await gzip(format), 400, 'bad snapshot', {}, 1);
      await refused(r, 39, await bodyFor(39), 409, 'duplicate', {}, 1);
    }, 2_000);

    it('a mismatch spends the slots too: after it, neither seat can upload that tick again', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      expect((await post(r.room, 0, 39, await bodyFor(39, 1))).status).toBe(202);
      expect((await post(r.room, 1, 39, await bodyFor(39, 2))).status).toBe(409);
      expect(bookOf(r.room).ticks()).toEqual([]);
      await refused(r, 39, await bodyFor(39, 1), 409, 'duplicate', {}, 0);
      await refused(r, 39, await bodyFor(39, 1), 409, 'duplicate', {}, 1);
      expect(r.state.storage.snapshotRow).toBeNull();
    }, 2_000);

    it('the reservations are kept for the two newest ticks only, and the wipe clears them', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      for (const tick of [39, 79, 119]) {
        await reach(r, tick);
        expect((await post(r.room, 0, tick, await bodyFor(tick))).status).toBe(202);
      }
      expect(reservedOf(r.room).ticks()).toEqual([79, 119]);
      await say(r.room, r.ws1, { t: 'bye' });
      vi.setSystemTime(Date.now() + PURGE_AFTER_MS);
      await deliverAlarm(r.room, r.state.storage);
      expect(reservedOf(r.room).ticks()).toEqual([]);
    }, 2_000);
  });

  describe('the checks a write depends on run again after the last await (G-6)', () => {
    /** A request body that stays unread until `open()`: the upload is parked in `readCapped`, and the room can change under it. */
    function parked(gz: Uint8Array): { body: ReadableStream<Uint8Array>; open: () => void; reading: () => Promise<void> } {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      let markPulled: () => void = () => undefined;
      const pulledP = new Promise<void>((resolve) => { markPulled = resolve; });
      const body = new ReadableStream<Uint8Array>({ async pull(c) { markPulled(); await gate; c.enqueue(gz); c.close(); } }, { highWaterMark: 0 });
      // The ticket check is a real async crypto call of unbounded duration, so wait for the event itself (the first pull
      // of the body), never for a count of turns; a hang is caught by the test's own timeout.
      const reading = (): Promise<void> => pulledP;
      return { body, open: release, reading };
    }
    /** Seat 0's upload for tick 39 parked mid-body; `change` alters the room; then the body arrives. */
    async function parkedThen(r: Rig, change: () => Promise<void>): Promise<{ res: Response; rows: number }> {
      const p = parked(await bodyFor(39));
      const inflight = post(r.room, 0, 39, p.body);
      await p.reading();
      await change();
      const rows = r.state.storage.rowsWritten;
      p.open();
      return { res: await inflight, rows };
    }

    it('check 6, storedTick: another pair\'s accept of tick 79 lands during the body read, so tick 39 is 409 stale and records nothing', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      const { res, rows } = await parkedThen(r, async () => {
        await reach(r, 79);
        await agree(r, 79);
        await post(r.room, 0, 79, await bodyFor(79));
        expect((await post(r.room, 1, 79, await bodyFor(79))).status).toBe(201);
      });
      expect([res.status, await text(res)]).toEqual([409, 'stale']);
      expect(r.state.storage.rowsWritten).toBe(rows);
      expect(r.state.storage.snapshotRow).toMatchObject({ frame_tick: 79 });
      expect(bookOf(r.room).ticks()).toEqual([]);
    }, 2_000);

    it('check 6, the window: the room ticks past tick 39\'s window during the body read, so it is 409 stale and records nothing', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      const { res, rows } = await parkedThen(r, async () => { await reach(r, 129); });
      expect([res.status, await text(res)]).toEqual([409, 'stale']);
      expect(r.state.storage.rowsWritten).toBe(rows);
      expect(r.state.storage.snapshotRow).toBeNull();
      expect(bookOf(r.room).ticks()).toEqual([]);
    }, 2_000);

    it('check 4: the room ends during the body read, so the upload is 409 not_running and records nothing', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      await agree(r, 39);
      const { res, rows } = await parkedThen(r, async () => { await say(r.room, r.ws1, { t: 'bye' }); });
      expect([res.status, await text(res)]).toEqual([409, 'not_running']);
      expect(r.state.storage.rowsWritten).toBe(rows);
      expect(r.state.storage.snapshotRow).toBeNull();
      expect(bookOf(r.room).ticks()).toEqual([]);
    }, 2_000);
  });

  describe('agreed last settles without re-running the admission (settleSnapshot)', () => {
    it('a pair whose tick has left the window by the time the hashes agree is still stored, as it is above storedTick', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      expect((await post(r.room, 0, 39, await bodyFor(39))).status).toBe(202);
      expect((await post(r.room, 1, 39, await bodyFor(39))).status).toBe(202);
      await reach(r, 129);   // tick 39 is now outside the two newest snapshot ticks: a fresh upload of it is stale
      expect([(await post(r.room, 0, 39, await bodyFor(39))).status]).toEqual([409]);
      await agree(r, 39);
      expect(r.state.storage.snapshotRow).toMatchObject({ frame_tick: 39, sha: await shaOf(39), digest: DIGEST });
      expect(bookOf(r.room).ticks()).toEqual([]);
    }, 2_000);

    it('nothing at or below storedTick stays pending: the accept of tick 79 drops tick 39\'s uploads, and a late agreement of 39 stores nothing', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      await post(r.room, 0, 39, await bodyFor(39));
      await post(r.room, 1, 39, await bodyFor(39));
      await reach(r, 79);
      await agree(r, 79);
      await post(r.room, 0, 79, await bodyFor(79));
      expect((await post(r.room, 1, 79, await bodyFor(79))).status).toBe(201);
      expect(bookOf(r.room).ticks()).toEqual([]);
      const rows = r.state.storage.rowsWritten;
      await agree(r, 39);   // room-core ignores a hash at or below the last compared tick
      expect(r.state.storage.snapshotRow).toMatchObject({ frame_tick: 79 });
      expect(r.state.storage.rowsWritten).toBe(rows);
    }, 2_000);
  });

  describe('a snapshot row the storage refuses', () => {
    it('agreed last: the hash pair completes without a rejection, the failure is logged, the uploads stay in the book, and a later cadence stores once the write works', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      await post(r.room, 0, 39, await bodyFor(39));
      await post(r.room, 1, 39, await bodyFor(39));
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const unhandled: unknown[] = [];
      const onUnhandled = (e: unknown): void => { unhandled.push(e); };
      process.on('unhandledRejection', onUnhandled);
      try {
        r.state.storage.failSnapshotPut = true;
        await say(r.room, r.ws0, { t: 'hash', tick: 39, h: HASH });
        await expect(say(r.room, r.ws1, { t: 'hash', tick: 39, h: HASH })).resolves.toBeUndefined();
        for (let i = 0; i < 20; i++) await realImmediate();
        expect(errors.mock.calls.map((c) => c[0])).toEqual(['MatchRoom: snapshot settle failed']);
        expect(unhandled).toEqual([]);
        expect(ofType(r.ws0, 'hashOk').map((m) => m.tick)).toContain(39);
        expect(r.state.storage.snapshotRow).toBeNull();
        expect(bookOf(r.room).ticks()).toEqual([39]);
        // The room is still a room: its next cadence is accepted once the write works.
        r.state.storage.failSnapshotPut = false;
        await reach(r, 79);
        await agree(r, 79);
        await post(r.room, 0, 79, await bodyFor(79));
        expect((await post(r.room, 1, 79, await bodyFor(79))).status).toBe(201);
      } finally {
        process.off('unhandledRejection', onUnhandled);
        errors.mockRestore();
      }
    }, 2_000);
    it('agreed first: the upload that completes the pair is answered 500 store failed, the failure is logged, no row is written, and the next cadence stores', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      await agree(r, 39);
      expect((await post(r.room, 0, 39, await bodyFor(39))).status).toBe(202);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        r.state.storage.failSnapshotPut = true;
        const res = await post(r.room, 1, 39, await bodyFor(39));
        expect([res.status, await text(res)]).toEqual([500, 'store failed']);
        expect(errors.mock.calls.map((c) => c[0])).toEqual(['MatchRoom: snapshot settle failed']);
        expect(r.state.storage.snapshotRow).toBeNull();
        r.state.storage.failSnapshotPut = false;
        await reach(r, 79);
        await agree(r, 79);
        await post(r.room, 0, 79, await bodyFor(79));
        expect((await post(r.room, 1, 79, await bodyFor(79))).status).toBe(201);
      } finally {
        errors.mockRestore();
      }
    }, 2_000);
  });

  describe('eviction', () => {
    it('mid-upload: seat 0\'s pending is gone, so seat 1\'s upload is held and no row follows; the next cadence, both seats, is accepted', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      expect((await post(r.room, 0, 39, await bodyFor(39))).status).toBe(202);
      evict();
      const room2 = new MatchRoom(r.state, { ...env, DB: r.db } as Env, OPTS);
      const [ws0, ws1] = await comeBack(room2, 45);
      expect((await post(room2, 1, 39, await bodyFor(39))).status).toBe(202);
      await say(room2, ws0, { t: 'hash', tick: 39, h: HASH });
      await say(room2, ws1, { t: 'hash', tick: 39, h: HASH });
      expect(r.state.storage.snapshotRow).toBeNull();
      const live = { room: room2, ws0, ws1 };
      await reach(live, 79);
      await say(room2, ws0, { t: 'hash', tick: 79, h: HASH });
      await say(room2, ws1, { t: 'hash', tick: 79, h: HASH });
      expect((await post(room2, 0, 79, await bodyFor(79))).status).toBe(202);
      expect((await post(room2, 1, 79, await bodyFor(79))).status).toBe(201);
      expect(r.state.storage.snapshotRow).toMatchObject({ frame_tick: 79, sha: await shaOf(79) });
    }, 2_000);

    it('after an accept: the revived instance reads the stored tick from SQL and refuses the same tick as stale', async () => {
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      await agree(r, 39);
      await post(r.room, 0, 39, await bodyFor(39));
      expect((await post(r.room, 1, 39, await bodyFor(39))).status).toBe(201);
      evict();
      const room2 = new MatchRoom(r.state, { ...env, DB: r.db } as Env, OPTS);
      await room2.fetch(new Request('https://room/state'));   // the revival's own writes are done
      const rows = r.state.storage.rowsWritten;
      const res = await post(room2, 0, 39, await bodyFor(39));
      expect([res.status, await text(res)]).toEqual([409, 'stale']);
      expect(r.state.storage.rowsWritten).toBe(rows);
    }, 2_000);
  });

  describe('GET (the room serves its snapshot)', () => {
    const get = async (room: MatchRoom, auth: string | null): Promise<Response> =>
      room.fetch(new Request('https://room/snapshot', { method: 'GET', headers: auth === null ? {} : { authorization: auth } }));
    const getAs = async (room: MatchRoom, seat: Seat): Promise<Response> => get(room, `Bearer ${await ticket(seat)}`);
    /** Both seats hash `tick` and upload, seat 0's body wrapped differently from seat 1's. Returns seat 0's compressed body. */
    async function accepted(r: Rig, tick: number, fill = 1): Promise<Uint8Array> {
      await reach(r, tick);
      await agree(r, tick);
      const gz0 = await bodyFor(tick, fill);
      expect((await post(r.room, 0, tick, gz0)).status).toBe(202);
      expect((await post(r.room, 1, tick, rewrapped(gz0))).status).toBe(201);
      return gz0;
    }

    it('is 204 before any accept, in a running room and in a lobby, and writes nothing', async () => {
      const lobby = await created(new FakeState(), OPTS);
      const rows0 = lobby.state.storage.rowsWritten;
      expect((await getAs(lobby.room, 1)).status).toBe(204);
      expect(lobby.state.storage.rowsWritten).toBe(rows0);
      const r = await rig();
      await run(r.room, [r.ws0, r.ws1], 45);
      const rows = r.state.storage.rowsWritten;
      const res = await getAs(r.room, 0);
      expect([res.status, await res.text()]).toEqual([204, '']);
      expect(r.state.storage.rowsWritten).toBe(rows);
    }, 2_000);

    it('is 200 after an accept: seat 0\'s exact bytes, the SHA of the inflated bytes, the unsigned digest and the tick', async () => {
      const r = await rig();
      const gz0 = await accepted(r, 39);
      const rows = r.state.storage.rowsWritten;
      for (const seat of [0, 1] as const) {
        const res = await getAs(r.room, seat);
        expect(res.status).toBe(200);
        expect(new Uint8Array(await res.arrayBuffer())).toEqual(gz0);
        expect(res.headers.get('x-snapshot-tick')).toBe('39');
        expect(res.headers.get('x-snapshot-sha')).toBe(await sha256Hex(new Uint8Array(gunzipSync(gz0))));
        expect(res.headers.get('x-snapshot-digest')).toBe('3735928559');
        expect(res.headers.get('content-type')).toBe('application/octet-stream');
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(res.headers.get('content-encoding')).toBeNull();
      }
      expect(r.state.storage.rowsWritten).toBe(rows);
    }, 2_000);

    it('after a second accept it returns the newer one: the row is replaced, never two', async () => {
      const r = await rig();
      await accepted(r, 39, 1);
      const gz79 = await accepted(r, 79, 2);
      const res = await getAs(r.room, 0);
      expect(res.headers.get('x-snapshot-tick')).toBe('79');
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(gz79);
      expect(res.headers.get('x-snapshot-sha')).toBe(await shaOf(79, 2));
    }, 2_000);

    it('an ended room serves it until the wipe, and after PURGE_AFTER_MS the code is 404', async () => {
      const r = await rig();
      const gz0 = await accepted(r, 39);
      await say(r.room, r.ws1, { t: 'bye' });
      const endedAt = Date.now();
      vi.setSystemTime(endedAt + PURGE_AFTER_MS - 1);
      const res = await getAs(r.room, 0);
      expect(res.status).toBe(200);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(gz0);
      vi.setSystemTime(endedAt + PURGE_AFTER_MS);
      await deliverAlarm(r.room, r.state.storage);
      expect((await getAs(r.room, 0)).status).toBe(404);
    }, 2_000);

    it('an advisor ticket and another match\'s seat ticket are 403; no ticket, a malformed header or a ticket in the query is 401; none of them writes', async () => {
      const r = await rig();
      await accepted(r, 39);
      const rows = r.state.storage.rowsWritten;
      const advisor = await signTicket(SECRET, { matchId: CODE, seat: 0, player: 'advisor', exp: NOW + 3600 * 1000, role: 'advisor', scope: 'assist' });
      expect((await get(r.room, `Bearer ${advisor}`)).status).toBe(403);
      expect((await get(r.room, `Bearer ${await ticket(0, 'ZZZZZZ')}`)).status).toBe(403);
      expect((await get(r.room, 'Bearer garbage')).status).toBe(403);
      expect((await get(r.room, null)).status).toBe(401);
      expect((await get(r.room, `Basic ${await ticket(0)}`)).status).toBe(401);
      const query = await r.room.fetch(new Request(`https://room/snapshot?ticket=${await ticket(0)}`));
      expect(query.status).toBe(401);
      expect(r.state.storage.rowsWritten).toBe(rows);
    }, 2_000);

    it('a code with no room is 404 and touches no storage; a method other than GET and POST is 405', async () => {
      const state = new FakeState();
      const room = new MatchRoom(state, env, OPTS);
      expect((await getAs(room, 0)).status).toBe(404);
      expect(state.storage.hasTable).toBe(false);
      expect(state.storage.hasSnapshotTable).toBe(false);
      expect(state.storage.rowsWritten).toBe(0);
      const r = await rig();
      expect((await r.room.fetch(new Request('https://room/snapshot', { method: 'PUT', body: 'x' }))).status).toBe(405);
    }, 2_000);
  });
});

/** GH-954 W1: a spectator rides a seatless socket that hears the broadcast and is heard never. */
describe('watch sockets (GH-954 W1)', () => {
  const BOTS: CreateOpts = { mode: 'versus', kind: 'bot', joinKind: 'bot' };
  const watchTicket = (matchId = CODE): Promise<string> => signTicket(SECRET, { matchId, seat: 0, player: 'watch', exp: NOW + 3600 * 1000, role: 'watch' });
  const advisorTicket = (seat: Seat, scope: AdvisorScope): Promise<string> => signTicket(SECRET, { matchId: CODE, seat, player: 'advisor', exp: NOW + 3600 * 1000, role: 'advisor', scope });
  const watchHello = async (room: MatchRoom): Promise<FakeSocket> => hello(room, 0, await watchTicket());
  const EVERY_VERB: unknown[] = [
    { t: 'hello', ticket: 'x', build: BUILD }, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1] } }, { t: 'ready' }, { t: 'pause' }, { t: 'resume' },
    { t: 'surrender' }, { t: 'chat', text: 'gg' }, { t: 'quick', id: 'gg' }, { t: 'hash', tick: 19, h: 1 }, { t: 'ack', tick: 20 }, { t: 'over', tick: 10 }, { t: 'done', round: 0 }, { t: 'bye' },
    { t: 'advisor', a: { kind: 'text', text: 'ridge' } }, { t: 'advisor', a: { kind: 'proposal', id: 1, cmd: { kind: 'halt', ids: [3] }, note: 'hold' } }, '{not json',
  ];

  it('a watch hello in a running bot match gets the log, takes no seat and no advisor slot, writes nothing, and hears the next frame', async () => {
    const { state, room, ws0, ws1 } = await running(BOTS);
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    const before = state.storage.rowsWritten;
    const seatsBefore = (await persisted(state)).seats;
    const w = await watchHello(room);
    expect(w.closed).toBeNull();
    const [log] = ofType(w, 'log');
    expect(log.frames.map((f) => f.tick)).toEqual([0, 1, 2]);
    expect(ws0.closed).toBeNull();
    expect(ws1.closed).toBeNull();
    expect(ofType(ws0, 'log')).toEqual([]);
    // Not an advisor: its hello badges nobody.
    for (const ws of [ws0, ws1, w]) expect(ofType(ws, 'advisors')).toEqual([]);
    // And it hears no advisor traffic that comes AFTER it joined: a badge when an advisor arrives, an advisor's text.
    const adv = await hello(room, 0, await advisorTicket(0, 'assist'));
    expect(last(ws0)).toEqual({ t: 'advisors', present: ['assist', null] });
    await say(room, adv, { t: 'advisor', a: { kind: 'text', text: 'ridge' } });
    await say(room, ws0, { t: 'advisor', a: { kind: 'text', text: 'ok' } });
    expect(ofType(ws0, 'advisor').length).toBeGreaterThan(0);
    expect(ofType(w, 'advisors')).toEqual([]);
    expect(ofType(w, 'advisor')).toEqual([]);
    expect(state.storage.rowsWritten).toBe(before);
    expect((await persisted(state)).seats).toEqual(seatsBefore);
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(last(w)).toMatchObject({ t: 'frame', tick: 3 });
    expect(last(ws0)).toMatchObject({ t: 'frame', tick: 3 });
    // And it is told no lobby: it has no seat to describe.
    expect(ofType(w, 'lobby')).toEqual([]);
  });

  it('a spectator hears neither chat nor quick chat, though both seats do and the frames still reach it (GH-1417, D11)', async () => {
    const { room, ws0, ws1 } = await running(BOTS);
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    const w = await watchHello(room);
    const frames = ofType(w, 'frame').length;
    await say(room, ws0, { t: 'chat', text: 'hello from seat 0' });
    await say(room, ws1, { t: 'quick', id: 'gg' });
    await say(room, ws1, { t: 'chat', text: 'and a line from seat 1' }); // within 500 ms of its own phrase: dropped by the limit, not by the spectator rule
    await vi.advanceTimersByTimeAsync(600);
    await say(room, ws1, { t: 'chat', text: 'seat 1, later' });
    await say(room, ws0, { t: 'quick', id: 'wp' });
    // the seats heard the talk (control: the relay works) ...
    for (const ws of [ws0, ws1]) {
      expect(ofType(ws, 'chat').map((m) => m.text)).toEqual(['hello from seat 0', 'seat 1, later']);
      expect(ofType(ws, 'quick').map((m) => m.id)).toEqual(['gg', 'wp']);
    }
    // ... the spectator heard neither, but still hears the match
    expect(ofType(w, 'chat')).toEqual([]);
    expect(ofType(w, 'quick')).toEqual([]);
    expect(ofType(w, 'frame').length).toBeGreaterThan(frames);
  });

  it('every verb a client has, sent by a watcher, changes nothing: frames, rows, advisors and the observer stay as they were', async () => {
    const { state, room, ws0, ws1 } = await running(BOTS);
    await vi.advanceTimersByTimeAsync(25 * TICK_MS);
    // The arena's own observer: seat 0's advise advisor. A watcher must not retire it.
    const observer = await hello(room, 0, await advisorTicket(0, 'advise'));
    const w = await watchHello(room);
    const before = state.storage.rowsWritten;
    const stBefore = await persisted(state);
    const seen = (ws: FakeSocket): number => msgs(ws).length;
    const heard = [ws0, ws1, observer].map(seen);
    for (const m of EVERY_VERB) await say(room, w, m);
    expect(w.closed).toBeNull();
    expect(observer.closed).toBeNull();
    expect(state.storage.rowsWritten).toBe(before);
    // Nothing was relayed or answered: no seat, no observer and no watcher heard anything for it.
    expect([ws0, ws1, observer].map(seen)).toEqual(heard);
    expect(msgs(w).filter((m) => m.t === 'error')).toEqual([]);
    await vi.advanceTimersByTimeAsync(10 * TICK_MS);
    const after = await persisted(state);
    expect(after.status).toBe('running');
    expect(after.pausesLeft).toEqual(stBefore.pausesLeft);
    expect(after.over).toEqual([-1, -1]);
    expect(after.surrendered).toBeNull();
    for (const ws of [ws0, ws1, observer, w]) {
      expect(ofType(ws, 'frame').every((f) => f.cmds.length === 0)).toBe(true);
      expect(ofType(ws, 'frame').at(-1)?.tick).toBe(34);
      for (const t of ['ended', 'paused', 'chat', 'desync', 'cmdRefused', 'advisor'] as const) expect(ofType(ws, t), t).toEqual([]);
    }
    // The observer is still the seat's advisor: the room names it, and nobody else.
    await say(room, observer, { t: 'advisor', a: { kind: 'text', text: 'still me' } });
    expect(msgs(w).some((m) => m.t === 'advisor')).toBe(false);
  });

  it('a watch ticket is admitted only into a room whose seats are both bots', async () => {
    const human = await running({ mode: 'versus' });
    const w = await watchHello(human.room);
    expect(msgs(w)).toEqual([{ t: 'error', code: 'bad_ticket' }]);
    expect(w.closed?.code).toBe(4001);
    const halfBot = await running({ ...BOTS, joinKind: 'human' });
    const w2 = await watchHello(halfBot.room);
    expect(w2.closed?.code).toBe(4001);
  });

  it('at most MAX_WATCHERS: a third is told full and closed, the first two stay and are never retired', async () => {
    const { room, ws0 } = await running(BOTS);
    const a = await watchHello(room);
    const b = await watchHello(room);
    const c = await watchHello(room);
    expect(MAX_WATCHERS).toBe(2);
    expect(msgs(c)).toEqual([{ t: 'error', code: 'full' }]);
    expect(c.closed?.code).toBe(1008);
    expect(a.closed).toBeNull();
    expect(b.closed).toBeNull();
    // A watcher that goes frees a place.
    await deliverClose(room, a, 1000, 'closed');
    const d = await watchHello(room);
    expect(d.closed).toBeNull();
    expect(ws0.closed).toBeNull();
  });

  it('a watcher counts toward the 8 sockets, and a flood closes it 1008 with no badge and no row', async () => {
    const { state, room, ws0, ws1 } = await running(BOTS);
    const a = await watchHello(room);
    const b = await watchHello(room);
    const flight = Array.from({ length: MAX_ROOM_SOCKETS - 4 }, () => openSocket(room));
    expect([a, b, ...flight].every((w) => w.closed === null)).toBe(true);
    expect(openSocket(room).closed).toEqual({ code: 1008, reason: 'too many sockets' });
    const before = state.storage.rowsWritten;
    for (let i = 0; i < SOCKET_BUDGET.burst - 1; i++) await say(room, a, { t: 'ack', tick: 0 });
    expect(a.closed).toBeNull();
    await say(room, a, { t: 'ack', tick: 0 });
    expect(a.closed).toEqual({ code: 1008, reason: 'rate' });
    expect(ws0.closed).toBeNull();
    expect(ws1.closed).toBeNull();
    expect(state.storage.rowsWritten).toBe(before);
  });

  it('closing a watcher mid-match stalls nothing, drops nobody, forfeits nothing and writes nothing', async () => {
    const { state, room, ws0, ws1 } = await running(BOTS);
    const w = await watchHello(room);
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    const before = state.storage.rowsWritten;
    const stBefore = await persisted(state);
    await deliverClose(room, w, 1000, 'closed');
    await vi.advanceTimersByTimeAsync(5 * TICK_MS);
    expect(ws0.closed).toBeNull();
    expect(ws1.closed).toBeNull();
    const after = await persisted(state);
    expect(after.seats.map((x) => x?.connected)).toEqual(stBefore.seats.map((x) => x?.connected));
    expect(after.status).toBe('running');
    expect(ofType(ws0, 'dropped')).toEqual([]);
    expect(state.storage.rowsWritten - before).toBeLessThanOrEqual(1);   // the clock's own batch row, if one closed
  });

  it('through an eviction the watcher is still a watcher: its attachment says so, and it is still ignored', async () => {
    const { state, room, ws0 } = await running(BOTS);
    const w = await watchHello(room);
    evict();
    const revived = new MatchRoom(state, env, YIELD);
    // The first message wakes the room (it re-arms its own alarm, a row of its own); what follows must write none.
    await say(revived, w, { t: 'ready' });
    const before = state.storage.rowsWritten;
    await say(revived, w, { t: 'surrender' });
    await say(revived, w, { t: 'advisor', a: { kind: 'text', text: 'hi' } });
    expect(w.closed).toBeNull();
    expect(ws0.closed?.code).toBe(RESTART_CLOSE_CODE);   // a seat is asked how far it had got (GH-2958); a watcher is not
    expect((await persisted(state)).endedReason).toBeNull();
    expect(state.storage.rowsWritten).toBe(before);
  });

  it('a watcher hears the ending a seat\'s surrender brings, and the room does not close it', async () => {
    const { room, ws0 } = await running(BOTS);
    const w = await watchHello(room);
    await say(room, ws0, { t: 'surrender' });
    expect(ofType(w, 'ended')).toEqual([{ t: 'ended', reason: 'surrender', seat: 0 }]);
  });

describe('a room keeps its members (GH-1075 A3 Task 3.3)', () => {
  const A = { memberId: 'mA', publicId: 'PUBA', name: 'Alpha', showRecord: true, record: { won: 1, lost: 2, drawn: 3 } };
  it('a_room_keeps_its_members', async () => {
    const state = new FakeState();
    const room = new MatchRoom(state, env, YIELD);
    const mk = (path: string, body: unknown) => room.fetch(new Request(`https://room/${path}`, { method: 'POST', body: JSON.stringify(body) }));
    expect((await mk('create', { code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Host', member: A })).status).toBe(200);
    expect((await mk('join', { player: 'p-guest', callsign: 'Guest', member: null })).status).toBe(200);
    expect((state.storage.kv.get('meta') as { members: unknown }).members).toEqual([A, null]);

    const state2 = new FakeState();
    const room2 = new MatchRoom(state2, env, YIELD);
    await room2.fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Host' }) }));
    await room2.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: 'p-guest', member: { memberId: 7 } }) }));
    expect((state2.storage.kv.get('meta') as { members: unknown }).members).toEqual([null, null]);
  });

  it('a bot model is kept for a bot seat with no member only', async () => {
    const state = new FakeState();
    const room = new MatchRoom(state, env, YIELD);
    const mk = (path: string, body: unknown) => room.fetch(new Request(`https://room/${path}`, { method: 'POST', body: JSON.stringify(body) }));
    await mk('create', { code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'p-host', kind: 'human', botModel: { id: 'scripted' } });
    await mk('join', { player: 'p-guest', kind: 'bot', botModel: { id: 'other', name: 'MyNet v3' } });
    expect((state.storage.kv.get('meta') as { botModels: unknown }).botModels).toEqual([null, { id: 'other', name: 'MyNet v3' }]);
  });
});

describe('member labels in the lobby (GH-1075 A3 Task 3.5)', () => {
  const MA = { memberId: 'INTERNAL-ID-AAA', publicId: '7K3M9Q2X', name: 'Alpha', showRecord: false, record: { won: 3, lost: 1, drawn: 0 } };
  const MB = { memberId: 'INTERNAL-ID-BBB', publicId: 'H4J8N5R6', name: 'Bravo', showRecord: true, record: { won: 2, lost: 0, drawn: 0 } };
  async function seated(host: unknown, guest: unknown, guestExtra: Record<string, unknown> = {}): Promise<{ room: MatchRoom; ws0: FakeSocket; ws1: FakeSocket }> {
    const room = new MatchRoom(new FakeState(), env, YIELD);
    const mk = (path: string, body: unknown) => room.fetch(new Request(`https://room/${path}`, { method: 'POST', body: JSON.stringify(body) }));
    await mk('create', { code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Host', mode: 'versus', member: host });
    await mk('join', { player: 'p-guest', callsign: 'Guest', member: guest, ...guestExtra });
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    return { room, ws0, ws1 };
  }

  it('show_record_off_hides_the_record', async () => {
    const { ws0, ws1 } = await seated(MA, MB);
    for (const ws of [ws0, ws1]) {
      const seats = ofType(ws, 'lobby').at(-1)?.seats ?? [];
      expect(seats[0]?.member).toEqual({ name: 'Alpha', publicId: '7K3M9Q2X' });
      expect(seats[1]?.member).toEqual({ name: 'Bravo', publicId: 'H4J8N5R6', record: { won: 2, lost: 0, drawn: 0 } });
    }
  });

  it('the_internal_id_never_leaves', async () => {
    const { room, ws0, ws1 } = await seated(MA, MB);
    await say(room, ws0, { t: 'ready' });
    await say(room, ws1, { t: 'ready' });
    const all = JSON.stringify([...ws0.messages(), ...ws1.messages()]);
    expect(all).toContain('Alpha');
    expect(all).not.toContain('INTERNAL-ID');
    const start = ofType(ws0, 'start')[0];
    expect(start).toBeDefined();
    const cfg = JSON.stringify(start?.config);
    for (const needle of ['INTERNAL-ID', '7K3M9Q2X', 'H4J8N5R6', 'Alpha', 'Bravo']) expect(cfg).not.toContain(needle);
  });

  it('a_guest_seat_has_no_member', async () => {
    const { ws0 } = await seated(MA, null);
    const seats = ofType(ws0, 'lobby').at(-1)?.seats ?? [];
    expect(seats[0]).toHaveProperty('member');
    expect(seats[1]).not.toHaveProperty('member');
    expect(seats.map((x) => x.kind)).toEqual(['human', 'human']);
  });

  it('the_bot_model_is_in_the_lobby_not_the_config', async () => {
    const { room, ws0, ws1 } = await seated(null, null, { kind: 'bot', botModel: { id: 'other', name: 'ZZ-SENTINEL-MODEL' } });
    const seats = ofType(ws0, 'lobby').at(-1)?.seats ?? [];
    expect(seats[1]?.kind).toBe('bot');
    expect(seats[1]?.botModel).toEqual({ id: 'other', name: 'ZZ-SENTINEL-MODEL' });
    expect(seats[0]).not.toHaveProperty('botModel');
    await say(room, ws0, { t: 'ready' });
    await say(room, ws1, { t: 'ready' });
    const start = ofType(ws0, 'start')[0];
    expect(start).toBeDefined();
    expect(JSON.stringify(start?.config)).not.toContain('ZZ-SENTINEL-MODEL');
  });
});

});

describe('the room writes the record (GH-1075 A3 Task 3.4)', () => {
  const info = (id: string) => ({ memberId: id, publicId: `PUB${id}`, name: id, showRecord: true, record: { won: 0, lost: 0, drawn: 0 } });
  const RESULT = 19;   // the real cadence: the first hash-window tick (hashEveryTicks 20)
  async function accounts() {
    const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS, foreignKeys: true });
    await seedWalletMember(db, 'A', NOW);
    await seedWalletMember(db, 'B', NOW);
    return db;
  }
  const rowsOf = (db: ReturnType<typeof openTestD1>, table: string): Record<string, unknown>[] => db.raw.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
  const acctAll = (db: ReturnType<typeof openTestD1>): number => (db.raw.prepare("SELECT COALESCE(SUM(n), 0) AS n FROM rate_day WHERE scope = 'acct-all'").get() as { n: number }).n;
  /** A versus room with the given seats, both ready. */
  async function start(db: D1Like, opts: CreateOpts = {}, guestPlayer = 'p-guest') {
    const { state, room } = await created(new FakeState(), { mode: 'versus', matchup: 'sarim', accounts: db, joinPlayer: guestPlayer, ...opts });
    const code = opts.code ?? CODE;
    const ws0 = await hello(room, 0, await ticket(0, code));
    const ws1 = await hello(room, 1, await ticket(1, code, guestPlayer));
    await say(room, ws0, { t: 'ready' });
    await say(room, ws1, { t: 'ready' });
    return { state, room, ws0, ws1 };
  }
  const report = async (r: { room: MatchRoom; ws0: FakeSocket; ws1: FakeSocket }, w0: Seat | null, w1: Seat | null = w0): Promise<void> => {
    await vi.advanceTimersByTimeAsync((RESULT + 2) * TICK_MS);
    await say(r.room, r.ws0, { t: 'hash', tick: RESULT, h: 1 });
    await say(r.room, r.ws1, { t: 'hash', tick: RESULT, h: 1 });
    await say(r.room, r.ws0, { t: 'over', tick: RESULT, result: { winner: w0, by: 'annihilation' } });
    await say(r.room, r.ws1, { t: 'over', tick: RESULT, result: { winner: w1, by: 'annihilation' } });
  };
  const close = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(OVER_CLOSE_MS + TICK_MS); };

  it('the_room_records_once: an agreed member-v-guest room writes one record, and a revived room writes no second', async () => {
    const db = await accounts();
    const r = await start(db, { member: info('A') });
    await report(r, 0);
    await close();
    expect(rowsOf(db, 'match_record')).toHaveLength(1);
    expect(rowsOf(db, 'match_seat')).toHaveLength(2);
    expect(acctAll(db)).toBe(4);
    expect((await persisted(r.state)).recorded).toBe(true);
    evict();
    const revived = new MatchRoom(r.state, { ...env, ACCOUNTS: db } as Env, YIELD);
    await deliverAlarm(revived, r.state.storage);
    await hello(revived, 0);
    expect(rowsOf(db, 'match_record')).toHaveLength(1);
    expect(acctAll(db)).toBe(4);
    expect(await memberRecord(db, 'A')).toEqual({ won: 1, lost: 0, drawn: 0 });
  });

  it('a_disagreed_or_void_room_never_counts (ruling 1), and an agreed win over a guest does', async () => {
    const db = await accounts();
    // both report, different winners
    const d = await start(db, { member: info('A'), code: 'DDDDDD' });
    await report(d, 0, 1);
    await close();
    expect((await persisted(d.state)).status).toBe('ended');
    // a desync voids the room
    const v = await start(db, { member: info('A'), code: 'VVVVVV' });
    await vi.advanceTimersByTimeAsync(20 * TICK_MS);
    await say(v.room, v.ws0, { t: 'hash', tick: 19, h: 111 });
    await say(v.room, v.ws1, { t: 'hash', tick: 19, h: 222 });
    await close();
    expect((await persisted(v.state)).endedReason).toBe('void');
    expect(rowsOf(db, 'match_record')).toEqual([]);
    expect(await memberRecord(db, 'A')).toEqual({ won: 0, lost: 0, drawn: 0 });
    // an agreed win over a guest
    const g = await start(db, { member: info('A'), code: 'GGGGGG' });
    await report(g, 0);
    await close();
    expect(await memberRecord(db, 'A')).toEqual({ won: 1, lost: 0, drawn: 0 });
  });

  it('nothing_identifies_a_guest (A3-3): the callsign, the player id and the token reach no bound value and no row', async () => {
    const raw = await accounts();
    const { db, bound } = recordingD1(raw);
    const CALL = 'ZZ-SENTINEL-CALL';
    const PLAYER = '00000000-feed-4bad-beef-000000000001';
    const r = await start(db, { member: info('A'), joinCallsign: CALL }, PLAYER);
    const token = ((await r.state.storage.get<{ tokens: string[] }>('meta')) as { tokens: string[] }).tokens[1];
    expect(token).toMatch(/^[0-9a-f]{16}$/);
    await report(r, 0);
    await close();
    expect(rowsOf(raw, 'match_record')).toHaveLength(1);
    const dump = JSON.stringify([bound, rowsOf(raw, 'match_record'), rowsOf(raw, 'match_seat')]);
    expect(bound.length).toBeGreaterThan(8);
    for (const secret of [CALL, PLAYER, token, 'abcdef0123456789']) expect(dump).not.toContain(secret);
    expect(rowsOf(raw, 'match_seat')[1]).toEqual({ code: CODE, started_at: expect.any(Number), seat: 1, member_id: null, kind: 'guest', side: 'kdf', bot_label: null });
  });

  it('GH-2958 part 2 (the ruling of 23 Dec): a declared bot opposite a human writes no record, so the human leaves without a loss', async () => {
    const db = await accounts();
    const r = await start(db, { member: info('A'), joinKind: 'bot' });
    await report(r, 0);
    await close();
    expect(rowsOf(db, 'match_record')).toEqual([]);
    expect(rowsOf(db, 'match_seat')).toEqual([]);
  });

  // Both seats claim a bot (an arena room): recorded. A seat with a member is that member whatever it claimed.
  it('the_declared_bot_model_is_recorded_on_the_bot_seat only', async () => {
    const db = await accounts();
    const r = await start(db, { member: info('A'), kind: 'bot', joinKind: 'bot' });
    await report(r, 0);
    await close();
    const rows = rowsOf(db, 'match_seat');
    expect(rows[1]).toMatchObject({ kind: 'bot', bot_label: null });
    expect(rows[0]).toMatchObject({ kind: 'member', member_id: 'A', bot_label: null });
  });

  it('the_declared_bot_model_reaches_the_written_row (room wiring): other + typed name, and a listed id', async () => {
    for (const [declared, label, code] of [
      [{ id: 'other', name: 'MyNet v3' }, 'other:MyNet v3', 'BMODL1'],
      [{ id: 'claude-opus-5-5' }, 'id:claude-opus-5-5', 'BMODL2'],
    ] as const) {
      const db = await accounts();
      const r = await start(db, { member: info('A'), kind: 'bot', joinKind: 'bot', joinBotModel: declared, code });
      await report(r, 0);
      await close();
      const rows = rowsOf(db, 'match_seat');
      expect(rows[1]).toMatchObject({ kind: 'bot', bot_label: label });
      expect(rows[0]).toMatchObject({ kind: 'member', bot_label: null });
    }
  });

  it('versus_pays_nothing (A3-7, the data half): an agreed member win writes a record and moves no coin', async () => {
    const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS, foreignKeys: true });
    await seedWalletMember(db, 'A', NOW, { free: 50 });
    await seedWalletMember(db, 'B', NOW);
    const snap = () => ({ journal: rowsOf(db, 'coin_journal'), wallet: rowsOf(db, 'wallet') });
    const before = snap();
    expect(before.journal).toHaveLength(1);
    expect(before.wallet.find((w) => w.member_id === 'A')).toMatchObject({ free: 50 });
    const r = await start(db, { member: info('A') });
    await report(r, 0);
    await close();
    expect(await memberRecord(db, 'A')).toEqual({ won: 1, lost: 0, drawn: 0 });
    expect(rowsOf(db, 'match_record')).toHaveLength(1);
    expect(snap()).toEqual(before);
  });

  it('a_failing_record_never_breaks_the_room', async () => {
    const real = await accounts();
    // GH-2726: the failure is a real `JSON.parse` error on a stored row, whose message quotes it; the line keeps none of it.
    const stored = (() => { try { JSON.parse('dana@x.com, Herzl 12'); } catch (e) { if (e instanceof Error) return e; } throw new Error('it parsed'); })();
    expect(stored.message, 'the fixture is a real leak').toContain('dana@x.com');
    const broken: D1Like = { prepare: real.prepare, batch: () => Promise.reject(stored) };
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const r = await start(broken, { member: info('A') });
      await report(r, 0);
      await close();
      for (const ws of [r.ws0, r.ws1]) {
        expect(last(ws)).toEqual({ t: 'ended', reason: 'over' });
        expect(ws.closed).toEqual({ code: 1000, reason: 'ended' });
      }
      const logged = err.mock.calls.filter((c) => String(c[0]).includes('record write failed'));
      expect(logged).toEqual([['MatchRoom: record write failed', 'SyntaxError: Unexpected token …']]);
      expect(rowsOf(real, 'match_record')).toEqual([]);
    } finally {
      err.mockRestore();
    }
  });

  it('a room with no accounts database, or no member, writes nothing and still ends', async () => {
    const db = await accounts();
    const r = await start(db);   // two guests
    await report(r, 0);
    await close();
    expect(rowsOf(db, 'match_record')).toEqual([]);
    const bare = await start(undefined as unknown as D1Like, { member: info('A') });
    await report(bare, 0);
    await close();
    expect(last(bare.ws0)).toEqual({ t: 'ended', reason: 'over' });
  });

  // A1-10, extended for A3 (§0.15): member A plays member B; the room ends agreed, and a second room desyncs.
  // The lobby SHOWS A's public id and name to B (spec §5.3); it must never show A's token, SteamID or internal id.
  // The match rows hold none of A's four sentinels, and neither do the desync row, the `start` config or a replay
  // header built from that config. A bot's typed model name is held to the same corpus.
  it('A1-10 (extended): a member match leaves no account identifier in a row, a config, a desync log or a replay header', async () => {
    const A = { pub: 'ZZZZ9999', name: 'SentinelName', steam: '76561197960287930', token: 'tok-sentinel', internal: 'ZZ-INTERNAL-A' };
    const MODEL = 'ZZ-MODEL-SENTINEL';
    const seed = async (): Promise<ReturnType<typeof openTestD1>> => {
      const db = openTestD1({ dir: ACCOUNTS_MIGRATIONS, foreignKeys: true });
      await seedWalletMember(db, A.internal, NOW);
      await seedWalletMember(db, 'B-INTERNAL', NOW);
      db.raw.prepare('UPDATE member SET public_id = ? WHERE id = ?').run(A.pub, A.internal);
      db.raw.prepare('UPDATE profile SET display_name = ? WHERE member_id = ?').run(A.name, A.internal);
      return db;
    };
    // The extra fields prove the room's own copy drops what it was not given a field for.
    const aInfo = { memberId: A.internal, publicId: A.pub, name: A.name, showRecord: true, record: { won: 0, lost: 0, drawn: 0 }, steamId: A.steam, token: A.token };
    const bInfo = { memberId: 'B-INTERNAL', publicId: 'BBBB2222', name: 'Bravo', showRecord: false, record: { won: 0, lost: 0, drawn: 0 } };
    const dump = (v: unknown): string => JSON.stringify(v);
    const four = [A.pub, A.name, A.steam, A.token];

    // Run 1: agreed, with member B on seat 1.
    const db = await seed();
    const r = await start(db, { member: aInfo, joinMember: bInfo, code: 'UNLNK1' });
    await report(r, 0);
    await close();
    expect(rowsOf(db, 'match_record')).toHaveLength(1);
    const seatRows = rowsOf(db, 'match_seat');
    expect(seatRows.map((x) => x.member_id)).toEqual([A.internal, 'B-INTERNAL']);   // the internal id is the FK, by design
    for (const needle of four) {
      expect(dump(rowsOf(db, 'match_record')), `match_record carries ${needle}`).not.toContain(needle);
      expect(dump(seatRows), `match_seat carries ${needle}`).not.toContain(needle);
    }
    // B's lobby: A's public id and name are SHOWN; A's token, SteamID and internal id never.
    const lobbyForB = dump(ofType(r.ws1, 'lobby'));
    expect(lobbyForB).toContain(A.pub);
    expect(lobbyForB).toContain(A.name);
    for (const needle of [A.token, A.steam, A.internal]) expect(lobbyForB, `B's lobby carries ${needle}`).not.toContain(needle);
    const start1 = ofType(r.ws1, 'start')[0];
    expect(start1).toBeDefined();
    for (const needle of [...four, A.internal]) expect(dump(start1?.config), `start config carries ${needle}`).not.toContain(needle);

    // Run 2: a bot with a typed model name, and a desync that writes the log.
    const telemetry = openTestD1();
    const db2 = await seed();
    const d = await start(db2, { member: aInfo, joinKind: 'bot', joinBotModel: { id: 'other', name: MODEL }, db: telemetry, code: 'UNLNK2' });
    await vi.advanceTimersByTimeAsync(20 * TICK_MS);
    await say(d.room, d.ws0, { t: 'hash', tick: 19, h: 111 });
    await say(d.room, d.ws1, { t: 'hash', tick: 19, h: 222 });
    await settle();
    const desync = telemetry.raw.prepare('SELECT config, frames FROM match_desync').all() as { config: string; frames: string }[];
    expect(desync).toHaveLength(1);
    const start2 = ofType(d.ws0, 'start')[0];
    expect(start2).toBeDefined();
    // The replay header's shape (`replay-file.ts`, `arena-frames.ts`): the room's config under two display labels.
    const replayHeader = { kind: 'header', v: 1, build: BUILD, labels: ['Host', 'Guest'], config: start2?.config };
    expect(dump(replayHeader)).toContain('UNLNK2');                          // the header really holds the room's config
    expect(dump(ofType(d.ws0, 'lobby'))).toContain(MODEL);                    // the lobby is where the model is allowed
    const corpus: Record<string, string> = { desync: dump(desync), start: dump(start2?.config), replay: dump(replayHeader) };
    for (const [source, text] of Object.entries(corpus)) {
      expect(text.length, `${source} is empty`).toBeGreaterThan(20);
      for (const needle of [...four, A.internal, MODEL]) expect(text, `${source} carries ${needle}`).not.toContain(needle);
    }
  });
});

// GH-2718 (GH-1417 S4, the lead's D8): the versus chat kill switch. `CHAT_CLOSED` or the D1 `flags` row `chat` makes the room drop
// every chat and quick-chat line and tell both seats `chat: false` in the lobby.
describe('GH-2718: the chat kill switch', () => {
  /** The telemetry database with the `flags` row `chat` set to `value` (none when undefined), and a count of its reads. */
  type ReadMode = 'ok' | 'throw' | 'hang';
  function flagDb(value?: string): { db: D1Like & { raw: ReturnType<typeof openTestD1>['raw'] }; reads: () => number; set: (v: string) => void; mode: (m: ReadMode) => void } {
    const db = openTestD1();
    const set = (v: string): void => { db.raw.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('chat', ?, 0) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(v); };
    if (value !== undefined) set(value);
    let reads = 0;
    let readMode: ReadMode = 'ok';
    const counted = Object.assign(Object.create(db) as typeof db, {
      prepare: (sql: string) => {
        if (!/FROM flags WHERE name = 'chat'/.test(sql)) return db.prepare(sql);
        reads++;
        if (readMode === 'throw') return { bind: () => { throw new Error('D1 down'); }, first: async () => { throw new Error('D1 down'); }, all: async () => { throw new Error('D1 down'); }, run: async () => { throw new Error('D1 down'); } };
        if (readMode === 'hang') return { bind: () => { throw new Error('unused'); }, first: () => new Promise(() => {}), all: () => new Promise(() => {}), run: () => new Promise(() => {}) };
        return db.prepare(sql);
      },
    });
    return { db: counted as typeof db, reads: () => reads, set, mode: (m) => { readMode = m; } };
  }
  /** Both seats say a line and a quick line each, half a second apart (the room's chat gap). */
  async function talk(room: MatchRoom, ws0: FakeSocket, ws1: FakeSocket): Promise<void> {
    await say(room, ws0, { t: 'chat', text: 'from seat 0' });
    await vi.advanceTimersByTimeAsync(600);
    await say(room, ws0, { t: 'quick', id: 'gg' });
    await vi.advanceTimersByTimeAsync(600);
    await say(room, ws1, { t: 'chat', text: 'from seat 1' });
    await vi.advanceTimersByTimeAsync(600);
    await say(room, ws1, { t: 'quick', id: 'wp' });
    await vi.advanceTimersByTimeAsync(600);
  }
  const heard = (ws: FakeSocket): string[] => [...ofType(ws, 'chat').map((m) => m.text), ...ofType(ws, 'quick').map((m) => m.id)];
  const lobbies = (ws: FakeSocket) => ofType(ws, 'lobby');

  it('with CHAT_CLOSED set, a chat line and a quick-chat line reach nobody, and both seats\' lobbies say chat: false', async () => {
    const { room, ws0, ws1 } = await running({ envExtra: { CHAT_CLOSED: '1' } });
    for (const ws of [ws0, ws1]) {
      expect(lobbies(ws).length).toBeGreaterThan(0);
      for (const l of lobbies(ws)) expect(l.chat).toBe(false);
    }
    await talk(room, ws0, ws1);
    expect([heard(ws0), heard(ws1)]).toEqual([[], []]);
  });

  it('with the D1 flags row chat closed, the same: nothing reaches either seat, and both lobbies say chat: false', async () => {
    const f = flagDb('closed');
    const { room, ws0, ws1 } = await running({ db: f.db });
    for (const ws of [ws0, ws1]) for (const l of lobbies(ws)) expect(l.chat).toBe(false);
    expect(lobbies(ws0).length * lobbies(ws1).length).toBeGreaterThan(0);
    await talk(room, ws0, ws1);
    expect([heard(ws0), heard(ws1)]).toEqual([[], []]);
  });

  it('control: with the row open (and with no row), every line reaches both seats and no lobby names chat', async () => {
    for (const value of ['open', undefined]) {
      const f = flagDb(value);
      const { room, ws0, ws1 } = await running({ db: f.db, envExtra: { CHAT_CLOSED: '0' } });
      for (const ws of [ws0, ws1]) for (const l of lobbies(ws)) expect('chat' in l).toBe(false);
      await talk(room, ws0, ws1);
      for (const ws of [ws0, ws1]) expect(heard(ws).sort()).toEqual(['from seat 0', 'from seat 1', 'gg', 'wp']);
    }
  });

  it('the row is read at most once per CHAT_FLAG_TTL_MS, and a flip from /stats reaches a running match within it', async () => {
    const f = flagDb('open');
    const { room, ws0, ws1 } = await running({ db: f.db });
    const before = f.reads();
    expect(before).toBe(1); // the lobby's read, shared by every message inside the period
    await talk(room, ws0, ws1);
    f.set('closed');
    await say(room, ws0, { t: 'chat', text: 'still cached' });
    expect(heard(ws1)).toContain('still cached');
    await vi.advanceTimersByTimeAsync(CHAT_FLAG_TTL_MS);
    await say(room, ws0, { t: 'chat', text: 'after the flip' });
    expect(heard(ws1)).not.toContain('after the flip');
    expect(f.reads()).toBe(2);
  });

  // Review of PR 2725: what a D1 fault does to the switch. It keeps the last answer, bounded in time, and a known `closed` survives
  // a wake from hibernation.
  it('a D1 failure after a closed read keeps chat closed', async () => {
    const f = flagDb('closed');
    const { room, ws0, ws1 } = await running({ db: f.db });
    f.mode('throw');
    await vi.advanceTimersByTimeAsync(CHAT_FLAG_TTL_MS);
    await talk(room, ws0, ws1);
    expect(f.reads()).toBe(2); // the failed read was made, and its fault kept the closed answer
    expect([heard(ws0), heard(ws1)]).toEqual([[], []]);
  });

  it('a read that never resolves holds a join for 1500 ms at most, then the room carries on open', async () => {
    const f = flagDb('closed');
    f.mode('hang');
    const { room } = await created(new FakeState(), { db: f.db });
    const ws0 = openSocket(room);
    let done = false;
    const joined = say(room, ws0, { t: 'hello', ticket: await ticket(0), build: BUILD }).then(() => { done = true; });
    // GH-2731 (N5): literals, not the exported constant, so a changed timeout is seen here.
    await vi.advanceTimersByTimeAsync(1_499);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await joined;
    expect(lobbies(ws0)).toHaveLength(1);
    expect('chat' in (lobbies(ws0)[0] ?? {})).toBe(false); // no answer was ever read, so open (CHAT_CLOSED is the backstop)
  });

  it('a room that wakes during a D1 outage keeps the closed it read before, from room storage', async () => {
    const f = flagDb('closed');
    const { state, ws0, ws1 } = await running({ db: f.db });
    expect(await state.storage.get(CHAT_FLAG_STORAGE_KEY)).toBe(false);
    evict();
    f.mode('throw');
    const woken = new MatchRoom(state, { ...env, DB: f.db } as Env, YIELD);
    await talk(woken, ws0, ws1);
    expect([heard(ws0), heard(ws1)]).toEqual([[], []]);
    // control: a room nobody closed keeps nothing, so the same outage leaves it open
    const g = flagDb('open');
    const open = await running({ db: g.db });
    expect(await open.state.storage.get(CHAT_FLAG_STORAGE_KEY)).toBeUndefined();
  });

  // GH-2736: a started room sends no lobby, so it tells the seats itself.
  /** Seat 1 reloads: its room wakes from hibernation and its new socket says hello. */
  async function reload(state: FakeState, db: D1Like, extra: Partial<Env> = {}): Promise<FakeSocket> {
    evict();
    const woken = new MatchRoom(state, { ...env, DB: db, ...extra } as Env, YIELD);
    const ws = await hello(woken, 1);
    await vi.advanceTimersByTimeAsync(0);   // the chat read is not awaited by the hello
    return ws;
  }

  it('GH-2736: a seat that reloads mid-match is told the chat switch after its log: closed, and (the control) open', async () => {
    const f = flagDb('closed');
    const { state } = await running({ db: f.db });
    const back = await reload(state, f.db);
    const types = msgs(back).map((m) => m.t);
    expect(ofType(back, 'chatState')).toEqual([{ t: 'chatState', chat: false }]);
    expect(types.indexOf('chatState')).toBeGreaterThan(types.lastIndexOf('log'));
    expect(types.lastIndexOf('log')).toBeGreaterThanOrEqual(0);
    // control
    const g = flagDb('open');
    const open = await running({ db: g.db });
    expect(ofType(await reload(open.state, g.db), 'chatState')).toEqual([{ t: 'chatState', chat: true }]);
  });

  it('GH-2736: a seat whose socket dropped while chat reopened is told chat is open when it comes back', async () => {
    const f = flagDb('closed');
    const { room, ws0, ws1 } = await running({ db: f.db });
    ws1.close(); await room.webSocketClose(ws1.asSocket());
    f.set('open');
    await vi.advanceTimersByTimeAsync(CHAT_FLAG_TTL_MS + 100);
    await say(room, ws0, { t: 'ack', tick: 0 });
    await vi.advanceTimersByTimeAsync(10);
    expect(ofType(ws0, 'chatState').map((m) => m.chat)).toEqual([true]);
    const back = await hello(room, 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(ofType(back, 'chatState').map((m) => m.chat)).toEqual([true]);
  });

  // PR 2740 review F1: nothing of a rejoin waits on D1, so a seat that comes back before its forfeit is never forfeited.
  // A versus room (only there does a forfeit apply), the hello not awaited, D1 hanging and the cache stale. The hello
  // is waited for in REAL time before the fake clock moves: its ticket check runs on real crypto, so a fake clock advanced
  // alongside it raced it in the harness (red on a loaded CI runner at -60, PR 2740). A hello that waited on the hanging
  // read never settles; the wait then gives up and the clock runs on into the forfeit, which is the failure it witnesses.
  for (const offset of [-300, -60, -1]) {
    it(`GH-2736: a versus seat back ${-offset} ms before its forfeit, while D1 hangs, is back in the match and told chat after its log`, async () => {
      const f = flagDb('closed');
      const { room, ws0, ws1 } = await running({ mode: 'versus', db: f.db });
      await vi.advanceTimersByTimeAsync(30 * TICK_MS);
      await deliverClose(room, ws1, 1006, 'gone');
      await vi.advanceTimersByTimeAsync(FORFEIT_MS + offset);
      f.mode('hang');
      const back = openSocket(room);
      const said = say(room, back, { t: 'hello', ticket: await ticket(1), build: BUILD });
      const landed = await settlesWithin(said, 5_000);
      await vi.advanceTimersByTimeAsync(1_600);
      await said;
      expect(ofType(ws0, 'ended')).toEqual([]);
      expect(landed).toBe(true);
      const types = msgs(back).map((m) => m.t);
      expect(types).not.toContain('ended');
      expect(ofType(back, 'log')).toHaveLength(1);
      // the hanging read times out and keeps the last answer: closed, told after the log
      expect(ofType(back, 'chatState')).toEqual([{ t: 'chatState', chat: false }]);
      expect(types.indexOf('chatState')).toBeGreaterThan(types.lastIndexOf('log'));
    }, 20_000);
  }

  it('GH-2736 (control): the same seat back 1 s after its forfeit is told the ending, and no chat state', async () => {
    const f = flagDb('closed');
    const { room, ws0, ws1 } = await running({ mode: 'versus', db: f.db });
    await vi.advanceTimersByTimeAsync(30 * TICK_MS);
    await deliverClose(room, ws1, 1006, 'gone');
    await vi.advanceTimersByTimeAsync(FORFEIT_MS + 1_000);
    expect(last(ws0)).toEqual({ t: 'ended', reason: 'forfeit', seat: 1 });
    const late = await hello(room, 1);
    await vi.advanceTimersByTimeAsync(1_600);
    expect(last(late)).toEqual({ t: 'ended', reason: 'forfeit', seat: 1 });
    expect(ofType(late, 'chatState')).toEqual([]);
  });

  it('GH-2736: a match that ends while a rejoin\'s chat read is running tells that seat the ending and no chat state after it', async () => {
    const f = flagDb('closed');
    const { room, ws0, ws1 } = await running({ mode: 'versus', db: f.db });
    await vi.advanceTimersByTimeAsync(30 * TICK_MS);
    await deliverClose(room, ws1, 1006, 'gone');
    await vi.advanceTimersByTimeAsync(CHAT_FLAG_TTL_MS + 100);
    f.mode('hang');
    const back = await hello(room, 1);
    await say(room, ws0, { t: 'surrender' });
    await vi.advanceTimersByTimeAsync(1_600);
    const types = msgs(back).map((m) => m.t);
    expect(types).toContain('ended');
    expect(types.slice(types.indexOf('ended'))).not.toContain('chatState');
  });

  it('GH-2736: a rejoin into a stale cache makes a fresh read', async () => {
    const f = flagDb('open');
    const { room } = await running({ db: f.db });
    await vi.advanceTimersByTimeAsync(CHAT_FLAG_TTL_MS + 100);
    const before = f.reads();
    await hello(room, 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.reads() - before).toBe(1);
  });

  // PR 2740 review F2: a seat message never waits on the chat read.
  it('GH-2736: an ack is handled at once while the chat read hangs', async () => {
    const f = flagDb('open');
    const { room, ws0 } = await running({ db: f.db });
    await vi.advanceTimersByTimeAsync(CHAT_FLAG_TTL_MS + 100);
    f.mode('hang');
    let done = false;
    const acked = say(room, ws0, { t: 'ack', tick: 0 }).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    await acked;
  });

  it('GH-2736: a read that finds the answer unchanged tells nobody, and a hello into an ended room is told nothing of chat', async () => {
    const f = flagDb('open');
    const { room, ws0, ws1 } = await running({ db: f.db });
    const before = f.reads();
    for (let i = 0; i < 64; i++) { await say(room, ws0, { t: 'ack', tick: 0 }); await vi.advanceTimersByTimeAsync(1_000); }
    expect(f.reads() - before).toBeGreaterThanOrEqual(2); // reads were made
    expect([ofType(ws0, 'chatState'), ofType(ws1, 'chatState')]).toEqual([[], []]);
    await say(room, ws0, { t: 'surrender' });
    const late = await hello(room, 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(ofType(late, 'ended').length).toBeGreaterThan(0);
    expect(ofType(late, 'chatState')).toEqual([]);
  });

  it('GH-2736: with CHAT_CLOSED set, a rejoin into a started room is told chat is closed', async () => {
    const { state } = await running({ envExtra: { CHAT_CLOSED: '1' } });
    expect(ofType(await reload(state, {} as D1Like, { CHAT_CLOSED: '1' }), 'chatState')).toEqual([{ t: 'chatState', chat: false }]);
  });

  it('GH-2736: a flip after the start reaches both seats on their next message (an ack) once the cache has run out, either way', async () => {
    const f = flagDb('open');
    const { room, ws0, ws1 } = await running({ db: f.db });
    expect([ofType(ws0, 'chatState'), ofType(ws1, 'chatState')]).toEqual([[], []]);
    const before = f.reads();
    const acks = async (): Promise<void> => {
      // one ack a second for a cache window and a bit: the reads stay within the cache
      for (let i = 0; i < 32; i++) { await say(room, ws0, { t: 'ack', tick: 0 }); await vi.advanceTimersByTimeAsync(1_000); }
    };
    f.set('closed');
    await acks();
    expect([ofType(ws0, 'chatState'), ofType(ws1, 'chatState')]).toEqual([[{ t: 'chatState', chat: false }], [{ t: 'chatState', chat: false }]]);
    f.set('open');
    await acks();
    for (const ws of [ws0, ws1]) expect(ofType(ws, 'chatState').map((m) => m.chat)).toEqual([false, true]);
    // 64 acks over 64 s: the cache holds them to one read per 30 s window (three at most, for the boundaries)
    expect(f.reads() - before).toBeGreaterThanOrEqual(2);
    expect(f.reads() - before).toBeLessThanOrEqual(3);
  });

  it('GH-2736 (an older client): with chat closed, every message but the new chatState is byte-identical to an open room\'s, and parses', async () => {
    const seen = async (closed: boolean): Promise<string[]> => {
      const f = flagDb(closed ? 'closed' : 'open');
      const { state } = await running({ db: f.db });
      const back = await reload(state, f.db);
      // each room mints its own seat tokens (random): masked, and nothing else differs
      return back.sent.map((raw) => raw.replace(/"player":"[0-9a-f]{16}"/g, '"player":"<token>"'));
    };
    const closed = await seen(true);
    const open = await seen(false);
    const isState = (raw: string): boolean => (JSON.parse(raw) as { t: string }).t === 'chatState';
    expect(closed.filter(isState)).toEqual(['{"t":"chatState","chat":false}']);
    expect(open.filter(isState)).toEqual(['{"t":"chatState","chat":true}']);
    // An older client's parser knows none of chatState, so it drops that one; what it does parse is what it always got.
    const rest = open.filter((r) => !isState(r));
    expect(closed.filter((r) => !isState(r))).toEqual(rest);
    for (const raw of rest) expect(raw.includes('"chat"'), raw.slice(0, 80)).toBe(false);
    for (const raw of rest) expect(parseServerMsg(raw), raw.slice(0, 80)).not.toBeNull();
    expect(rest.length).toBeGreaterThan(0);
  });

  // GH-2731 (N2): a reopen is stored as well as a close, so a later outage wake does not bring back a closed the operator lifted.
  it('close, outage wake, reopen, outage wake: the second wake keeps the reopen', async () => {
    const f = flagDb('closed');
    const { state } = await running({ db: f.db });
    evict();
    f.mode('throw');
    const first = new MatchRoom(state, { ...env, DB: f.db } as Env, YIELD);
    const [ws0, ws1] = await comeBack(first);
    await talk(first, ws0, ws1);
    expect([heard(ws0), heard(ws1)]).toEqual([[], []]);
    f.mode('ok');
    f.set('open');
    await vi.advanceTimersByTimeAsync(CHAT_FLAG_TTL_MS);
    await talk(first, ws0, ws1);
    expect(await state.storage.get(CHAT_FLAG_STORAGE_KEY)).toBe(true);
    const before = [heard(ws0).length, heard(ws1).length];
    expect(before[0]).toBeGreaterThan(0);
    evict();
    f.mode('throw');
    const second = new MatchRoom(state, { ...env, DB: f.db } as Env, YIELD);
    const [last0, last1] = await comeBack(second);
    await talk(second, last0, last1);
    expect([heard(last0).length, heard(last1).length]).toEqual([before[0]!, before[1]!]);
  });

  // GH-2731 (N8): a room storage that fails to give the kept answer neither wedges the room nor fails its messages.
  it('a storage.get that rejects: the D1 answer still decides, and with D1 down too the room carries on open', async () => {
    const f = flagDb('closed');
    const { state } = await running({ db: f.db });
    evict();
    const get = state.storage.get.bind(state.storage) as (...a: unknown[]) => Promise<unknown>;
    (state.storage as unknown as { get: (...a: unknown[]) => Promise<unknown> }).get = (...a) =>
      a[0] === CHAT_FLAG_STORAGE_KEY ? Promise.reject(new Error('storage down')) : get(...a);
    const woken = new MatchRoom(state, { ...env, DB: f.db } as Env, YIELD);
    const [ws0, ws1] = await comeBack(woken);
    await talk(woken, ws0, ws1);
    expect([heard(ws0), heard(ws1)]).toEqual([[], []]);
    evict();
    f.mode('throw');
    const again = new MatchRoom(state, { ...env, DB: f.db } as Env, YIELD);
    const [next0, next1] = await comeBack(again);
    await talk(again, next0, next1);
    expect(heard(next0).length).toBeGreaterThan(0);
  });

  it('a burst of lines while a read is pending shares that one read', async () => {
    const f = flagDb('open');
    const { room, ws0, ws1 } = await running({ db: f.db });
    // GH-2736: every seat message in a started match now reads too, so the read is held pending (a hanging D1).
    f.mode('hang');
    await vi.advanceTimersByTimeAsync(CHAT_FLAG_TTL_MS + 100);
    const before = f.reads();
    const burst = Promise.all([say(room, ws0, { t: 'chat', text: 'a' }), say(room, ws1, { t: 'chat', text: 'b' })]);
    await vi.advanceTimersByTimeAsync(1_500);
    await burst;
    expect(f.reads() - before).toBe(1);
  });
});

