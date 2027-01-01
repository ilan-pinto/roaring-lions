import { afterEach, describe, it, expect, vi } from 'vitest';
import { WsTransport, RECONNECT_DELAY_MS, REPLACED_CLOSE_CODE, type SocketLike } from './ws-transport';
import type { MatchConfig } from './config';
import type { OverResult } from './protocol';

const CONFIG: MatchConfig = {
  matchId: 'm', code: 'ABCDEF', seed: 1, map: 'x', mode: 'sandbox',
  seats: [
    { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'a', callsign: 'A', kind: 'human' },
    { seat: 1, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'b', callsign: 'B', kind: 'human' },
  ],
  pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0,
};

type Fake = SocketLike & { sent: string[]; open(): void; recv(msg: unknown): void; closeFromServer(code?: number): void; opened: number };

function fakeSocket(): Fake {
  const s: Fake = {
    sent: [], opened: 0, onopen: null, onmessage: null, onclose: null,
    send: (d) => { s.sent.push(d); },
    close: () => { s.onclose?.({}); },
    open: () => { s.opened++; s.onopen?.({}); },
    recv: (msg) => { s.onmessage?.({ data: JSON.stringify(msg) }); },
    closeFromServer: (code) => { s.onclose?.(code === undefined ? {} : { code }); },
  };
  return s;
}

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe('WsTransport', () => {
  it('sends hello on open, start arrives, frames feed take() two behind, commands and acks go out', () => {
    const sock = fakeSocket();
    let started: MatchConfig | null = null;
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: (c) => { started = c; } });
    sock.open();
    expect(JSON.parse(sock.sent[0])).toEqual({ t: 'hello', ticket: 'tkt', build: 'b' });
    expect(t.status()).toEqual({ kind: 'waiting' });
    sock.recv({ t: 'start', config: CONFIG });
    expect(started).toEqual(CONFIG);
    t.queueCommand({ kind: 'halt', ids: [1] });
    expect(JSON.parse(sock.sent[1])).toEqual({ t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1] } });
    for (let tick = 0; tick < 3; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
    expect(t.take(10).map((f) => f.tick)).toEqual([0]);
    t.reportTick(0, null);
    for (let tick = 1; tick <= 9; tick++) t.reportTick(tick, null);
    expect(JSON.parse(sock.sent[2])).toEqual({ t: 'ack', tick: 9 });
    t.reportTick(20, 12345);
    expect(JSON.parse(sock.sent[3])).toEqual({ t: 'hash', tick: 20, h: 12345 });
    expect(t.status()).toEqual({ kind: 'live', behind: 2 });
  });
  it('a stall is reported and cleared; a desync ends the transport', () => {
    const sock = fakeSocket();
    let desync: [number, number] | null = null;
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onDesync: (_, h) => { desync = h; } });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.recv({ t: 'stall', reason: 'behind', seat: 1 });
    expect(t.status()).toEqual({ kind: 'stalled', reason: 'behind', seat: 1 });
    // A first load reaches it too, and the next word on the same seat replaces it.
    sock.recv({ t: 'stall', reason: 'behind', seat: 1, loading: true });
    expect(t.status()).toEqual({ kind: 'stalled', reason: 'behind', seat: 1, loading: true });
    // GH-2958 part 2 (text 4): a replay's percent reaches the status, and each step replaces the last.
    sock.recv({ t: 'stall', reason: 'behind', seat: 1, replay: 40 });
    expect(t.status()).toEqual({ kind: 'stalled', reason: 'behind', seat: 1, replay: 40 });
    sock.recv({ t: 'stall', reason: 'behind', seat: 1 });
    expect(t.status()).toEqual({ kind: 'stalled', reason: 'behind', seat: 1 });
    sock.recv({ t: 'resume' });
    expect(t.status()).toEqual({ kind: 'live', behind: 0 });
    sock.recv({ t: 'desync', tick: 40, hashes: [1, 2] });
    expect(desync).toEqual([1, 2]);
    expect(t.status()).toEqual({ kind: 'desync', tick: 40 });
  });
  it('reconnects on close with the same ticket and ignores the log frames it already ran', () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    for (let tick = 0; tick < 5; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
    expect(t.take(10).map((f) => f.tick)).toEqual([0, 1, 2]);
    sock.closeFromServer();
    expect(t.status()).toEqual({ kind: 'stalled', reason: 'connecting', seat: null });
    vi.runAllTimers();
    sock.open();
    expect(sock.opened).toBe(2);
    expect(sock.sent.map((s) => JSON.parse(s) as unknown).filter((m) => (m as { t: string }).t === 'hello'))
      .toEqual([{ t: 'hello', ticket: 'tkt', build: 'b' }, { t: 'hello', ticket: 'tkt', build: 'b', from: 5 }]);
    sock.recv({ t: 'log', config: CONFIG, frames: Array.from({ length: 8 }, (_, tick) => ({ tick, cmds: [] })) });
    expect(t.take(10).map((f) => f.tick)).toEqual([3, 4, 5]);
  });
  it('GH-2958 part 2 (text 5): a seat that rejoins with a log it is far behind on is loading the match again until it is back inside the buffer', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    // A reload: a fresh page whose first answer is the log of a match under way.
    sock.recv({ t: 'log', config: CONFIG, frames: Array.from({ length: 100 }, (_, tick) => ({ tick, cmds: [] })) });
    expect(t.loadingAgain()).toBe(true);
    t.take(50);
    expect(t.loadingAgain()).toBe(true);
    t.take(1000);
    expect(t.loadingAgain()).toBe(false);
    // A match that starts, and a log that is already inside the buffer, are not loading anything again.
    const s2 = fakeSocket();
    const fresh = new WsTransport(() => s2, 'tkt', 'b', { onStart: () => {} });
    s2.open();
    s2.recv({ t: 'start', config: CONFIG });
    expect(fresh.loadingAgain()).toBe(false);
    const s3 = fakeSocket();
    const short = new WsTransport(() => s3, 'tkt', 'b', { onStart: () => {} });
    s3.open();
    s3.recv({ t: 'log', config: CONFIG, frames: [{ tick: 0, cmds: [] }] });
    expect(short.loadingAgain()).toBe(false);
  });
  it('outageSince is the wall-clock time of this seat\'s own drop, held while it is down and cleared by the log that relinks it (GH-2061)', () => {
    vi.useFakeTimers({ now: 10_000 });
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    expect(t.outageSince()).toBeNull();
    vi.setSystemTime(25_000);
    sock.closeFromServer();
    expect(t.outageSince()).toBe(25_000);
    // A retry that fails keeps the ORIGINAL drop: the clock is not restarted by each attempt.
    vi.setSystemTime(26_000);
    vi.runAllTimers();
    sock.closeFromServer();
    expect(t.outageSince()).toBe(25_000);
    sock.open();
    expect(t.outageSince()).toBe(25_000);   // a connection alone is not the room answering
    sock.recv({ t: 'log', config: CONFIG, frames: [] });
    expect(t.outageSince()).toBeNull();
  });
  describe('hello.from (D6, snapshot S3)', () => {
    const hellos = (sock: Fake): unknown[] => sock.sent.map((s) => JSON.parse(s) as { t: string }).filter((m) => m.t === 'hello');
    it('a first connect sends no from key', () => {
      const sock = fakeSocket();
      new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
      sock.open();
      const [h] = hellos(sock);
      expect(h).toEqual({ t: 'hello', ticket: 'tkt', build: 'b' });
      expect('from' in (h as object)).toBe(false);
    });
    it('a reconnect after frames 0..41 sends from 42', () => {
      vi.useFakeTimers();
      const sock = fakeSocket();
      new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
      sock.open();
      sock.recv({ t: 'start', config: CONFIG });
      for (let tick = 0; tick < 42; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
      sock.closeFromServer();
      vi.advanceTimersByTime(RECONNECT_DELAY_MS);
      sock.open();
      expect(hellos(sock)).toEqual([
        { t: 'hello', ticket: 'tkt', build: 'b' },
        { t: 'hello', ticket: 'tkt', build: 'b', from: 42 },
      ]);
    });
    it('a reconnect in the lobby (no config) sends no from key', () => {
      vi.useFakeTimers();
      const sock = fakeSocket();
      new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
      sock.open();
      sock.recv({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'A', connected: true, ready: false }], you: 0, map: 'tel_marum' });
      sock.closeFromServer();
      vi.advanceTimersByTime(RECONNECT_DELAY_MS);
      sock.open();
      const hs = hellos(sock);
      expect(hs).toEqual([{ t: 'hello', ticket: 'tkt', build: 'b' }, { t: 'hello', ticket: 'tkt', build: 'b' }]);
      expect('from' in (hs[1] as object)).toBe(false);
    });
  });
  describe('starting at a snapshot (from, restartFromZero; snapshot S4)', () => {
    const hellos = (sock: Fake): { t: string; from?: number }[] => sock.sent.map((s) => JSON.parse(s) as { t: string; from?: number }).filter((m) => m.t === 'hello');
    const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ tick: from + i, cmds: [] }));
    const factory = (): { socks: Fake[]; open: () => Fake } => {
      const socks: Fake[] = [];
      return { socks, open: () => { const s = fakeSocket(); socks.push(s); return s; } };
    };

    it('the first hello carries from, and the clock starts there: a log of 2400..2450 is 51 behind and runs 2400 first', () => {
      const sock = fakeSocket();
      let starts = 0;
      const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => { starts++; } }, () => 0, 'seat', { from: 2400 });
      sock.open();
      expect(hellos(sock)).toEqual([{ t: 'hello', ticket: 'tkt', build: 'b', from: 2400 }]);
      sock.recv({ t: 'log', config: CONFIG, frames: span(2400, 2450), from: 2400 });
      expect(starts).toBe(1);
      expect(t.behind()).toBe(51);
      expect(t.take(100).map((f) => f.tick).slice(0, 3)).toEqual([2400, 2401, 2402]);
    });
    it('a live start (not a log) begins the clock at 0 even when the hello asked for a from: frames from tick 0 are not a gap (S4 review F8)', () => {
      const sock = fakeSocket();
      const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from: 2400 });
      sock.open();
      sock.recv({ t: 'start', config: CONFIG });
      sock.recv({ t: 'frame', tick: 0, cmds: [] });
      sock.recv({ t: 'frame', tick: 1, cmds: [] });
      expect(t.status()).toEqual({ kind: 'live', behind: 2 });
      expect(t.take(100).map((f) => f.tick)).toEqual([]);
      expect(t.behind()).toBe(2);
    });
    it('a live start clears the snapshot from: a drop before frame 0 reconnects asking for the whole log (GH-2594)', () => {
      vi.useFakeTimers();
      const f = factory();
      new WsTransport(f.open, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from: 2400 });
      f.socks[0]?.open();
      f.socks[0]?.recv({ t: 'start', config: CONFIG });
      f.socks[0]?.closeFromServer();
      vi.advanceTimersByTime(RECONNECT_DELAY_MS);
      f.socks[1]?.open();
      expect(f.socks.flatMap((sk) => hellos(sk)).map((h) => h.from)).toEqual([2400, undefined]);
    });
    it('a log-answered start keeps its from: a drop before its first frame reconnects from it again (GH-2594)', () => {
      vi.useFakeTimers();
      // 0 too: there the clock is still at -1, so the reconnect's hello reads `startFrom` itself.
      for (const from of [2400, 0]) {
        const f = factory();
        new WsTransport(f.open, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from });
        f.socks[0]?.open();
        f.socks[0]?.recv({ t: 'log', config: CONFIG, frames: [], from });
        f.socks[0]?.closeFromServer();
        vi.advanceTimersByTime(RECONNECT_DELAY_MS);
        f.socks[1]?.open();
        expect(f.socks.flatMap((sk) => hellos(sk)).map((h) => h.from), String(from)).toEqual([from, from]);
      }
    });
    it('a log without the from echo, holding 0..2450, also runs 2400 first (the older room)', () => {
      const sock = fakeSocket();
      const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from: 2400 });
      sock.open();
      sock.recv({ t: 'log', config: CONFIG, frames: span(0, 2450) });
      expect(t.behind()).toBe(51);
      expect(t.take(100)[0]?.tick).toBe(2400);
    });
    it('restartFromZero: exactly one new socket at once, a hello with no from, a full log runs 0 first, onStart once in all', () => {
      vi.useFakeTimers();
      const f = factory();
      let starts = 0;
      const t = new WsTransport(f.open, 'tkt', 'b', { onStart: () => { starts++; } }, () => 0, 'seat', { from: 2400 });
      f.socks[0]?.open();
      f.socks[0]?.recv({ t: 'log', config: CONFIG, frames: span(2400, 2450), from: 2400 });
      expect(starts).toBe(1);
      t.restartFromZero();
      expect(f.socks.length).toBe(2);           // at once: no timer has run
      f.socks[1]?.open();
      expect(hellos(f.socks[1] as Fake)).toEqual([{ t: 'hello', ticket: 'tkt', build: 'b' }]);
      f.socks[1]?.recv({ t: 'log', config: CONFIG, frames: span(0, 2450) });
      expect(starts).toBe(1);
      expect(t.behind()).toBe(2451);
      expect(t.take(10).map((x) => x.tick)).toEqual(Array.from({ length: 10 }, (_, i) => i));
      vi.advanceTimersByTime(10 * RECONNECT_DELAY_MS);
      expect(f.socks.length).toBe(2);           // nothing else reconnects
    });
    it('the socket restartFromZero abandons cannot speak: its late close schedules no reconnect', () => {
      vi.useFakeTimers();
      const f = factory();
      const t = new WsTransport(f.open, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from: 2400 });
      f.socks[0]?.open();
      f.socks[0]?.recv({ t: 'log', config: CONFIG, frames: span(2400, 2450), from: 2400 });
      t.restartFromZero();
      f.socks[0]?.closeFromServer();
      vi.advanceTimersByTime(10 * RECONNECT_DELAY_MS);
      expect(f.socks.length).toBe(2);
    });
    it('restartFromZero is a no-op once the transport is closed or detached, and before any config', () => {
      const f = factory();
      const t = new WsTransport(f.open, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from: 2400 });
      f.socks[0]?.open();
      t.restartFromZero();                      // no config yet
      expect(f.socks.length).toBe(1);
      f.socks[0]?.recv({ t: 'log', config: CONFIG, frames: span(2400, 2410), from: 2400 });
      t.detach();
      t.restartFromZero();
      expect(f.socks.length).toBe(1);
    });
    it('a from the room would refuse (NaN, negative, fractional, past 0x7fffffff) is not sent: the hello asks for the whole log', () => {
      for (const from of [Number.NaN, -1, 1.5, 2 ** 31, Infinity]) {
        const sock = fakeSocket();
        const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from });
        sock.open();
        expect(hellos(sock)).toEqual([{ t: 'hello', ticket: 'tkt', build: 'b' }]);
        sock.recv({ t: 'log', config: CONFIG, frames: span(0, 5) });
        expect(t.behind()).toBe(6);
      }
      const ok = fakeSocket();
      new WsTransport(() => ok, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from: 0x7fffffff });
      ok.open();
      expect(hellos(ok)).toEqual([{ t: 'hello', ticket: 'tkt', build: 'b', from: 0x7fffffff }]);
    });
    it('restartFromZero after a drop whose reconnect timer is pending cancels it: one new socket in all, not two', () => {
      vi.useFakeTimers();
      const f = factory();
      const t = new WsTransport(f.open, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from: 2400 });
      f.socks[0]?.open();
      f.socks[0]?.recv({ t: 'log', config: CONFIG, frames: span(2400, 2450), from: 2400 });
      f.socks[0]?.closeFromServer();            // onclose schedules a reconnect after RECONNECT_DELAY_MS
      expect(f.socks.length).toBe(1);
      t.restartFromZero();                      // before that timer fires
      expect(f.socks.length).toBe(2);
      vi.advanceTimersByTime(10 * RECONNECT_DELAY_MS);
      expect(f.socks.length).toBe(2);
    });
    it('a drop after restartFromZero and before the full log reconnects with no from (the whole log is still wanted)', () => {
      vi.useFakeTimers();
      const f = factory();
      const t = new WsTransport(f.open, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from: 2400 });
      f.socks[0]?.open();
      f.socks[0]?.recv({ t: 'log', config: CONFIG, frames: span(2400, 2450), from: 2400 });
      t.restartFromZero();
      f.socks[1]?.open();
      f.socks[1]?.closeFromServer();            // dropped before the log arrived
      vi.advanceTimersByTime(RECONNECT_DELAY_MS);
      expect(f.socks.length).toBe(3);
      f.socks[2]?.open();
      expect(hellos(f.socks[2] as Fake)).toEqual([{ t: 'hello', ticket: 'tkt', build: 'b' }]);
    });
    it('restartFromZero is a no-op after a desync (terminal), not only after detach', () => {
      const f = factory();
      const t = new WsTransport(f.open, 'tkt', 'b', { onStart: () => {}, onDesync: () => {} }, () => 0, 'seat', { from: 2400 });
      f.socks[0]?.open();
      f.socks[0]?.recv({ t: 'log', config: CONFIG, frames: span(2400, 2410), from: 2400 });
      f.socks[0]?.recv({ t: 'desync', tick: 2405, hashes: [1, 2] });
      expect(t.status().kind).toBe('desync');
      t.restartFromZero();
      expect(f.socks.length).toBe(1);
    });
    it('a drop after a from start reconnects with from: newest + 1 (D6 still holds)', () => {
      vi.useFakeTimers();
      const sock = fakeSocket();
      const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from: 2400 });
      sock.open();
      sock.recv({ t: 'log', config: CONFIG, frames: span(2400, 2450), from: 2400 });
      expect(t.take(100).length).toBe(49);
      sock.closeFromServer();
      vi.advanceTimersByTime(RECONNECT_DELAY_MS);
      sock.open();
      expect(hellos(sock).map((h) => h.from)).toEqual([2400, 2451]);
    });
    it('a drop before the log arrives asks again from the same from', () => {
      vi.useFakeTimers();
      const sock = fakeSocket();
      new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0, 'seat', { from: 2400 });
      sock.open();
      sock.closeFromServer();
      vi.advanceTimersByTime(RECONNECT_DELAY_MS);
      sock.open();
      expect(hellos(sock).map((h) => h.from)).toEqual([2400, 2400]);
    });
  });
  it('a gap in the frames closes the socket, and the reconnect fetches the log that fills it', () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    let opens = 0;
    const t = new WsTransport(() => { opens++; return sock; }, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.recv({ t: 'frame', tick: 0, cmds: [] });
    sock.recv({ t: 'frame', tick: 2, cmds: [] });   // tick 1 never arrived
    expect(t.status()).toEqual({ kind: 'stalled', reason: 'connecting', seat: null });
    expect(t.take(10)).toEqual([]);
    expect(opens).toBe(1);
    vi.advanceTimersByTime(RECONNECT_DELAY_MS);
    expect(opens).toBe(2);
    sock.open();
    sock.recv({ t: 'log', config: CONFIG, frames: Array.from({ length: 4 }, (_, tick) => ({ tick, cmds: [] })) });
    expect(t.status()).toEqual({ kind: 'live', behind: 4 });
    expect(t.take(10).map((f) => f.tick)).toEqual([0, 1]);
  });
  it('GH-2958: onFrame fires after each frame is held and after a log\'s last part, never for a gap or a log part before the last', () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    const seen: number[] = [];
    let t: WsTransport | null = null;
    // What the hook reads is what `take` would run: the frame is already held when it fires.
    t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onFrame: () => { seen.push(t?.behind() ?? -1); } });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    expect(seen).toEqual([]);   // a start holds no frame
    sock.recv({ t: 'frame', tick: 0, cmds: [] });
    sock.recv({ t: 'frame', tick: 1, cmds: [] });
    expect(seen).toEqual([1, 2]);
    sock.recv({ t: 'frame', tick: 3, cmds: [] });   // tick 2 never arrived: a gap, the socket closes
    expect(seen).toEqual([1, 2]);
    vi.advanceTimersByTime(RECONNECT_DELAY_MS);
    sock.open();
    sock.recv({ t: 'log', config: CONFIG, frames: [{ tick: 0, cmds: [] }, { tick: 1, cmds: [] }], parts: 2, part: 0 });
    expect(seen).toEqual([1, 2]);   // the first of two parts: not relinked yet
    sock.recv({ t: 'log', config: CONFIG, frames: [{ tick: 2, cmds: [] }, { tick: 3, cmds: [] }], parts: 2, part: 1 });
    expect(seen).toEqual([1, 2, 4]);
  });
  it('GH-2719: hands the lobby\'s chat: false to onLobby, and nothing when the lobby names no chat', () => {
    const sock = fakeSocket();
    const seen: unknown[] = [];
    new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onLobby: (...a) => { seen.push(a[7]); } });
    sock.open();
    const lobby = { t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'A', connected: true, ready: false }], you: 0, map: 'tel_marum' };
    sock.recv({ ...lobby, chat: false });
    sock.recv(lobby);
    expect(seen).toEqual([false, undefined]);
  });
  it('GH-2736: chatState and every lobby reach onChatState (absent chat is open), and setHooks replays the last answer', () => {
    const sock = fakeSocket();
    const seen: boolean[] = [];
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onChatState: (open) => { seen.push(open); } });
    sock.open();
    const lobby = { t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'A', connected: true, ready: false }], you: 0, map: 'tel_marum' };
    sock.recv({ ...lobby, chat: false });
    sock.recv(lobby);
    sock.recv({ t: 'chatState', chat: false });
    expect(seen).toEqual([false, true, false]);
    const later: boolean[] = [];
    t.setHooks({ onChatState: (open) => { later.push(open); } });
    expect(later).toEqual([false]);
    sock.recv({ t: 'chatState', chat: true });
    expect(later).toEqual([false, true]);
    // nothing heard yet: nothing replayed
    const fresh: boolean[] = [];
    new WsTransport(() => fakeSocket(), 'tkt', 'b', { onStart: () => {} }).setHooks({ onChatState: (open) => { fresh.push(open); } });
    expect(fresh).toEqual([]);
  });

  it('GH-2736 (an older client): a message type this client does not know is dropped, and changes nothing', () => {
    const sock = fakeSocket();
    const hooks = { onStart: vi.fn(), onLobby: vi.fn(), onChat: vi.fn(), onError: vi.fn(), onChatState: vi.fn() };
    const t = new WsTransport(() => sock, 'tkt', 'b', hooks);
    sock.open();
    const before = t.status();
    sock.recv({ t: 'chatStateFromALaterRoom', chat: false });
    expect(t.status()).toEqual(before);
    for (const h of Object.values(hooks)) expect(h).not.toHaveBeenCalled();
  });

  it('a reconnect before the start is waiting again once the lobby answers', () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    const seen: number[] = [];
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onLobby: (_, you) => { seen.push(you); } });
    sock.open();
    sock.closeFromServer();
    expect(t.status()).toEqual({ kind: 'stalled', reason: 'connecting', seat: null });
    vi.runAllTimers();
    sock.open();
    sock.recv({ t: 'lobby', config: null, seats: [{ seat: 1, callsign: 'B', connected: true, ready: false }], you: 1, map: 'tel_marum' });
    expect(seen).toEqual([1]);
    expect(t.status()).toEqual({ kind: 'waiting' });
  });
  it('a replaced socket that closes late does not stall the new one or reconnect again', () => {
    vi.useFakeTimers();
    const a = fakeSocket();
    const b = fakeSocket();
    const socks = [a, b];
    let opens = 0;
    const t = new WsTransport(() => socks[opens++] ?? b, 'tkt', 'b', { onStart: () => {} });
    a.open();
    a.recv({ t: 'start', config: CONFIG });
    a.closeFromServer();
    vi.runAllTimers();
    b.open();
    b.recv({ t: 'log', config: CONFIG, frames: [] });
    expect(t.status()).toEqual({ kind: 'live', behind: 0 });
    a.closeFromServer();   // the old socket's close, delivered late
    vi.runAllTimers();
    expect(opens).toBe(2);
    expect(t.status()).toEqual({ kind: 'live', behind: 0 });
  });
  it('runs the frames it holds while stalled, and stays stalled until the room resumes (R31)', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    for (let tick = 0; tick < 6; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
    sock.recv({ t: 'stall', reason: 'behind', seat: 0 });
    expect(t.take(10).map((f) => f.tick)).toEqual([0, 1, 2, 3]);
    expect(t.status()).toEqual({ kind: 'stalled', reason: 'behind', seat: 0 });
    sock.recv({ t: 'resume' });
    expect(t.status()).toEqual({ kind: 'live', behind: 2 });
  });
  it('after a desync or an end, nothing the room sends revives it', () => {
    for (const final of [{ t: 'desync', tick: 20, hashes: [1, 2] }, { t: 'ended', reason: 'void' }, { t: 'ended', reason: 'expired' }]) {
      const sock = fakeSocket();
      const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
      sock.open();
      sock.recv({ t: 'start', config: CONFIG });
      for (let tick = 0; tick < 3; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
      sock.recv(final);
      const before = t.status();
      sock.recv({ t: 'stall', reason: 'gone', seat: 1 });
      sock.recv({ t: 'resume' });
      sock.recv({ t: 'frame', tick: 3, cmds: [] });
      sock.recv({ t: 'log', config: CONFIG, frames: [] });
      expect(t.status()).toEqual(before);
      expect(t.take(10)).toEqual([]);
    }
  });
  it('a socket closed as replaced does not reconnect: two tabs on one ticket must not take turns', () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    let opens = 0;
    const t = new WsTransport(() => { opens++; return sock; }, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.closeFromServer(REPLACED_CLOSE_CODE);
    expect(t.status()).toEqual({ kind: 'closed', reason: 'replaced' });
    vi.runAllTimers();
    expect(opens).toBe(1);
  });
  describe('close and detach are idempotent and keep a terminal status (GH-2594)', () => {
    const sentKinds = (sock: Fake): string[] => sock.sent.map((x) => (JSON.parse(x) as { t: string }).t);
    const started = (): { sock: Fake; t: WsTransport } => {
      const sock = fakeSocket();
      const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
      sock.open();
      sock.recv({ t: 'start', config: CONFIG });
      return { sock, t };
    };
    it('close() after a desync sends no bye and the status stays the desync', () => {
      const { sock, t } = started();
      sock.recv({ t: 'desync', tick: 40, hashes: [1, 2] });
      t.close();
      expect(t.status()).toEqual({ kind: 'desync', tick: 40 });
      expect(sentKinds(sock)).toEqual(['hello']);
    });
    it('close() after the room ended sends no bye and the status stays ended', () => {
      const { sock, t } = started();
      sock.recv({ t: 'ended', reason: 'over' });
      t.close();
      expect(t.status()).toEqual({ kind: 'closed', reason: 'over' });
      expect(sentKinds(sock)).toEqual(['hello']);
    });
    it('detach() after a desync keeps the desync status', () => {
      const { sock, t } = started();
      sock.recv({ t: 'desync', tick: 40, hashes: [1, 2] });
      t.detach();
      expect(t.status()).toEqual({ kind: 'desync', tick: 40 });
    });
    it('detach() then close() sends no bye and stays detached', () => {
      const { sock, t } = started();
      t.detach();
      t.close();
      expect(t.status()).toEqual({ kind: 'closed', reason: 'detached' });
      expect(sentKinds(sock)).toEqual(['hello']);
    });
    it('close() after the seat was replaced elsewhere sends no bye and stays replaced', () => {
      const { sock, t } = started();
      sock.closeFromServer(REPLACED_CLOSE_CODE);
      t.close();
      expect(t.status()).toEqual({ kind: 'closed', reason: 'replaced' });
      expect(sentKinds(sock)).toEqual(['hello']);
    });
    it('close() from inside onError on a refused ticket still says bye: the hook runs before the status turns terminal', () => {
      const sock = fakeSocket();
      const box: { t: WsTransport | null } = { t: null };
      const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onError: () => box.t?.close() });
      box.t = t;
      sock.open();
      sock.recv({ t: 'error', code: 'bad_ticket' });
      expect(sentKinds(sock)).toEqual(['hello', 'bye']);
      expect(t.status()).toEqual({ kind: 'closed', reason: 'bad_ticket' });
    });
    it('close() then detach() keeps the left status', () => {
      const { sock, t } = started();
      t.close();
      t.detach();
      expect(t.status()).toEqual({ kind: 'closed', reason: 'left' });
      expect(sentKinds(sock)).toEqual(['hello', 'bye']);
    });
    it('close() twice sends one bye and stays left', () => {
      const { sock, t } = started();
      t.close();
      t.close();
      expect(t.status()).toEqual({ kind: 'closed', reason: 'left' });
      expect(sentKinds(sock)).toEqual(['hello', 'bye']);
    });
  });
  it('a browser WebSocket is a SocketLike (checked by tsc, never opened)', () => {
    const make: () => SocketLike = () => new WebSocket('ws://never.invalid');
    expect(typeof make).toBe('function');
  });
  it('close() says bye, and the closing socket does not reconnect', () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    let opens = 0;
    const t = new WsTransport(() => { opens++; return sock; }, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    t.close();
    expect(JSON.parse(sock.sent.at(-1) ?? '')).toEqual({ t: 'bye' });
    vi.runAllTimers();
    expect(opens).toBe(1);
    expect(t.status()).toEqual({ kind: 'closed', reason: 'left' });
  });

  it('pause, resume, surrender and chat each send their message', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    const before = sock.sent.length;
    t.pause(); t.resume(); t.surrender(); t.chat('gg');
    expect(sock.sent.slice(before).map((m) => JSON.parse(m) as unknown)).toEqual([
      { t: 'pause' }, { t: 'resume' }, { t: 'surrender' }, { t: 'chat', text: 'gg' },
    ]);
  });
  it('quick(id) sends a quick message with the id and nothing else (GH-1417 S1b)', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    const before = sock.sent.length;
    t.quick('gg');
    expect(sock.sent.slice(before).map((m) => JSON.parse(m) as unknown)).toEqual([{ t: 'quick', id: 'gg' }]);
  });
  it('a received quick calls onQuick with the seat and the id, and onChat is left alone', () => {
    const sock = fakeSocket();
    const quick: unknown[] = [];
    const chat: unknown[] = [];
    new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onChat: (...a) => { chat.push(a); }, onQuick: (seat, id) => { quick.push([seat, id]); } });
    sock.open();
    sock.recv({ t: 'quick', seat: 1, id: 'wp' });
    sock.recv({ t: 'quick', seat: 0, id: 'not-a-phrase' }); // refused by the parser: no call
    expect(quick).toEqual([[1, 'wp']]);
    expect(chat).toEqual([]);
  });
  it('a received cmdRefused calls onCmdRefused, once per message, and changes no status', () => {
    const sock = fakeSocket();
    let refused = 0;
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onCmdRefused: () => { refused++; } });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.recv({ t: 'paused', seat: 0, remainingMs: 5000, pausesLeft: [2, 3] });
    sock.recv({ t: 'cmdRefused' });
    sock.recv({ t: 'cmdRefused' });
    expect(refused).toBe(2);
    expect(t.status().kind).toBe('paused');
  });
  it('a received paused sets the paused status and calls onPaused; the room\'s resume returns to live', () => {
    const sock = fakeSocket();
    const clock = { ms: 1000 };
    const seen: unknown[] = [];
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onPaused: (...a) => { seen.push(a); } }, () => clock.ms);
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.recv({ t: 'paused', seat: 1, remainingMs: 30000, pausesLeft: [2, 1] });
    expect(t.status()).toEqual({ kind: 'paused', seat: 1, untilMs: 31000 });
    expect(seen).toEqual([[1, 30000, [2, 1]]]);
    sock.recv({ t: 'resume' });
    expect(t.status()).toEqual({ kind: 'live', behind: 0 });
  });
  it('paused persists through frames, and take() runs the frames it holds while paused (R-B5)', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0);
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    for (let tick = 0; tick < 4; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
    sock.recv({ t: 'paused', seat: 0, remainingMs: 5000, pausesLeft: [1, 2] });
    sock.recv({ t: 'frame', tick: 4, cmds: [] });
    expect(t.status()).toEqual({ kind: 'paused', seat: 0, untilMs: 5000 });
    expect(t.take(10).map((f) => f.tick)).toEqual([0, 1, 2]);
    expect(t.status()).toEqual({ kind: 'paused', seat: 0, untilMs: 5000 });
    sock.recv({ t: 'resume' });
    expect(t.status()).toEqual({ kind: 'live', behind: 2 });
  });
  it('a stall that arrives during a pause is counted but does not replace the paused status', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0);
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.recv({ t: 'paused', seat: 0, remainingMs: 5000, pausesLeft: [1, 2] });
    sock.recv({ t: 'stall', reason: 'gone', seat: 1 });
    expect(t.status()).toEqual({ kind: 'paused', seat: 0, untilMs: 5000 });
    expect(t.stats().stalls.gone.count).toBe(1);
  });
  it('a pause ends with a terminal message too', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0);
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.recv({ t: 'paused', seat: 0, remainingMs: 5000, pausesLeft: [1, 2] });
    sock.recv({ t: 'ended', reason: 'expired' });
    expect(t.status()).toEqual({ kind: 'closed', reason: 'expired' });
  });
  it('a received chat calls onChat with the seat and text', () => {
    const sock = fakeSocket();
    const seen: unknown[] = [];
    new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onChat: (seat, text) => { seen.push([seat, text]); } });
    sock.open();
    sock.recv({ t: 'chat', seat: 1, text: 'hello' });
    expect(seen).toEqual([[1, 'hello']]);
  });
  it('an ended surrender calls onEnded with the reason and the seat', () => {
    const sock = fakeSocket();
    const seen: unknown[] = [];
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onEnded: (...a) => { seen.push(a); } });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.recv({ t: 'ended', reason: 'surrender', seat: 1 });
    expect(seen).toEqual([['surrender', 1, undefined]]);
    expect(t.status()).toEqual({ kind: 'closed', reason: 'surrender' });
  });
  it('GH-2958 part 2: a forfeit for holding the match closes as held, and onEnded hears the cause, also when hooked late', () => {
    const sock = fakeSocket();
    const seen: unknown[] = [];
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onEnded: (...a) => { seen.push(a); } });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.recv({ t: 'ended', reason: 'forfeit', seat: 1, cause: 'held' });
    expect(seen).toEqual([['forfeit', 1, 'held']]);
    expect(t.status()).toEqual({ kind: 'closed', reason: 'held' });
    const late: unknown[] = [];
    t.setHooks({ onEnded: (...a) => { late.push(a); } });
    expect(late).toEqual([['forfeit', 1, 'held']]);
  });
  it('after ended left, surrender or forfeit take() drains the frames already received, then yields none (R-B5)', () => {
    for (const reason of ['left', 'surrender', 'forfeit'] as const) {
      const sock = fakeSocket();
      const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
      sock.open();
      sock.recv({ t: 'start', config: CONFIG });
      for (let tick = 0; tick < 5; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
      expect(t.take(2).map((f) => f.tick)).toEqual([0, 1]);
      sock.recv({ t: 'ended', reason, seat: 0 });
      sock.recv({ t: 'frame', tick: 5, cmds: [] });   // nothing the room says afterwards is taken
      expect(t.take(10).map((f) => f.tick)).toEqual([2, 3, 4]);
      expect(t.take(10)).toEqual([]);
      expect(t.status()).toEqual({ kind: 'closed', reason });
    }
  });
  it('after desync or void nothing drains', () => {
    for (const final of [{ t: 'desync', tick: 20, hashes: [1, 2] }, { t: 'ended', reason: 'void' }]) {
      const sock = fakeSocket();
      const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
      sock.open();
      sock.recv({ t: 'start', config: CONFIG });
      for (let tick = 0; tick < 5; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
      sock.recv(final);
      expect(t.take(10)).toEqual([]);
    }
  });
  it('detach() says no bye, closes the socket, and does not reconnect when the close arrives', () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    let opens = 0;
    const t = new WsTransport(() => { opens++; return sock; }, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    const before = sock.sent.length;
    let closes = 0;
    const realClose = sock.close;
    sock.close = () => { closes++; realClose(); };
    t.detach();
    expect(closes).toBe(1);
    expect(sock.sent.length).toBe(before);   // no bye
    sock.closeFromServer();
    vi.runAllTimers();
    expect(opens).toBe(1);
  });
  it('behind() is the clock\'s backlog in every status, a stall and a pause included (I-1)', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    expect(t.behind()).toBe(0);
    sock.open();
    sock.recv({ t: 'log', config: CONFIG, frames: Array.from({ length: 600 }, (_, tick) => ({ tick, cmds: [] })) });
    expect(t.behind()).toBe(600);
    sock.recv({ t: 'stall', reason: 'behind', seat: 1 });
    expect(t.status().kind).toBe('stalled');
    expect(t.behind()).toBe(600);
    t.take(100);
    expect(t.behind()).toBe(500);
    sock.recv({ t: 'paused', seat: 0, remainingMs: 90000, pausesLeft: [2, 3] });
    t.take(50);
    expect(t.behind()).toBe(450);
  });
  it('setHooks replays the room\'s ending to an onEnded it installs, and a pause in force to an onPaused (M-2)', () => {
    let now = 5000;
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => now);
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.recv({ t: 'paused', seat: 1, remainingMs: 90000, pausesLeft: [3, 2] });
    now += 1000;
    const seen: unknown[] = [];
    t.setHooks({ onPaused: (seat, ms, left) => { seen.push(['paused', seat, ms, left]); } });
    expect(seen).toEqual([['paused', 1, 89000, [3, 2]]]);
    // Only the hooks a call names hear the replay.
    t.setHooks({ onChat: () => {} });
    expect(seen).toHaveLength(1);
    sock.recv({ t: 'ended', reason: 'surrender', seat: 0 });
    t.setHooks({ onEnded: (reason, seat) => { seen.push(['ended', reason, seat]); } });
    expect(seen.at(-1)).toEqual(['ended', 'surrender', 0]);
  });
  it('setHooks replays nothing that the ROOM did not say: no live pause, and this seat\'s own close or detach is not an ending', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    const seen: unknown[] = [];
    t.setHooks({ onEnded: () => { seen.push('ended'); }, onPaused: () => { seen.push('paused'); } });
    t.close();
    t.setHooks({ onEnded: () => { seen.push('ended'); } });
    const sock2 = fakeSocket();
    const t2 = new WsTransport(() => sock2, 'tkt', 'b', { onStart: () => {} });
    sock2.open();
    t2.detach();
    t2.setHooks({ onEnded: () => { seen.push('ended'); } });
    expect(seen).toEqual([]);
  });
  it('setHooks replaces only the hooks it names', () => {
    const sock = fakeSocket();
    const calls: string[] = [];
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => { calls.push('start1'); }, onChat: () => { calls.push('chat1'); } });
    t.setHooks({ onChat: () => { calls.push('chat2'); } });
    sock.open();
    sock.recv({ t: 'chat', seat: 0, text: 'x' });
    sock.recv({ t: 'start', config: CONFIG });
    expect(calls).toEqual(['chat2', 'start1']);
  });
  it('onLobby carries the lobby message\'s map (R-B2)', () => {
    const sock = fakeSocket();
    const seen: unknown[] = [];
    new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onLobby: (seats, you, map) => { seen.push([seats.length, you, map]); } });
    sock.open();
    sock.recv({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'A', connected: true, ready: false }], you: 0, map: 'tel_marum' });
    expect(seen).toEqual([[1, 0, 'tel_marum']]);
  });

  it('onLobby carries a matched kit rule and nothing for an older room, and a brigade lobby never reaches the handler (GH-2045)', () => {
    const sock = fakeSocket();
    const seen: unknown[] = [];
    new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onLobby: (_s, _y, _m, _f, kit) => { seen.push(kit); } });
    sock.open();
    sock.recv({ t: 'lobby', config: null, seats: [], you: 1, map: 'tel_marum', kit: 'matched' });
    sock.recv({ t: 'lobby', config: null, seats: [], you: 1, map: 'tel_marum', kit: 'brigade' });
    sock.recv({ t: 'lobby', config: null, seats: [], you: 1, map: 'tel_marum' });
    expect(seen).toEqual(['matched', undefined]);
  });

  it('onLobby carries the lobby\'s factions by seat, and nothing for an older room (2026-10-14)', () => {
    const sock = fakeSocket();
    const seen: unknown[] = [];
    new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onLobby: (_s, _y, _m, factions) => { seen.push(factions); } });
    sock.open();
    sock.recv({ t: 'lobby', config: null, seats: [], you: 1, map: 'tel_marum', factions: ['kdf', 'sarim'] });
    sock.recv({ t: 'lobby', config: null, seats: [], you: 1, map: 'tel_marum' });
    expect(seen).toEqual([['kdf', 'sarim'], undefined]);
  });

});

const RESULT: OverResult = { winner: 1, by: 'annihilation' };

describe('WsTransport: the result reported to the room (L-1, R-B26)', () => {
  it('over(40, r) sends one message carrying the result; a second call sends nothing', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    const r: OverResult = { winner: null, by: 'mutual' };
    t.over(40, r);
    t.over(40, RESULT);
    expect(sock.sent.map((x) => JSON.parse(x) as { t: string }).filter((m) => m.t === 'over')).toEqual([{ t: 'over', tick: 40, result: r }]);
  });
  const sentOf = (sock: Fake, t: string): unknown[] => sock.sent.map((x) => JSON.parse(x) as { t: string }).filter((m) => m.t === t);
  it('over(tick) sends one over, however often it is called', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    t.over(399, RESULT);
    t.over(399, RESULT);
    t.over(419, RESULT);
    expect(sentOf(sock, 'over')).toEqual([{ t: 'over', tick: 399, result: RESULT }]);
  });
  it('a report made before a drop is said again once the room answers the reconnect (a send into a dead socket is lost)', () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.recv({ t: 'log', config: CONFIG, frames: [] });   // no report yet: a log says nothing
    expect(sentOf(sock, 'over')).toEqual([]);
    t.over(399, RESULT);
    sock.closeFromServer();
    vi.runAllTimers();
    sock.open();
    expect(sentOf(sock, 'over')).toHaveLength(1);   // not before the room has the seat back
    sock.recv({ t: 'log', config: CONFIG, frames: [] });
    expect(sentOf(sock, 'over')).toEqual([{ t: 'over', tick: 399, result: RESULT }, { t: 'over', tick: 399, result: RESULT }]);
  });
  it('ended over: onEnded hears it, the transport closes, and the frames already received still drain', () => {
    const sock = fakeSocket();
    const seen: unknown[] = [];
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onEnded: (...a) => { seen.push(a); } });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    for (let tick = 0; tick < 5; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
    expect(t.take(2).map((f) => f.tick)).toEqual([0, 1]);
    sock.recv({ t: 'ended', reason: 'over' });
    expect(seen).toEqual([['over', undefined, undefined]]);
    expect(t.status()).toEqual({ kind: 'closed', reason: 'over' });
    expect(t.take(10).map((f) => f.tick)).toEqual([2, 3, 4]);
    t.over(4, RESULT);
    expect(sentOf(sock, 'over')).toEqual([]);   // the room is gone: nothing to report to
  });
});

describe('WsTransport stats (N0 final review I1: positive evidence)', () => {
  /** A transport on a hand-set wall clock, started. */
  function started(): { t: WsTransport; sock: Fake; clock: { ms: number } } {
    const clock = { ms: 0 };
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => clock.ms);
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    return { t, sock, clock };
  }

  it('counts every hashOk and remembers the last tick; a desync records its tick', () => {
    const { t, sock } = started();
    expect(t.stats().hashOk).toEqual({ count: 0, lastTick: null });
    for (const tick of [19, 39, 59]) sock.recv({ t: 'hashOk', tick });
    expect(t.stats().hashOk).toEqual({ count: 3, lastTick: 59 });
    expect(t.stats().desyncTick).toBeNull();
    sock.recv({ t: 'desync', tick: 79, hashes: [1, 2] });
    expect(t.stats().desyncTick).toBe(79);
    sock.recv({ t: 'hashOk', tick: 99 });   // nothing after a desync counts
    expect(t.stats().hashOk.count).toBe(3);
  });

  it('counts stalls by reason, once each, and keeps the longest', () => {
    const { t, sock, clock } = started();
    clock.ms = 1000; sock.recv({ t: 'stall', reason: 'behind', seat: 1 });
    clock.ms = 1200; sock.recv({ t: 'stall', reason: 'behind', seat: 0 });   // the same stall, said again
    clock.ms = 1600; sock.recv({ t: 'resume' });
    clock.ms = 2000; sock.recv({ t: 'stall', reason: 'behind', seat: 1 });
    clock.ms = 2100; sock.recv({ t: 'resume' });
    clock.ms = 3000; sock.recv({ t: 'stall', reason: 'gone', seat: 1 });
    clock.ms = 3250;
    const s = t.stats().stalls;
    expect(s.behind).toEqual({ count: 2, longestMs: 600 });
    expect(s.gone).toEqual({ count: 1, longestMs: 250 });   // still open: timed to now
    expect(s.connecting).toEqual({ count: 0, longestMs: 0 });
    clock.ms = 4000; sock.recv({ t: 'resume' });
    clock.ms = 9000;
    expect(t.stats().stalls.gone).toEqual({ count: 1, longestMs: 1000 });   // closed: no longer grows
  });

  it('a drop mid-stall ends the room\'s stall and starts a connecting one', () => {
    vi.useFakeTimers();
    const { t, sock, clock } = started();
    clock.ms = 100; sock.recv({ t: 'stall', reason: 'behind', seat: 1 });
    clock.ms = 400; sock.closeFromServer();
    clock.ms = 900;
    const s = t.stats().stalls;
    expect(s.behind).toEqual({ count: 1, longestMs: 300 });
    expect(s.connecting).toEqual({ count: 1, longestMs: 500 });
  });

  it('times a reconnect: one outage however many attempts, then the log run down to the buffer', () => {
    vi.useFakeTimers();
    const { t, sock, clock } = started();
    for (let tick = 0; tick < 5; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
    expect(t.take(10).map((f) => f.tick)).toEqual([0, 1, 2]);
    clock.ms = 5000; sock.closeFromServer();
    vi.advanceTimersByTime(RECONNECT_DELAY_MS);
    clock.ms = 6000; sock.closeFromServer();   // the first attempt fails too
    vi.advanceTimersByTime(RECONNECT_DELAY_MS);
    sock.open();
    expect(t.stats().reconnects).toEqual({ count: 0, lastOutageMs: null, lastReplayMs: null });
    clock.ms = 6500;
    sock.recv({ t: 'log', config: CONFIG, frames: Array.from({ length: 30 }, (_, tick) => ({ tick, cmds: [] })) });
    expect(t.stats().reconnects).toEqual({ count: 1, lastOutageMs: 1500, lastReplayMs: null });
    expect(t.stats().stalls.connecting).toEqual({ count: 1, longestMs: 1500 });
    clock.ms = 6600; t.take(10);   // 3..12: still 17 behind
    expect(t.stats().reconnects.lastReplayMs).toBeNull();
    clock.ms = 6800; t.take(100);  // run down to the buffer
    expect(t.stats().reconnects).toEqual({ count: 1, lastOutageMs: 1500, lastReplayMs: 300 });
  });

  it('a reconnect before the start counts when the lobby answers', () => {
    vi.useFakeTimers();
    const clock = { ms: 0 };
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => clock.ms);
    sock.open();
    clock.ms = 50; sock.closeFromServer();
    vi.runAllTimers();
    sock.open();
    clock.ms = 1250;
    sock.recv({ t: 'lobby', config: null, seats: [], you: 0, map: 'tel_marum' });
    expect(t.stats().reconnects).toEqual({ count: 1, lastOutageMs: 1200, lastReplayMs: null });
  });

  it('stats() is a snapshot: changing it changes nothing', () => {
    const { t, sock } = started();
    sock.recv({ t: 'hashOk', tick: 19 });
    const a = t.stats();
    a.hashOk.count = 99;
    a.stalls.behind.count = 99;
    expect(t.stats().hashOk.count).toBe(1);
    expect(t.stats().stalls.behind.count).toBe(0);
  });
});

describe('WsTransport: a log in parts (#559 H-1)', () => {
  it('stays connecting until the last part, then is live with every part\'s frames, relinked once, and repeats its over once', () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    for (let tick = 0; tick < 3; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
    t.over(0, RESULT);
    sock.closeFromServer();
    vi.runAllTimers();
    sock.open();
    const frames = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ tick: from + i, cmds: [] }));
    const overs = () => sock.sent.filter((m) => (JSON.parse(m) as { t: string }).t === 'over').length;
    sock.recv({ t: 'log', config: CONFIG, frames: frames(0, 10), part: 0, parts: 3 });
    expect(t.status()).toEqual({ kind: 'stalled', reason: 'connecting', seat: null });
    sock.recv({ t: 'log', config: CONFIG, frames: frames(10, 10), part: 1, parts: 3 });
    expect(t.status().kind).toBe('stalled');
    expect(t.stats().reconnects.count).toBe(0);
    expect(overs()).toBe(1);
    sock.recv({ t: 'log', config: CONFIG, frames: frames(20, 5), part: 2, parts: 3 });
    expect(t.status()).toEqual({ kind: 'live', behind: 25 });
    expect(t.stats().reconnects.count).toBe(1);
    expect(overs()).toBe(2);
    expect(t.take(100).map((f) => f.tick)).toEqual([...Array(23).keys()]);
  });

  // The lead's ruling (2026-10-13): a versus seat disconnected for 60 s loses.
  it('dropped starts the other seat\'s forfeit clock on this machine\'s wall clock; back, an ending and a desync clear it', () => {
    let now = 5_000;
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => now);
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    expect(t.forfeitClock()).toBeNull();
    sock.recv({ t: 'dropped', seat: 1, remainingMs: 60_000 });
    expect(t.forfeitClock()).toEqual({ seat: 1, untilMs: 65_000 });
    now = 20_000;
    sock.recv({ t: 'back', seat: 0 });   // not the seat that dropped
    expect(t.forfeitClock()).toEqual({ seat: 1, untilMs: 65_000 });
    sock.recv({ t: 'back', seat: 1 });
    expect(t.forfeitClock()).toBeNull();
    sock.recv({ t: 'dropped', seat: 1, remainingMs: 60_000 });
    sock.recv({ t: 'ended', reason: 'forfeit', seat: 1 });
    expect(t.forfeitClock()).toBeNull();
    expect(t.status()).toEqual({ kind: 'closed', reason: 'forfeit' });
    const s2 = fakeSocket();
    const t2 = new WsTransport(() => s2, 'tkt', 'b', { onStart: () => {} }, () => now);
    s2.open();
    s2.recv({ t: 'start', config: CONFIG });
    s2.recv({ t: 'dropped', seat: 0, remainingMs: 1000 });
    s2.recv({ t: 'desync', tick: 19, hashes: [1, 2] });
    expect(t2.forfeitClock()).toBeNull();
  });
  it('a log (this seat relinked) clears a stale forfeit clock; the room re-sends it behind the log if it still runs', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0);
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.recv({ t: 'dropped', seat: 1, remainingMs: 60_000 });
    sock.recv({ t: 'log', config: CONFIG, frames: [] });
    expect(t.forfeitClock()).toBeNull();
    sock.recv({ t: 'dropped', seat: 1, remainingMs: 30_000 });
    expect(t.forfeitClock()).toEqual({ seat: 1, untilMs: 30_000 });
  });
});

describe('N4a: the advisor role, advisor and done messages, the round stall', () => {
  it('a role: advisor transport sends no ack, hash, ready, over or bye (but does say hello)', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0, 'advisor');
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.sent.length = 0;
    t.reportTick(19, 123);
    t.ready();
    t.over(5, RESULT);
    t.close();
    expect(sock.sent).toEqual([]);
  });
  it('a seat transport still sends all five (the same calls, the default role)', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0);
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.sent.length = 0;
    t.reportTick(19, 123);
    t.ready();
    t.over(5, RESULT);
    t.close();
    expect(sock.sent.map((s) => (JSON.parse(s) as { t: string }).t)).toEqual(['ack', 'hash', 'ready', 'over', 'bye']);
  });
  it('an advisor still says hello, and advisor() and done() send their messages', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0, 'advisor');
    sock.open();
    t.advisor({ kind: 'ping', x: 3, y: 4 });
    t.done(2);
    expect(sock.sent.map((s) => JSON.parse(s))).toEqual([
      { t: 'hello', ticket: 'tkt', build: 'b' },
      { t: 'advisor', a: { kind: 'ping', x: 3, y: 4 } },
      { t: 'done', round: 2 },
    ]);
  });
  it('onAdvisor and onAdvisors fire with what the room relayed', () => {
    const sock = fakeSocket();
    const heard: unknown[] = [];
    new WsTransport(() => sock, 'tkt', 'b', {
      onStart: () => {},
      onAdvisor: (from, a) => { heard.push(['advisor', from, a]); },
      onAdvisors: (present) => { heard.push(['advisors', present]); },
    });
    sock.open();
    sock.recv({ t: 'advisor', from: 'advisor', a: { kind: 'text', text: 'hold' } });
    sock.recv({ t: 'advisors', present: [null, 'assist'] });
    sock.recv({ t: 'advisor', from: 'advisor', a: { kind: 'ping', x: 999, y: 0 } });   // unparseable: dropped by the parser
    expect(heard).toEqual([
      ['advisor', 'advisor', { kind: 'text', text: 'hold' }],
      ['advisors', [null, 'assist']],
    ]);
  });
  it('setHooks replays the advisors the room last named to an onAdvisors it installs (the lobby hands over before the battlefield hooks)', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    const seen: unknown[] = [];
    t.setHooks({ onAdvisors: (p) => { seen.push(p); } });
    expect(seen).toEqual([]);   // the room has said nothing yet
    sock.recv({ t: 'advisors', present: ['assist', null] });
    expect(seen).toEqual([['assist', null]]);
    const late: unknown[] = [];
    t.setHooks({ onAdvisors: (p) => { late.push(p); } });
    expect(late).toEqual([['assist', null]]);
  });
  it('a reconnect clears the advisor badges before the room names them again (N4a Task 9: a seat that missed a [null, null] while away)', () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    const heard: unknown[] = [];
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onLobby: () => { heard.push('lobby'); }, onAdvisors: (p) => { heard.push(['advisors', p]); } });
    sock.open();
    sock.recv({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'A', connected: true, ready: false }], you: 0, map: 'tel_marum' });
    sock.recv({ t: 'advisors', present: ['advise', null] });
    // A first lobby is no reconnect: nothing was cleared.
    expect(heard).toEqual(['lobby', ['advisors', ['advise', null]]]);
    heard.length = 0;
    sock.closeFromServer();
    vi.runAllTimers();
    sock.open();
    sock.recv({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'A', connected: true, ready: false }], you: 0, map: 'tel_marum' });
    expect(heard).toEqual([['advisors', [null, null]], 'lobby']);
    // Later lobbies (a ready toggle) keep what the room last said.
    heard.length = 0;
    sock.recv({ t: 'advisors', present: [null, 'assist'] });
    sock.recv({ t: 'lobby', config: null, seats: [{ seat: 0, callsign: 'A', connected: true, ready: true }], you: 0, map: 'tel_marum' });
    expect(heard).toEqual([['advisors', [null, 'assist']], 'lobby']);
    expect(t.status()).toEqual({ kind: 'waiting' });
  });
  it('a reconnect into a running match clears the advisor badges on its log too', () => {
    vi.useFakeTimers();
    const sock = fakeSocket();
    const heard: unknown[] = [];
    new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onAdvisors: (p) => { heard.push(p); } });
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    sock.closeFromServer();
    vi.runAllTimers();
    sock.open();
    sock.recv({ t: 'log', config: CONFIG, frames: [] });
    expect(heard).toEqual([[null, null]]);
  });
  it('stats().stalls.round counts a round stall, once from its start, with its longest', () => {
    let now = 0;
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => now);
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    expect(t.stats().stalls.round).toEqual({ count: 0, longestMs: 0 });
    now = 1000;
    sock.recv({ t: 'stall', reason: 'round', seat: 1 });
    sock.recv({ t: 'stall', reason: 'round', seat: 1 });
    expect(t.status()).toEqual({ kind: 'stalled', reason: 'round', seat: 1 });
    now = 3500;
    expect(t.stats().stalls.round).toEqual({ count: 1, longestMs: 2500 });
    sock.recv({ t: 'resume' });
    now = 9000;
    expect(t.stats().stalls.round).toEqual({ count: 1, longestMs: 2500 });
    expect(t.stats().stalls.behind.count).toBe(0);
  });
});

describe('N4a: a paced room releases a closed round past the buffer', () => {
  const PACED: MatchConfig = { ...CONFIG, mode: 'versus', pace: { kind: 'paced', roundTicks: 20, roundWallMs: 5000 } };
  const feed = (sock: Fake, from: number, to: number): void => { for (let tick = from; tick <= to; tick++) sock.recv({ t: 'frame', tick, cmds: [] }); };
  it('paced: every frame of a closed round is runnable at once, and the next round is held behind the buffer again', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: PACED });
    // Round 0 closes on tick 19: the room mints no more until the bot is done,
    // so ticks 18 and 19 must not wait behind a buffer that will never fill.
    feed(sock, 0, 19);
    expect(t.take(100).map((f) => f.tick)).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(t.behind()).toBe(0);
    // Part of round 1: the open round keeps the realtime buffer.
    feed(sock, 20, 25);
    expect(t.take(100).map((f) => f.tick)).toEqual([20, 21, 22, 23]);
    // Round 1 closes: the rest is released.
    feed(sock, 26, 39);
    expect(t.take(100).map((f) => f.tick)).toEqual(Array.from({ length: 16 }, (_, i) => 24 + i));
    // maxTicks still bounds a batch.
    feed(sock, 40, 59);
    expect(t.take(5).map((f) => f.tick)).toEqual([40, 41, 42, 43, 44]);
  });
  it('realtime: unchanged -- frames stay bufferTicks behind the newest, at a "round boundary" too', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    sock.recv({ t: 'start', config: { ...CONFIG, mode: 'versus' } });
    feed(sock, 0, 19);
    expect(t.take(100).map((f) => f.tick)).toEqual(Array.from({ length: 18 }, (_, i) => i));
    expect(t.behind()).toBe(2);
    feed(sock, 20, 39);
    expect(t.take(100).at(-1)?.tick).toBe(37);
  });
});

describe('GH-954 W1: the watch role', () => {
  it('a spectator socket drops quick(id) as it drops chat (GH-1417 S1b)', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0, 'watch');
    sock.open();
    const before = sock.sent.length;
    t.quick('gg');
    t.chat('gg');
    expect(sock.sent.length).toBe(before);
  });
  it('says hello and then NOTHING: every verb a transport has is dropped at the socket', () => {
    const sock = fakeSocket();
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} }, () => 0, 'watch');
    sock.open();
    expect(sock.sent.map((s) => JSON.parse(s))).toEqual([{ t: 'hello', ticket: 'tkt', build: 'b' }]);
    sock.recv({ t: 'start', config: CONFIG });
    sock.sent.length = 0;
    t.queueCommand({ kind: 'halt', ids: [1] });
    t.pause();
    t.resume();
    t.surrender();
    t.chat('hi');
    t.advisor({ kind: 'ping', x: 3, y: 4 });
    t.done(2);
    t.ready();
    t.over(5, RESULT);
    t.reportTick(9, null);
    t.reportTick(19, 123);
    t.close();
    expect(sock.sent).toEqual([]);
  });
  it('still listens: frames feed take() and the room\'s end is heard', () => {
    const sock = fakeSocket();
    const ended: string[] = [];
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {}, onEnded: (r) => ended.push(r) }, () => 0, 'watch');
    sock.open();
    sock.recv({ t: 'start', config: CONFIG });
    for (let tick = 0; tick < 3; tick++) sock.recv({ t: 'frame', tick, cmds: [] });
    expect(t.take(10).map((f) => f.tick)).toEqual([0]);
    sock.recv({ t: 'ended', reason: 'over' });
    expect(ended).toEqual(['over']);
  });
  it('a reconnect says hello again with the log it already ran, and still nothing else', () => {
    vi.useFakeTimers();
    const socks: Fake[] = [];
    const t = new WsTransport(() => { const s = fakeSocket(); socks.push(s); return s; }, 'tkt', 'b', { onStart: () => {} }, () => 0, 'watch');
    socks[0].open();
    socks[0].recv({ t: 'start', config: CONFIG });
    for (let tick = 0; tick < 4; tick++) socks[0].recv({ t: 'frame', tick, cmds: [] });
    t.take(10);
    socks[0].closeFromServer(1006);
    vi.advanceTimersByTime(RECONNECT_DELAY_MS + 1);
    socks[1].open();
    expect(socks[1].sent.map((s) => JSON.parse(s))).toEqual([{ t: 'hello', ticket: 'tkt', build: 'b', from: 4 }]);
  });
});
