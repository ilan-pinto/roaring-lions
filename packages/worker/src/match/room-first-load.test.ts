/**
 * GH-2958 part 2: the room's clock starts when both seats are ready, while each browser still loads the battlefield. That
 * first load spends the seat's one allowance (`REPLAY_ALLOWANCE_MS`), as a reload does; the two minutes start after it.
 * The seats here behave as a real client: nothing is acked until the battlefield is up, then every `ACK_EVERY` ticks run.
 */
import { describe, expect, it } from 'vitest';
import type { MatchConfig, Seat } from '@lions/net';
import { ACK_EVERY, clockTick, createRoom, matchWallMs, publicStart, revive, seatGone, seatJoin, seatMessage, type Effect, type RoomState } from './room-core';

const VERSUS: MatchConfig = {
  matchId: 'm1', code: 'ABCDEF', seed: 7, map: 'beit_sahwan_outskirts', mode: 'versus',
  seats: [
    { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p0', callsign: 'Host', kind: 'human' },
    { seat: 1, side: 1, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p1', callsign: 'Guest', kind: 'human' },
  ],
  pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0,
};
const NEVER = Number.POSITIVE_INFINITY;

type Start = 'ready' | 'public';
/** A match started at 0 by either way a room starts one: both seats ready, or a public room's face-off run out. */
function started(how: Start, config: MatchConfig = VERSUS): RoomState {
  const st = createRoom('ABCDEF', 'm1', how === 'ready' ? 0 : -60_000);
  seatJoin(st, 0, 'p0', 'Host', st.createdMs);
  seatJoin(st, 1, 'p1', 'Guest', st.createdMs);
  if (how === 'public') publicStart(st, -60_000, 0, () => config);
  else for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'ready' }, 0, () => config);
  expect([st.status, st.startedMs]).toEqual(['running', 0]);
  return st;
}

/** Two clients and the room's clock. `loaded[seat]` is when that seat's battlefield is up; from then it runs up to 5 frames a
 *  slot and acks as `WsTransport` does. */
class Match {
  readonly fx: Effect[] = [];
  now = 0;
  private readonly ran: [number, number] = [-1, -1];
  constructor(readonly st: RoomState, readonly loaded: [number, number], private readonly slot = 50) {}
  /** Runs the clock to `to`; the time the room ended, or null. */
  run(to: number): number | null {
    while (this.now + this.slot <= to) {
      this.now += this.slot;
      this.fx.push(...clockTick(this.st, this.now));
      if (this.st.status === 'ended') return this.now;
      for (const seat of [0, 1] as const) {
        if (this.now < this.loaded[seat] || this.st.seats[seat]?.connected !== true) continue;
        for (let k = 0; k < 5 && this.ran[seat] < this.st.tick - 1; k++) {
          const tick = ++this.ran[seat];
          if (tick % ACK_EVERY === ACK_EVERY - 1) this.fx.push(...seatMessage(this.st, seat, { t: 'ack', tick }, this.now, () => VERSUS));
        }
      }
    }
    return null;
  }
  /** The seat's page goes and comes back at `at`, up at `loaded`: it runs the match again from its first frame. */
  reload(seat: Seat, loaded: number): void {
    this.fx.push(...seatJoin(this.st, seat, `p${seat}`, seat === 0 ? 'Host' : 'Guest', this.now));
    this.ran[seat] = -1;
    this.loaded[seat] = loaded;
  }
  told(t: 'stall' | 'dropped' | 'ended'): unknown[] {
    return this.fx.flatMap((e) => (e.kind === 'send' && e.msg.t === t ? [e.msg] : []));
  }
}

describe('GH-2958 part 2: the first load spends the allowance a reload does', () => {
  for (const how of ['ready', 'public'] as const) {
    it(`${how}: one seat 80 s in loading: the match plays on, and none of its two minutes is spent`, () => {
      for (const slow of [0, 1] as const) {
        const m = new Match(started(how), slow === 0 ? [80_000, 3_000] : [3_000, 80_000]);
        expect(m.run(5 * 60_000)).toBeNull();
        expect(m.st.status).toBe('running');
        expect(m.st.stalledMs).toEqual([0, 0]);
        expect(m.st.replayUsedMs[slow]).toBeGreaterThan(77_000);
        expect(m.st.replayUsedMs[slow]).toBeLessThan(79_000);
        expect(m.st.tick).toBeGreaterThan(4_000);
        expect(m.told('dropped')).toEqual([]);
      }
    });

    it(`${how}: both seats 80 s in loading: the match plays on`, () => {
      const m = new Match(started(how), [80_000, 80_000]);
      expect(m.run(5 * 60_000)).toBeNull();
      expect([m.st.status, m.st.stalledMs]).toEqual(['running', [0, 0]]);
    });

    it(`${how}: a seat that never loads forfeits: 2 s of frames, the 120 s, 10 s to a break and its 60 s`, () => {
      const m = new Match(started(how), [3_000, NEVER]);
      expect(m.run(600_000)).toBe(192_050);
      expect(m.told('ended')).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1 }]);
      expect([m.st.replayUsedMs[1], m.st.stalledMs[1]]).toEqual([120_000, 69_950]);   // the forfeit is read before that tick's own charge
      expect(m.told('dropped')).toHaveLength(1);
    });
  }

  it('neither seat ever loads: void, whatever the clock\'s pace, so the seat order never picks a winner', () => {
    for (const slot of [50, 51, 53, 60, 75]) {
      const m = new Match(started('ready'), [NEVER, NEVER], slot);
      expect(m.run(600_000), `slot ${slot}`).not.toBeNull();
      expect(m.told('stall'), `slot ${slot}`).toEqual([{ t: 'stall', reason: 'behind', seat: 0, loading: true }]);   // never told as a lost connection
      expect(m.told('ended'), `slot ${slot}`).toEqual([{ t: 'ended', reason: 'void' }]);
      expect(m.st.replayUsedMs).toEqual([120_000, 120_000]);
    }
  });

  it('a socket that closes while loading is a drop: 60 s from the close, whatever is left of the allowance', () => {
    const m = new Match(started('ready'), [3_000, NEVER]);
    m.run(30_000);
    seatGone(m.st, 1, 30_000);
    expect(m.run(600_000)).toBe(90_000);
    expect(m.told('ended')).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1 }]);
  });

  it('...and a seat back inside its 60 s goes on spending the same allowance, not a new one', () => {
    const m = new Match(started('ready'), [3_000, NEVER]);
    m.run(30_000);
    const before = m.st.replayUsedMs[1];
    expect(before).toBeGreaterThan(27_000);
    seatGone(m.st, 1, 30_000);
    m.run(50_000);
    expect(m.st.replayUsedMs[1]).toBe(before);   // a drop is a drop: it spends the two minutes
    expect(m.st.stalledMs[1]).toBe(20_000);
    m.reload(1, 100_000);
    expect(m.run(160_000)).toBeNull();
    expect(m.st.replayUsedMs[1]).toBeGreaterThan(before + 49_000);
    expect(m.st.replayUsedMs[1]).toBeLessThan(before + 51_000);
    expect(m.st.stalledMs[1]).toBe(20_000);
  });

  it('a first load and a reload share the 120 s: past it, the reload is charged', () => {
    const m = new Match(started('ready'), [3_000, 80_000]);
    m.run(200_000);
    m.reload(1, 260_000);
    expect(m.run(400_000)).toBeNull();
    expect(m.st.replayUsedMs[1]).toBe(120_000);
    expect(m.st.stalledMs[1]).toBeGreaterThan(14_000);
    // So a match's longest wait is what it was, and its hard end with it.
    expect(matchWallMs(VERSUS)).toBe(53 * 60_000);
  });

  it('the first load ends at the seat\'s first ack: a stall after it is charged as any other', () => {
    const m = new Match(started('ready'), [3_000, 20_000]);
    m.run(60_000);
    const used = m.st.replayUsedMs[1];
    m.loaded[1] = NEVER;   // up, then silent
    m.run(100_000);
    expect(m.st.replayUsedMs[1]).toBe(used);
    expect(m.st.stalledMs[1]).toBeGreaterThan(30_000);
  });

  it('a room that wakes during the first load still knows it; one that wakes later takes both seats as loaded', () => {
    const m = new Match(started('ready'), [3_000, NEVER]);
    const atStart = structuredClone(m.st);   // the last state a quiet match wrote: at its start
    m.run(60_000);
    const early = structuredClone(m.st);
    revive(early, early.tick, 60_000);
    const w = new Match(early, [0, 110_000]);
    w.now = 60_000;
    expect(w.run(200_000)).toBeNull();
    // The load is over at its first ack; the frames minted since the wake are then run in under half a second, on its count.
    expect(w.st.stalledMs[1]).toBeLessThan(500);
    expect(w.st.replayUsedMs[1]).toBeGreaterThan(100_000);
    // The same early write, read back 100 s of play later: nobody is loading any more.
    revive(atStart, 2_000, 100_000);
    const late = new Match(atStart, [0, NEVER]);
    late.now = 100_000;
    late.run(140_000);
    expect(late.st.replayUsedMs).toEqual([0, 0]);
    expect(late.st.stalledMs[1]).toBeGreaterThan(30_000);
  });

  it('a room that wakes with a seat dropped during its first load charges the drop, not the load', () => {
    const m = new Match(started('ready'), [3_000, NEVER]);
    m.run(30_000);
    seatGone(m.st, 1, 30_000);
    m.run(40_000);
    const used = m.st.replayUsedMs[1];
    revive(m.st, m.st.tick, 40_000);
    expect(m.run(600_000)).toBe(90_000);
    expect(m.st.replayUsedMs[1]).toBe(used);
    expect(m.st.stalledMs[1]).toBeGreaterThan(55_000);
  });

  it('a pause during the first load spends nothing, and the load goes on after it', () => {
    const m = new Match(started('ready'), [3_000, 140_000]);
    m.run(20_000);
    const before = m.st.replayUsedMs[1];
    seatMessage(m.st, 0, { t: 'pause' }, 20_000, () => VERSUS);
    m.run(100_000);
    expect(m.st.replayUsedMs[1]).toBe(before);
    expect(m.run(200_000)).toBeNull();
    expect([m.st.status, m.st.stalledMs[1]]).toEqual(['running', 0]);
  });

  it('nobody is told a first load is the match loading AGAIN, a dropped socket\'s return included; a reload is told so', () => {
    const m = new Match(started('ready'), [3_000, 60_000]);
    m.run(20_000);
    m.reload(1, 60_000);
    m.run(70_000);
    expect(m.told('stall').length).toBeGreaterThan(0);
    expect(m.told('stall').every((x) => !('replay' in (x as object)))).toBe(true);
    m.fx.length = 0;
    m.run(120_000);
    m.reload(1, 140_000);
    m.run(150_000);
    expect(m.told('stall').some((x) => 'replay' in (x as object))).toBe(true);
  });

  it('a first load is told as loading until the battlefield is up; a reload or a dropped socket never is', () => {
    const m = new Match(started('ready'), [3_000, 60_000]);
    m.run(59_900);
    expect(m.told('stall')).toEqual([{ t: 'stall', reason: 'behind', seat: 0, loading: true }, { t: 'stall', reason: 'behind', seat: 1, loading: true }]);
    m.fx.length = 0;
    // Its first ack ends that wait, whatever tick it is of: no seat is told `loading` a moment longer.
    m.fx.push(...seatMessage(m.st, 1, { t: 'ack', tick: 0 }, 59_950, () => VERSUS));
    expect(m.st.status).toBe('running');
    expect(m.told('stall')).toEqual([]);
    m.run(120_000);
    m.fx.length = 0;
    m.reload(1, 140_000);
    m.run(150_000);
    expect(m.told('stall').some((x) => 'loading' in (x as object))).toBe(false);
    // A socket that goes DURING its first load is gone, not loading.
    const g = new Match(started('ready'), [3_000, 60_000]);
    g.run(20_000);
    g.fx.length = 0;
    g.fx.push(...seatGone(g.st, 1, 20_000));
    expect(g.told('stall')).toEqual([{ t: 'stall', reason: 'gone', seat: 1 }]);
  });

  it('a lobby stored before `loaded` was kept, woken and then started, is on its first load like any other', () => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    delete (st as Partial<RoomState>).loaded;
    const woken = revive(st, 0, 1_000) ?? st;
    for (const seat of [0, 1] as const) seatMessage(woken, seat, { t: 'ready' }, 1_000, () => VERSUS);
    expect([woken.status, woken.loaded]).toEqual(['running', [false, false]]);
  });

  it('a room with a bot seat, realtime or paced: whichever seat loads slowly, the match plays on', () => {
    const bot: MatchConfig = { ...VERSUS, seats: [{ ...VERSUS.seats[0], kind: 'bot' }, VERSUS.seats[1]] };
    const paced: MatchConfig = { ...bot, pace: { kind: 'paced', roundTicks: 20, roundWallMs: 5_000 } };
    for (const config of [bot, paced]) {
      for (const loads of [[80_000, 3_000], [3_000, 80_000]] as [number, number][]) {
        const m = new Match(started('ready', config), loads);
        expect(m.run(5 * 60_000)).toBeNull();
        expect([m.st.status === 'ended', m.st.stalledMs]).toEqual([false, [0, 0]]);
      }
      const never = new Match(started('ready', config), [NEVER, 3_000]);
      never.run(900_000);
      expect(never.told('ended')).toEqual([{ t: 'ended', reason: 'forfeit', seat: 0 }]);
    }
  });
});
