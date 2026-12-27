import { describe, it, expect, afterEach, vi } from 'vitest';
import { WsTransport, gzipBytes, sha256Hex, type MatchConfig } from '@lions/net';
import { Sim, encodeSim } from '@lions/sim';
import { shippedContentDigest } from './content-digest';
import { settleRejoin } from './snapshot-rejoin';
import { AdvisorRefused, connectMatch, openRoom, requestAdvisorTicket, inviteAdvisor, JoinNeedsConfirmation, RELOAD_REFUSED, RoomRefused, RoomStarted, type OpenDeps } from './connect';
import { handOver, dropHanded, takeHanded } from './handoff';
import { loadSeat, saveSeat } from './ticket-store';
import type { StorageLike } from '../telemetry/identity';

const noSocket = () => { throw new Error('no socket expected'); };

const CONFIG = (seed: number) => ({ matchId: 'ABCDEF', code: 'ABCDEF', seed, map: 'tel_marum', mode: 'sandbox', seats: [
  { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'a', callsign: 'a', kind: 'human' },
  { seat: 1, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'b', callsign: 'b', kind: 'human' } ],
  pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 });

const fakeSocket = () => ({
  sent: [] as string[],
  closed: 0,
  send(d: string) { this.sent.push(d); },
  close() { this.closed++; },
  onopen: null as null | ((e: unknown) => void),
  onmessage: null as null | ((e: { data: unknown }) => void),
  onclose: null,
});

describe('connectMatch', () => {
  it('returns a LocalTransport with no ?net', async () => {
    const r = await connectMatch(new URLSearchParams(''), 'm', 'b', { fetch: noSocket as never, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null });
    expect(r.transport.local).toBe(true);
    expect(r.seat).toBeNull();
    expect(r.config).toBeNull();
  });
  it('?net=new creates a room, rewrites the URL to the code and seat 0, and waits for start', async () => {
    const calls: string[] = [];
    const bodies: unknown[] = [];
    let replaced: [string, number] | null = null;
    const fetchFake = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ code: 'ABCDEF', seat: 0, ticket: 'tk' }, { status: 201 });
    }) as unknown as typeof fetch;
    const sock = fakeSocket();
    const opened: string[] = [];
    const store = { getItem: (k: string) => (k === 'lions.versus.player' ? 'pid-1' : null), setItem: () => {} };
    const p = connectMatch(new URLSearchParams('net=new&callsign=Ari'), 'tel_marum', 'b', {
      fetch: fetchFake, origin: 'http://x', openSocket: (u) => { opened.push(u); return sock; }, replaceUrl: (c, s) => { replaced = [c, s]; }, note: () => {}, store,
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual(['POST http://x/api/match']);
    expect(bodies).toEqual([{ player: 'pid-1', callsign: 'Ari', map: 'tel_marum', build: 'b', mode: 'sandbox' }]);
    expect(replaced).toEqual(['ABCDEF', 0]);
    expect(opened).toEqual(['ws://x/api/match/ABCDEF/ws']);
    sock.onopen?.({});
    expect(JSON.parse(sock.sent[0])).toEqual({ t: 'hello', ticket: 'tk', build: 'b' });
    sock.onmessage?.({ data: JSON.stringify({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'a', connected: true, ready: false }, { seat: 1, callsign: 'b', connected: true, ready: false }], you: 0, map: 'tel_marum' }) });
    expect(JSON.parse(sock.sent[1])).toEqual({ t: 'ready' });
    sock.onmessage?.({ data: JSON.stringify({ t: 'start', config: CONFIG(5) }) });
    const r = await p;
    expect(r.seat).toBe(0);
    expect(r.config?.seed).toBe(5);
    expect(r.transport.local).toBe(false);
  });
  it('?net=new&mode=versus posts mode: versus and the player id (a join is the lobby\'s: see openRoom)', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchFake = (async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ code: 'ABCDEF', seat: 0, ticket: 'tk' }, { status: 201 });
    }) as unknown as typeof fetch;
    const store = { getItem: () => 'pid-v', setItem: () => {} };
    const deps = { fetch: fetchFake, origin: 'http://x', openSocket: () => fakeSocket(), replaceUrl: () => {}, note: () => {}, store };
    void connectMatch(new URLSearchParams('net=new&mode=versus'), 'tel_marum', 'b', deps);
    await new Promise((r) => setTimeout(r, 0));
    expect(bodies[0]).toMatchObject({ mode: 'versus', player: 'pid-v' });
    expect(bodies).toHaveLength(1);
  });
  it('does not say ready while the other seat is absent', async () => {
    const fetchFake = (async () => Response.json({ code: 'ABCDEF', seat: 0, ticket: 'tk' }, { status: 201 })) as unknown as typeof fetch;
    const sock = fakeSocket();
    void connectMatch(new URLSearchParams('net=new'), 'tel_marum', 'b', { fetch: fetchFake, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null });
    await new Promise((r) => setTimeout(r, 0));
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'a', connected: true, ready: false }], you: 0, map: 'tel_marum' }) });
    expect(sock.sent.map((s) => (JSON.parse(s) as { t: string }).t)).toEqual(['hello']);
  });
  // Security review #559, F8: a link must not seat the visitor in somebody's
  // room and ready them. A join with nothing handed over and no ticket of this
  // tab's own is refused here, before any request or socket, and the caller
  // sends the visitor to the /versus/<code> Join confirmation.
  it('?net=<code> with no handed transport and no stored ticket asks for the Join confirmation: no request, no socket (#559 F8)', async () => {
    const calls: string[] = [];
    const fetchFake = (async (url: string) => { calls.push(url); return Response.json({ code: 'ABCDEF', seat: 1, ticket: 'tk' }); }) as unknown as typeof fetch;
    let opened = 0;
    const p = connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: fetchFake, origin: 'http://x', openSocket: () => { opened++; return fakeSocket(); }, replaceUrl: () => {}, note: () => {}, store: null });
    await expect(p).rejects.toBeInstanceOf(JoinNeedsConfirmation);
    await expect(p).rejects.toMatchObject({ code: 'ABCDEF' });
    expect(calls).toEqual([]);
    expect(opened).toBe(0);
  });
  it('a refused create rejects with the HTTP status', async () => {
    const fetchFake = (async () => new Response('build required', { status: 400 })) as unknown as typeof fetch;
    await expect(connectMatch(new URLSearchParams('net=new'), 'm', 'b', { fetch: fetchFake, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null }))
      .rejects.toThrow('match create failed: HTTP 400');
  });
  it('a build mismatch rejects and closes the socket', async () => {
    // A seat this tab already holds (a reload): a bare ?net=<code> link would be refused (#559 F8).
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk', seat: 1 });
    const sock = fakeSocket();
    const p = connectMatch(new URLSearchParams('net=ABCDEF'), 'm', 'b', { fetch: noSocket as never, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session });
    await new Promise((r) => setTimeout(r, 0));
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'error', code: 'build_mismatch' }) });
    await expect(p).rejects.toThrow('room refused: build_mismatch');
    expect(sock.closed).toBeGreaterThan(0);
  });
  it('a room that ends before its start rejects and closes the socket', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk', seat: 1 });
    const sock = fakeSocket();
    const p = connectMatch(new URLSearchParams('net=ABCDEF'), 'm', 'b', { fetch: noSocket as never, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session });
    await new Promise((r) => setTimeout(r, 0));
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'ended', reason: 'expired' }) });
    await expect(p).rejects.toThrow('room ended before the start: expired');
    expect(sock.closed).toBeGreaterThan(0);
  });
  it('an abort that lands during the create opens no socket and rewrites no URL', async () => {
    const ac = new AbortController();
    // A fetch that ignores its signal and answers anyway: the check after it is what must hold.
    const fetchFake = (async () => { ac.abort(); return Response.json({ code: 'ABCDEF', seat: 0, ticket: 'tk' }, { status: 201 }); }) as unknown as typeof fetch;
    let replaced = false;
    const p = connectMatch(new URLSearchParams('net=new'), 'm', 'b', { fetch: fetchFake, origin: 'http://x', openSocket: noSocket, replaceUrl: () => { replaced = true; }, note: () => {}, store: null, signal: ac.signal });
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(replaced).toBe(false);
  });
  it('an abort while waiting for the other seat rejects as an AbortError and closes the transport', async () => {
    const fetchFake = (async () => Response.json({ code: 'ABCDEF', seat: 0, ticket: 'tk' }, { status: 201 })) as unknown as typeof fetch;
    const sock = fakeSocket();
    const ac = new AbortController();
    const p = connectMatch(new URLSearchParams('net=new'), 'm', 'b', { fetch: fetchFake, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, signal: ac.signal });
    await new Promise((r) => setTimeout(r, 0));
    sock.onopen?.({});
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(sock.sent.map((s) => (JSON.parse(s) as { t: string }).t)).toEqual(['hello', 'bye']);
    expect(sock.closed).toBeGreaterThan(0);
  });
  it('a URL that already carries seat (a reload after ?net=new) is refused before any request (M1)', async () => {
    for (const q of ['net=ABCDEF&seat=0', 'net=new&seat=0', 'net=ABCDEF&seat=1&callsign=A']) {
      const calls: string[] = [];
      const fetchFake = (async (url: string) => { calls.push(url); return Response.json({ code: 'ABCDEF', seat: 1, ticket: 'tk' }); }) as unknown as typeof fetch;
      await expect(connectMatch(new URLSearchParams(q), 'm', 'b', { fetch: fetchFake, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null }))
        .rejects.toThrow(RELOAD_REFUSED);
      expect(calls).toEqual([]);
    }
  });
  it('a lower-case code names the upper-case room in the Join confirmation (M8, #559 F8)', async () => {
    const p = connectMatch(new URLSearchParams('net=abcdef'), 'm', 'b', { fetch: noSocket as never, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null });
    await expect(p).rejects.toMatchObject({ code: 'ABCDEF' });
  });
});

const memory = (): StorageLike & { data: Record<string, string> } => {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};
/** A fetch that records every call and answers as the Worker would. */
const recordingFetch = (seat: 0 | 1, ticket = 'tk-fresh') => {
  const calls: string[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    return Response.json({ code: 'ABCDEF', seat, ticket }, { status: 201 });
  }) as unknown as typeof fetch;
  return { f, calls };
};

describe('connectMatch: rejoin and handoff (N1b task 5)', () => {
  afterEach(() => dropHanded('ABCDEF'));

  it('(a) a handed transport is returned at once, without any fetch or socket', async () => {
    const sock = fakeSocket();
    const transport = new WsTransport(() => sock, 'tk-lobby', 'b', { onStart: () => {} });
    const config = CONFIG(9) as unknown as MatchConfig;
    handOver('ABCDEF', { transport, seat: 1, config });
    const { f, calls } = recordingFetch(1);
    const r = await connectMatch(new URLSearchParams('net=abcdef'), 'tel_marum', 'b', { fetch: f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session: memory() });
    expect(calls).toEqual([]);
    expect(r).toEqual({ transport, seat: 1, config });
  });

  it('(a) taking a handed transport installs the battlefield hooks ONCE; the lobby\'s are gone and desync and ended are noted', async () => {
    const sock = fakeSocket();
    const lobbyCalls: string[] = [];
    const transport = new WsTransport(() => sock, 'tk-lobby', 'b', {
      onLobby: () => lobbyCalls.push('lobby'),
      onChat: () => lobbyCalls.push('chat'),
      onEnded: () => lobbyCalls.push('ended'),
      onStart: () => {},
    });
    const spy = vi.spyOn(transport, 'setHooks');
    handOver('ABCDEF', { transport, seat: 0, config: CONFIG(9) as unknown as MatchConfig });
    const notes: string[] = [];
    const { f, calls } = recordingFetch(0);
    await connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: (n) => notes.push(n), store: null, session: memory() });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'lobby', config: null, seats: [], you: 0, map: 'tel_marum' }) });
    sock.onmessage?.({ data: JSON.stringify({ t: 'chat', seat: 1, text: 'hi' }) });
    sock.onmessage?.({ data: JSON.stringify({ t: 'desync', tick: 40, hashes: [1, 2] }) });
    expect(lobbyCalls).toEqual([]);
    expect(notes).toEqual(['DESYNC at tick 40']);
    const sock2 = fakeSocket();
    const t2 = new WsTransport(() => sock2, 'tk', 'b', { onStart: () => {} });
    handOver('ABCDEF', { transport: t2, seat: 0, config: CONFIG(9) as unknown as MatchConfig });
    notes.length = 0;
    await connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: (n) => notes.push(n), store: null, session: memory() });
    sock2.onopen?.({});
    sock2.onmessage?.({ data: JSON.stringify({ t: 'ended', reason: 'left', seat: 1 }) });
    expect(notes).toEqual(['match ended: left']);
  });

  // N1b final fix wave (M-2): an `ended` or a `paused` that lands between the
  // lobby's handOver and the battlefield's take reached only the lobby's hooks,
  // which ignore it once started: no result panel, and a reset pause count.
  it('(M-2) an ended between handOver and take still reaches the hooks installed after it: connectMatch\'s note, then the battlefield\'s onEnded with the seat', async () => {
    const sock = fakeSocket();
    const transport = new WsTransport(() => sock, 'tk-lobby', 'b', { onStart: () => {}, onEnded: () => {} });
    handOver('ABCDEF', { transport, seat: 0, config: CONFIG(9) as unknown as MatchConfig });
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'start', config: CONFIG(9) }) });
    sock.onmessage?.({ data: JSON.stringify({ t: 'ended', reason: 'surrender', seat: 1 }) });
    const notes: string[] = [];
    const r = await connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: (n) => notes.push(n), store: null, session: memory() });
    expect(notes).toEqual(['match ended: surrender']);
    // What main.ts does next, synchronously after the await.
    const ended: unknown[] = [];
    (r.transport as WsTransport).setHooks({ onEnded: (reason, seat) => { ended.push([reason, seat]); } });
    expect(ended).toEqual([['surrender', 1]]);
  });

  it('(M-2) a pause in force at the take reaches the battlefield\'s onPaused, with the pauses left', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    try {
      const sock = fakeSocket();
      const transport = new WsTransport(() => sock, 'tk-lobby', 'b', { onStart: () => {} });
      handOver('ABCDEF', { transport, seat: 1, config: CONFIG(9) as unknown as MatchConfig });
      sock.onopen?.({});
      sock.onmessage?.({ data: JSON.stringify({ t: 'start', config: CONFIG(9) }) });
      sock.onmessage?.({ data: JSON.stringify({ t: 'paused', seat: 0, remainingMs: 90000, pausesLeft: [2, 3] }) });
      vi.advanceTimersByTime(4000);
      const r = await connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session: memory() });
      const paused: unknown[] = [];
      (r.transport as WsTransport).setHooks({ onPaused: (seat, ms, left) => { paused.push([seat, ms, left]); } });
      expect(paused).toEqual([[0, 86000, [2, 3]]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('(a) a handed match is returned even when the URL\'s map differs from the config\'s: the battlefield reports the mismatch', async () => {
    const transport = new WsTransport(() => fakeSocket(), 'tk-lobby', 'b', { onStart: () => {} });
    const config = CONFIG(9) as unknown as MatchConfig;
    handOver('ABCDEF', { transport, seat: 0, config });
    const { f, calls } = recordingFetch(0);
    const r = await connectMatch(new URLSearchParams('net=ABCDEF'), 'qarn_hadid', 'b', { fetch: f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session: memory() });
    expect(r.config).toBe(config);
    expect(r.config?.map).toBe('tel_marum');
    expect(calls).toEqual([]);
  });

  it('(R-B19) a stored ticket the room refuses (bad_ticket) is forgotten, so the next reload falls to a fresh join', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-old', seat: 1 });
    const sock = fakeSocket();
    const p = connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session });
    await new Promise((r) => setTimeout(r, 0));
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'error', code: 'bad_ticket' }) });
    await expect(p).rejects.toThrow('room refused: bad_ticket');
    expect(loadSeat(session, 'ABCDEF')).toBeNull();
  });

  it('(R-B19) a stored ticket whose room has ended is forgotten', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-old', seat: 1 });
    const sock = fakeSocket();
    const p = connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session });
    await new Promise((r) => setTimeout(r, 0));
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'ended', reason: 'expired' }) });
    await expect(p).rejects.toThrow('room ended before the start: expired');
    expect(loadSeat(session, 'ABCDEF')).toBeNull();
  });

  it('(R-B19) a build mismatch keeps the ticket: the room is alive and the seat is still this tab\'s', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-keep', seat: 1 });
    const sock = fakeSocket();
    const p = connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session });
    await new Promise((r) => setTimeout(r, 0));
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'error', code: 'build_mismatch' }) });
    await expect(p).rejects.toThrow('room refused: build_mismatch');
    expect(loadSeat(session, 'ABCDEF')).toEqual({ ticket: 'tk-keep', seat: 1 });
  });

  // M-5: the player left this screen, so the handed match is left -- a `bye`,
  // as the battlefield's own disposer sends -- not detached, which left the
  // other seat in an endless 'gone' stall.
  it('(a) an already-aborted signal leaves a handed transport (bye, as the battlefield\'s disposer does) and throws AbortError, before any fetch', async () => {
    const sock = fakeSocket();
    const transport = new WsTransport(() => sock, 'tk-lobby', 'b', { onStart: () => {} });
    const spy = vi.spyOn(transport, 'setHooks');
    handOver('ABCDEF', { transport, seat: 0, config: CONFIG(9) as unknown as MatchConfig });
    sock.onopen?.({});
    const ac = new AbortController();
    ac.abort();
    const { f, calls } = recordingFetch(0);
    await expect(connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session: memory(), signal: ac.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    expect(takeHanded('ABCDEF')).toBeNull();
    expect(sock.closed).toBeGreaterThan(0);
    expect(sock.sent.map((s) => (JSON.parse(s) as { t: string }).t)).toEqual(['hello', 'bye']);
    expect(transport.status()).toEqual({ kind: 'closed', reason: 'left' });
  });

  it('(a) an already-aborted signal on a rejoin throws AbortError before any socket is opened or ticket forgotten', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-stored', seat: 1 });
    const ac = new AbortController();
    ac.abort();
    const { f, calls } = recordingFetch(0);
    await expect(connectMatch(new URLSearchParams('net=ABCDEF&seat=1'), 'tel_marum', 'b', { fetch: f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session, signal: ac.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toEqual([]);
    expect(loadSeat(session, 'ABCDEF')).toEqual({ ticket: 'tk-stored', seat: 1 });
  });

  for (const q of ['net=ABCDEF&seat=1', 'net=ABCDEF']) {
    it(`(b) ${q} with a stored ticket sends hello with THAT ticket, posts nothing, and resolves on the room's log`, async () => {
      const session = memory();
      saveSeat(session, 'ABCDEF', { ticket: 'tk-stored', seat: 1 });
      const { f, calls } = recordingFetch(0);
      const sock = fakeSocket();
      const opened: string[] = [];
      let replaced = false;
      const p = connectMatch(new URLSearchParams(q), 'tel_marum', 'b', {
        fetch: f, origin: 'http://x', openSocket: (u) => { opened.push(u); return sock; }, replaceUrl: () => { replaced = true; }, note: () => {}, store: null, session,
      });
      await new Promise((r) => setTimeout(r, 0));
      // Posts nothing. The one request is the reload's snapshot GET (S4): the recording fetch answers it 201, which is
      // `http_status`, so the hello below is the same bytes as before the snapshot work.
      expect(calls).toEqual(['GET http://x/api/match/ABCDEF/snapshot']);
      expect(opened).toEqual(['ws://x/api/match/ABCDEF/ws']);
      sock.onopen?.({});
      expect(sock.sent.map((s) => JSON.parse(s) as unknown)).toEqual([{ t: 'hello', ticket: 'tk-stored', build: 'b' }]);
      sock.onmessage?.({ data: JSON.stringify({ t: 'log', config: CONFIG(3), frames: [{ tick: 0, cmds: [] }, { tick: 1, cmds: [] }] }) });
      const r = await p;
      expect(r.seat).toBe(1);
      expect(r.config?.seed).toBe(3);
      expect(r.transport.local).toBe(false);
      expect(r.transport.status()).toEqual({ kind: 'live', behind: 2 });
      expect(replaced).toBe(false);
    });
  }

  it('GH-2719: a reload that waits in its own lobby carries that lobby\'s chat: false into the match, and a later open lobby clears it', async () => {
    for (const lobbies of [[false], [false, undefined], [undefined]] as (false | undefined)[][]) {
      const session = memory();
      saveSeat(session, 'ABCDEF', { ticket: 'tk-stored', seat: 0 });
      const sock = fakeSocket();
      const p = connectMatch(new URLSearchParams('net=ABCDEF&seat=0'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session });
      await new Promise((r) => setTimeout(r, 0));
      sock.onopen?.({});
      for (const chat of lobbies) {
        sock.onmessage?.({ data: JSON.stringify({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'a', connected: true, ready: false }], you: 0, map: 'tel_marum', ...(chat === false ? { chat } : {}) }) });
      }
      sock.onmessage?.({ data: JSON.stringify({ t: 'start', config: CONFIG(4) }) });
      expect([lobbies, (await p).chatClosed]).toEqual([lobbies, lobbies.at(-1) === false ? true : undefined]);
    }
  });

  it('GH-2719: openRoom carries the first lobby\'s chat: false, and leaves it out when the lobby names none', async () => {
    for (const chat of [false, undefined] as const) {
      const sock = fakeSocket();
      const session = memory();
      saveSeat(session, 'ABCDEF', { ticket: 'tk-j', seat: 1 });
      const p = openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'Bo' }, 'b', { fetch: noSocket as never, origin: 'http://x', openSocket: () => sock, store: { getItem: () => 'pid', setItem: () => {} }, session });
      await new Promise((r) => setTimeout(r, 0));
      sock.onopen?.({});
      sock.onmessage?.({ data: JSON.stringify({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'a', connected: true, ready: false }], you: 1, map: 'tel_marum', ...(chat === false ? { chat } : {}) }) });
      const r = await p;
      expect([chat, r.lobby.chat]).toEqual([chat, chat]);
      expect('chat' in r.lobby).toBe(chat === false);
    }
  });

  it('(b) a rejoin that lands back in the lobby (a reload before the start) readies and waits for the start', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-stored', seat: 0 });
    const sock = fakeSocket();
    const p = connectMatch(new URLSearchParams('net=ABCDEF&seat=0'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session });
    await new Promise((r) => setTimeout(r, 0));
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'a', connected: true, ready: false }, { seat: 1, callsign: 'b', connected: true, ready: true }], you: 0, map: 'tel_marum' }) });
    expect(sock.sent.map((s) => (JSON.parse(s) as { t: string }).t)).toEqual(['hello', 'ready']);
    sock.onmessage?.({ data: JSON.stringify({ t: 'start', config: CONFIG(4) }) });
    expect((await p).seat).toBe(0);
  });

  it('(b) a stored ticket the room refuses rejects and closes the socket', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-old', seat: 1 });
    const sock = fakeSocket();
    const p = connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session });
    await new Promise((r) => setTimeout(r, 0));
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'error', code: 'bad_ticket' }) });
    await expect(p).rejects.toThrow('room refused: bad_ticket');
    expect(sock.closed).toBeGreaterThan(0);
  });

  it('(b) ?net=new never rejoins, even with a ticket stored for some code', async () => {
    const session = memory();
    saveSeat(session, 'NEW', { ticket: 'tk-x', seat: 1 });
    const { f, calls } = recordingFetch(0);
    void connectMatch(new URLSearchParams('net=new'), 'tel_marum', 'b', { fetch: f, origin: 'http://x', openSocket: () => fakeSocket(), replaceUrl: () => {}, note: () => {}, store: null, session });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual(['POST http://x/api/match']);
  });

  it('(c) ?seat with no stored ticket still throws RELOAD_REFUSED, before any request', async () => {
    const session = memory();
    saveSeat(session, 'GHIJKL', { ticket: 'tk-other', seat: 0 });
    for (const q of ['net=ABCDEF&seat=1', 'net=new&seat=0']) {
      const { f, calls } = recordingFetch(1);
      await expect(connectMatch(new URLSearchParams(q), 'm', 'b', { fetch: f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session }))
        .rejects.toThrow(RELOAD_REFUSED);
      expect(calls).toEqual([]);
    }
  });

  it('(d) a create stores its ticket under the code the Worker gave, and a reload of the rewritten URL rejoins with it', async () => {
    const session = memory();
    let url = 'net=new';
    const { f, calls } = recordingFetch(0, 'tk-host');
    void connectMatch(new URLSearchParams(url), 'tel_marum', 'b', {
      fetch: f, origin: 'http://x', openSocket: () => fakeSocket(), note: () => {}, store: null, session,
      replaceUrl: (code, seat) => { url = `net=${code}&seat=${seat}`; },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(loadSeat(session, 'ABCDEF')).toEqual({ ticket: 'tk-host', seat: 0 });
    // The reload: the rewritten URL, the same tab's session.
    const sock = fakeSocket();
    void connectMatch(new URLSearchParams(url), 'tel_marum', 'b', { fetch: f, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual(['POST http://x/api/match', 'GET http://x/api/match/ABCDEF/snapshot']);
    sock.onopen?.({});
    expect(JSON.parse(sock.sent[0])).toEqual({ t: 'hello', ticket: 'tk-host', build: 'b' });
  });
});

/** A real snapshot of room ABCDEF at frame 1199, written by build 'b' with this build's content digest. */
async function snapshotResponse(over: { build?: string; matchId?: string; status?: number } = {}): Promise<Response> {
  if (over.status === 204) return new Response(null, { status: 204 });
  const sim = new Sim({ seed: 1, width: 8, height: 8, capacity: 4 });
  const raw = encodeSim(sim, { build: over.build ?? 'b', matchId: over.matchId ?? 'ABCDEF', contentDigest: shippedContentDigest() >>> 0, frameTick: 1199, matchDigest: 7 });
  const gz = await gzipBytes(raw);
  return new Response(gz as BodyInit, { status: 200, headers: { 'x-snapshot-tick': '1199', 'x-snapshot-sha': await sha256Hex(raw), 'x-snapshot-digest': '7' } });
}
/** A fetch for a reload: answers the GET with `answer()` and records every call (url, method, headers). */
const reloadFetch = (answer: () => Promise<Response>) => {
  const calls: { url: string; method: string; headers: unknown }[] = [];
  const f = ((url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', headers: init?.headers });
    return answer();
  }) as unknown as typeof fetch;
  return { f, calls };
};
const hellosOf = (sock: ReturnType<typeof fakeSocket>): unknown[] => sock.sent.map((x) => JSON.parse(x) as { t: string }).filter((m) => m.t === 'hello');
const LOG = (frames: number[]) => JSON.stringify({ t: 'log', config: CONFIG(3), frames: frames.map((tick) => ({ tick, cmds: [] })) });

describe('connectMatch: a reload asks for the room\'s snapshot before its hello (snapshot S4 task 8)', () => {
  const reload = (f: typeof fetch, sock: ReturnType<typeof fakeSocket>, over: { session?: ReturnType<typeof memory>; signal?: AbortSignal; open?: () => ReturnType<typeof fakeSocket> } = {}) => {
    const session = over.session ?? memory();
    if (!over.session) saveSeat(session, 'ABCDEF', { ticket: 'tk-secret', seat: 1 });
    return connectMatch(new URLSearchParams('net=ABCDEF&seat=1'), 'tel_marum', 'b', {
      fetch: f, origin: 'http://x', openSocket: over.open ?? (() => sock), replaceUrl: () => {}, note: () => {}, store: null, session, ...(over.signal ? { signal: over.signal } : {}),
    });
  };

  it('a snapshot that verifies makes the hello carry from: frame + 1, and resolves with rejoin.path snapshot', async () => {
    const { f, calls } = reloadFetch(() => snapshotResponse());
    const sock = fakeSocket();
    const p = reload(f, sock);
    await vi.waitFor(() => expect(sock.onopen).not.toBeNull());
    sock.onopen?.({});
    expect(hellosOf(sock)).toEqual([{ t: 'hello', ticket: 'tk-secret', build: 'b', from: 1200 }]);
    sock.onmessage?.({ data: JSON.stringify({ t: 'log', config: CONFIG(3), frames: [{ tick: 1200, cmds: [] }, { tick: 1201, cmds: [] }], from: 1200 }) });
    const r = await p;
    expect(r.rejoin?.path).toBe('snapshot');
    if (r.rejoin?.path === 'snapshot') expect(r.rejoin.verified.frameTick).toBe(1199);
    // One GET, to the room's own route; the ticket rides in Authorization only.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: 'http://x/api/match/ABCDEF/snapshot', method: 'GET', headers: { authorization: 'Bearer tk-secret' } });
    expect(calls[0]?.url).not.toContain('tk-secret');
    expect(r.transport.status()).toEqual({ kind: 'live', behind: 2 });
  });

  it('the post-hello fallback restarts the transport only AFTER the log handler returned, and the old log never enters the new clock (S4 T9 F2)', async () => {
    // The file's CONFIG is mode sandbox, so a snapshot that verified is still refused by restoreForRejoin: not_versus.
    const { f } = reloadFetch(() => snapshotResponse());
    const first = fakeSocket();
    const second = fakeSocket();
    const socks = [first, second];
    let opened = 0;
    const p = reload(f, first, { open: () => socks[opened++] ?? second });
    await vi.waitFor(() => expect(first.onopen).not.toBeNull());
    first.onopen?.({});
    expect(hellosOf(first)).toEqual([{ t: 'hello', ticket: 'tk-secret', build: 'b', from: 1200 }]);
    // The log handler runs onStart, which resolves the promise. It RETURNS here, synchronously, before any continuation.
    first.onmessage?.({ data: JSON.stringify({ t: 'log', config: CONFIG(3), frames: [{ tick: 1200, cmds: [] }, { tick: 1201, cmds: [] }], from: 1200 }) });
    expect(opened).toBe(1);
    expect(first.closed).toBe(0);
    const r = await p;
    expect(r.rejoin?.path).toBe('snapshot');
    expect(opened).toBe(1);
    // main.ts's boot: settleRejoin after connect resolved.
    const settled = settleRejoin(CONFIG(3) as unknown as MatchConfig, r.rejoin, r.transport as WsTransport);
    expect(settled.rejoin).toEqual({ path: 'full', reason: 'not_versus' });
    expect(opened).toBe(2);
    expect(first.closed).toBe(1);
    second.onopen?.({});
    expect(hellosOf(second)).toEqual([{ t: 'hello', ticket: 'tk-secret', build: 'b' }]);
    // The room answers the second hello with the WHOLE log; the clock starts at 0 and holds exactly that log.
    second.onmessage?.({ data: LOG([0, 1, 2, 3]) });
    expect(r.transport.take(10).map((x) => x.tick)).toEqual([0, 1]);
    expect(r.transport.status()).toEqual({ kind: 'live', behind: 2 });
  });

  it('a 204 sends no from, and resolves with rejoin full / none: the log is the whole one', async () => {
    const { f } = reloadFetch(() => snapshotResponse({ status: 204 }));
    const sock = fakeSocket();
    const p = reload(f, sock);
    await vi.waitFor(() => expect(sock.onopen).not.toBeNull());
    sock.onopen?.({});
    expect(hellosOf(sock)).toEqual([{ t: 'hello', ticket: 'tk-secret', build: 'b' }]);
    expect('from' in (hellosOf(sock)[0] as object)).toBe(false);
    sock.onmessage?.({ data: LOG([0, 1]) });
    expect((await p).rejoin).toEqual({ path: 'full', reason: 'none' });
  });

  it('a snapshot of another build is refused before the hello: no from, reason build_mismatch', async () => {
    const { f } = reloadFetch(() => snapshotResponse({ build: 'other' }));
    const sock = fakeSocket();
    const p = reload(f, sock);
    await vi.waitFor(() => expect(sock.onopen).not.toBeNull());
    sock.onopen?.({});
    expect(hellosOf(sock)).toEqual([{ t: 'hello', ticket: 'tk-secret', build: 'b' }]);
    sock.onmessage?.({ data: LOG([0, 1]) });
    expect((await p).rejoin).toEqual({ path: 'full', reason: 'build_mismatch' });
  });

  it('a fetch that throws synchronously, or rejects, is today\'s reload: the hello is the same bytes, reason fetch_failed', async () => {
    for (const f of [((): never => { throw new TypeError('offline'); }) as unknown as typeof fetch, (() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch]) {
      const sock = fakeSocket();
      const p = reload(f, sock);
      await vi.waitFor(() => expect(sock.onopen).not.toBeNull());
      sock.onopen?.({});
      expect(sock.sent).toEqual([JSON.stringify({ t: 'hello', ticket: 'tk-secret', build: 'b' })]);
      sock.onmessage?.({ data: LOG([0, 1]) });
      expect((await p).rejoin).toEqual({ path: 'full', reason: 'fetch_failed' });
    }
  });

  it('an abort during the GET rejects as an AbortError, opens no socket, and keeps the stored ticket', async () => {
    const ac = new AbortController();
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-secret', seat: 1 });
    // A fetch that honours its signal, as the browser's does.
    const f = ((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })) as unknown as typeof fetch;
    const open = vi.fn(() => fakeSocket());
    const p = reload(f, fakeSocket(), { session, signal: ac.signal, open });
    const settled = expect(p).rejects.toMatchObject({ name: 'AbortError' });
    await new Promise((r) => setTimeout(r, 0));
    ac.abort();
    await settled;
    expect(open).not.toHaveBeenCalled();
    expect(loadSeat(session, 'ABCDEF')).toEqual({ ticket: 'tk-secret', seat: 1 });
  });

  it('an abort that lands while a fetch IGNORING its signal is still pending also opens no socket', async () => {
    const ac = new AbortController();
    let release: () => void = () => {};
    const f = (() => new Promise<Response>((resolve) => { release = () => resolve(new Response(null, { status: 204 })); })) as unknown as typeof fetch;
    const open = vi.fn(() => fakeSocket());
    const p = reload(f, fakeSocket(), { signal: ac.signal, open });
    const settled = expect(p).rejects.toMatchObject({ name: 'AbortError' });
    await new Promise((r) => setTimeout(r, 0));
    ac.abort();
    release();
    await settled;
    expect(open).not.toHaveBeenCalled();
  });

  it('a first create and a first join (POST paths) never fetch a snapshot; nor does a page with no ?net', async () => {
    const calls: string[] = [];
    const f = ((url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      return Promise.resolve(Response.json({ code: 'ABCDEF', seat: 0, ticket: 'tk-new' }, { status: 201 }));
    }) as unknown as typeof fetch;
    const deps = { fetch: f, origin: 'http://x', openSocket: () => fakeSocket(), replaceUrl: () => {}, note: () => {}, store: null, session: memory() };
    void connectMatch(new URLSearchParams('net=new&mode=versus'), 'tel_marum', 'b', deps);
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual(['POST http://x/api/match']);
    await connectMatch(new URLSearchParams(''), 'tel_marum', 'b', deps);
    // A bare ?net=<code> with no ticket is the Join confirmation, which asks for nothing either.
    await expect(connectMatch(new URLSearchParams('net=GHIJKL'), 'tel_marum', 'b', { ...deps, session: memory() })).rejects.toBeInstanceOf(JoinNeedsConfirmation);
    expect(calls).toEqual(['POST http://x/api/match']);
  });

  it('a handed-over transport asks for no snapshot even when the tab holds a ticket, and carries no rejoin', async () => {
    const { f, calls } = reloadFetch(() => snapshotResponse());
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-lobby', seat: 1 });
    const transport = new WsTransport(() => fakeSocket(), 'tk-lobby', 'b', { onStart: () => {} });
    handOver('ABCDEF', { transport, seat: 1, config: CONFIG(9) as unknown as MatchConfig });
    const r = await connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session });
    expect(calls).toEqual([]);
    expect(r.rejoin).toBeUndefined();
    dropHanded('ABCDEF');
  });
});

describe('connectMatch: the seat\'s snapshot link (snapshot S4 task 8)', () => {
  afterEach(() => dropHanded('ABCDEF'));

  it('a LocalTransport (no ?net) has no link, and no rejoin', async () => {
    const r = await connectMatch(new URLSearchParams(''), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session: memory() });
    expect(r.snapshots).toBeUndefined();
    expect(r.rejoin).toBeUndefined();
  });

  it('a handed-over seat has a link that uploads with the ticket the lobby stored', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-lobby', seat: 1 });
    const transport = new WsTransport(() => fakeSocket(), 'tk-lobby', 'b', { onStart: () => {} });
    handOver('ABCDEF', { transport, seat: 1, config: CONFIG(9) as unknown as MatchConfig });
    const seen: { url: string; init?: RequestInit }[] = [];
    const f = ((url: string, init?: RequestInit) => { seen.push({ url, ...(init ? { init } : {}) }); return Promise.resolve(new Response(null, { status: 201 })); }) as unknown as typeof fetch;
    const r = await connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session });
    expect(r.snapshots).toBeDefined();
    expect(await r.snapshots?.upload(1199, new Uint8Array([1]))).toBe('stored');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe('http://x/api/match/ABCDEF/snapshot');
    expect(seen[0]?.init?.headers).toMatchObject({ authorization: 'Bearer tk-lobby' });
  });

  it('a handed-over seat whose tab holds no ticket has no link (nothing to authorise an upload)', async () => {
    const transport = new WsTransport(() => fakeSocket(), 'tk-lobby', 'b', { onStart: () => {} });
    handOver('ABCDEF', { transport, seat: 1, config: CONFIG(9) as unknown as MatchConfig });
    const r = await connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session: memory() });
    expect(r.snapshots).toBeUndefined();
  });

  it('a create has a link built from the ticket the Worker gave', async () => {
    const { f } = recordingFetch(0, 'tk-host');
    const sock = fakeSocket();
    const p = connectMatch(new URLSearchParams('net=new&mode=versus'), 'tel_marum', 'b', { fetch: f, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session: memory() });
    await vi.waitFor(() => expect(sock.onopen).not.toBeNull());
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'start', config: CONFIG(4) }) });
    const r = await p;
    expect(r.snapshots).toBeDefined();
    expect(r.rejoin).toBeUndefined();
  });

  it('a reload has a link too (the producer of a rejoined seat)', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-stored', seat: 0 });
    const sock = fakeSocket();
    const p = connectMatch(new URLSearchParams('net=ABCDEF&seat=0'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session });
    await vi.waitFor(() => expect(sock.onopen).not.toBeNull());
    sock.onopen?.({});
    sock.onmessage?.({ data: LOG([0, 1]) });
    expect((await p).snapshots).toBeDefined();
  });
});

describe('openRoom: the lobby\'s create and join (N1b task 6, R-B8)', () => {
  const LOBBY_TWO = { t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'Ari', connected: true, ready: false }, { seat: 1, callsign: 'Bo', connected: true, ready: false }], you: 0, map: 'qarn_hadid' };
  const deps = (over: Partial<OpenDeps> = {}): OpenDeps => ({
    fetch: noSocket as never, origin: 'http://x', openSocket: noSocket, store: { getItem: () => 'pid-o', setItem: () => {} }, session: memory(), ...over,
  });
  const answering = (status: number, body: unknown = { code: 'ABCDEF', seat: 0, ticket: 'tk-o' }) => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return status < 300 ? Response.json(body, { status }) : new Response('', { status });
    }) as unknown as typeof fetch;
    return { f, calls };
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('a create posts mode versus with the chosen map, and resolves at the first lobby WITHOUT saying ready', async () => {
    const { f, calls } = answering(201);
    const sock = fakeSocket();
    const session = memory();
    const p = openRoom({ kind: 'create', map: 'qarn_hadid', callsign: 'Ari' }, 'b', deps({ fetch: f, openSocket: () => sock, session }));
    await tick();
    expect(calls).toEqual([{ url: 'http://x/api/match', body: { player: 'pid-o', callsign: 'Ari', map: 'qarn_hadid', build: 'b', mode: 'versus', matchup: 'mirror' } }]);
    expect(loadSeat(session, 'ABCDEF')).toEqual({ ticket: 'tk-o', seat: 0 });
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify(LOBBY_TWO) });
    const r = await p;
    expect(r.code).toBe('ABCDEF');
    expect(r.seat).toBe(0);
    // A lobby that names no factions is the mirror.
    expect(r.lobby).toEqual({ seats: LOBBY_TWO.seats, map: 'qarn_hadid', factions: ['kdf', 'kdf'], kit: 'matched' });
    expect(r.transport).toBeInstanceOf(WsTransport);
    // Both seats connected, and still only the hello: the lobby's Ready is the player's.
    expect(sock.sent.map((s) => (JSON.parse(s) as { t: string }).t)).toEqual(['hello']);
  });

  it('GH-2250: a public room from the queue is opened with its seat and ticket: no request, the ticket stored, only the hello', async () => {
    const { f, calls } = answering(201);
    const sock = fakeSocket();
    const urls: string[] = [];
    const session = memory();
    const p = openRoom({ kind: 'ticket', code: 'qrstuv', seat: 1, ticket: 'tk-q' }, 'b', deps({ fetch: f, openSocket: (u) => (urls.push(u), sock), session }));
    await tick();
    expect(calls).toEqual([]);
    expect(urls).toEqual(['ws://x/api/match/QRSTUV/ws']);
    expect(loadSeat(session, 'QRSTUV')).toEqual({ ticket: 'tk-q', seat: 1, public: true });
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ ...LOBBY_TWO, you: 1 }) });
    const r = await p;
    expect(r.code).toBe('QRSTUV');
    expect(r.seat).toBe(1);
    expect(sock.sent.map((s) => (JSON.parse(s) as { t: string }).t)).toEqual(['hello']);
  });

  it('GH-2250: a reload rejoins a stored public seat as public; one the room no longer honours is forgotten and never falls to a join', async () => {
    const calls: string[] = [];
    const f = ((url: string) => (calls.push(url), Promise.reject(new Error('a join was sent')))) as unknown as typeof fetch;
    const session = memory();
    saveSeat(session, 'QRSTUV', { ticket: 'tk-q', seat: 1, public: true });
    const sock = fakeSocket();
    const p = openRoom({ kind: 'join', code: 'qrstuv', callsign: '' }, 'b', deps({ fetch: f, openSocket: () => sock, session }));
    await tick();
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ ...LOBBY_TWO, you: 1 }) });
    expect((await p).public).toBe(true);
    const gone = fakeSocket();
    const q = openRoom({ kind: 'join', code: 'QRSTUV', callsign: '' }, 'b', deps({ fetch: f, openSocket: () => gone, session }));
    await tick();
    gone.onopen?.({});
    gone.onmessage?.({ data: JSON.stringify({ t: 'error', code: 'bad_ticket' }) });
    await expect(q).rejects.toThrow('room refused: bad_ticket');
    expect(loadSeat(session, 'QRSTUV')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('a friend seat rejoined from the store is not public', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-f', seat: 0 });
    const sock = fakeSocket();
    const p = openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'Ari' }, 'b', deps({ openSocket: () => sock, session }));
    await tick();
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify(LOBBY_TWO) });
    expect((await p).public).toBeUndefined();
  });

  it('a create sends the host\'s matchup, and the lobby\'s factions come back by seat (2026-10-14)', async () => {
    const { f, calls } = answering(201);
    const sock = fakeSocket();
    const p = openRoom({ kind: 'create', map: 'tel_marum', callsign: 'Ari', matchup: 'sarim' }, 'b', deps({ fetch: f, openSocket: () => sock, session: memory() }));
    await tick();
    expect((calls[0].body as { matchup: string }).matchup).toBe('sarim');
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ ...LOBBY_TWO, factions: ['sarim', 'kdf'] }) });
    expect((await p).lobby.factions).toEqual(['sarim', 'kdf']);
  });

  it('GH-976 P2: a create with a win mode carries it in the body, one without says nothing of it, and the lobby\'s mode comes back', async () => {
    const withMode = answering(201);
    const sock = fakeSocket();
    const p = openRoom({ kind: 'create', map: 'wadi_tarfan', callsign: 'Ari', winMode: 'points' }, 'b', deps({ fetch: withMode.f, openSocket: () => sock, session: memory() }));
    await tick();
    expect(withMode.calls[0].body.winMode).toBe('points');
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ ...LOBBY_TWO, map: 'wadi_tarfan', winMode: 'points' }) });
    expect((await p).lobby.winMode).toBe('points');
    const without = answering(201);
    const sock2 = fakeSocket();
    const q = openRoom({ kind: 'create', map: 'wadi_tarfan', callsign: 'Ari' }, 'b', deps({ fetch: without.f, openSocket: () => sock2, session: memory() }));
    await tick();
    expect('winMode' in without.calls[0].body).toBe(false);
    sock2.onopen?.({});
    sock2.onmessage?.({ data: JSON.stringify({ ...LOBBY_TWO, map: 'wadi_tarfan' }) });
    expect('winMode' in (await q).lobby).toBe(false);
  });

  describe('GH-2045: standard kit only: nothing of the account rides a create or a join', () => {
    const KIT_KEYS = ['kit', 'tiers', 'picks', 'specials', 'unlocks'];
    const sent = (body: Record<string, unknown>): string[] => Object.keys(body).filter((k) => KIT_KEYS.includes(k));

    it('a create sends no kit rule and no claim key, whatever the account owns', async () => {
      const { f, calls } = answering(201);
      void openRoom({ kind: 'create', map: 'tel_marum', callsign: 'Ari' }, 'b', deps({ fetch: f, openSocket: () => fakeSocket() })).catch(() => {});
      await tick();
      expect(sent(calls[0].body)).toEqual([]);
      expect(calls[0].url).toBe('http://x/api/match');
    });

    it('a join sends no kit rule and no claim key either', async () => {
      const { f, calls } = answering(200, { code: 'ABCDEF', seat: 1, ticket: 'tk-j' });
      void openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'Bo' }, 'b', deps({ fetch: f, openSocket: () => fakeSocket() })).catch(() => {});
      await tick();
      expect(sent(calls[0].body)).toEqual([]);
    });

    it('a lobby names no kit rule; one that names matched comes back as matched, and one that names brigade never reaches the caller', async () => {
      for (const [lobby, expected] of [[LOBBY_TWO, 'matched'], [{ ...LOBBY_TWO, kit: 'matched' }, 'matched']] as const) {
        const { f } = answering(201);
        const sock = fakeSocket();
        const p = openRoom({ kind: 'create', map: 'tel_marum', callsign: 'Ari' }, 'b', deps({ fetch: f, openSocket: () => sock }));
        await tick();
        sock.onopen?.({});
        sock.onmessage?.({ data: JSON.stringify(lobby) });
        expect((await p).lobby.kit).toBe(expected);
      }
      // A lobby naming brigade fails to parse (`parseServerMsg` is null), so the opened room never gets a lobby and the open fails.
      const { f } = answering(201);
      const sock = fakeSocket();
      const p = openRoom({ kind: 'create', map: 'tel_marum', callsign: 'Ari' }, 'b', deps({ fetch: f, openSocket: () => sock })).then(() => 'opened', () => 'refused');
      await tick();
      sock.onopen?.({});
      sock.onmessage?.({ data: JSON.stringify({ ...LOBBY_TWO, kit: 'brigade' }) });
      expect(await Promise.race([p, new Promise((r) => setTimeout(() => r('pending'), 50))])).not.toBe('opened');
    });
  });

  it('cleans the callsign it sends, on create and on join (N1b follow-up): the same function the room runs', async () => {
    for (const req of [
      { kind: 'create', map: 'qarn_hadid', callsign: '\u202EAr\u0000i  ' } as const,
      { kind: 'join', code: 'ABCDEF', callsign: '\u202EAr\u0000i  ' } as const,
    ]) {
      const { f, calls } = answering(201);
      const p = openRoom(req, 'b', deps({ fetch: f, openSocket: () => fakeSocket() }));
      await tick();
      expect(calls[0].body.callsign, req.kind).toBe('Ar i');
      void p.catch(() => {});
    }
    const { f, calls } = answering(201);
    void openRoom({ kind: 'create', map: 'qarn_hadid', callsign: '\u200B\u0007' }, 'b', deps({ fetch: f, openSocket: () => fakeSocket() })).catch(() => {});
    await tick();
    expect(calls[0].body.callsign).toBe('Lion');
  });

  it('a join posts to the code\'s join route with the callsign and no mode', async () => {
    const { f, calls } = answering(200, { code: 'ABCDEF', seat: 1, ticket: 'tk-j' });
    const sock = fakeSocket();
    const p = openRoom({ kind: 'join', code: 'abcdef', callsign: 'Bo' }, 'b', deps({ fetch: f, openSocket: () => sock }));
    await tick();
    expect(calls).toEqual([{ url: 'http://x/api/match/ABCDEF/join', body: { player: 'pid-o', callsign: 'Bo', build: 'b' } }]);
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ ...LOBBY_TWO, you: 1 }) });
    expect((await p).seat).toBe(1);
  });

  for (const [status, reason] of [[404, 'not_found'], [400, 'not_found'], [409, 'full'], [503, 'failed']] as const) {
    it(`a join answered ${status} rejects as ${reason}, and opens no socket`, async () => {
      const { f } = answering(status);
      const err = await openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'Bo' }, 'b', deps({ fetch: f })).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RoomRefused);
      expect((err as RoomRefused).reason).toBe(reason);
    });
  }

  // GH-3004: a create the day refuses says which limit, and when it ends (`Retry-After`); any other refusal stays `failed`.
  for (const [body, reason, limit] of [[{ refused: 'mine', limit: 5 }, 'rooms_mine', 5], [{ refused: 'day' }, 'rooms_full', undefined], [{ refused: 'guests' }, 'rooms_guests', undefined]] as const) {
    it(`a create answered 503 ${JSON.stringify(body)} rejects as ${reason}, with the limit and its end`, async () => {
      const f = (async () => Response.json(body, { status: 503, headers: { 'retry-after': '3600' } })) as unknown as typeof fetch;
      const before = Date.now();
      const err = await openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: f })).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RoomRefused);
      const r = err as RoomRefused;
      expect([r.reason, r.limit]).toEqual([reason, limit]);
      expect(r.until).toBeGreaterThanOrEqual(before + 3_600_000);
      expect(r.until).toBeLessThanOrEqual(Date.now() + 3_600_000);
    });
  }
  for (const [label, res] of [
    ['a text body', () => new Response('rooms are full for today', { status: 503, headers: { 'retry-after': '3600' } })],
    ['no Retry-After', () => Response.json({ refused: 'mine', limit: 5 }, { status: 503 })],
    ['another refusal word', () => Response.json({ refused: 'other' }, { status: 503, headers: { 'retry-after': '3600' } })],
    ['a 500', () => Response.json({ refused: 'day' }, { status: 500, headers: { 'retry-after': '3600' } })],
  ] as const) {
    it(`a create answered with ${label} stays failed`, async () => {
      const f = (async () => res()) as unknown as typeof fetch;
      const err = await openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: f })).catch((e: unknown) => e);
      expect((err as RoomRefused).reason).toBe('failed');
    });
  }

  it('a fetch that throws (offline) rejects as failed', async () => {
    const f = (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
    const err = await openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: f })).catch((e: unknown) => e);
    expect((err as RoomRefused).reason).toBe('failed');
  });

  it('a build mismatch before the lobby rejects as build and closes the socket', async () => {
    const { f } = answering(200, { code: 'ABCDEF', seat: 1, ticket: 'tk-j' });
    const sock = fakeSocket();
    const p = openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'Bo' }, 'b', deps({ fetch: f, openSocket: () => sock }));
    await tick();
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'error', code: 'build_mismatch' }) });
    const err = await p.catch((e: unknown) => e);
    expect((err as RoomRefused).reason).toBe('build');
    expect(sock.closed).toBeGreaterThan(0);
  });

  it('a join for a code this tab holds a seat in rejoins with the stored ticket and posts nothing', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-held', seat: 0 });
    const { f, calls } = answering(200);
    const sock = fakeSocket();
    const p = openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'Ari' }, 'b', deps({ fetch: f, openSocket: () => sock, session }));
    await tick();
    expect(calls).toEqual([]);
    sock.onopen?.({});
    expect(JSON.parse(sock.sent[0])).toEqual({ t: 'hello', ticket: 'tk-held', build: 'b' });
    sock.onmessage?.({ data: JSON.stringify(LOBBY_TWO) });
    expect((await p).seat).toBe(0);
  });

  it('a stored ticket the room has ended is forgotten, and the join falls through to a fresh request', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-old', seat: 0 });
    const { f, calls } = answering(404);
    const sock = fakeSocket();
    const p = openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'Ari' }, 'b', deps({ fetch: f, openSocket: () => sock, session }));
    await tick();
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'ended', reason: 'left' }) });
    const err = await p.catch((e: unknown) => e);
    expect(calls.map((c) => c.url)).toEqual(['http://x/api/match/ABCDEF/join']);
    expect((err as RoomRefused).reason).toBe('not_found');
    expect(loadSeat(session, 'ABCDEF')).toBeNull();
  });

  it('(c) a stored-ticket rejoin into a room that has already started detaches WITHOUT a bye, rejects as RoomStarted (the started map), and keeps the ticket', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-held', seat: 0 });
    const { f, calls } = answering(200);
    const sock = fakeSocket();
    const p = openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'Ari' }, 'b', deps({ fetch: f, openSocket: () => sock, session }));
    await tick();
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'log', config: { ...CONFIG(1), map: 'qarn_hadid' }, frames: [] }) });
    const err = await p.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RoomRefused);
    expect((err as RoomRefused).reason).toBe('failed');
    // Task 7 review (g): the lobby goes to the match on THIS map rather than saying "failed".
    expect(err).toBeInstanceOf(RoomStarted);
    expect((err as RoomStarted).map).toBe('qarn_hadid');
    expect((err as RoomStarted).code).toBe('ABCDEF');
    expect(sock.sent.map((s) => (JSON.parse(s) as { t: string }).t)).toEqual(['hello']);
    expect(sock.closed).toBeGreaterThan(0);
    // The battlefield's own rejoin still needs it, and nothing is asked of the room again.
    expect(loadSeat(session, 'ABCDEF')).toEqual({ ticket: 'tk-held', seat: 0 });
    expect(calls).toEqual([]);
  });

  it('(d) a stored ticket the room refuses for a BUILD mismatch rethrows as build, keeps the ticket and posts nothing', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-held', seat: 0 });
    const { f, calls } = answering(200);
    const sock = fakeSocket();
    const p = openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'Ari' }, 'b', deps({ fetch: f, openSocket: () => sock, session }));
    await tick();
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'error', code: 'build_mismatch' }) });
    const err = await p.catch((e: unknown) => e);
    expect((err as RoomRefused).reason).toBe('build');
    expect(calls).toEqual([]);
    expect(loadSeat(session, 'ABCDEF')).toEqual({ ticket: 'tk-held', seat: 0 });
  });

  it('(d) a stored ticket the room calls bad_ticket is forgotten and the join goes on as a fresh request', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'tk-old', seat: 0 });
    const { f, calls } = answering(200, { code: 'ABCDEF', seat: 1, ticket: 'tk-new' });
    const socks = [fakeSocket(), fakeSocket()];
    let n = 0;
    const p = openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'Ari' }, 'b', deps({ fetch: f, openSocket: () => socks[n++], session }));
    await tick();
    socks[0].onopen?.({});
    socks[0].onmessage?.({ data: JSON.stringify({ t: 'error', code: 'bad_ticket' }) });
    await tick();
    expect(calls.map((c) => c.url)).toEqual(['http://x/api/match/ABCDEF/join']);
    socks[1].onopen?.({});
    socks[1].onmessage?.({ data: JSON.stringify({ ...LOBBY_TWO, you: 1 }) });
    expect((await p).seat).toBe(1);
    expect(loadSeat(session, 'ABCDEF')).toEqual({ ticket: 'tk-new', seat: 1 });
  });

  it('an abort while waiting for the lobby rejects and closes the transport', async () => {
    const { f } = answering(201);
    const sock = fakeSocket();
    const ac = new AbortController();
    const p = openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: f, openSocket: () => sock, signal: ac.signal }));
    await tick();
    sock.onopen?.({});
    ac.abort();
    await expect(p).rejects.toThrow();
    expect(sock.sent.map((s) => (JSON.parse(s) as { t: string }).t)).toContain('bye');
  });
});

describe('openRoom: the POST and the first lobby have a deadline (GH-2517)', () => {
  afterEach(() => { vi.useRealTimers(); });
  const deps = (over: Partial<OpenDeps> = {}): OpenDeps => ({
    fetch: noSocket as never, origin: 'http://x', openSocket: noSocket, store: { getItem: () => 'pid-d', setItem: () => {} }, session: memory(), ...over,
  });
  /** A POST that never answers, as a real fetch does: it rejects only when its signal aborts. */
  const hanging = () => {
    const signals: AbortSignal[] = [];
    const f = ((_url: string, init?: RequestInit) => new Promise((_, reject) => {
      const s = init?.signal;
      if (s) {
        signals.push(s);
        if (s.aborted) reject(new DOMException('aborted', 'AbortError'));
        else s.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }
    })) as unknown as typeof fetch;
    return { f, signals };
  };
  const created = (async () => Response.json({ code: 'ABCDEF', seat: 0, ticket: 'tk-d' }, { status: 201 })) as unknown as typeof fetch;
  /** A socket that can never open: every one the transport makes is closed by the network, so it reconnects each second. */
  const neverOpens = () => {
    const socks: ReturnType<typeof fakeSocket>[] = [];
    const open = () => { const s = fakeSocket(); socks.push(s); return s; };
    const drop = () => { const s = socks[socks.length - 1] as unknown as { onclose: null | ((e: { code: number }) => void) }; s.onclose?.({ code: 1006 }); };
    return { socks, open, drop };
  };
  const settle = <T>(p: Promise<T>) => {
    const out: { done: boolean; value?: T; err?: unknown } = { done: false };
    p.then((v) => { out.done = true; out.value = v; }, (e: unknown) => { out.done = true; out.err = e; });
    return out;
  };

  it('a POST with no answer is refused as failed at 10 s, and its request is aborted', async () => {
    vi.useFakeTimers();
    const { f, signals } = hanging();
    const r = settle(openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: f })));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(r.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.done).toBe(true);
    expect(r.err).toBeInstanceOf(RoomRefused);
    expect((r.err as RoomRefused).reason).toBe('failed');
    expect((r.err as RoomRefused).message).toBe('match create failed: no answer within 10000 ms');
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a join whose POST has no answer is refused as failed too', async () => {
    vi.useFakeTimers();
    const r = settle(openRoom({ kind: 'join', code: 'ABCDEF', callsign: 'B' }, 'b', deps({ fetch: hanging().f })));
    await vi.advanceTimersByTimeAsync(10_000);
    expect((r.err as RoomRefused).reason).toBe('failed');
  });

  it('a POST answered 201 whose body never arrives is refused as failed at the same deadline', async () => {
    vi.useFakeTimers();
    const stalled = (async () => new Response(new ReadableStream({ start() { /* never enqueues, never closes */ } }), { status: 201 })) as unknown as typeof fetch;
    const r = settle(openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: stalled })));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(r.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((r.err as RoomRefused).reason).toBe('failed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a screen already left before the POST is aborted at once, not at the deadline', async () => {
    vi.useFakeTimers();
    const ac = new AbortController();
    ac.abort();
    const r = settle(openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: hanging().f, signal: ac.signal })));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.done).toBe(true);
    expect((r.err as DOMException).name).toBe('AbortError');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('an openSocket that throws rejects with its error and leaves no deadline behind', async () => {
    vi.useFakeTimers();
    const boom = new Error('socket refused');
    const r = settle(openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: created, openSocket: () => { throw boom; } })));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.err).toBe(boom);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(15_000);
  });

  it('leaving during the POST, before its deadline, is still aborted and not failed', async () => {
    vi.useFakeTimers();
    const ac = new AbortController();
    const r = settle(openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: hanging().f, signal: ac.signal })));
    await vi.advanceTimersByTimeAsync(5_000);
    ac.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.done).toBe(true);
    expect(r.err).not.toBeInstanceOf(RoomRefused);
    expect((r.err as DOMException).name).toBe('AbortError');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a socket that never opens is refused as failed at 15 s, and the transport is closed with no reconnect left', async () => {
    vi.useFakeTimers();
    const net = neverOpens();
    const r = settle(openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: created, openSocket: net.open })));
    await vi.advanceTimersByTimeAsync(0);
    expect(net.socks).toHaveLength(1);
    // The transport reconnects each second while the socket cannot open: the wait keeps going until the deadline.
    for (let s = 0; s < 14; s++) { net.drop(); await vi.advanceTimersByTimeAsync(1_000); }
    expect(net.socks.length).toBeGreaterThan(10);
    net.drop();
    await vi.advanceTimersByTimeAsync(999);
    expect(r.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.done).toBe(true);
    expect(r.err).toBeInstanceOf(RoomRefused);
    expect((r.err as RoomRefused).reason).toBe('failed');
    expect((r.err as RoomRefused).stale).toBe(false);
    // Closed: no reconnect timer, and no socket opened after the refusal.
    expect(vi.getTimerCount()).toBe(0);
    const opened = net.socks.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(net.socks).toHaveLength(opened);
  });

  it('leaving while the socket cannot open, before the deadline, is still aborted and not failed', async () => {
    vi.useFakeTimers();
    const net = neverOpens();
    const ac = new AbortController();
    const r = settle(openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: created, openSocket: net.open, signal: ac.signal })));
    await vi.advanceTimersByTimeAsync(0);
    for (let s = 0; s < 5; s++) { net.drop(); await vi.advanceTimersByTimeAsync(1_000); }
    ac.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.done).toBe(true);
    expect(r.err).not.toBeInstanceOf(RoomRefused);
    expect((r.err as DOMException).name).toBe('AbortError');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a lobby that arrives before the deadline resolves, and leaves no deadline running', async () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    const r = settle(openRoom({ kind: 'create', map: 'tel_marum', callsign: 'A' }, 'b', deps({ fetch: created, openSocket: () => sock })));
    await vi.advanceTimersByTimeAsync(14_000);
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'A', connected: true, ready: false }], you: 0, map: 'tel_marum' }) });
    await vi.advanceTimersByTimeAsync(0);
    expect(r.done).toBe(true);
    expect(r.err).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.err).toBeUndefined();
  });
});

describe('requestAdvisorTicket (N4a Task 9, decision D1)', () => {
  const asking = (status: number, body: unknown = { ticket: 'adv-tk' }) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init: init ?? {} });
      return status < 300 ? Response.json(body, { status }) : new Response('', { status });
    }) as unknown as typeof fetch;
    return { f, calls };
  };

  it('trades the seat ticket for an advisor ticket: the seat ticket rides in the BODY, never in the URL', async () => {
    const { f, calls } = asking(200);
    const ticket = await requestAdvisorTicket('abcdef', 'seat-tk', 'assist', { fetch: f, origin: 'http://x' });
    expect(ticket).toBe('adv-tk');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://x/api/match/ABCDEF/advisor');
    expect(calls[0].url).not.toMatch(/ticket=|seat-tk/);
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ ticket: 'seat-tk', scope: 'assist' });
  });

  it('a refusal (403 bad ticket, 400 bad scope, any other status) rejects with AdvisorRefused naming the status', async () => {
    for (const status of [400, 403, 404, 429, 500]) {
      const { f } = asking(status);
      await expect(requestAdvisorTicket('ABCDEF', 'seat-tk', 'advise', { fetch: f, origin: 'http://x' })).rejects.toMatchObject({ name: 'AdvisorRefused', status });
    }
  });

  it('a network failure, and an answer with no ticket, are refusals too', async () => {
    const down = (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
    await expect(requestAdvisorTicket('ABCDEF', 'seat-tk', 'advise', { fetch: down, origin: 'http://x' })).rejects.toBeInstanceOf(AdvisorRefused);
    for (const body of [{}, { ticket: '' }, { ticket: 7 }, null]) {
      const { f } = asking(200, body);
      await expect(requestAdvisorTicket('ABCDEF', 'seat-tk', 'advise', { fetch: f, origin: 'http://x' })).rejects.toBeInstanceOf(AdvisorRefused);
    }
  });
});

describe('inviteAdvisor: the lobby asks with the ticket this tab stored for the room (N4a Task 9)', () => {
  it('sends the STORED seat ticket in the body, and returns the advisor ticket', async () => {
    const session = memory();
    saveSeat(session, 'ABCDEF', { ticket: 'stored-seat-tk', seat: 1 });
    const calls: { url: string; body: unknown }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return Response.json({ ticket: 'adv-tk' });
    }) as unknown as typeof fetch;
    expect(await inviteAdvisor('ABCDEF', 'advise', { fetch: f, origin: 'http://x', session })).toBe('adv-tk');
    expect(calls).toEqual([{ url: 'http://x/api/match/ABCDEF/advisor', body: { ticket: 'stored-seat-tk', scope: 'advise' } }]);
  });
  it('a tab with no stored seat asks nothing and is refused', async () => {
    const f = vi.fn();
    await expect(inviteAdvisor('ABCDEF', 'advise', { fetch: f as never, origin: 'http://x', session: memory() })).rejects.toBeInstanceOf(AdvisorRefused);
    await expect(inviteAdvisor('ABCDEF', 'advise', { fetch: f as never, origin: 'http://x', session: null })).rejects.toBeInstanceOf(AdvisorRefused);
    expect(f).not.toHaveBeenCalled();
  });
});

// GH-2948: the battlefield's chat offers no text input in a public room, so the fact that the room is public has to reach it on every
// path into a match: the lobby's hand-over, and a reload or rejoin from the stored seat.
describe('connectMatch: a public room stays public (GH-2948)', () => {
  afterEach(() => dropHanded('ABCDEF'));

  const reload = async (stored: Parameters<typeof saveSeat>[2]) => {
    const session = memory();
    saveSeat(session, 'ABCDEF', stored);
    const sock = fakeSocket();
    const p = connectMatch(new URLSearchParams('net=ABCDEF&seat=0'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: () => sock, replaceUrl: () => {}, note: () => {}, store: null, session });
    await vi.waitFor(() => expect(sock.onopen).not.toBeNull());
    sock.onopen?.({});
    sock.onmessage?.({ data: JSON.stringify({ t: 'start', config: CONFIG(4) }) });
    return p;
  };

  it('a handed-over public room is public with no stored seat (blocked storage)', async () => {
    const transport = new WsTransport(() => fakeSocket(), 'tk-lobby', 'b', { onStart: () => {} });
    handOver('ABCDEF', { transport, seat: 1, config: CONFIG(9) as unknown as MatchConfig, publicRoom: true });
    const r = await connectMatch(new URLSearchParams('net=ABCDEF'), 'tel_marum', 'b', { fetch: recordingFetch(0).f, origin: 'http://x', openSocket: noSocket, replaceUrl: () => {}, note: () => {}, store: null, session: null });
    expect(r.publicRoom).toBe(true);
  });

  it('a reload of a public seat is public, with a guest opposite (no report target) and with a member', async () => {
    const guest = await reload({ ticket: 'tk', seat: 0, public: true });
    expect(guest.publicRoom).toBe(true);
    expect(guest.reportTarget).toBeUndefined();
    const member = await reload({ ticket: 'tk', seat: 0, public: true, peer: 'K7Q2M4XA' });
    expect(member.publicRoom).toBe(true);
    expect(member.reportTarget).toBe('K7Q2M4XA');
  });

  it('a reload of a friend seat is not public', async () => {
    expect((await reload({ ticket: 'tk', seat: 0 })).publicRoom).toBeUndefined();
  });
});
