// GH-3004: a room ends at its match cap counted in MINTED ticks, plus a margin for the seats to report the result, rather
// than living to the six-hour TTL. The cap is derived from the room's own config (`matchCapTicksOf`), never from a seat's
// message. Oracles are literals: 25 minutes is 30,000 ticks, 35 is 42,000, a flag set-up room's 30 is 36,000; the margin 1,200.
import { describe, expect, it } from 'vitest';
import { PAUSE_MS, type MatchConfig } from '@lions/net';
import { CAP_MARGIN_TICKS, clockTick, createRoom, roomEndTick, seatJoin, seatMessage, type Effect, type RoomState } from './room-core';

const BASE: MatchConfig = {
  matchId: 'm1', code: 'ABCDEF', seed: 7, map: 'beit_sahwan_outskirts', mode: 'sandbox',
  seats: [
    { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p0', callsign: 'Host', kind: 'human' },
    { seat: 1, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p1', callsign: 'Guest', kind: 'human' },
  ],
  pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0,
};
const sends = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'send' }> => e.kind === 'send');

function running(config: MatchConfig): RoomState {
  const st = createRoom('ABCDEF', 'm1', 0, config.map);
  seatJoin(st, 0, 'p0', 'Host', 0);
  seatJoin(st, 1, 'p1', 'Guest', 0);
  seatMessage(st, 0, { t: 'ready' }, 0, () => config);
  seatMessage(st, 1, { t: 'ready' }, 0, () => config);
  return st;
}

/** Clock ticks 50 ms apart, both seats acking, until the room ends or `max` ticks; `pauseAt` pauses (seat 0) at that minted tick. */
function runToEnd(st: RoomState, config: MatchConfig, max: number, pauseAt?: number, t0 = 0): { minted: number; ended: Effect[]; wallTicks: number } {
  let t = t0;
  let minted = 0;
  for (let i = 0; i < max; i++) {
    t += 50;
    if (pauseAt !== undefined && st.tick === pauseAt && st.pause === null && st.pausesLeft[0] === 3) seatMessage(st, 0, { t: 'pause' }, t, () => config);
    const fx = clockTick(st, t);
    minted += fx.filter((e) => e.kind === 'frame').length;
    for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, t, () => config);
    if (st.status === 'ended') return { minted, ended: fx, wallTicks: i + 1 };
  }
  return { minted, ended: [], wallTicks: max };
}

describe('GH-3004: a room ends at its match cap in minted ticks', () => {
  it('the margin is 1,200 ticks (60 s), and the end tick is the room config\'s cap plus it', () => {
    expect(CAP_MARGIN_TICKS).toBe(1_200);
    expect(roomEndTick(BASE)).toBe(31_200);
    expect(roomEndTick({ ...BASE, map: 'rujm_sawda' })).toBe(43_200);
    expect(roomEndTick({ ...BASE, map: 'wadi_tarfan', winMode: 'flag', flagSetup: true })).toBe(37_200);
  });

  it('a 25-minute map: frames 0..31,199 are minted, then the room ends expired, as the TTL ends it', () => {
    const st = running(BASE);
    const r = runToEnd(st, BASE, 40_000);
    expect(r.minted).toBe(31_200);
    expect(st.status).toBe('ended');
    expect(st.endedReason).toBe('expired');
    expect(sends(r.ended).map((s) => s.msg)).toEqual([{ t: 'ended', reason: 'expired' }]);
    expect(clockTick(st, 99_999_999)).toEqual([]);   // ended: nothing more
  });

  it('a 35-minute map runs its longer cap', () => {
    const config = { ...BASE, map: 'rujm_sawda' };
    const st = running(config);
    expect(runToEnd(st, config, 50_000).minted).toBe(43_200);
  });

  it('a pause does not count: the same minted ticks, more wall time', () => {
    const st = running(BASE);
    const r = runToEnd(st, BASE, 40_000, 5_000);
    expect(r.minted).toBe(31_200);
    expect(r.wallTicks).toBeGreaterThan(31_200 + PAUSE_MS / 50 - 5);
  });

  it('a settled result is left to the room\'s own close: both seats reporting the same over tick end it `over`, not at the cap', () => {
    const st = running(BASE);
    let t = 0;
    for (let i = 0; i < 30_100; i++) {
      t += 50;
      clockTick(st, t);
      for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, t, () => BASE);
    }
    for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'over', tick: 30_019 }, t, () => BASE);
    expect(st.closeAtMs).not.toBeNull();
    const r = runToEnd(st, BASE, 5_000, undefined, t);
    expect(st.endedReason).toBe('over');
    expect(r.minted).toBe(2_399);   // the two minutes of the armed close (2,400 ticks; the last is the close), past the cap's end tick
  });
});
