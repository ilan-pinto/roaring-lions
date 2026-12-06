// @vitest-environment jsdom
//
// GH-2061 (B5): a seat cut for 5, 30 and 61 seconds ends in a reconnect or a result screen, never a hang -- as the PLAYER sees it.
// The room's side of the same three cuts, with the real `MatchRoom`, is `packages/worker/src/match/room-loop.test.ts` ("a seat cut for 5,
// 30 and 61 s"); this file drives the app's side with the room's messages scripted exactly as the room sends them: a real `WsTransport`
// over fake sockets and fake timers, the status line's own text (`netStatusText`), the room's ending as a result (`roomEndingOutcome`,
// `matchResult`, the one decision the frame loop in `main.ts` makes) and the panel (`showNetEnd`).
//
// Each cut is read from BOTH seats: the seat whose link failed, and the seat that stayed.
import { FORFEIT_MS, RECONNECT_DELAY_MS, WsTransport, type MatchConfig, type Seat, type SocketLike } from '@lions/net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { netStatusText } from '../ui/net-status';
import { showNetEnd } from '../ui/net-end';
import { matchResult, roomEndingOutcome, type MatchResult } from './outcome';

const CONFIG: MatchConfig = {
  matchId: 'm', code: 'TESTAB', seed: 1, map: 'tel_marum', mode: 'versus',
  seats: [
    { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'a', callsign: 'A', kind: 'human' },
    { seat: 1, side: 1, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'b', callsign: 'B', kind: 'human' },
  ],
  pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0,
};
const NOW = 1_790_000_000_000;

type Fake = SocketLike & { recv(msg: unknown): void; open(): void; failToConnect(): void };
function fakeSocket(): Fake {
  const s: Fake = {
    onopen: null, onmessage: null, onclose: null,
    send: () => {}, close: () => {},
    recv: (msg) => { s.onmessage?.({ data: JSON.stringify(msg) }); },
    open: () => { s.onopen?.({}); },
    failToConnect: () => { s.onclose?.({ code: 1006 }); },
  };
  return s;
}

/** One seat's screen: the transport, the sockets it opened, and what `main.ts` derives from them each frame. */
class Seat_ {
  readonly sockets: Fake[] = [];
  readonly t: WsTransport;
  roomEnding: MatchResult | null = null;
  constructor(readonly me: Seat) {
    this.t = new WsTransport(() => { const s = fakeSocket(); this.sockets.push(s); return s; }, 'tkt', 'b', {
      onStart: () => {},
      onEnded: (reason, seat) => { this.roomEnding = roomEndingOutcome(reason, seat, this.me, (x) => CONFIG.seats[x].side); },
    });
  }
  get sock(): Fake { return this.sockets[this.sockets.length - 1]; }
  /** The room's `start`, then 30 frames both seats ran. */
  begin(): void {
    this.sock.open();
    this.sock.recv({ t: 'start', config: CONFIG });
    for (let tick = 0; tick < 30; tick++) this.sock.recv({ t: 'frame', tick, cmds: [] });
    this.t.take(100);
  }
  /** The frame loop's decision (`main.ts`), over a few frames: the panel's result once the transport has nothing left to run, else null. */
  result(): MatchResult | null {
    for (let frame = 0; frame < 5; frame++) {
      const ran = this.t.take(100).length;
      const r = matchResult(null, this.roomEnding, ran === 0);
      if (r !== null) return r;
    }
    return null;
  }
  /** The status line as the battlefield paints it. */
  line(): string | null {
    return netStatusText(this.t.status(), (s) => (s === null ? 'you' : `seat-${s}`), Date.now(), 'TESTAB', this.t.forfeitClock(), this.t.outageSince());
  }
  /** The panel the result puts up, as text: title and reason. */
  panel(): string[] | null {
    const r = this.result();
    if (r === null) return null;
    document.body.replaceChildren();
    showNetEnd(document.body, r, CONFIG.seats[this.me].side, { again: () => {}, menu: () => {} });
    return [document.querySelector('.rl-net-end .rl-panel__title')?.textContent?.trim() ?? '', document.querySelector('.rl-net-end__reason')?.textContent?.trim() ?? ''];
  }
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  document.body.replaceChildren();
});

/** Seat 1's link fails and stays down for `seconds`: its reconnect timer keeps trying, every `RECONNECT_DELAY_MS`, and fails. Returns once
 *  the cut has lasted that long; the caller says what the room does next. */
async function cut(cutSeat: Seat_, other: Seat_, seconds: number): Promise<void> {
  cutSeat.sock.failToConnect();   // the live socket drops with no bye
  other.sock.recv({ t: 'dropped', seat: 1, remainingMs: FORFEIT_MS });
  other.sock.recv({ t: 'stall', reason: 'gone', seat: 1 });
  for (let at = 0; at < seconds; at += RECONNECT_DELAY_MS / 1000) {
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS);
    if (cutSeat.t.status().kind === 'stalled') cutSeat.sock.failToConnect();   // each retry fails while the network is out
  }
}

function setUp(): { stay: Seat_; gone: Seat_ } {
  vi.useFakeTimers({ now: NOW });
  const stay = new Seat_(0);
  const gone = new Seat_(1);
  stay.begin();
  gone.begin();
  return { stay, gone };
}

describe('a seat cut for 5, 30 and 61 s ends in a reconnect or a result screen (GH-2061, B5)', () => {
  for (const seconds of [5, 30] as const) {
    it(`cut ${seconds} s: both seats are back and live, the lines clear, and nobody has a result`, async () => {
      const { stay, gone } = setUp();
      await cut(gone, stay, seconds);
      // While cut: the cut seat counts the room's limit from its own drop; the other seat counts the forfeit it will win by.
      expect(gone.line()).toBe(`Connection lost: reconnecting. You forfeit the match in 0:${String(60 - seconds).padStart(2, '0')} unless you are back`);
      expect(stay.line()).toBe(`Waiting for seat-1 — 0:${String(60 - seconds).padStart(2, '0')} until you win by forfeit`);
      // The link returns: the room answers the new hello with the log, tells the other seat the seat is back, and resumes.
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS);
      gone.sock.open();
      gone.sock.recv({ t: 'log', config: CONFIG, frames: [], part: 0, parts: 1 });
      gone.sock.recv({ t: 'resume' });
      stay.sock.recv({ t: 'back', seat: 1 });
      stay.sock.recv({ t: 'resume' });
      for (const s of [stay, gone]) {
        expect(s.t.status().kind).toBe('live');
        expect(s.line()).toBeNull();
        expect(s.result()).toBeNull();
      }
      expect(gone.t.outageSince()).toBeNull();
      expect(gone.t.stats().reconnects.count).toBe(1);
    });
  }

  it('cut 61 s, back after the room ended it: the stayer wins by forfeit, the cut seat is told the same on its first answer and reads its defeat', async () => {
    const { stay, gone } = setUp();
    await cut(gone, stay, 61);
    // The room ended the match at 60 s: the stayer was told while the cut seat waited.
    stay.sock.recv({ t: 'ended', reason: 'forfeit', seat: 1 });
    expect(stay.panel()).toEqual(['Victory', 'They disconnected']);
    // Past the limit the cut seat's own line says the match is probably lost, not a clock stuck at zero.
    expect(gone.line()).toBe('Connection lost for over a minute. The match has probably been forfeited. Still reconnecting; open the menu to leave.');
    expect(gone.panel()).toBeNull();
    // The link returns; the room answers a late hello with the log and then the ending (`endedMsg`).
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS);
    gone.sock.open();
    gone.sock.recv({ t: 'log', config: CONFIG, frames: [], part: 0, parts: 1 });
    gone.sock.recv({ t: 'ended', reason: 'forfeit', seat: 1 });
    expect(gone.t.status()).toEqual({ kind: 'closed', reason: 'forfeit' });
    expect(gone.panel()).toEqual(['Defeat', 'You disconnected']);
    // Nothing left retrying: the transport opens no further socket.
    const opened = gone.sockets.length;
    await vi.advanceTimersByTimeAsync(10 * RECONNECT_DELAY_MS);
    expect(gone.sockets).toHaveLength(opened);
  });

  it('cut 61 s and never back: the cut seat is told in plain words what became of the match and how to leave, and keeps reconnecting (it is not a result it can know)', async () => {
    const { stay, gone } = setUp();
    await cut(gone, stay, 61);
    const line = gone.line();
    expect(line).toMatch(/probably been forfeited/);
    expect(line).toMatch(/menu to leave/);
    expect(gone.result()).toBeNull();      // no panel: only the room can say who won
    expect(gone.t.status().kind).toBe('stalled');
    expect(vi.getTimerCount()).toBeGreaterThan(0);   // and the next try is already scheduled
  });

  it('a room that voids a cut (both seats gone at once) says so in words, not a bare "closed"', () => {
    const { gone } = setUp();
    gone.sock.recv({ t: 'ended', reason: 'void' });
    expect(gone.line()).toBe('Match void: no winner');
    expect(gone.result()).toBeNull();
  });
});
