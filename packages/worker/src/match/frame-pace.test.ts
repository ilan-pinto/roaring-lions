// GH-3004: the room paces the frames that carry a seat's commands (`FRAME_BUDGET`, `FRAME_SUSTAIN`, room-core.ts). The oracles are literals.
import { describe, expect, it } from 'vitest';
import type { ClientMsg, MatchConfig } from '@lions/net';
import { clockTick, createRoom, FRAME_BUDGET, FRAME_SUSTAIN, MAX_PENDING_CMDS_PER_SEAT, revive, seatJoin, seatMessage, sustainOf, type Effect, type RoomState } from './room-core';

const CONFIG: MatchConfig = {
  matchId: 'm1', code: 'ABCDEF', seed: 7, map: 'beit_sahwan_outskirts', mode: 'sandbox',
  seats: [
    { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p0', callsign: 'Host', kind: 'human' },
    { seat: 1, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p1', callsign: 'Guest', kind: 'human' },
  ],
  pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0,
};
type Command = Extract<ClientMsg, { t: 'cmd' }>['cmd'];
const HALT = (id: number): Command => ({ kind: 'halt', ids: [id] });
const frames = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'frame' }> => e.kind === 'frame').map((e) => e.frame);

function running(): RoomState {
  const st = createRoom('ABCDEF', 'm1', 0);
  seatJoin(st, 0, 'p0', 'Host', 0);
  seatJoin(st, 1, 'p1', 'Guest', 0);
  seatMessage(st, 0, { t: 'ready' }, 0, () => CONFIG);
  seatMessage(st, 1, { t: 'ready' }, 0, () => CONFIG);
  return st;
}

/** Runs `ticks` clock ticks 50 ms apart from `t0`; before each, each seat in `senders` sends one command, and both seats ack
 *  (so the room never stalls). Returns every frame minted, and the next free time. */
function play(st: RoomState, ticks: number, senders: (0 | 1)[], t0 = 0): { minted: ReturnType<typeof frames>; t: number; sent: number[] } {
  const minted: ReturnType<typeof frames> = [];
  const sent = [0, 0];
  let t = t0;
  for (let i = 0; i < ticks; i++) {
    t += 50;
    for (const seat of senders) { seatMessage(st, seat, { t: 'cmd', seq: sent[seat], cmd: HALT(1000 * seat + sent[seat]) }, t, () => CONFIG); sent[seat]++; }
    minted.push(...frames(clockTick(st, t)));
    for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, t, () => CONFIG);
  }
  return { minted, t, sent };
}
const carrying = (fs: ReturnType<typeof frames>, seat: 0 | 1) => fs.filter((f) => f.cmds.some((c) => c.seat === seat));

describe('GH-3004: the frames that carry a seat\'s commands are paced', () => {
  it('the budget is a burst of 100 such frames a seat, refilled by one on every 4th minted tick', () => {
    expect(FRAME_BUDGET).toEqual({ burst: 100, everyTicks: 4 });
  });

  it('the sustained budget is a burst of 600 such frames a seat, refilled by one on every 20th minted tick (one a second)', () => {
    expect(FRAME_SUSTAIN).toEqual({ burst: 600, everyTicks: 20 });
  });

  it('a seat ordering every tick: one frame a tick until its burst runs dry, then the 4th-tick grid while its sustained budget lasts, then one a second', () => {
    const st = running();
    const { minted } = play(st, 4200, [0]);
    const ticks = carrying(minted, 0).map((f) => f.tick);
    // ticks 0..132 one a tick: the burst of 100 plus the 33 grid refills it saw (the sustained 600 outlasts it)
    expect(ticks.slice(0, 133)).toEqual(Array.from({ length: 133 }, (_, i) => i));
    expect(ticks[133]).toBe(136);
    // then the grid only, until the sustained budget is gone
    expect(ticks.filter((t) => t > 132 && t < 400).every((t) => t % 4 === 0)).toBe(true);
    // past both: one frame a second, on the sustained refill's ticks: 30 in 30 s
    const late = ticks.filter((t) => t >= 3600);
    expect(late.length).toBe(30);
    expect(late.every((t) => t % 20 === 0)).toBe(true);
    // what is not stamped waits under the existing per-seat cap; past it, orders are refused as before
    expect(st.pending.length).toBeLessThanOrEqual(MAX_PENDING_CMDS_PER_SEAT);
  });

  it('on the 4th-tick grid, a paced seat\'s orders wait at most 3 ticks (150 ms) while 4 or fewer are waiting', () => {
    const st = running();
    const { t } = play(st, 400, [0]);   // the bucket is dry
    const before = st.tick;
    seatMessage(st, 0, { t: 'cmd', seq: 9999, cmd: HALT(77) }, t + 1, () => CONFIG);
    // drain what was queued before it, then see when it lands
    let at = -1;
    for (let i = 0; i < 40 && at < 0; i++) {
      for (const f of frames(clockTick(st, t + 50 * (i + 1)))) if (f.cmds.some((c) => c.cmd.kind === 'halt' && c.cmd.ids[0] === 77)) at = f.tick;
      for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, t + 50 * (i + 1), () => CONFIG);
    }
    expect(at % 4).toBe(0);
    expect(at - before).toBeLessThanOrEqual(15);   // behind at most 3 full frames of its own (12 pending), each 4 ticks apart, plus 3
  });

  it('the other seat is not paced by its opponent: one order a second from seat 1 is stamped in the very next frame throughout', () => {
    const st = running();
    let t = 0;
    const late: number[] = [];
    for (let i = 0; i < 1200; i++) {
      t += 50;
      seatMessage(st, 0, { t: 'cmd', seq: i, cmd: HALT(i) }, t, () => CONFIG);
      const mine = i % 20 === 7;
      if (mine) seatMessage(st, 1, { t: 'cmd', seq: i, cmd: HALT(50_000 + i) }, t, () => CONFIG);
      const fs = frames(clockTick(st, t));
      if (mine && !fs.some((f) => f.cmds.some((c) => c.seat === 1))) late.push(i);
      for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, t, () => CONFIG);
    }
    expect(late).toEqual([]);
  });

  it('two seats ordering on the same ticks share a frame: past their budgets, one command frame a second carries both', () => {
    const st = running();
    const { minted } = play(st, 4200, [0, 1]);
    const late = minted.filter((f) => f.tick >= 3600 && f.cmds.length > 0);
    expect(late.length).toBe(30);
    expect(late.every((f) => f.tick % 20 === 0)).toBe(true);
    expect(late.every((f) => f.cmds.some((c) => c.seat === 0) && f.cmds.some((c) => c.seat === 1))).toBe(true);
  });

  it('two seats ordering on different ticks: the room writes at most two command frames a second, whatever the stagger', () => {
    for (const offset of [1, 2, 5, 10, 19]) {
      const st = running();
      let t = 0;
      let late = 0;
      for (let i = 0; i < 4200; i++) {
        t += 50;
        seatMessage(st, 0, { t: 'cmd', seq: i, cmd: HALT(i) }, t, () => CONFIG);
        if (i % 20 === offset) seatMessage(st, 1, { t: 'cmd', seq: i, cmd: HALT(50_000 + i) }, t, () => CONFIG);
        for (const f of frames(clockTick(st, t))) if (f.tick >= 3600 && f.cmds.length > 0) late++;
        for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, t, () => CONFIG);
      }
      expect(late, `offset ${offset}`).toBe(60);   // 30 s: each seat's one a second, on its own ticks
    }
  });

  /** Both seats paced (their sustained budgets spent); `orders(i)` is how many each seat sends on loop tick `i`. Returns what
   *  was sent, stamped and still waiting, and the most of one seat's orders a frame carried. */
  const paced = (ticks: number, orders: (i: number) => number) => {
    const st = running();
    st.sustainTokens = [0, 0];
    let t = 0;
    const sent = [0, 0];
    let stamped = 0;
    let most = 0;
    for (let i = 0; i < ticks; i++) {
      t += 50;
      for (let k = 0; k < orders(i); k++) for (const seat of [0, 1] as const) { seatMessage(st, seat, { t: 'cmd', seq: sent[seat], cmd: HALT(100_000 * seat + sent[seat]) }, t, () => CONFIG); sent[seat]++; }
      for (const f of frames(clockTick(st, t))) { stamped += f.cmds.length; for (const seat of [0, 1]) most = Math.max(most, f.cmds.filter((c) => c.seat === seat).length); }
      for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, t, () => CONFIG);
    }
    return { sent, stamped, waiting: st.pending.length, most, sustain: st.sustainTokens };
  };

  it('paced seats lose no order: 10 orders a second from each for two minutes, every one stamped', () => {
    const r = paced(2400, (i) => (i % 20 < 10 ? 1 : 0));
    expect(r.sent).toEqual([1200, 1200]);
    expect(r.stamped + r.waiting).toBe(2400);
    expect(r.sustain).toEqual([0, 0]);
    expect(r.most).toBe(10);
  });

  it('paced seats lose no order: a six-command click once a second from each for five minutes, every one stamped', () => {
    const r = paced(6000, (i) => (i % 20 === 7 ? 6 : 0));
    expect(r.sent).toEqual([1800, 1800]);
    expect(r.stamped + r.waiting).toBe(3600);
    expect(r.most).toBe(6);
  });

  it('paced seats lose no order up to the pending cap: 12 orders a second from each for two minutes, every one stamped', () => {
    const r = paced(2400, (i) => (i % 20 < 12 ? 1 : 0));
    expect(r.stamped + r.waiting).toBe(2880);
    expect(r.most).toBe(12);
  });

  it('honest play is untouched: one order frame a second from each seat for ten minutes is stamped in the next frame every time', () => {
    const st = running();
    let t = 0;
    let late = 0;
    for (let i = 0; i < 12_000; i++) {
      t += 50;
      const due = i % 20 === 3;
      if (due) for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'cmd', seq: i, cmd: HALT(i) }, t, () => CONFIG);
      const fs = frames(clockTick(st, t));
      if (due && fs[0]?.cmds.length !== 2) late++;
      for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, t, () => CONFIG);
    }
    expect(late).toBe(0);
  });

  it('a woken room starts each seat with a full fast bucket (memory only, like the command budget\'s clock)', () => {
    const st = running();
    play(st, 400, [0]);
    expect(st.frameTokens[0]).toBeLessThan(1);
    revive(st, st.tick, 1_000_000);
    expect(st.frameTokens).toEqual([100, 100]);
  });

  it('the sustained budget is read back from the log: a seat that spent it gets it back only at the refill rate', () => {
    const st = running();
    const { minted } = play(st, 4200, [0]);
    expect(sustainOf(minted, st.tick)).toEqual([0, 600]);
    expect(sustainOf(minted, st.tick)).toEqual(st.sustainTokens);
    expect(sustainOf([], 0)).toEqual([600, 600]);
  });
});
