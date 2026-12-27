import { describe, it, expect } from 'vitest';
import { FORFEIT_MS, OVER_CLOSE_MS, PAUSE_MS, type ClientMsg, type MatchConfig, type OverResult, type Seat } from '@lions/net';
import { createRoom, logParts, seatJoin, seatMessage, seatGone, clockTick, fillTo, closeIfDue, expire, forfeitDueAt, forfeitIfDue, persistKey, revive, endedMsg, recordOf, stalledFor, breakAtMs, replayPct, STALL_RULE, ACK_EVERY, STALL_BEHIND_TICKS, STALL_SILENT_MS, STALL_LIMIT_MS, BREAK_SILENT_MS, REPLAY_TOLD_STEP, STALL_WINDOW_MS, STALL_BUCKET_MS, STALL_CHARGE_CAP_MS, REPLAY_ALLOWANCE_MS, STALL_WRITE_STEP_MS, MAX_LOG_CMD_CHARS, logCmdCharsOf, LOBBY_MAX_MS, WALL_SLACK_MS, DEPLOYED_CLOCK, matchWallMs, roomDeadlineMs, ROOM_TTL_MS, type RoomState, type Effect, type StallRule } from './room-core';

const CONFIG: MatchConfig = {
  matchId: 'm1', code: 'ABCDEF', seed: 7, map: 'beit_sahwan_outskirts', mode: 'sandbox',
  seats: [
    { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p0', callsign: 'Host', kind: 'human' },
    { seat: 1, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p1', callsign: 'Guest', kind: 'human' },
  ],
  pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0,
};
const mint = (): MatchConfig => CONFIG;
const sends = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'send' }> => e.kind === 'send');
const frames = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'frame' }> => e.kind === 'frame').map((e) => e.frame);

function running(): RoomState {
  const st = createRoom('ABCDEF', 'm1', 0);
  seatJoin(st, 0, 'p0', 'Host', 0);
  seatJoin(st, 1, 'p1', 'Guest', 0);
  seatMessage(st, 0, { t: 'ready' }, 0, mint);
  seatMessage(st, 1, { t: 'ready' }, 0, mint);
  return st;
}

describe('room-core', () => {
  it('starts when both seats are ready, and sends start with the config to both', () => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    seatMessage(st, 0, { t: 'ready' }, 0, mint);
    expect(st.status).toBe('lobby');
    const fx = seatMessage(st, 1, { t: 'ready' }, 0, mint);
    expect(st.status).toBe('running');
    expect(sends(fx).filter((s) => s.msg.t === 'start')).toHaveLength(1);
    expect(sends(fx).find((s) => s.msg.t === 'start')?.to).toBe('all');
  });

  it('emits one frame per clock tick with the pending commands stamped and ordered by seat then seq', () => {
    const st = running();
    seatMessage(st, 1, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [2] } }, 10, mint);
    seatMessage(st, 0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1] } }, 11, mint);
    const [f0] = frames(clockTick(st, 50));
    expect(f0.tick).toBe(0);
    expect(f0.cmds.map((c) => [c.seat, c.seq])).toEqual([[0, 0], [1, 0]]);
    const [f1] = frames(clockTick(st, 100));
    expect(f1).toEqual({ tick: 1, cmds: [] });
    expect(st.tick).toBe(2);
  });

  it('re-stamps a seat\'s seq from its own counter, so a client cannot forge order', () => {
    const st = running();
    seatMessage(st, 0, { t: 'cmd', seq: 99, cmd: { kind: 'halt', ids: [1] } }, 10, mint);
    seatMessage(st, 0, { t: 'cmd', seq: 5, cmd: { kind: 'halt', ids: [1] } }, 11, mint);
    const [f] = frames(clockTick(st, 50));
    expect(f.cmds.map((c) => c.seq)).toEqual([0, 1]);
  });

  it('#559 F2: a frame carries at most 4 of a seat\'s commands; up to 12 wait for the next frames, and the rest are dropped', () => {
    const st = running();
    for (let i = 0; i < 40; i++) seatMessage(st, 0, { t: 'cmd', seq: i, cmd: { kind: 'halt', ids: [i] } }, 10, mint);
    seatMessage(st, 1, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [99] } }, 10, mint);
    const per = [1, 2, 3, 4].map((k) => frames(clockTick(st, 50 * k))[0].cmds);
    expect(per.map((c) => c.filter((x) => x.seat === 0).length)).toEqual([4, 4, 4, 0]);
    expect(per[0].filter((x) => x.seat === 1)).toHaveLength(1);   // the other seat is not held up
    expect(per.flat().filter((x) => x.seat === 0).map((x) => (x.cmd as { ids: number[] }).ids[0])).toEqual([...Array(12).keys()]);
  });

  it('#559 F2: the heaviest honest burst -- a three-command right-click plus a shift-queued one -- runs whole, over two frames', () => {
    const st = running();
    const click = (append: boolean) => [
      { kind: 'demolish', ids: [1], structure: 0 }, { kind: 'garrison', ids: [2], structure: 0 },
      { kind: 'attackMove', ids: [3, 4, 5], x: 0, y: 0, append },
    ] as const;
    let seq = 0;
    for (const cmd of [...click(false), ...click(true)]) seatMessage(st, 0, { t: 'cmd', seq: seq++, cmd: { ...cmd, ids: [...cmd.ids] } }, 10, mint);
    const f0 = frames(clockTick(st, 50))[0].cmds;
    const f1 = frames(clockTick(st, 100))[0].cmds;
    expect([f0.length, f1.length]).toEqual([4, 2]);
  });

  it('#559 F2: a seat\'s budget is 20 commands at once and 20 a second after that', () => {
    const st = running();
    let accepted = 0;
    const send = (n: number, at: number) => {
      for (let i = 0; i < n; i++) {
        seatMessage(st, 0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1] } }, at, mint);
      }
      // drain everything queued so the pending cap is not what refuses
      for (let k = 0; k < 10; k++) accepted += frames(clockTick(st, at))[0]?.cmds.length ?? 0;
    };
    for (let i = 0; i < 3; i++) send(10, 10);   // 30 at one instant: 20 pass, minus what the pending cap held back
    expect(accepted).toBe(20);
    send(30, 1010);   // a second later: 20 more tokens
    expect(accepted).toBe(32);   // 12 of them: the pending cap holds 12 between drains
  });

  it('#559 H-1: past MAX_LOG_CMD_CHARS of stamped commands the match is void, and nothing more is minted', () => {
    const st = running();
    st.cmdChars = MAX_LOG_CMD_CHARS - 10;
    seatMessage(st, 0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1, 2, 3, 4, 5, 6] } }, 10, mint);
    const fx = clockTick(st, 50);
    expect(frames(fx)).toEqual([]);
    expect(sends(fx).map((s) => s.msg)).toContainEqual({ t: 'ended', reason: 'void' });
    expect(st).toMatchObject({ status: 'ended', endedReason: 'void' });
    expect(frames(clockTick(st, 100))).toEqual([]);
  });

  describe('GH-913 L8: the command-log cap scales with the map\'s match cap', () => {
    const RUJM: MatchConfig = { ...CONFIG, map: 'rujm_sawda', mode: 'versus' };
    const runningOn = (config: MatchConfig): RoomState => {
      const st = createRoom('ABCDEF', 'm1', 0, config.map);
      seatJoin(st, 0, 'p0', 'Host', 0);
      seatJoin(st, 1, 'p1', 'Guest', 0);
      seatMessage(st, 0, { t: 'ready' }, 0, () => config);
      seatMessage(st, 1, { t: 'ready' }, 0, () => config);
      return st;
    };
    const halt: ClientMsg = { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1, 2, 3, 4, 5, 6] } };

    it('is 2,000,000 on a 25-minute map and 2,800,000 on Rujm Sawda', () => {
      expect(logCmdCharsOf(running())).toBe(2_000_000);
      expect(logCmdCharsOf(runningOn(RUJM))).toBe(2_800_000);
      expect(logCmdCharsOf(createRoom('ABCDEF', 'm1', 0, 'rujm_sawda'))).toBe(2_800_000); // before the config: the room's own map
    });

    it('a Rujm Sawda room past the 25-minute figure is not void; a 25-minute room there is', () => {
      const long = runningOn(RUJM);
      long.cmdChars = MAX_LOG_CMD_CHARS + 5_000;
      seatMessage(long, 0, halt, 10, () => RUJM);
      expect(frames(clockTick(long, 50)).length).toBe(1);
      expect(long.status).toBe('running');

      const short = runningOn({ ...RUJM, map: 'wadi_tarfan' });
      short.cmdChars = MAX_LOG_CMD_CHARS + 5_000;
      seatMessage(short, 0, halt, 10, () => RUJM);
      expect(frames(clockTick(short, 50))).toEqual([]);
      expect(short).toMatchObject({ status: 'ended', endedReason: 'void' });
    });

    it('a Rujm Sawda room is void at its own, larger figure', () => {
      const st = runningOn(RUJM);
      st.cmdChars = 2_800_000 - 10;
      seatMessage(st, 0, halt, 10, () => RUJM);
      const fx = clockTick(st, 50);
      expect(frames(fx)).toEqual([]);
      expect(sends(fx).map((s) => s.msg)).toContainEqual({ t: 'ended', reason: 'void' });
      expect(st).toMatchObject({ status: 'ended', endedReason: 'void' });
    });
  });

  it('stalls when a seat falls 40 ticks behind its acks, and resumes on the ack', () => {
    const st = running();
    for (let t = 0; t < STALL_BEHIND_TICKS; t++) {
      clockTick(st, 50 * (t + 1));
      seatMessage(st, 0, { t: 'ack', tick: t }, 50 * (t + 1), mint);
    }
    const fx = clockTick(st, 50 * (STALL_BEHIND_TICKS + 1));
    expect(st.status).toBe('stalled');
    expect(frames(fx)).toHaveLength(0);
    expect(sends(fx).find((s) => s.msg.t === 'stall')?.msg, 'it has acked nothing yet').toEqual({ t: 'stall', reason: 'behind', seat: 1, loading: true });
    const back = seatMessage(st, 1, { t: 'ack', tick: STALL_BEHIND_TICKS - 1 }, 50 * (STALL_BEHIND_TICKS + 2), mint);
    expect(st.status).toBe('running');
    expect(sends(back).some((s) => s.msg.t === 'resume')).toBe(true);
  });

  it('an ack past every minted tick still lets the behind stall fire for that seat (GH-2595)', () => {
    const st = running();
    clockTick(st, 50);
    seatMessage(st, 1, { t: 'ack', tick: 2147483647 }, 50, mint);
    for (let t = 1; t <= STALL_BEHIND_TICKS; t++) {
      clockTick(st, 50 * (t + 1));
      seatMessage(st, 0, { t: 'ack', tick: t }, 50 * (t + 1), mint);
      // Still talking: 41 ticks of 50 ms would otherwise cross STALL_SILENT_MS and stall it `gone`, which hides the evasion.
      seatMessage(st, 1, { t: 'ack', tick: 0 }, 50 * (t + 1), mint);
    }
    const fx = clockTick(st, 50 * (STALL_BEHIND_TICKS + 2));
    expect(sends(fx).find((s) => s.msg.t === 'stall')?.msg).toEqual({ t: 'stall', reason: 'behind', seat: 1 });
    expect(st.seats[1]?.lastAck).toBe(0);
  });

  it('a seat acking on the client cadence (ACK_EVERY, bufferTicks behind) never stalls behind', () => {
    const st = running();
    let ran = -1;   // the newest tick each seat has run
    for (let t = 0; t < 400; t++) {
      const fx = clockTick(st, 50 * (t + 1));
      expect(sends(fx).filter((s) => s.msg.t === 'stall')).toEqual([]);
      // Each seat runs what the clock lets it: up to newest - bufferTicks.
      while (ran < st.tick - 1 - CONFIG.bufferTicks) {
        ran++;
        if (ran % ACK_EVERY === ACK_EVERY - 1) for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'ack', tick: ran }, 50 * (t + 1), mint);
      }
    }
    expect(st.status).toBe('running');
  });

  it('stalls when a seat is silent for 2 s and when its socket is gone', () => {
    const st = running();
    clockTick(st, 50);
    seatMessage(st, 0, { t: 'ack', tick: 0 }, 50, mint);
    seatMessage(st, 1, { t: 'ack', tick: 0 }, 50, mint);
    const fx = clockTick(st, 50 + STALL_SILENT_MS + 1);
    expect(st.status).toBe('stalled');
    expect(sends(fx).find((s) => s.msg.t === 'stall')?.msg).toMatchObject({ reason: 'gone' });
    const st2 = running();
    seatGone(st2, 1, 100);
    const fx2 = clockTick(st2, 150);
    expect(st2.status).toBe('stalled');
    expect(frames(fx2)).toHaveLength(0);
  });

  it('compares hashes per tick and voids the match on a mismatch', () => {
    const st = running();
    st.tick = 1000;   // the ticks hashed below have been minted
    let fx = seatMessage(st, 0, { t: 'hash', tick: 20, h: 1 }, 0, mint);
    expect(sends(fx)).toHaveLength(0);
    fx = seatMessage(st, 1, { t: 'hash', tick: 20, h: 1 }, 0, mint);
    expect(sends(fx).map((s) => s.msg)).toEqual([{ t: 'hashOk', tick: 20 }]);
    seatMessage(st, 0, { t: 'hash', tick: 40, h: 1 }, 0, mint);
    fx = seatMessage(st, 1, { t: 'hash', tick: 40, h: 2 }, 0, mint);
    expect(st.status).toBe('ended');
    expect(st.endedReason).toBe('void');
    expect(sends(fx).find((s) => s.msg.t === 'desync')?.msg).toEqual({ t: 'desync', tick: 40, hashes: [1, 2] });
  });

  it('a second hello for a seat replaces it and answers with the log; a full room refuses a third player', () => {
    const st = running();
    const collected = [...frames(clockTick(st, 50)), ...frames(clockTick(st, 100))];
    const fx = seatJoin(st, 1, 'p1', 'Guest', 200, () => collected);
    expect(fx).toContainEqual({ kind: 'close', seat: 1 });
    const log = sends(fx).find((s) => s.msg.t === 'log')?.msg;
    expect(log && log.t === 'log' ? log.frames.map((f) => f.tick) : null).toEqual([0, 1]);
    const st2 = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st2, 0, 'p0', 'Host', 0);
    seatJoin(st2, 1, 'p1', 'Guest', 0);
    expect(st2.seats.every((s) => s !== null)).toBe(true);
  });

  it('a started match never lives to the six hours: its own hard end comes first, void (GH-2958 part 2)', () => {
    const st = running();
    const fx = clockTick(st, 6 * 3600 * 1000 + 1);
    expect(st.status).toBe('ended');
    expect(sends(fx).find((s) => s.msg.t === 'ended')?.msg).toEqual({ t: 'ended', reason: 'void' });
  });

  it('expires a lobby too, once, with no clock running (expire, run from every DO handler)', () => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    // Its end is 30 minutes after it was made (GH-2958 part 2), no longer the six-hour TTL.
    expect(expire(st, 30 * 60_000)).toEqual([]);
    expect(st.status).toBe('lobby');
    expect(sends(expire(st, 30 * 60_000 + 1)).map((s) => s.msg)).toEqual([{ t: 'ended', reason: 'expired' }]);
    expect(st.status).toBe('ended');
    expect(expire(st, 7 * 3600 * 1000)).toEqual([]);
  });

  it('the persisted tick survives a simulated eviction: a new clock continues from it', () => {
    const st = running();
    clockTick(st, 50);
    clockTick(st, 100);
    const revived: RoomState = JSON.parse(JSON.stringify(st));
    const [f] = frames(clockTick(revived, 150));
    expect(f.tick).toBe(2);
  });

  it('does not carry lobby silence into the match: a late second ready still gets a frame, not a stall', () => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    seatMessage(st, 0, { t: 'ready' }, 0, mint);
    seatMessage(st, 1, { t: 'ready' }, 10_000, mint);
    const fx = clockTick(st, 10_050);
    expect(st.status).toBe('running');
    expect(sends(fx).some((s) => s.msg.t === 'stall')).toBe(false);
    expect(frames(fx)).toHaveLength(1);
  });

  it('a stall longer than 2 s does not deadlock: the healthy seat is not judged silent, and a reconnect resumes', () => {
    const st = running();
    clockTick(st, 50);
    seatGone(st, 1, 100);
    clockTick(st, 150);
    expect(st.stall).toEqual({ reason: 'gone', seat: 1 });
    const mid = clockTick(st, 5_000);   // seat 0 has sent nothing for 5 s: it is waiting, not gone
    expect(st.status).toBe('stalled');
    expect(st.stall).toEqual({ reason: 'gone', seat: 1 });
    expect(sends(mid)).toHaveLength(0);
    const fx = seatJoin(st, 1, 'p1', 'Guest', 5_100, () => []);
    expect(sends(fx).some((s) => s.msg.t === 'resume')).toBe(true);
    expect(st.status).toBe('running');
    seatMessage(st, 1, { t: 'ack', tick: 0 }, 5_110, mint);
    expect(st.status).toBe('running');
    expect(frames(clockTick(st, 5_150))).toHaveLength(1);   // seat 0's silence was reset on resume
  });

  it('re-announces a stall whose cause changes, and says nothing while it does not', () => {
    const st = running();
    clockTick(st, 50);
    seatGone(st, 1, 100);
    expect(st.stall).toEqual({ reason: 'gone', seat: 1 });
    expect(sends(clockTick(st, 150))).toHaveLength(0);
    const fx = seatGone(st, 0, 200);
    expect(sends(fx).map((s) => s.msg)).toEqual([{ t: 'stall', reason: 'gone', seat: 0 }]);
    expect(st.stall).toEqual({ reason: 'gone', seat: 0 });
  });

  it('keeps the hash table bounded: no replays, no forged ticks, at most 16 open entries', () => {
    const st = running();
    st.tick = 1000;
    for (const tick of [20, 40]) for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'hash', tick, h: 1 }, 0, mint);
    for (const tick of [20, 40]) for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'hash', tick, h: 1 }, 0, mint);   // replays
    // a replay of a compared tick with a different value must not re-open the comparison and void the match
    seatMessage(st, 0, { t: 'hash', tick: 20, h: 1 }, 0, mint);
    const replayed = seatMessage(st, 1, { t: 'hash', tick: 20, h: 2 }, 0, mint);
    expect(replayed).toEqual([]);
    expect(st.status).toBe('running');
    seatMessage(st, 0, { t: 'hash', tick: 2_000_000_000, h: 1 }, 0, mint);
    seatMessage(st, 0, { t: 'hash', tick: -7, h: 1 }, 0, mint);
    for (let i = 0; i < 20; i++) seatMessage(st, 0, { t: 'hash', tick: 100 + i, h: 1 }, 0, mint);
    const open = Object.keys(st.hashes).map(Number);
    expect(open.length).toBeLessThanOrEqual(16);
    expect(open.every((t) => t > st.lastHashTick && t >= 0)).toBe(true);
    expect(st.lastHashTick).toBe(40);
  });

  it('a flood of forged far-future hash ticks cannot crowd out an honest comparison', () => {
    const st = running();
    st.tick = 1000;
    for (let i = 0; i < 16; i++) seatMessage(st, 0, { t: 'hash', tick: 1_000_000 + i * 20, h: 1 }, 0, mint);
    seatMessage(st, 0, { t: 'hash', tick: 20, h: 1 }, 0, mint);
    const fx = seatMessage(st, 1, { t: 'hash', tick: 20, h: 2 }, 0, mint);
    expect(sends(fx).map((s) => s.msg)).toEqual([{ t: 'desync', tick: 20, hashes: [1, 2] }]);
    expect(st.status).toBe('ended');
  });

  it('#559 M-2/L-2: a hash for a tick the room has not minted yet is ignored, so no seat can void a match with one', () => {
    const st = running();
    for (let t = 0; t < 20; t++) clockTick(st, 50 * (t + 1));
    expect(st.tick).toBe(20);
    for (const tick of [20, 999_999]) {
      seatMessage(st, 0, { t: 'hash', tick, h: 1 }, 1000, mint);
      expect(sends(seatMessage(st, 1, { t: 'hash', tick, h: 2 }, 1000, mint))).toEqual([]);
    }
    expect(st.hashes).toEqual({});
    expect(st.status).toBe('running');
    // The last minted tick is still compared.
    seatMessage(st, 0, { t: 'hash', tick: 19, h: 1 }, 1000, mint);
    expect(sends(seatMessage(st, 1, { t: 'hash', tick: 19, h: 1 }, 1000, mint)).map((x) => x.msg)).toEqual([{ t: 'hashOk', tick: 19 }]);
  });

  it('ignores a hash in the lobby', () => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatMessage(st, 0, { t: 'hash', tick: 20, h: 1 }, 0, mint);
    expect(st.hashes).toEqual({});
  });

  it('persistKey moves with the lifecycle and never with per-tick traffic or a stall', () => {
    const st = running();
    const key = persistKey(st);
    clockTick(st, 50);
    seatMessage(st, 0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1] } }, 60, mint);
    seatMessage(st, 0, { t: 'ack', tick: 0 }, 60, mint);
    seatMessage(st, 0, { t: 'hash', tick: 0, h: 1 }, 60, mint);
    expect(persistKey(st)).toBe(key);
    // A behind or silent stall flaps with a slow seat's acks: not lifecycle (R37).
    st.status = 'stalled';
    st.stall = { reason: 'behind', seat: 1 };
    expect(persistKey(st)).toBe(key);
    st.stall = { reason: 'gone', seat: 0 };
    expect(persistKey(st)).toBe(key);
    const lifecycle: [string, (s: RoomState) => void][] = [
      ['status', (s) => { s.status = 'ended'; }],
      ['lobby', (s) => { s.status = 'lobby'; }],
      ['ended reason', (s) => { s.endedReason = 'left'; }],
      ['config', (s) => { s.config = null; }],
      ['connected', (s) => { if (s.seats[1]) s.seats[1].connected = false; }],
      ['ready', (s) => { if (s.seats[0]) s.seats[0].ready = false; }],
      ['callsign', (s) => { if (s.seats[0]) s.seats[0].callsign = 'Other'; }],
      ['player', (s) => { if (s.seats[1]) s.seats[1].player = 'p9'; }],
      ['seat', (s) => { s.seats[1] = null; }],
    ];
    const lifecycleKey = persistKey(st);
    for (const [name, change] of lifecycle) {
      const copy = structuredClone(st);
      change(copy);
      expect(persistKey(copy), name).not.toBe(lifecycleKey);
    }
  });

  it('revive continues at the persisted frames, re-earns acks and silence, and never stamps a command twice', () => {
    const st = running();
    seatMessage(st, 0, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [1] } }, 0, mint);
    // Stored while tick 5 was next: the command went into frame 5, which a closed batch holds.
    st.tick = 5;
    revive(st, 20, 9000);
    expect(st.tick).toBe(20);
    expect(st.pending).toEqual([]);
    expect(st.seats.map((s) => [s?.lastAck, s?.lastSeenMs])).toEqual([[19, 9000], [19, 9000]]);
    expect(clockTick(st, 9050).map((e) => e.kind)).toEqual(['frame', 'send']);   // no stall
    // Frames persisted exactly up to the state's tick: its pending commands were never stamped.
    const fresh = running();
    seatMessage(fresh, 1, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [2] } }, 0, mint);
    fresh.tick = 7;
    revive(fresh, 7, 0);
    expect(fresh.tick).toBe(7);
    expect(fresh.pending).toHaveLength(1);
  });

  it('revive drops a stored lastAck past the minted ticks: the seat is taken as caught up, exactly (GH-2595)', () => {
    const st = running();
    st.tick = 5;
    st.seats[1]!.lastAck = 2147483647; // persisted before the ack clamp
    revive(st, 20, 9000);
    expect(st.seats.map((s) => s?.lastAck)).toEqual([19, 19]);
  });
});

describe('the lobby carries the room\'s map (N1b task 1)', () => {
  it('lobbyMsg reports the map createRoom was given, and a room made without one reports ""', () => {
    const st = createRoom('ABCDEF', 'm1', 0, 'tel_marum');
    const lobby = sends(seatJoin(st, 0, 'p0', 'Host', 0)).map((e) => e.msg);
    expect(lobby).toEqual([expect.objectContaining({ t: 'lobby', map: 'tel_marum' })]);
    expect(createRoom('ABCDEF', 'm1', 0).map).toBe('');
  });
  it('ignores pause, resume and surrender in the lobby (chat has rules since task 2)', () => {
    const st = createRoom('ABCDEF', 'm1', 0, 'tel_marum');
    seatJoin(st, 0, 'p0', 'Host', 0);
    for (const m of [{ t: 'pause' }, { t: 'resume' }, { t: 'surrender' }] as const) {
      expect(seatMessage(st, 0, m, 1, mint)).toEqual([]);
    }
    expect(st.status).toBe('lobby');
    expect(st.pausesLeft).toEqual([3, 3]);
  });
});

describe('pause (N1b task 2)', () => {
  it('stops frames, tells both seats who and for how long, and spends one pause', () => {
    const st = running();
    const fx = seatMessage(st, 1, { t: 'pause' }, 1000, mint);
    expect(sends(fx).map((s) => s.msg)).toEqual([{ t: 'paused', seat: 1, remainingMs: 90000, pausesLeft: [3, 2] }]);
    expect(sends(fx).map((s) => s.to)).toEqual(['all']);
    expect(frames(clockTick(st, 1050))).toHaveLength(0);
  });
  it('only the pauser resumes early; the other seat\'s resume is ignored', () => {
    const st = running();
    seatMessage(st, 1, { t: 'pause' }, 1000, mint);
    expect(sends(seatMessage(st, 0, { t: 'resume' }, 2000, mint))).toEqual([]);
    expect(sends(seatMessage(st, 1, { t: 'resume' }, 2000, mint)).map((s) => s.msg)).toEqual([{ t: 'resume' }]);
    expect(frames(clockTick(st, 2050))).toHaveLength(1);
  });
  it('ends by itself at 90 s', () => {
    const st = running();
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    expect(frames(clockTick(st, 1000 + 89_999))).toHaveLength(0);
    const fx = clockTick(st, 1000 + 90_000);
    expect(sends(fx).some((s) => s.msg.t === 'resume')).toBe(true);
    expect(frames(fx)).toHaveLength(1);
  });
  it('refuses a fourth pause, and a pause while paused', () => {
    const st = running();
    for (let i = 0; i < 3; i++) {
      seatMessage(st, 0, { t: 'pause' }, 1000 * i, mint);
      seatMessage(st, 0, { t: 'resume' }, 1000 * i + 500, mint);
    }
    expect(sends(seatMessage(st, 0, { t: 'pause' }, 9000, mint))).toEqual([]);
    seatMessage(st, 1, { t: 'pause' }, 9100, mint);
    expect(sends(seatMessage(st, 1, { t: 'pause' }, 9200, mint))).toEqual([]);
  });
  it('a pause is not silence: resuming does not stall the room as gone', () => {
    const st = running();
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    const fx = seatMessage(st, 0, { t: 'resume' }, 60_000, mint);
    expect(sends(fx).some((s) => s.msg.t === 'stall')).toBe(false);
    expect(frames(clockTick(st, 60_050))).toHaveLength(1);
  });
  it('a pause outranks every stall rule: a seat going or acking during it changes nothing', () => {
    const st = running();
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    expect(sends(seatGone(st, 1, 1100))).toEqual([]);
    expect(sends(seatMessage(st, 0, { t: 'ack', tick: 0 }, 1200, mint))).toEqual([]);
    expect(st.status).toBe('stalled');
    expect(frames(clockTick(st, 1250))).toHaveLength(0);
    // The gone seat is still gone when the pause ends: resume, then the stall it really has.
    const fx = sends(seatMessage(st, 0, { t: 'resume' }, 2000, mint)).map((s) => s.msg);
    expect(fx).toEqual([{ t: 'resume' }, { t: 'stall', reason: 'gone', seat: 1 }]);
  });
  it('a resume after the match ended does not bring it back to life', () => {
    const st = running();
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    seatMessage(st, 1, { t: 'surrender' }, 1100, mint);
    expect(sends(seatMessage(st, 0, { t: 'resume' }, 1200, mint))).toEqual([]);
    expect(st.status).toBe('ended');
    expect(clockTick(st, 1250)).toEqual([]);
  });
  it('a seat rejoining during a pause is told about it, with the time left', () => {
    const st = running();
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    seatGone(st, 1, 5000);
    const fx = sends(seatJoin(st, 1, 'p1', 'Guest', 31_000, () => [])).map((s) => [s.to, s.msg.t]);
    expect(fx).toEqual([[1, 'log'], [1, 'paused']]);
    const paused = sends(seatJoin(st, 1, 'p1', 'Guest', 31_000)).find((s) => s.msg.t === 'paused');
    expect(paused?.msg).toEqual({ t: 'paused', seat: 0, remainingMs: 60_000, pausesLeft: [2, 3] });
    // Past the deadline the figure never goes negative.
    const late = sends(seatJoin(st, 1, 'p1', 'Guest', 500_000)).find((s) => s.msg.t === 'paused');
    expect(late?.msg).toMatchObject({ remainingMs: 0 });
  });
  it('a room with no pause sends a rejoiner only the log', () => {
    const st = running();
    expect(sends(seatJoin(st, 1, 'p1', 'Guest', 10)).map((s) => s.msg.t)).toEqual(['log']);
  });
});

describe('orders wait while the match is paused, for both seats (L-2, R-B27)', () => {
  const halt = (id: number) => ({ kind: 'halt' as const, ids: [id] });

  it('a cmd from either seat during a pause is refused: never pending, never in any frame, including the first after resume', () => {
    const st = running();
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    // The pauser and the other seat alike.
    const refused = (seat: 0 | 1) => [{ kind: 'send', to: seat, msg: { t: 'cmdRefused' } }];
    expect(seatMessage(st, 0, { t: 'cmd', seq: 0, cmd: halt(1) }, 1100, mint)).toEqual(refused(0));
    expect(seatMessage(st, 1, { t: 'cmd', seq: 0, cmd: halt(2) }, 1200, mint)).toEqual(refused(1));
    expect(st.pending).toEqual([]);
    expect(frames(clockTick(st, 1250))).toHaveLength(0);
    seatMessage(st, 0, { t: 'resume' }, 2000, mint);
    const fx = clockTick(st, 2050);
    expect(frames(fx)).toEqual([{ tick: 0, cmds: [] }]);
    expect(frames(clockTick(st, 2100))).toEqual([{ tick: 1, cmds: [] }]);
  });

  it('a cmd already in flight when the pause starts reaches the room after it began, and is refused', () => {
    const st = running();
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    // Sent by seat 1 before it heard `paused`; arrives 1 ms after the pause.
    // The sender is told, and only the sender: that is the one signal its client has.
    expect(seatMessage(st, 1, { t: 'cmd', seq: 0, cmd: halt(7) }, 1001, mint)).toEqual([{ kind: 'send', to: 1, msg: { t: 'cmdRefused' } }]);
    seatMessage(st, 0, { t: 'resume' }, 1500, mint);
    expect(frames(clockTick(st, 1550))[0].cmds).toEqual([]);
  });

  it('a cmd accepted before the pause still runs; only what arrives during it is refused', () => {
    const st = running();
    seatMessage(st, 1, { t: 'cmd', seq: 0, cmd: halt(2) }, 990, mint);
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    seatMessage(st, 1, { t: 'cmd', seq: 1, cmd: halt(3) }, 1010, mint);
    seatMessage(st, 0, { t: 'resume' }, 1500, mint);
    const [f] = frames(clockTick(st, 1550));
    expect(f.cmds.map((c) => c.cmd)).toEqual([halt(2)]);
  });

  it('a cmd after the resume is accepted, and a refusal takes no seq (the seat\'s stamped seqs stay contiguous)', () => {
    const st = running();
    seatMessage(st, 1, { t: 'cmd', seq: 0, cmd: halt(2) }, 10, mint);
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    seatMessage(st, 1, { t: 'cmd', seq: 1, cmd: halt(3) }, 1100, mint);
    seatMessage(st, 0, { t: 'resume' }, 2000, mint);
    clockTick(st, 2050);   // the pre-pause cmd's frame
    seatMessage(st, 1, { t: 'cmd', seq: 2, cmd: halt(4) }, 2060, mint);
    seatMessage(st, 0, { t: 'cmd', seq: 0, cmd: halt(1) }, 2061, mint);
    const [f] = frames(clockTick(st, 2100));
    // A refused cmd takes no number: seat 1's second accepted cmd is its second stamped (seq 1), seat 0's first is 0.
    expect(f.cmds.map((c) => [c.seat, c.seq, c.cmd])).toEqual([[0, 0, halt(1)], [1, 1, halt(4)]]);
  });

  it('the 90 s timeout ends the refusal too: a cmd just before the deadline is refused, one after is accepted', () => {
    const st = running();
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    seatMessage(st, 1, { t: 'cmd', seq: 0, cmd: halt(2) }, 1000 + 89_999, mint);
    const fx = clockTick(st, 1000 + 90_000);
    expect(frames(fx)[0].cmds).toEqual([]);
    seatMessage(st, 1, { t: 'cmd', seq: 1, cmd: halt(3) }, 1000 + 90_010, mint);
    expect(frames(clockTick(st, 1000 + 90_050))[0].cmds.map((c) => c.cmd)).toEqual([halt(3)]);
  });

  it('only a pause refuses: a stall of another kind still takes a seat\'s cmd, as before', () => {
    const st = running();
    seatGone(st, 1, 100);
    expect(st.status).toBe('stalled');
    expect(st.pause).toBeNull();
    seatMessage(st, 0, { t: 'cmd', seq: 0, cmd: halt(1) }, 200, mint);
    expect(st.pending).toHaveLength(1);
  });
});

describe('surrender (N1b task 2)', () => {
  it('ends the match with the surrendering seat named', () => {
    const st = running();
    const fx = seatMessage(st, 1, { t: 'surrender' }, 1000, mint);
    expect(st.status).toBe('ended');
    expect(st.endedReason).toBe('surrender');
    expect(st.surrendered).toBe(1);
    expect(sends(fx).map((s) => s.msg)).toEqual([{ t: 'ended', reason: 'surrender', seat: 1 }]);
    expect(clockTick(st, 1050)).toEqual([]);
  });
  it('works through a stall and a pause, and a second surrender is ignored', () => {
    const st = running();
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    expect(sends(seatMessage(st, 1, { t: 'surrender' }, 1100, mint))).toHaveLength(1);
    expect(sends(seatMessage(st, 0, { t: 'surrender' }, 1200, mint))).toEqual([]);
    expect(st.surrendered).toBe(1);
  });
  it('endedMsg names the seat for a surrender and for a leave mid-match; a lobby leave names nobody', () => {
    const st = running();
    seatMessage(st, 0, { t: 'surrender' }, 1000, mint);
    expect(endedMsg(st)).toEqual({ t: 'ended', reason: 'surrender', seat: 0 });
    const left = running();
    seatMessage(left, 0, { t: 'bye' }, 1000, mint);
    expect(endedMsg(left)).toEqual({ t: 'ended', reason: 'left', seat: 0 });
    const lobby = createRoom('ABCDEF', 'm1', 0);
    seatJoin(lobby, 0, 'p0', 'Host', 0);
    expect(sends(seatMessage(lobby, 0, { t: 'bye' }, 10, mint)).map((x) => x.msg)).toEqual([{ t: 'ended', reason: 'left' }]);
    expect(endedMsg(lobby)).toEqual({ t: 'ended', reason: 'left' });
    expect(endedMsg(running())).toEqual({ t: 'ended', reason: 'expired' });
  });
});

describe('quick chat (GH-1417 S1b)', () => {
  it('relays the id, with the seat, to both seats', () => {
    const st = running();
    expect(sends(seatMessage(st, 0, { t: 'quick', id: 'gg' }, 1000, mint)).map((s) => [s.to, s.msg])).toEqual([['all', { t: 'quick', seat: 0, id: 'gg' }]]);
  });
  it('shares the chat rate limit in both directions: a phrase within 500 ms of a line, or a line within 500 ms of a phrase, is dropped', () => {
    const st = running();
    seatMessage(st, 0, { t: 'chat', text: 'a' }, 1000, mint);
    expect(sends(seatMessage(st, 0, { t: 'quick', id: 'gg' }, 1400, mint))).toEqual([]);
    expect(sends(seatMessage(st, 0, { t: 'quick', id: 'gg' }, 1600, mint))).toHaveLength(1);
    expect(sends(seatMessage(st, 0, { t: 'chat', text: 'b' }, 1900, mint))).toEqual([]);
    expect(sends(seatMessage(st, 0, { t: 'chat', text: 'c' }, 2200, mint))).toHaveLength(1);
  });
  it('limits each seat on its own, and the first phrase is never limited', () => {
    const st = running();
    expect(sends(seatMessage(st, 0, { t: 'quick', id: 'gl' }, 0, mint))).toHaveLength(1);
    expect(sends(seatMessage(st, 1, { t: 'quick', id: 'gl' }, 100, mint))).toHaveLength(1);
  });
  it('says nothing once the match has ended', () => {
    const st = running();
    seatMessage(st, 0, { t: 'surrender' }, 500, mint);
    expect(sends(seatMessage(st, 1, { t: 'quick', id: 'gg' }, 5000, mint))).toEqual([]);
  });
});

describe('chat (N1b task 2)', () => {
  it('relays trimmed, control-free text to both seats', () => {
    const st = running();
    const fx = seatMessage(st, 0, { t: 'chat', text: '  hi\u0007 there \n ' }, 1000, mint);
    expect(sends(fx).map((s) => [s.to, s.msg])).toEqual([['all', { t: 'chat', seat: 0, text: 'hi there' }]]);
  });
  it('drops an empty message and one sent within 500 ms of the last', () => {
    const st = running();
    expect(sends(seatMessage(st, 0, { t: 'chat', text: '   ' }, 1000, mint))).toEqual([]);
    seatMessage(st, 0, { t: 'chat', text: 'a' }, 2000, mint);
    expect(sends(seatMessage(st, 0, { t: 'chat', text: 'b' }, 2400, mint))).toEqual([]);
    expect(sends(seatMessage(st, 0, { t: 'chat', text: 'c' }, 2600, mint))).toHaveLength(1);
  });
  it('rate-limits each seat on its own, and the first message is never limited', () => {
    const st = running();
    expect(sends(seatMessage(st, 0, { t: 'chat', text: 'a' }, 0, mint))).toHaveLength(1);
    expect(sends(seatMessage(st, 1, { t: 'chat', text: 'b' }, 100, mint))).toHaveLength(1);
  });
  it('caps what it relays at 280 characters', () => {
    const st = running();
    const fx = sends(seatMessage(st, 0, { t: 'chat', text: 'x'.repeat(400) }, 1000, mint));
    expect((fx[0]?.msg as { text: string }).text).toHaveLength(280);
  });
  it('works in the lobby too, and not once the match has ended', () => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    expect(sends(seatMessage(st, 0, { t: 'chat', text: 'hello' }, 10, mint))).toHaveLength(1);
    const over = running();
    seatMessage(over, 0, { t: 'bye' }, 10, mint);
    expect(sends(seatMessage(over, 1, { t: 'chat', text: 'hello' }, 2000, mint))).toEqual([]);
  });
});

describe('what pause, surrender and chat persist (N1b task 2 row budget)', () => {
  it('pause start, pause end and surrender move the persist key; chat, paused clock ticks and a spent-nothing resume do not', () => {
    const st = running();
    const k0 = persistKey(st);
    seatMessage(st, 0, { t: 'chat', text: 'hi' }, 100, mint);
    expect(persistKey(st)).toBe(k0);
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    const k1 = persistKey(st);
    expect(k1).not.toBe(k0);
    for (let t = 1050; t < 5000; t += 50) clockTick(st, t);
    seatMessage(st, 1, { t: 'chat', text: 'hi' }, 3000, mint);
    expect(persistKey(st)).toBe(k1);
    seatMessage(st, 0, { t: 'resume' }, 6000, mint);
    const k2 = persistKey(st);
    expect(k2).not.toBe(k1);
    expect(k2).not.toBe(k0);   // a pause is spent for good
    seatMessage(st, 1, { t: 'surrender' }, 7000, mint);
    expect(persistKey(st)).not.toBe(k2);
    // Two surrenders of different seats are different rooms.
    const a = running(); const b = running();
    seatMessage(a, 0, { t: 'surrender' }, 1, mint);
    seatMessage(b, 1, { t: 'surrender' }, 1, mint);
    expect(persistKey(a)).not.toBe(persistKey(b));
  });
});

describe('a room persisted before N1b (N1b task 2)', () => {
  it('revive defaults the new fields, so frames flow and a pause works', () => {
    const st = running();
    const legacy: Record<string, unknown> = JSON.parse(JSON.stringify(st));
    for (const k of ['pause', 'pausesLeft', 'lastChatMs', 'surrendered', 'map']) delete legacy[k];
    const old = legacy as unknown as RoomState;
    revive(old, 4, 9000);
    expect(old.pause).toBeNull();
    expect(old.pausesLeft).toEqual([3, 3]);
    expect(old.lastChatMs).toEqual([-1, -1]);
    expect(old.surrendered).toBeNull();
    expect(old.map).toBe('');
    expect(frames(clockTick(old, 9050))).toHaveLength(1);
    expect(sends(seatMessage(old, 0, { t: 'pause' }, 9100, mint)).map((s) => s.msg)).toEqual([{ t: 'paused', seat: 0, remainingMs: 90000, pausesLeft: [2, 3] }]);
    expect(sends(seatMessage(old, 0, { t: 'chat', text: 'hi' }, 9200, mint))).toHaveLength(1);
  });
  it('revive leaves a persisted pause and its deadline alone', () => {
    const st = running();
    seatMessage(st, 0, { t: 'pause' }, 1000, mint);
    const revived: RoomState = JSON.parse(JSON.stringify(st));
    revive(revived, 0, 20_000);
    expect(revived.pause).toEqual({ seat: 0, untilMs: 91_000 });
    expect(frames(clockTick(revived, 20_050))).toHaveLength(0);
    expect(frames(clockTick(revived, 91_000))).toHaveLength(1);
  });
});

describe('the room closes itself 2 minutes after the result (L-1, R-B26)', () => {
  /** A running room that has minted frames past the result tick (399): a report names a tick it sent. */
  function minted(next = 420): RoomState {
    const st = running();
    st.tick = next;
    return st;
  }
  /** Clock ticks every 50 ms over [from, to): the first tick that ends the room, or null. */
  function firstEnding(st: RoomState, from: number, to: number): { at: number; fx: Effect[] } | null {
    for (let t = from; t < to; t += 50) {
      const fx = clockTick(st, t);
      if (st.status === 'ended') return { at: t, fx };
    }
    return null;
  }
  const closing: Effect[] = [
    { kind: 'send', to: 'all', msg: { t: 'ended', reason: 'over' } },
    { kind: 'shut', seat: 0 },
    { kind: 'shut', seat: 1 },
  ];

  it('both seats report the same tick: the close is armed at the second report and fires at +120 s exactly, not a tick before', () => {
    const st = minted();
    expect(seatMessage(st, 0, { t: 'over', tick: 399 }, 1000, mint)).toEqual([]);
    expect(st.over).toEqual([399, -1]);
    expect(st.closeAtMs).toBeNull();   // one report, the other seat still here: not yet
    expect(seatMessage(st, 1, { t: 'over', tick: 399 }, 1500, mint)).toEqual([]);
    expect(st.closeAtMs).toBe(1500 + OVER_CLOSE_MS);
    const end = firstEnding(st, 1550, 1500 + OVER_CLOSE_MS + 1000);
    expect(end?.at).toBe(1500 + OVER_CLOSE_MS);
    expect(end?.fx).toEqual(closing);
    expect(st.endedReason).toBe('over');
    expect(endedMsg(st)).toEqual({ t: 'ended', reason: 'over' });   // what a late hello is told
    expect(clockTick(st, 1500 + OVER_CLOSE_MS + 50)).toEqual([]);   // ended: the clock has nothing more to do
  });

  it('one seat reports while the other is gone: armed at once; the rejoin disarms it and the same report re-arms it (#559 L-1)', () => {
    const st = minted();
    seatGone(st, 1, 900);
    seatMessage(st, 0, { t: 'over', tick: 399 }, 1000, mint);
    expect(st.closeAtMs).toBe(1000 + OVER_CLOSE_MS);
    seatJoin(st, 1, 'p1', 'Guest', 5000);
    expect(st.closeAtMs).toBeNull();
    seatMessage(st, 1, { t: 'over', tick: 399 }, 6000, mint);
    expect(st.closeAtMs).toBe(6000 + OVER_CLOSE_MS);
    expect(firstEnding(st, 6050, 200_000)?.at).toBe(6000 + OVER_CLOSE_MS);
  });

  it('#559 L-1: an early `over` from one seat plus a blip of the other ends nothing while the other has not reported', () => {
    const st = minted();
    seatMessage(st, 1, { t: 'over', tick: 19 }, 1000, mint);   // a claim the other seat's sim never reached
    seatGone(st, 0, 1100);
    expect(st.closeAtMs).toBe(1100 + OVER_CLOSE_MS);
    seatJoin(st, 0, 'p0', 'Host', 2100);   // back a second later
    expect(st.closeAtMs).toBeNull();
    expect(firstEnding(st, 2150, 400_000)).toBeNull();
    // Two equal reports stay armed across a rejoin.
    const both = minted();
    seatMessage(both, 0, { t: 'over', tick: 399 }, 1000, mint);
    seatMessage(both, 1, { t: 'over', tick: 399 }, 1000, mint);
    seatGone(both, 1, 2000);
    seatJoin(both, 1, 'p1', 'Guest', 3000);
    expect(both.closeAtMs).toBe(1000 + OVER_CLOSE_MS);
  });

  it('one seat reports, then the other goes without reporting: armed when it goes', () => {
    const st = minted();
    seatMessage(st, 0, { t: 'over', tick: 399 }, 1000, mint);
    expect(st.closeAtMs).toBeNull();
    seatGone(st, 1, 3000);
    expect(st.closeAtMs).toBe(3000 + OVER_CLOSE_MS);
    expect(firstEnding(st, 3050, 200_000)?.fx).toEqual(closing);
  });

  it('different ticks never arm it (the second report voids the match, GH-2958 part 2), nor does one report with the other seat still here', () => {
    const differ = minted();
    seatMessage(differ, 0, { t: 'over', tick: 399 }, 1000, mint);
    const fx = seatMessage(differ, 1, { t: 'over', tick: 419 }, 1000, mint);
    expect(differ.closeAtMs).toBeNull();
    expect(differ.endedReason).toBe('void');
    expect(sends(fx).map((x) => x.msg)).toEqual([{ t: 'ended', reason: 'void' }]);
    const alone = minted();
    seatMessage(alone, 0, { t: 'over', tick: 399 }, 1000, mint);
    expect(firstEnding(alone, 1050, 1000 + 2 * OVER_CLOSE_MS)).toBeNull();
  });

  it('different ticks stay unarmed when a seat then goes (review fix): the match is already void, so a lone-report rule has nothing to rescue', () => {
    for (const gone of [0, 1] as const) {
      const st = minted();
      seatMessage(st, 0, { t: 'over', tick: 399 }, 1000, mint);
      seatMessage(st, 1, { t: 'over', tick: 419 }, 1000, mint);
      seatGone(st, gone, 2000);
      expect(st.closeAtMs, `seat ${gone} gone`).toBeNull();
      expect(st.endedReason, `seat ${gone} gone`).toBe('void');
      expect(recordOf(st), `seat ${gone} gone`).toBeNull();
    }
  });

  it('a report naming a tick the room has not minted is ignored (review fix)', () => {
    const st = minted(400);   // frames 0..399 sent
    seatGone(st, 1, 900);
    seatMessage(st, 0, { t: 'over', tick: 400 }, 1000, mint);
    seatMessage(st, 0, { t: 'over', tick: 5000 }, 1000, mint);
    expect(st.over).toEqual([-1, -1]);
    expect(st.closeAtMs).toBeNull();
    seatMessage(st, 0, { t: 'over', tick: 399 }, 1100, mint);   // the last minted tick is a real result
    expect(st.over).toEqual([399, -1]);
    expect(st.closeAtMs).toBe(1100 + OVER_CLOSE_MS);
  });

  it('only a seat\'s first report counts', () => {
    const st = minted();
    seatMessage(st, 0, { t: 'over', tick: 399 }, 1000, mint);
    seatMessage(st, 0, { t: 'over', tick: 419 }, 1100, mint);
    expect(st.over).toEqual([399, -1]);
    seatMessage(st, 1, { t: 'over', tick: 419 }, 1200, mint);
    expect(st.closeAtMs).toBeNull();
  });

  it('a lobby or an ended room takes no report', () => {
    const lobby = createRoom('ABCDEF', 'm1', 0);
    seatJoin(lobby, 0, 'p0', 'Host', 0);
    seatGone(lobby, 0, 10);
    seatJoin(lobby, 0, 'p0', 'Host', 20);
    seatMessage(lobby, 0, { t: 'over', tick: 0 }, 30, mint);
    expect(lobby.over).toEqual([-1, -1]);
    const ended = running();
    seatMessage(ended, 1, { t: 'surrender' }, 10, mint);
    seatGone(ended, 1, 20);
    seatMessage(ended, 0, { t: 'over', tick: 0 }, 30, mint);
    expect(ended.closeAtMs).toBeNull();
  });

  it('a close falls due through a pause in force, and closeIfDue is the clock\'s own rule', () => {
    const st = minted();
    seatMessage(st, 0, { t: 'over', tick: 399 }, 1000, mint);
    seatMessage(st, 1, { t: 'over', tick: 399 }, 1000, mint);
    seatMessage(st, 0, { t: 'pause' }, 100_000, mint);   // a pause runs past the deadline
    expect(closeIfDue(st, 1000 + OVER_CLOSE_MS - 1)).toEqual([]);
    expect(closeIfDue(st, 1000 + OVER_CLOSE_MS)).toEqual(closing);
    expect(st.status).toBe('ended');
    expect(closeIfDue(st, 1000 + OVER_CLOSE_MS + 50)).toEqual([]);
  });

  it('the reports and the arming are lifecycle: each moves the persist key once, the wait does not', () => {
    const st = minted();
    const k0 = persistKey(st);
    seatMessage(st, 0, { t: 'over', tick: 399 }, 1000, mint);
    const k1 = persistKey(st);
    expect(k1).not.toBe(k0);
    seatMessage(st, 1, { t: 'over', tick: 399 }, 1000, mint);
    const k2 = persistKey(st);
    expect(k2).not.toBe(k1);
    for (let t = 1050; t < 60_000; t += 50) clockTick(st, t);   // the wait, stalled behind
    expect(persistKey(st)).toBe(k2);
    // Each half on its own is lifecycle too.
    const armedOnly = running();
    const before = persistKey(armedOnly);
    armedOnly.closeAtMs = 5;
    expect(persistKey(armedOnly)).not.toBe(before);
  });

  it('the deadline survives storage and revive; a room persisted before L-1 revives with none', () => {
    const st = minted();
    seatMessage(st, 0, { t: 'over', tick: 399 }, 1000, mint);
    seatMessage(st, 1, { t: 'over', tick: 399 }, 1000, mint);
    const stored: RoomState = JSON.parse(JSON.stringify(st));
    revive(stored, 0, 50_000);
    expect(stored.over).toEqual([399, 399]);
    expect(stored.closeAtMs).toBe(1000 + OVER_CLOSE_MS);
    expect(firstEnding(stored, 50_050, 200_000)?.at).toBe(1000 + OVER_CLOSE_MS);
    const legacy: Record<string, unknown> = JSON.parse(JSON.stringify(running()));
    delete legacy.over;
    delete legacy.closeAtMs;
    const old = legacy as unknown as RoomState;
    revive(old, 0, 9000);
    expect(old.over).toEqual([-1, -1]);
    expect(old.closeAtMs).toBeNull();
    expect(frames(clockTick(old, 9050))).toHaveLength(1);
    old.tick = 30;   // frames minted past the first hash window
    seatMessage(old, 0, { t: 'over', tick: 19 }, 9100, mint);
    seatMessage(old, 1, { t: 'over', tick: 19 }, 9100, mint);
    expect(old.closeAtMs).toBe(9100 + OVER_CLOSE_MS);
  });
});

describe('#559 H-1: logParts', () => {
  const frame = (tick: number, n = 0) => ({ tick, cmds: Array.from({ length: n }, (_, i) => ({ seat: 0 as const, seq: i, cmd: { kind: 'halt' as const, ids: [i] } })) });
  it('splits a log into runs of at most maxChars that rejoin to the log, numbered 0..parts-1', () => {
    const frames = Array.from({ length: 500 }, (_, t) => frame(t, t % 7));
    const parts = logParts(CONFIG, frames, 2000);
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.flatMap((p) => p.frames)).toEqual(frames);
    parts.forEach((p, i) => {
      expect([p.part, p.parts, p.config]).toEqual([i, parts.length, CONFIG]);
      expect(JSON.stringify(p.frames).length).toBeLessThanOrEqual(2000 + 1);
    });
  });
  it('a short log is one part, an empty one is one empty part, and a frame over the limit goes alone', () => {
    expect(logParts(CONFIG, [frame(0)]).map((p) => [p.part, p.parts])).toEqual([[0, 1]]);
    expect(logParts(CONFIG, [])).toEqual([{ t: 'log', config: CONFIG, frames: [], part: 0, parts: 1 }]);
    const big = frame(1, 50);
    expect(logParts(CONFIG, [frame(0), big, frame(2)], 100).map((p) => p.frames.map((f) => f.tick))).toEqual([[0], [1], [2]]);
  });
  it('a from is echoed on every part and on an empty one; no from adds no key (snapshot S3)', () => {
    const frames = Array.from({ length: 500 }, (_, t) => frame(t, t % 7));
    const parts = logParts(CONFIG, frames, 2000, 1200);
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.every((p) => p.from === 1200)).toBe(true);
    expect(logParts(CONFIG, [], 2000, 0)).toEqual([{ t: 'log', config: CONFIG, frames: [], part: 0, parts: 1, from: 0 }]);
    expect(logParts(CONFIG, [frame(0)]).every((p) => !('from' in p))).toBe(true);
  });
  it('seatJoin hands its from to the log parts it sends', () => {
    const st = running();
    const log = (fx: Effect[]) => sends(fx).find((s) => s.msg.t === 'log')?.msg;
    expect(log(seatJoin(st, 1, 'p1', 'Guest', 200, () => [frame(5)], 5))).toMatchObject({ t: 'log', from: 5 });
    expect(log(seatJoin(st, 1, 'p1', 'Guest', 300, () => [frame(5)]))).not.toHaveProperty('from');
  });
});

describe('#559 L-3: chat is cleaned like a callsign', () => {
  it('drops bidi overrides and zero-width characters, and controls become spaces', () => {
    const st = running();
    const fx = seatMessage(st, 0, { t: 'chat', text: 'gg \u202eevil\u202c \u200bx\u0007y' }, 1000, mint);
    expect(sends(fx).map((x) => x.msg)).toEqual([{ t: 'chat', seat: 0, text: 'gg evil x y' }]);
  });
  it('a line of nothing but format characters sends nothing', () => {
    const st = running();
    expect(seatMessage(st, 0, { t: 'chat', text: '\u202e\u200b\u2066' }, 1000, mint)).toEqual([]);
  });
});

describe('the player who drops loses (the lead\'s ruling, 2026-10-13)', () => {
  const VERSUS: MatchConfig = { ...CONFIG, mode: 'versus', seats: [CONFIG.seats[0], { ...CONFIG.seats[1], side: 1 }] };
  const versus = (): RoomState => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    seatMessage(st, 0, { t: 'ready' }, 0, () => VERSUS);
    seatMessage(st, 1, { t: 'ready' }, 0, () => VERSUS);
    return st;
  };
  /** The clock, every 50 ms from `from` to `to` inclusive; the effects of every tick. Every CONNECTED seat acks each frame
   *  as it comes, as an honest client does: a seat that never acks holds the match, which is its own rule (GH-2958). */
  const run = (st: RoomState, from: number, to: number): Effect[] => {
    const out: Effect[] = [];
    for (let t = from; t <= to; t += 50) {
      out.push(...clockTick(st, t));
      for (const s of st.seats) if (s?.connected && st.status !== 'ended' && st.tick > 0) out.push(...seatMessage(st, s.seat, { t: 'ack', tick: st.tick - 1 }, t, mint));
    }
    return out;
  };
  const ended = (fx: Effect[]) => sends(fx).filter((x) => x.msg.t === 'ended').map((x) => x.msg);
  const DROP = 10_000;

  it('a seat gone for 60 s forfeits: the other seat wins, named by the room, and both seats are told', () => {
    const st = versus();
    run(st, 50, DROP);
    const fx = seatGone(st, 1, DROP);
    expect(sends(fx).map((x) => x.msg)).toContainEqual({ t: 'dropped', seat: 1, remainingMs: FORFEIT_MS });
    expect(forfeitDueAt(st)).toBe(DROP + FORFEIT_MS);
    expect(ended(run(st, DROP + 50, DROP + FORFEIT_MS - 50))).toEqual([]);   // a tick before: nothing
    const at = clockTick(st, DROP + FORFEIT_MS);
    expect(ended(at)).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1 }]);
    expect(sends(at).every((x) => x.to === 'all')).toBe(true);
    expect([st.status, st.endedReason, st.surrendered]).toEqual(['ended', 'forfeit', 1]);
    expect(endedMsg(st)).toEqual({ t: 'ended', reason: 'forfeit', seat: 1 });
    expect(clockTick(st, DROP + FORFEIT_MS + 50)).toEqual([]);   // ended: no frame, no second ending
  });

  it('gone for 59 s, then back: no forfeit, ever, and the other seat is told it came back', () => {
    const st = versus();
    seatGone(st, 1, DROP);
    run(st, DROP + 50, DROP + 59_000);
    const back = seatJoin(st, 1, 'p1', 'Guest', DROP + 59_000);
    expect(sends(back).map((x) => x.msg)).toContainEqual({ t: 'back', seat: 1 });
    expect(forfeitDueAt(st)).toBeNull();
    expect(ended(run(st, DROP + 59_050, DROP + 3 * FORFEIT_MS))).toEqual([]);
    expect(st.status).not.toBe('ended');
    // The cancel is complete: a second drop starts a fresh 60 s, not the 1 s left over.
    seatGone(st, 1, DROP + 200_000);
    expect(forfeitDueAt(st)).toBe(DROP + 200_000 + FORFEIT_MS);
  });

  it('a reload rejoin (~4 s) cancels it, and the rejoining seat is told nothing of a clock that no longer runs', () => {
    const st = versus();
    seatGone(st, 0, DROP);
    const fx = seatJoin(st, 0, 'p0', 'Host', DROP + 4000, () => []);
    expect(sends(fx).filter((x) => x.msg.t === 'dropped')).toEqual([]);
    expect(forfeitDueAt(st)).toBeNull();
  });

  it('pressing Leave (bye) mid-match is a surrender: the other seat wins at once, and the room names who left', () => {
    const st = versus();
    run(st, 50, 1000);
    const fx = seatMessage(st, 0, { t: 'bye' }, 1000, mint);
    expect(sends(fx).map((x) => x.msg)).toEqual([{ t: 'ended', reason: 'left', seat: 0 }]);
    expect([st.status, st.endedReason, st.surrendered]).toEqual(['ended', 'left', 0]);
  });

  it('a pause does not shelter a dropped seat: gone during a pause, it still forfeits at 60 s (PAUSE_MS is 90 s)', () => {
    expect(PAUSE_MS).toBeGreaterThan(FORFEIT_MS);
    for (const pauser of [0, 1] as const) {
      const st = versus();
      run(st, 50, 1000);
      seatMessage(st, pauser, { t: 'pause' }, 1000, mint);
      const gone = seatGone(st, 1, DROP);
      expect(sends(gone).map((x) => x.msg)).toContainEqual({ t: 'dropped', seat: 1, remainingMs: FORFEIT_MS });
      expect(ended(run(st, DROP + 50, DROP + FORFEIT_MS - 50))).toEqual([]);
      expect(st.pause).not.toBeNull();   // still paused a tick before
      expect(ended(clockTick(st, DROP + FORFEIT_MS))).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1 }]);
      expect(st.pause).toBeNull();
    }
  });

  it('a seat already gone when a pause begins is not sheltered either, and the pause does not restart its clock', () => {
    const st = versus();
    seatGone(st, 1, DROP);
    seatMessage(st, 0, { t: 'pause' }, DROP + 30_000, mint);
    expect(ended(run(st, DROP + 30_050, DROP + FORFEIT_MS))).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1 }]);
  });

  it('both seats gone: the one gone longer loses, whichever comes back first or however late the room asks', () => {
    for (const [returner, at] of [[0, DROP + 100_000], [1, DROP + 100_000], [null, DROP + FORFEIT_MS]] as const) {
      const st = versus();
      seatGone(st, 0, DROP);
      seatGone(st, 1, DROP + 10_000);
      expect(forfeitDueAt(st)).toBe(DROP + FORFEIT_MS);
      // The DO asks `forfeitIfDue` before any hello (`begin`); nobody connected means no clock.
      expect(ended(forfeitIfDue(st, at))).toEqual([{ t: 'ended', reason: 'forfeit', seat: 0 }]);
      if (returner !== null) expect(st.status).toBe('ended');
    }
  });

  it('both seats gone at the same instant (a deploy that dropped every socket) voids the match', () => {
    const st = versus();
    seatGone(st, 0, DROP);
    seatGone(st, 1, DROP);
    expect(ended(forfeitIfDue(st, DROP + FORFEIT_MS))).toEqual([{ t: 'ended', reason: 'void' }]);
    expect([st.status, st.endedReason, st.surrendered]).toEqual(['ended', 'void', null]);
  });

  it('no forfeit once the result is settled (both seats reported the same over): the room closes itself as before', () => {
    const st = versus();
    run(st, 50, 1000);
    seatMessage(st, 0, { t: 'over', tick: 19 }, 1000, mint);
    seatMessage(st, 1, { t: 'over', tick: 19 }, 1000, mint);
    const gone = seatGone(st, 1, DROP);
    expect(sends(gone).filter((x) => x.msg.t === 'dropped')).toEqual([]);
    expect(forfeitDueAt(st)).toBeNull();
    expect(ended(run(st, DROP, 1000 + OVER_CLOSE_MS))).toEqual([{ t: 'ended', reason: 'over' }]);
  });

  it('a sandbox room (both seats on one side) has no winner to name: a seat gone for minutes only stalls it, as before', () => {
    const st = running();
    seatGone(st, 1, DROP);
    expect(sends(seatGone(st, 1, DROP)).filter((x) => x.msg.t === 'dropped')).toEqual([]);
    expect(forfeitDueAt(st)).toBeNull();
    expect(ended(run(st, DROP, DROP + 3 * FORFEIT_MS))).toEqual([]);
    expect(st.status).toBe('stalled');
  });

  it('the lobby has no forfeit: a seat gone before the start sends no clock', () => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    expect(sends(seatGone(st, 1, DROP)).map((x) => x.msg.t)).toEqual(['lobby']);
    expect(forfeitDueAt(st)).toBeNull();
  });

  it('a seat rejoining while the other is gone is told the other\'s clock, with the time left', () => {
    const st = versus();
    seatGone(st, 1, DROP);
    seatGone(st, 0, DROP + 5000);
    const fx = seatJoin(st, 0, 'p0', 'Host', DROP + 20_000, () => []);
    expect(sends(fx).filter((x) => x.to === 0).map((x) => x.msg)).toContainEqual({ t: 'dropped', seat: 1, remainingMs: FORFEIT_MS - 20_000 });
  });

  it('a second close for a seat already gone does not restart its clock', () => {
    const st = versus();
    seatGone(st, 1, DROP);
    seatGone(st, 1, DROP + 30_000);
    expect(forfeitDueAt(st)).toBe(DROP + FORFEIT_MS);
  });

  it('the drop date survives storage and revive (an eviction does not restart the clock); a seat persisted gone without one starts at the wake', () => {
    const st = versus();
    seatGone(st, 1, DROP);
    const stored = JSON.parse(JSON.stringify(st)) as RoomState;
    revive(stored, stored.tick, DROP + 40_000);
    expect(forfeitDueAt(stored)).toBe(DROP + FORFEIT_MS);
    const old = JSON.parse(JSON.stringify(st)) as RoomState;
    for (const s of old.seats) if (s) delete (s as Partial<typeof s>).goneAtMs;
    revive(old, old.tick, DROP + 40_000);
    expect(forfeitDueAt(old)).toBe(DROP + 40_000 + FORFEIT_MS);
    expect(old.seats[0]?.goneAtMs).toBeNull();
  });
});

describe('paced rounds (N4a task 6)', () => {
  const pacedConfig = (kinds: ['human' | 'bot', 'human' | 'bot'], roundWallMs = 5000): MatchConfig => ({
    ...CONFIG,
    mode: 'versus',
    seats: [{ ...CONFIG.seats[0], kind: kinds[0] }, { ...CONFIG.seats[1], kind: kinds[1] }],
    pace: { kind: 'paced', roundTicks: 20, roundWallMs },
  });
  function pacedRoom(kinds: ['human' | 'bot', 'human' | 'bot'] = ['human', 'bot'], roundWallMs = 5000): RoomState {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    seatMessage(st, 0, { t: 'ready' }, 0, () => pacedConfig(kinds, roundWallMs));
    seatMessage(st, 1, { t: 'ready' }, 0, () => pacedConfig(kinds, roundWallMs));
    return st;
  }
  /** One clock tick at `nowMs`, with both seats acking what the room has minted (so nobody is "behind"). */
  const beat = (st: RoomState, nowMs: number): Effect[] => {
    for (const seat of [0, 1] as const) seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, nowMs, mint);
    return clockTick(st, nowMs);
  };
  /** Mints round 0 (ticks 0-19); returns the time of the 20th frame. */
  function playRound0(st: RoomState): number {
    let t = 0;
    for (let i = 0; i < 20; i++) { t += 50; expect(frames(beat(st, t))).toHaveLength(1); }
    return t;
  }
  const stalls = (fx: Effect[]) => sends(fx).filter((s) => s.msg.t === 'stall');
  const resumes = (fx: Effect[]) => sends(fx).filter((s) => s.msg.t === 'resume');

  it('mints roundTicks frames, then waits on the bot seat once, and a done releases it with one resume', () => {
    const st = pacedRoom();
    const closedAt = playRound0(st);
    expect(st.roundClosedAtMs).toBe(closedAt);
    const first = beat(st, closedAt + 50);
    expect(frames(first)).toHaveLength(0);
    expect(stalls(first).map((s) => s.msg)).toEqual([{ t: 'stall', reason: 'round', seat: 1 }]);
    expect(st.roundWait).toBe(1);
    for (let i = 2; i <= 6; i++) expect(sends(beat(st, closedAt + 50 * i))).toHaveLength(0);   // once, not one per tick
    expect(seatMessage(st, 1, { t: 'done', round: 0 }, closedAt + 400, mint)).toEqual([]);
    const released = beat(st, closedAt + 450);
    expect(resumes(released)).toHaveLength(1);
    expect(frames(released).map((f) => f.tick)).toEqual([20]);
    expect(st.roundWait).toBeNull();
    expect(resumes(beat(st, closedAt + 500))).toHaveLength(0);
  });

  it('a bot that never says done is not waited for past roundWallMs: 4999 no frame, 5000 a frame', () => {
    const st = pacedRoom();
    const closedAt = playRound0(st);
    expect(frames(beat(st, closedAt + 4999))).toHaveLength(0);
    expect(st.roundWait).toBe(1);
    const at = beat(st, closedAt + 5000);
    expect(frames(at).map((f) => f.tick)).toEqual([20]);
    expect(resumes(at)).toHaveLength(1);
  });

  it('two human seats are never gated, even in a paced config', () => {
    const st = pacedRoom(['human', 'human']);
    let t = 0;
    for (let i = 0; i < 60; i++) { t += 50; expect(frames(beat(st, t))).toHaveLength(1); }
    expect(st.tick).toBe(60);
    expect(st.roundWait).toBeNull();
  });

  it('a human seat is never the one waited for', () => {
    const st = pacedRoom(['bot', 'human']);
    const closedAt = playRound0(st);
    beat(st, closedAt + 50);
    expect(st.roundWait).toBe(0);
  });

  describe('done refusals', () => {
    it('a done for a round that is not closed yet is ignored and does not pre-release the next one', () => {
      const st = pacedRoom();
      let t = 0;
      for (let i = 0; i < 5; i++) { t += 50; beat(st, t); }
      seatMessage(st, 1, { t: 'done', round: 0 }, t, mint);   // round 0 is still being minted
      expect(st.doneRound[1]).toBe(-1);
      for (let i = 5; i < 20; i++) { t += 50; beat(st, t); }
      // round 0 is the newest closed round; round 1 is not closed
      seatMessage(st, 1, { t: 'done', round: 1 }, t, mint);
      expect(st.doneRound[1]).toBe(-1);
      expect(frames(beat(st, t + 50))).toHaveLength(0);
      seatMessage(st, 1, { t: 'done', round: 0 }, t + 60, mint);
      expect(st.doneRound[1]).toBe(0);
      expect(frames(beat(st, t + 100))).toHaveLength(1);
    });

    it('a done from a human seat is ignored', () => {
      const st = pacedRoom();
      playRound0(st);
      seatMessage(st, 0, { t: 'done', round: 0 }, 2000, mint);
      expect(st.doneRound[0]).toBe(-1);
    });

    it('a done in a realtime room is ignored', () => {
      // a bot seat, so only the pace can be what refuses it
      const botMint = (): MatchConfig => ({ ...CONFIG, seats: [CONFIG.seats[0], { ...CONFIG.seats[1], kind: 'bot' }] });
      const st = createRoom('ABCDEF', 'm1', 0);
      seatJoin(st, 0, 'p0', 'Host', 0);
      seatJoin(st, 1, 'p1', 'Guest', 0);
      seatMessage(st, 0, { t: 'ready' }, 0, botMint);
      seatMessage(st, 1, { t: 'ready' }, 0, botMint);
      let t = 0;
      for (let i = 0; i < 30; i++) { t += 50; beat(st, t); }
      seatMessage(st, 1, { t: 'done', round: 0 }, t, botMint);
      expect(st.doneRound).toEqual([-1, -1]);
    });

    it('a done does not go backwards', () => {
      const st = pacedRoom();
      st.doneRound = [-1, 3];
      st.tick = 100;   // rounds 0-3 closed
      seatMessage(st, 1, { t: 'done', round: 1 }, 0, mint);
      expect(st.doneRound[1]).toBe(3);
    });
  });

  it('a 40-second wait on a silent bot is not a dead socket: no stall{gone}', () => {
    const st = pacedRoom(['human', 'bot'], 60_000);
    const closedAt = playRound0(st);
    const seen: Effect[] = [];
    for (let t = closedAt + 50; t <= closedAt + 40_000; t += 50) seen.push(...clockTick(st, t));   // nobody sends anything
    expect(stalls(seen).map((s) => s.msg)).toEqual([{ t: 'stall', reason: 'round', seat: 1 }]);
    expect(st.status).toBe('running');
    // the release does not turn the humans' silence into a stall either
    seatMessage(st, 1, { t: 'done', round: 0 }, closedAt + 40_000, mint);
    const next = [...clockTick(st, closedAt + 40_050), ...clockTick(st, closedAt + 40_100)];
    expect(stalls(next)).toHaveLength(0);
    expect(frames(next).length).toBeGreaterThan(0);
  });

  it('the wait and the release write nothing: persistKey is unchanged', () => {
    const st = pacedRoom();
    const closedAt = playRound0(st);
    const before = persistKey(st);
    beat(st, closedAt + 50);
    expect(st.roundWait).toBe(1);
    expect(persistKey(st)).toBe(before);
    seatMessage(st, 1, { t: 'done', round: 0 }, closedAt + 100, mint);
    beat(st, closedAt + 150);
    expect(st.roundWait).toBeNull();
    expect(persistKey(st)).toBe(before);
  });

  describe('a pause or stall that comes and goes inside a wait re-announces it (review fix round 1)', () => {
    const kinds = (fx: Effect[]) => sends(fx).map((s) => (s.msg.t === 'stall' ? `stall:${s.msg.reason}` : s.msg.t));

    it('a pause entered and expired during a wait: resume then stall{round} on the same tick, one resume at release', () => {
      const st = pacedRoom(['human', 'bot'], 600_000);
      const closedAt = playRound0(st);
      beat(st, closedAt + 50);
      expect(st.roundWait).toBe(1);
      seatMessage(st, 0, { t: 'pause' }, closedAt + 100, mint);
      expect(st.status).toBe('stalled');
      const at = closedAt + 100 + PAUSE_MS;
      expect(kinds(clockTick(st, at))).toEqual(['resume', 'stall:round']);
      expect(st.roundWait).toBe(1);
      expect(kinds(beat(st, at + 50))).toEqual([]);
      seatMessage(st, 1, { t: 'done', round: 0 }, at + 100, mint);
      expect(kinds(beat(st, at + 150))).toEqual(['resume', 'frame']);
    });

    it('a pause ended early by its owner during a wait re-announces on the next tick', () => {
      const st = pacedRoom(['human', 'bot'], 600_000);
      const closedAt = playRound0(st);
      beat(st, closedAt + 50);
      seatMessage(st, 0, { t: 'pause' }, closedAt + 100, mint);
      expect(kinds(seatMessage(st, 0, { t: 'resume' }, closedAt + 150, mint))).toEqual(['resume']);
      expect(kinds(beat(st, closedAt + 200))).toEqual(['stall:round']);
    });

    it('a gone stall that begins and clears during a wait re-announces; one resume at release', () => {
      const st = pacedRoom(['human', 'bot'], 600_000);
      const closedAt = playRound0(st);
      beat(st, closedAt + 50);
      expect(kinds(seatGone(st, 0, closedAt + 100))).toContain('stall:gone');
      expect(kinds(seatJoin(st, 0, 'p0', 'Host', closedAt + 150))).toContain('resume');
      expect(kinds(beat(st, closedAt + 200))).toEqual(['stall:round']);
      seatMessage(st, 1, { t: 'done', round: 0 }, closedAt + 250, mint);
      expect(kinds(beat(st, closedAt + 300))).toEqual(['resume', 'frame']);
    });

    it('a behind stall that begins and clears during a wait re-announces', () => {
      const st = pacedRoom(['human', 'bot'], 600_000);
      const closedAt = playRound0(st);
      beat(st, closedAt + 50);
      st.seats[0]!.lastAck = st.tick - 1 - STALL_BEHIND_TICKS;
      expect(kinds(clockTick(st, closedAt + 100))).toEqual(['stall:behind']);
      expect(kinds(seatMessage(st, 0, { t: 'ack', tick: st.tick - 1 }, closedAt + 150, mint))).toEqual(['resume']);
      expect(kinds(beat(st, closedAt + 200))).toEqual(['stall:round']);
    });
  });

  it('a woken room releases the round at once', () => {
    const st = pacedRoom();
    playRound0(st);
    revive(st, 20, 100_000);
    expect(st.doneRound).toEqual([0, 0]);
    expect(st.roundWait).toBeNull();
    expect(st.roundClosedAtMs).toBeNull();
    expect(frames(clockTick(st, 100_050)).map((f) => f.tick)).toEqual([20]);
  });
});

describe('the agreed effect (snapshot S3)', () => {
  const snapMint = (every?: number): (() => MatchConfig) => () => ({ ...CONFIG, ...(every === undefined ? {} : { snapshotEveryTicks: every }) });
  const agreed = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'agreed' }> => e.kind === 'agreed');
  /** A running room whose config carries the cadence, with `tick` minted. */
  function runningWith(every: number | undefined, tick = 3000): { st: RoomState; mintC: () => MatchConfig } {
    const mintC = snapMint(every);
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    seatMessage(st, 0, { t: 'ready' }, 0, mintC);
    seatMessage(st, 1, { t: 'ready' }, 0, mintC);
    st.tick = tick;
    return { st, mintC };
  }
  const pairAt = (st: RoomState, mintC: () => MatchConfig, tick: number, ha: number, hb: number): Effect[] => {
    seatMessage(st, 0, { t: 'hash', tick, h: ha }, 0, mintC);
    return seatMessage(st, 1, { t: 'hash', tick, h: hb }, 0, mintC);
  };

  it('comes at 1199 and 2399 with a cadence of 1200, carrying the tick and the digest, before the hashOk', () => {
    const { st, mintC } = runningWith(1200);
    expect(pairAt(st, mintC, 1199, 7, 7)).toEqual([
      { kind: 'agreed', tick: 1199, h: 7 },
      { kind: 'send', to: 'all', msg: { t: 'hashOk', tick: 1199 } },
    ]);
    expect(agreed(pairAt(st, mintC, 2399, -559038737, -559038737))).toEqual([{ kind: 'agreed', tick: 2399, h: -559038737 }]);
  });

  it('is absent at 19 (a hash tick that is not a snapshot tick) and at 1200', () => {
    const { st, mintC } = runningWith(1200);
    const fx = pairAt(st, mintC, 19, 7, 7);
    expect(agreed(fx)).toEqual([]);
    expect(sends(fx).map((s) => s.msg)).toEqual([{ t: 'hashOk', tick: 19 }]);
    expect(agreed(pairAt(st, mintC, 1200, 7, 7))).toEqual([]);
  });

  it('is absent on a disagreeing pair: the desync path is unchanged', () => {
    const { st, mintC } = runningWith(1200);
    const fx = pairAt(st, mintC, 1199, 7, 8);
    expect(agreed(fx)).toEqual([]);
    expect(st.status).toBe('ended');
    expect(sends(fx).map((s) => s.msg)).toEqual([{ t: 'desync', tick: 1199, hashes: [7, 8] }]);
  });

  it('is absent on a half pair', () => {
    const { st, mintC } = runningWith(1200);
    expect(seatMessage(st, 0, { t: 'hash', tick: 1199, h: 7 }, 0, mintC)).toEqual([]);
  });

  it('is absent when the config has no cadence, or a cadence of 0', () => {
    for (const every of [undefined, 0]) {
      const { st, mintC } = runningWith(every);
      expect(agreed(pairAt(st, mintC, 1199, 7, 7))).toEqual([]);
    }
  });

  it('is absent on a replayed hash', () => {
    const { st, mintC } = runningWith(1200);
    expect(agreed(pairAt(st, mintC, 1199, 7, 7))).toHaveLength(1);
    expect(seatMessage(st, 0, { t: 'hash', tick: 1199, h: 7 }, 0, mintC)).toEqual([]);
    expect(seatMessage(st, 1, { t: 'hash', tick: 1199, h: 7 }, 0, mintC)).toEqual([]);
  });
});

describe('recordOf (GH-1075 A3, the agreed-result rule)', () => {
  const VERSUS: MatchConfig = { ...CONFIG, mode: 'versus' };
  const mintV = (): MatchConfig => VERSUS;
  const WIN1: OverResult = { winner: 1, by: 'annihilation' };
  /** A started versus room, run to tick 400 with the hashes compared up to `hashed`. */
  function versusAt400(hashed = 400): RoomState {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    seatMessage(st, 0, { t: 'ready' }, 1000, mintV);
    seatMessage(st, 1, { t: 'ready' }, 1000, mintV);
    st.tick = 401;
    st.lastHashTick = hashed;
    return st;
  }
  const report = (st: RoomState, seat: 0 | 1, result?: OverResult): void => {
    seatMessage(st, seat, { t: 'over', tick: 399, ...(result ? { result } : {}) }, 5000, mintV);
  };
  const closeOver = (st: RoomState): void => { closeIfDue(st, 5200 + OVER_CLOSE_MS); };

  it('a_disagreement_records_nothing', () => {
    const st = versusAt400();
    report(st, 0, { winner: 0, by: 'annihilation' });
    report(st, 1, WIN1);
    closeOver(st);
    expect(st.status).toBe('ended');
    expect(recordOf(st)).toBeNull();
  });

  it('a_disagreement_then_a_leave_records_nothing', () => {
    const st = versusAt400();
    report(st, 0, { winner: 0, by: 'annihilation' });
    report(st, 1, WIN1);
    seatMessage(st, 1, { t: 'bye' }, 6000, mintV);
    // GH-2958 part 2: the disagreement voided the match at the second report; the leave after it changes nothing.
    expect(st.endedReason).toBe('void');
    expect(recordOf(st)).toBeNull();
  });

  it('same_tick_different_by_records_nothing', () => {
    const st = versusAt400();
    report(st, 0, { winner: 1, by: 'annihilation' });
    report(st, 1, { winner: 1, by: 'stalemate' });
    closeOver(st);
    expect(recordOf(st)).toBeNull();
  });

  it('agreement_records_agreed', () => {
    const st = versusAt400();
    report(st, 0, WIN1);
    report(st, 1, WIN1);
    closeOver(st);
    expect(recordOf(st)).toEqual({ startedAt: 1000, endedAt: 5200 + OVER_CLOSE_MS, reason: 'annihilation', winnerSeat: 1, ticks: 399, agreed: true });
  });

  it('a_winner_who_leaves_after_the_result_still_wins', () => {
    const st = versusAt400();
    report(st, 0, { winner: 0, by: 'annihilation' });
    report(st, 1, { winner: 0, by: 'annihilation' });
    seatMessage(st, 0, { t: 'bye' }, 6000, mintV);
    expect(st.endedReason).toBe('left');
    expect(recordOf(st)).toMatchObject({ winnerSeat: 0, reason: 'annihilation', agreed: true });
  });

  it('the_hash_rule', () => {
    // The over is at 399 (a hash-window tick), so the freshness threshold is 399 - 20 = 379: `fresh` sits ON it and
    // `stale` one tick under, so an off-by-one (`<` -> `<=`) in recordOf's window goes red.
    const stale = versusAt400(378);
    report(stale, 0, WIN1);
    report(stale, 1, WIN1);
    closeOver(stale);
    expect(recordOf(stale)).toBeNull();
    const fresh = versusAt400(379);
    report(fresh, 0, WIN1);
    report(fresh, 1, WIN1);
    closeOver(fresh);
    expect(recordOf(fresh)).toMatchObject({ agreed: true });
  });

  describe('the first hash window (ticks 0..19)', () => {
    const early = (): RoomState => {
      const st = versusAt400(-1);
      st.tick = 30;
      return st;
    };
    const rep = (st: RoomState, seat: 0 | 1, tick = 19): void => { seatMessage(st, seat, { t: 'over', tick, result: WIN1 }, 5000, mintV); };
    const hashBoth = (st: RoomState, h1 = 7): void => {
      seatMessage(st, 0, { t: 'hash', tick: 19, h: 7 }, 4000, mintV);
      seatMessage(st, 1, { t: 'hash', tick: 19, h: h1 }, 4000, mintV);
    };

    it('matching_reports_with_no_compared_hash_record_nothing', () => {
      const st = early();
      rep(st, 0); rep(st, 1);
      closeOver(st);
      expect(st.status).toBe('ended');
      expect(recordOf(st)).toBeNull();
    });

    it('matching_reports_after_a_compared_hash_are_agreed', () => {
      const st = early();
      hashBoth(st);
      expect(st.lastHashTick).toBe(19);
      rep(st, 0); rep(st, 1);
      closeOver(st);
      expect(recordOf(st)).toMatchObject({ agreed: true, ticks: 19, winnerSeat: 1 });
    });

    it('mismatching_hashes_void_the_match_and_record_nothing', () => {
      const st = early();
      hashBoth(st, 8);
      expect(st.endedReason).toBe('void');
      expect(recordOf(st)).toBeNull();
    });

    it('a_lone_report_at_19_stays_unconfirmed', () => {
      const st = early();
      rep(st, 0);
      seatGone(st, 1, 5100);
      closeIfDue(st, 5200 + OVER_CLOSE_MS + 60_000);
      expect(recordOf(st)).toMatchObject({ agreed: false, winnerSeat: 1, ticks: 19 });
    });

    it('an_over_off_the_hash_window_is_ignored', () => {
      const st = early();
      rep(st, 0, 0); rep(st, 1, 5); rep(st, 0, 18);
      expect(st.over).toEqual([-1, -1]);
      expect(st.closeAtMs).toBeNull();
      rep(st, 0, 19);
      expect(st.over).toEqual([19, -1]);
    });

    it('a_forged_over_at_tick_0_then_a_leave_records_the_rooms_agreed_loss_not_the_claim', () => {
      const st = early();
      // seat 0 (the loser) claims a win at tick 0, then leaves: the room's own `left` loss must stand.
      seatMessage(st, 0, { t: 'over', tick: 0, result: { winner: 0, by: 'annihilation' } }, 5000, mintV);
      seatMessage(st, 0, { t: 'bye' }, 6000, mintV);
      expect(st.endedReason).toBe('left');
      expect(recordOf(st)).toMatchObject({ winnerSeat: 1, reason: 'left', agreed: true });
    });
  });

  it('a_lone_report_is_unconfirmed', () => {
    const st = versusAt400();
    report(st, 0, WIN1);
    seatGone(st, 1, 5100);
    closeOver(st);
    expect(st.endedReason).toBe('over');
    expect(recordOf(st)).toMatchObject({ agreed: false, winnerSeat: 1, reason: 'annihilation', ticks: 399 });
  });

  it('a lone report then the other seat leaving is still the reporter\'s result, unconfirmed', () => {
    const st = versusAt400();
    report(st, 0, WIN1);
    seatMessage(st, 1, { t: 'bye' }, 6000, mintV);
    expect(recordOf(st)).toMatchObject({ agreed: false, winnerSeat: 1 });
  });

  it('a lone report then the reporter\'s own surrender is a loss for the reporter, agreed', () => {
    const st = versusAt400();
    report(st, 0, { winner: 0, by: 'annihilation' });
    seatMessage(st, 0, { t: 'surrender' }, 6000, mintV);
    expect(recordOf(st)).toMatchObject({ agreed: true, winnerSeat: 1, reason: 'surrender' });
  });

  it('a silent loser gets no agreed win when the reporting winner leaves (bye)', () => {
    const st = versusAt400();
    report(st, 0, { winner: 0, by: 'annihilation' });
    seatMessage(st, 0, { t: 'bye' }, 6000, mintV);
    expect(st.endedReason).toBe('left');
    expect(recordOf(st)).toMatchObject({ agreed: false, winnerSeat: 0, reason: 'annihilation' });
  });

  it('a silent loser gets no agreed win when the reporting winner forfeits', () => {
    const st = versusAt400();
    report(st, 0, { winner: 0, by: 'annihilation' });
    seatGone(st, 0, 6000);
    forfeitIfDue(st, 6000 + FORFEIT_MS + 1);
    expect(st.endedReason).toBe('forfeit');
    expect(recordOf(st)).toMatchObject({ agreed: false, winnerSeat: 0, reason: 'annihilation' });
  });

  it('a room that agreed and then desynced (void) records nothing', () => {
    const st = versusAt400(399);
    report(st, 0, WIN1);
    report(st, 1, WIN1);
    st.status = 'ended';
    st.endedReason = 'void';
    expect(recordOf(st)).toBeNull();
  });

  it('a_surrender_is_agreed', () => {
    const sur = versusAt400();
    seatMessage(sur, 1, { t: 'surrender' }, 6000, mintV);
    expect(recordOf(sur)).toMatchObject({ winnerSeat: 0, reason: 'surrender', agreed: true });
    const left = versusAt400();
    seatMessage(left, 1, { t: 'bye' }, 6000, mintV);
    expect(recordOf(left)).toMatchObject({ winnerSeat: 0, reason: 'left', agreed: true });
    const forf = versusAt400();
    seatGone(forf, 1, 6000);
    forfeitIfDue(forf, 6000 + FORFEIT_MS + 1);
    expect(forf.endedReason).toBe('forfeit');
    expect(recordOf(forf)).toMatchObject({ winnerSeat: 0, reason: 'forfeit', agreed: true });
  });

  it('no_result_from_an_old_client', () => {
    const st = versusAt400();
    report(st, 0);
    report(st, 1);
    closeOver(st);
    expect(st.endedReason).toBe('over');
    expect(recordOf(st)).toBeNull();
  });

  it('a sandbox room that ends by surrender records nothing (§0.22)', () => {
    const st = running();
    seatMessage(st, 1, { t: 'surrender' }, 6000, mint);
    expect(st.endedReason).toBe('surrender');
    expect(recordOf(st)).toBeNull();
  });

  it('a lobby leave and a void record nothing', () => {
    const lobby = createRoom('ABCDEF', 'm1', 0);
    seatJoin(lobby, 0, 'p0', 'Host', 0);
    seatMessage(lobby, 0, { t: 'bye' }, 10, mintV);
    expect(lobby.status).toBe('ended');
    expect(recordOf(lobby)).toBeNull();
    const voided = versusAt400();
    voided.status = 'ended';
    voided.endedReason = 'void';
    expect(recordOf(voided)).toBeNull();
  });

  it('recorded_once', () => {
    const st = versusAt400();
    seatMessage(st, 1, { t: 'surrender' }, 6000, mintV);
    expect(recordOf(st)).not.toBeNull();
    st.recorded = true;
    expect(recordOf(st)).toBeNull();
  });

  it('a room persisted before A3 revives with empty results, a start time from its creation, and unrecorded', () => {
    const st = versusAt400();
    const old: Partial<RoomState> = { ...st };
    delete old.overResults; delete old.startedMs; delete old.recorded;
    const revived = old as RoomState;
    revive(revived, 401, 9000);
    expect(revived.overResults).toEqual([null, null]);
    expect(revived.startedMs).toBe(0);
    expect(revived.recorded).toBe(false);
  });
});

describe('GH-2958 part 2: a seat that holds the match stalled for 60 s in total forfeits (the lead\'s ruling, 22 Dec 2026)', () => {
  const VERSUS: MatchConfig = { ...CONFIG, mode: 'versus', seats: [CONFIG.seats[0], { ...CONFIG.seats[1], side: 1 }] };
  const room = (config: MatchConfig = VERSUS): RoomState => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    seatMessage(st, 0, { t: 'ready' }, 0, () => config);
    seatMessage(st, 1, { t: 'ready' }, 0, () => config);
    return st;
  };
  const WINDOW: StallRule = { limitMs: 60_000, windowMs: 15 * 60_000, replayMs: 120_000 };
  const WHOLE: StallRule = { limitMs: 60_000, windowMs: null, replayMs: 120_000 };
  const ended = (fx: Effect[]) => sends(fx).filter((x) => x.msg.t === 'ended').map((x) => x.msg);
  /** The clock every 50 ms over [from, to]; each seat in `acking` acks every frame as it comes (an honest client), the rest
   *  ack nothing. Stops at the end of the room, and returns when it ended (or null) with every effect. */
  const play = (st: RoomState, from: number, to: number, acking: readonly Seat[], rule: StallRule = WHOLE) => {
    const out: Effect[] = [];
    let stalledAt: number | null = null;
    for (let t = from; t <= to; t += 50) {
      const fx = clockTick(st, t, rule);
      out.push(...fx);
      if (stalledAt === null && sends(fx).some((x) => x.msg.t === 'stall')) stalledAt = t;
      if (st.status === 'ended') return { endedAt: t, stalledAt, fx: out };
      for (const seat of acking) if (st.seats[seat]?.connected && st.tick > 0) out.push(...seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, t, mint, rule));
    }
    return { endedAt: null, stalledAt, fx: out };
  };

  it('the limit is the ruling of 23 Dec: two minutes, the whole match, a wait is a break at 10 s, and the window is not on', () => {
    expect([STALL_LIMIT_MS, BREAK_SILENT_MS, STALL_WINDOW_MS, STALL_BUCKET_MS, STALL_CHARGE_CAP_MS]).toEqual([120_000, 10_000, null, 10_000, 250]);
    expect([STALL_RULE.limitMs, STALL_RULE.replayMs, FORFEIT_MS]).toEqual([120_000, 120_000, 60_000]);
  });

  it('a seat that never acks at all, on an open socket, forfeits 60 s after its first load\'s 120 s, named, with the cause, and the other seat wins', () => {
    for (const holder of [0, 1] as const) {
      const st = room();
      const other: Seat = holder === 0 ? 1 : 0;
      const r = play(st, 50, 200_000, [other]);
      expect(r.stalledAt).not.toBeNull();
      // It has never acked, so the room takes it as still on its first load, which spends the allowance before the limit.
      expect(r.endedAt).toBe((r.stalledAt ?? 0) + 120_000 + 60_000);
      expect(st.replayUsedMs[holder]).toBe(120_000);
      expect(ended(r.fx)).toEqual([{ t: 'ended', reason: 'forfeit', seat: holder, cause: 'held' }]);
      expect([st.status, st.endedReason, st.surrendered, st.forfeitCause]).toEqual(['ended', 'forfeit', holder, 'held']);
      expect(st.stalledMs[holder]).toBe(60_000);
      expect(st.stalledMs[other]).toBe(0);
      expect(endedMsg(st)).toEqual({ t: 'ended', reason: 'forfeit', seat: holder, cause: 'held' });
      expect(recordOf(st)).toMatchObject({ reason: 'forfeit', winnerSeat: other, agreed: true });
    }
  });

  it('a tick before the limit, nothing; and the time is the match\'s total, not one stall\'s: 59 s, caught up, then 1 s more ends it', () => {
    const st = room();
    const first = play(st, 50, 2_000, [0, 1]);
    expect(first.stalledAt).toBeNull();   // two honest seats never stall the room
    const held = play(st, 2_050, 200_000, [0], WHOLE);
    const start = held.stalledAt ?? 0;
    // Run again from scratch to stop just short: 59 s of stall, then seat 1 catches up.
    const st2 = room();
    play(st2, 50, 2_000, [0, 1]);
    const a = play(st2, 2_050, start + 59_000, [0]);
    expect(a.endedAt).toBeNull();
    expect(st2.stalledMs[1]).toBe(59_000);
    const b = play(st2, start + 59_050, start + 59_050 + 10 * 60_000, [0, 1]);
    expect(b.endedAt).toBeNull();
    expect(st2.status).toBe('running');
    // The tick its ack ends the stall on is still a stalled tick (the ack arrives after it), and the frame that tick did
    // not mint costs its whole slot (50 ms more); then nothing more, ever.
    expect(st2.stalledMs[1]).toBe(59_100);   // caught up: the count stands, it is never paid back
    // Behind again: the room stalls after STALL_BEHIND_TICKS, and the match's 60th second ends it.
    const from = start + 59_100 + 10 * 60_000;
    const c = play(st2, from, from + 30_000, [0]);
    expect(c.endedAt).toBe((c.stalledAt ?? 0) + 900);
    expect(ended(c.fx)).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1, cause: 'held' }]);
    expect(held.endedAt).toBe(start + 60_000);
  });

  it('a pause never counts, whoever takes it: the stall time stands still through it and the limit moves by the pause', () => {
    for (const pauser of [0, 1] as const) {
      const st = room();
      play(st, 50, 2_000, [0, 1]);   // both load first: a seat that has acked nothing spends its allowance, not the count
      const r1 = play(st, 2_050, 40_000, [0]);
      const start = r1.stalledAt ?? 0;
      const before = st.stalledMs[1];
      expect(before).toBe(40_000 - start);
      seatMessage(st, pauser, { t: 'pause' }, 40_000, mint);
      const r2 = play(st, 40_050, 40_000 + PAUSE_MS - 50, [0]);
      expect(r2.endedAt).toBeNull();
      expect(st.stalledMs).toEqual([0, before]);
      // The pause ends by its clock; the room stalls on seat 1 again at once (it is still behind) and the rest is charged.
      const r3 = play(st, 40_000 + PAUSE_MS, 400_000, [0]);
      expect(r3.endedAt).toBe(40_000 + PAUSE_MS + (60_000 - before));
      expect(ended(r3.fx)).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1, cause: 'held' }]);
    }
  });

  it('a seat that acks just enough, just after each stall, to end it before the next tick is charged for every one of them', () => {
    // The stall it ends is 20 ms of every 100: charged only on the clock, it was never charged and the match ran at half speed.
    // Under the window too: the ack's charge must reach the buckets, or the window reads nothing.
    for (const rule of [WHOLE, WINDOW]) {
      const st = room();
      let endedAt: number | null = null;
      for (let t = 50; t <= 600_000 && endedAt === null; t += 50) {
        clockTick(st, t, rule);
        if (st.status === 'ended') { endedAt = t; break; }
        if (st.tick > 0) seatMessage(st, 0, { t: 'ack', tick: st.tick - 1 }, t, mint, rule);
        if (st.status === 'stalled' && st.stall?.seat === 1) seatMessage(st, 1, { t: 'ack', tick: st.tick - STALL_BEHIND_TICKS }, t + 20, mint, rule);
      }
      expect([st.status, st.endedReason, st.surrendered, st.forfeitCause]).toEqual(['ended', 'forfeit', 1, 'held']);
      expect(st.stalledMs).toEqual([0, 60_000]);
      expect(endedAt).toBeLessThan(400_000);
    }
  });

  it('a drop counts into the two minutes from its first moment; a reconnect inside its 60 s cancels the break, not the time', () => {
    const st = room();
    play(st, 50, 10_000, [0, 1]);
    seatGone(st, 1, 10_000);
    play(st, 10_050, 69_000, [0], STALL_RULE);
    seatJoin(st, 1, 'p1', 'Guest', 69_000, () => [], undefined, STALL_RULE);
    play(st, 69_050, 300_000, [0, 1], STALL_RULE);
    expect(st.status).toBe('running');
    expect(st.stalledMs).toEqual([0, 59_000]);
    expect(forfeitDueAt(st)).toBeNull();
  });

  it('both seats behind on the same ticks are both charged, so neither the seat order nor the stall\'s name decides: void', () => {
    const st = room();
    play(st, 50, 2_000, [0, 1]);
    const r = play(st, 2_050, 200_000, []);
    expect(st.stalledMs[0]).toBe(st.stalledMs[1]);
    expect(r.endedAt).toBe((r.stalledAt ?? 0) + 60_000);
    expect(ended(r.fx)).toEqual([{ t: 'ended', reason: 'void' }]);
  });

  it('a sandbox room (no winner to name) is never ended by it, and charges nothing', () => {
    const st = room(CONFIG);
    const r = play(st, 50, 10 * 60_000, [0]);
    expect(r.endedAt).toBeNull();
    expect(st.stalledMs).toEqual([0, 0]);
  });

  it('a long gap between two ticks (an eviction, a stopped clock) charges at most 250 ms, and a wake charges nothing', () => {
    const st = room();
    play(st, 50, 2_000, [0, 1]);   // both load first: a seat that has acked nothing spends its allowance, not the count
    const r = play(st, 2_050, 30_000, [0]);
    const at = st.stalledMs[1];
    expect(at).toBe(30_000 - (r.stalledAt ?? 0));
    clockTick(st, 40_000);
    expect(st.stalledMs[1]).toBe(at + STALL_CHARGE_CAP_MS);
    const stored = structuredClone(st);
    revive(stored, stored.tick, 90_000);
    expect(stored.stalledMs).toEqual(st.stalledMs);   // the count survives an eviction
    expect(stored.stallChargedAtMs).toBeNull();
  });

  it('the spent replay allowance reaches storage every 10 s of it too: an eviction gives back at most one step, and each seat writes at most 12 more times for it', () => {
    const changes = (from: number, to: number, set: (st: RoomState, ms: number) => void): number => {
      const st = room();
      let key = persistKey(st);
      let n = 0;
      for (let ms = from; ms <= to; ms += 50) {
        set(st, ms);
        const k = persistKey(st);
        if (k !== key) { n++; key = k; }
      }
      return n;
    };
    expect(changes(0, 120_000, (st, ms) => { st.replayUsedMs = [0, ms]; })).toBe(12);
    expect(changes(0, 600_000, (st, ms) => { st.replayUsedMs = [0, ms]; })).toBe(12);   // capped at the allowance
    expect(changes(0, 9_950, (st, ms) => { st.replayUsedMs = [ms, 0]; })).toBe(0);      // under one step: no write
    // An eviction mid-replay: the woken room keeps what was spent, less than one step short.
    const st = room();
    play(st, 50, 2_000, [0, 1]);
    seatJoin(st, 1, 'p1', 'Guest', 2_050);
    let saved = structuredClone(st);
    let key = persistKey(st);
    for (let t = 2_100; t <= 50_000; t += 50) {
      clockTick(st, t);
      if (st.tick > 0) seatMessage(st, 0, { t: 'ack', tick: st.tick - 1 }, t, mint);
      if (persistKey(st) !== key) { key = persistKey(st); saved = structuredClone(st); }
    }
    expect(st.replayUsedMs[1]).toBeGreaterThan(40_000);
    revive(saved, st.tick, 60_000);
    expect(st.replayUsedMs[1] - saved.replayUsedMs[1]).toBeLessThan(STALL_WRITE_STEP_MS);
  });

  it('L5: the count reaches storage every 10 s of it, so the worst match writes 22 more times, and a clean one none', () => {
    expect([REPLAY_ALLOWANCE_MS, STALL_WRITE_STEP_MS]).toEqual([120_000, 10_000]);
    /** The clock as `play` runs it, counting every change of the persisted key (each one is a storage write). */
    const writes = (st: RoomState, from: number, to: number, acking: readonly Seat[]): number => {
      let n = 0;
      let key = persistKey(st);
      for (let t = from; t <= to; t += 50) {
        clockTick(st, t);
        for (const seat of acking) if (st.seats[seat]?.connected && st.tick > 0) seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, t, mint);
        const k = persistKey(st);
        if (k !== key) { n++; key = k; }
      }
      return n;
    };
    const clean = room();
    // 25 minutes: the match cap; past it the room ends at its cap plus the margin (GH-3004), which is a write of its own.
    expect(writes(clean, 50, 25 * 60_000, [0, 1])).toBe(0);
    // The worst a match can do without ending: both seats held to just under the limit (two waits of 57 s each, each under
    // a break's 10 s + 60 s and together under the two minutes), each step written once.
    const worst = room();
    let n = writes(worst, 50, 2_000, [0, 1]);
    let at = 2_050;
    for (const holder of [1, 0, 1, 0] as const) {
      n += writes(worst, at, at + 59_000, [holder === 0 ? 1 : 0]);
      n += writes(worst, at + 59_050, at + 68_000, [0, 1]);
      at += 68_050;
    }
    n += writes(worst, at, 25 * 60_000, [0, 1]);
    expect(worst.status).toBe('running');
    expect(worst.stalledMs.every((ms) => ms > 110_000 && ms < 120_000)).toBe(true);
    expect(n).toBe(22);
    // Past the limit (only a window lets a seat get there) the steps stop: the writes are bounded by the limit, not the match.
    const past = room();
    past.stalledMs = [0, STALL_LIMIT_MS];
    const atLimit = persistKey(past);
    past.stalledMs = [0, 600_000];
    expect(persistKey(past)).toBe(atLimit);
    // ...and an eviction now loses at most one step of it.
    const stored = room();
    writes(stored, 50, 2_000, [0, 1]);
    let saved = structuredClone(stored);
    let key = persistKey(stored);
    for (let t = 2_050; t <= 50_000; t += 50) {
      clockTick(stored, t);
      if (stored.tick > 0) seatMessage(stored, 0, { t: 'ack', tick: stored.tick - 1 }, t, mint);
      if (persistKey(stored) !== key) { key = persistKey(stored); saved = structuredClone(stored); }
    }
    revive(saved, stored.tick, 60_000);
    expect(stored.stalledMs[1] - saved.stalledMs[1]).toBeLessThan(STALL_WRITE_STEP_MS);
    expect(saved.stalledMs[1]).toBeGreaterThanOrEqual(40_000);
  });

  it('a room stored before the rule wakes at nothing charged and no replay in force', () => {
    const st = room();
    play(st, 50, 20_000, [0]);
    const old = structuredClone(st) as Partial<RoomState>;
    delete old.stalledMs; delete old.stallBuckets; delete old.stallChargedAtMs; delete old.forfeitCause; delete old.replayTo; delete old.replayUsedMs; delete old.loaded;
    revive(old as RoomState, st.tick, 30_000);
    expect(old.loaded).toEqual([true, true]);   // nothing says it is loading, so nothing is waited for as a load
    expect([old.stalledMs, old.stallBuckets, old.stallChargedAtMs, old.forfeitCause, old.replayTo, old.replayUsedMs]).toEqual([[0, 0], [[], []], null, null, [null, null], [0, 0]]);
  });

  describe('the ruling of 23 Dec, sentence by sentence (under the room\'s own rule)', () => {
    const R = STALL_RULE;
    const msgsTo = (fx: Effect[], to: Seat | 'all') => sends(fx).filter((x) => x.to === to).map((x) => x.msg);

    it('"each break keeps its 60 s": a drop loses 60 s after it, named, with no cause, and the other seat wins', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1], R);
      seatGone(st, 1, 2_050, R);
      const r = play(st, 2_100, 200_000, [0], R);
      expect(r.endedAt).toBe(2_050 + FORFEIT_MS);
      expect(ended(r.fx)).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1 }]);
    });

    it('"a connection that goes silent counts as a break after 10 s": one wait loses 10 s + 60 s after it began, as a break, whatever else the seat sends', () => {
      for (const holder of [0, 1] as const) {
        const st = room();
        const other: Seat = holder === 0 ? 1 : 0;
        play(st, 50, 2_000, [0, 1], R);
        let begun: number | null = null;
        let endedAt: number | null = null;
        const fx: Effect[] = [];
        for (let t = 2_050; t <= 200_000 && endedAt === null; t += 50) {
          const tick = clockTick(st, t, R);
          fx.push(...tick);
          if (begun === null && sends(tick).some((x) => x.msg.t === 'stall')) begun = t;
          if (st.status === 'ended') { endedAt = t; break; }
          if (st.tick > 0) fx.push(...seatMessage(st, other, { t: 'ack', tick: st.tick - 1 }, t, mint, R));
          // "Whatever else it sends": the silent seat chats every second and pings, and acks nothing.
          if (t % 1_000 === 0) fx.push(...seatMessage(st, holder, { t: 'chat', text: 'still here' }, t, mint, R));
        }
        expect(begun).not.toBeNull();
        expect(endedAt).toBe((begun ?? 0) + BREAK_SILENT_MS + FORFEIT_MS);
        expect(ended(fx)).toEqual([{ t: 'ended', reason: 'forfeit', seat: holder }]);
        expect([st.endedReason, st.surrendered, st.forfeitCause]).toEqual(['forfeit', holder, null]);
        // Under the two minutes: the break ended it (the tick it ended on reads the forfeit before it charges its slot).
        expect(st.stalledMs[holder]).toBe(69_950);
        // The other seat was told once, at 10 s, with its 60 s; the silent seat itself is told nothing of it.
        const told = msgsTo(fx, other).filter((m) => m.t === 'dropped');
        expect(told).toEqual([{ t: 'dropped', seat: holder, remainingMs: FORFEIT_MS }]);
        expect(msgsTo(fx, holder).filter((m) => m.t === 'dropped')).toEqual([]);
      }
    });

    it('a wait of 9.95 s is no break: nothing is told, and when it ends the next wait starts its own clock', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1], R);
      const a = play(st, 2_050, 6_000, [0], R);
      expect(a.stalledAt).not.toBeNull();
      const begun = a.stalledAt ?? 0;
      const b = play(st, 6_050, begun + BREAK_SILENT_MS - 50, [0], R);
      expect(sends([...a.fx, ...b.fx]).filter((x) => x.msg.t === 'dropped')).toEqual([]);
      expect(breakAtMs(st, 1)).toBe(begun + BREAK_SILENT_MS);
      const c = play(st, begun + BREAK_SILENT_MS, begun + BREAK_SILENT_MS, [0], R);
      expect(sends(c.fx).filter((x) => x.msg.t === 'dropped').map((x) => x.to)).toEqual([0]);
      // Caught up: the wait is over, the other seat is told it is back, and the clock has nothing to run.
      const d = play(st, begun + BREAK_SILENT_MS + 50, begun + BREAK_SILENT_MS + 2_000, [0, 1], R);
      expect(msgsTo(d.fx, 0)).toContainEqual({ t: 'back', seat: 1 });
      expect([breakAtMs(st, 1), forfeitDueAt(st)]).toEqual([null, null]);
    });

    it('a seat silent 30 s that then drops does not start its 60 s again: the break began 10 s into the wait', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1], R);
      const a = play(st, 2_050, 32_000, [0], R);
      const begun = a.stalledAt ?? 0;
      seatGone(st, 1, 32_010, R);
      const b = play(st, 32_050, 200_000, [0], R);
      expect(b.endedAt).toBe(begun + BREAK_SILENT_MS + FORFEIT_MS);
      expect(ended(b.fx)).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1 }]);
    });

    it('"all breaks of one player together get 2 minutes a match": three drops of 50 s, each back inside its 60 s, lose in the third', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1], R);
      let at = 2_050;
      for (const k of [0, 1]) {
        seatGone(st, 1, at, R);
        play(st, at + 50, at + 49_950, [0], R);
        seatJoin(st, 1, 'p1', 'Guest', at + 50_000, () => [], undefined, R);
        play(st, at + 50_050, at + 60_000, [0, 1], R);
        expect([st.status, k]).toEqual(['running', k]);
        at += 60_050;
      }
      expect(st.stalledMs[1]).toBe(100_000);
      const gone = seatGone(st, 1, at, R);
      // The other seat's countdown is what is left of the two minutes, not of the break.
      expect(msgsTo(gone, 'all')).toContainEqual({ t: 'dropped', seat: 1, remainingMs: 20_000 });
      const r = play(st, at + 50, at + 200_000, [0], R);
      expect(r.endedAt).toBe(at + 20_000);
      expect(ended(r.fx)).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1, cause: 'held' }]);
      expect(st.stalledMs[1]).toBe(STALL_LIMIT_MS);
    });

    it('"whoever uses it up loses": short waits that are never a break add up to the two minutes, and the other seat wins', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1], R);
      let at = 2_050;
      let endedAt: number | null = null;
      while (endedAt === null && at < 2_000_000) {
        const held = play(st, at, at + 8_000, [0], R);   // a wait of about 6 s: never a break
        endedAt = held.endedAt;
        if (endedAt !== null) break;
        play(st, at + 8_050, at + 9_000, [0, 1], R);
        at += 9_050;
      }
      expect([st.endedReason, st.surrendered, st.forfeitCause, st.stalledMs[1]]).toEqual(['forfeit', 1, 'held', STALL_LIMIT_MS]);
      expect(recordOf(st)).toMatchObject({ reason: 'forfeit', winnerSeat: 0 });
    });

    it('a pause holds a wait\'s clock still: the other seat\'s countdown goes for the pause and comes back with what was left', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1], R);
      const a = play(st, 2_050, 22_000, [0], R);
      const begun = a.stalledAt ?? 0;
      const waited = 22_000 - begun;
      expect(sends(a.fx).filter((x) => x.msg.t === 'dropped')).toHaveLength(1);
      const p = seatMessage(st, 0, { t: 'pause' }, 22_000, mint, R);
      expect(msgsTo(p, 0)).toContainEqual({ t: 'back', seat: 1 });
      const b = play(st, 22_050, 22_000 + PAUSE_MS - 50, [0], R);
      expect(b.endedAt).toBeNull();
      // After the pause: still behind, so the wait resumes where it stood, and is told again with what is left of its 60 s.
      const c = play(st, 22_000 + PAUSE_MS, 400_000, [0], R);
      expect(msgsTo(c.fx, 0).filter((m) => m.t === 'dropped')).toEqual([{ t: 'dropped', seat: 1, remainingMs: BREAK_SILENT_MS + FORFEIT_MS - waited - 50 }]);
      expect(c.endedAt).toBe(begun + PAUSE_MS + BREAK_SILENT_MS + FORFEIT_MS);
      expect(ended(c.fx)).toEqual([{ t: 'ended', reason: 'forfeit', seat: 1 }]);
    });

    it('text 4: the other seat is told how far a rejoining seat has loaded the match, in steps of 5 percent, and no more', () => {
      const st = room();
      play(st, 50, 60_000, [0, 1], R);
      const to = st.tick;
      seatJoin(st, 1, 'p1', 'Guest', 60_000, () => [], undefined, R);
      const fx: Effect[] = [];
      let replayed = -1;
      for (let t = 60_050; t <= 120_000 && st.replayTo[1] !== null; t += 50) {
        fx.push(...clockTick(st, t, R));
        if (st.tick > 0) fx.push(...seatMessage(st, 0, { t: 'ack', tick: st.tick - 1 }, t, mint, R));
        // The rejoining seat loads 5 ticks a slot (12 s for the minute) and acks as an honest client does (every ACK_EVERY ticks).
        for (let k = 0; k < 5 && replayed < to - 1; k++) {
          replayed++;
          if (replayed % ACK_EVERY === ACK_EVERY - 1) fx.push(...seatMessage(st, 1, { t: 'ack', tick: replayed }, t, mint, R));
        }
        if (replayed >= to - 1) fx.push(...seatMessage(st, 1, { t: 'ack', tick: st.tick - 1 }, t, mint, R));
      }
      const told = sends(fx).filter((x) => x.msg.t === 'stall').map((x) => (x.msg as { replay?: number }).replay);
      expect(told[0]).toBeGreaterThanOrEqual(0);
      expect(told.every((p) => p !== undefined)).toBe(true);
      for (let i = 1; i < told.length; i++) expect((told[i] ?? 0) - (told[i - 1] ?? 0)).toBeGreaterThanOrEqual(REPLAY_TOLD_STEP);
      expect(told.length).toBeLessThanOrEqual(100 / REPLAY_TOLD_STEP + 1);
      expect(told.length).toBeGreaterThan(10);
      expect(st.stalledMs[1]).toBe(0);
      // From a snapshot, it counts from the snapshot's tick.
      st.replayTo[1] = 1_000; st.replayFrom[1] = 600; st.replayAt[1] = 799;
      expect(replayPct(st, 1)).toBe(50);
    });
  });

  describe('a seat that calls itself a bot opposite a human: no result (the ruling of 23 Dec)', () => {
    const kinds = (k0: 'human' | 'bot', k1: 'human' | 'bot'): MatchConfig => ({ ...VERSUS, seats: [{ ...VERSUS.seats[0], kind: k0 }, { ...VERSUS.seats[1], kind: k1 }] });
    it('bot against human, either seat: no record, so the human leaves without a loss; two humans or two bots are recorded', () => {
      for (const [k0, k1, recorded] of [['bot', 'human', false], ['human', 'bot', false], ['human', 'human', true], ['bot', 'bot', true]] as const) {
        const st = room(kinds(k0, k1));
        play(st, 50, 2_000, [0, 1]);
        seatMessage(st, k0 === 'human' ? 0 : 1, { t: 'bye' }, 2_050, mint);
        expect(st.endedReason).toBe('left');
        expect(recordOf(st) !== null).toBe(recorded);
      }
    });
  });

  describe('H1: a rejoin\'s replay comes out of one allowance for the whole match, then is charged', () => {
    /** Seat 1 rejoins at `at` (a reload replaces the socket; a reconnect comes back after a drop), replays for `replayMs`
     *  (the room waits on it, it acks nothing), then acks up to the room. Seat 0 acks throughout. */
    const rejoin = (st: RoomState, at: number, replayMs: number, how: 'reload' | 'reconnect', rule: StallRule = WHOLE) => {
      if (how === 'reconnect') { seatGone(st, 1, at - 3_000); play(st, at - 2_950, at - 50, [0], rule); }
      seatJoin(st, 1, 'p1', 'Guest', at, () => [], undefined, rule);
      const a = play(st, at + 50, at + replayMs, [0], rule);
      if (a.endedAt !== null) return a.endedAt;
      return play(st, at + replayMs + 50, at + replayMs + 5_000, [0, 1], rule).endedAt;
    };

    it('an honest reload at minute 15 that keeps the room waiting 90 s costs nothing; with no allowance it forfeits', () => {
      for (const how of ['reload', 'reconnect'] as const) {
        const st = room();
        play(st, 50, 15 * 60_000, [0, 1]);
        expect(rejoin(st, 15 * 60_000 + 50, 90_000, how)).toBeNull();
        expect(st.status).toBe('running');
        // A reload costs nothing; a reconnect's 3 s drop before it counts, as every drop does (the ruling of 23 Dec).
        expect(st.stalledMs[1]).toBe(how === 'reload' ? 0 : 3_000);
        expect(st.replayUsedMs[1]).toBeGreaterThan(80_000);
        expect(st.replayTo).toEqual([null, null]);
        const none = room();
        play(none, 50, 15 * 60_000, [0, 1]);
        expect(rejoin(none, 15 * 60_000 + 50, 90_000, how, { ...WHOLE, replayMs: 0 })).not.toBeNull();
        expect([none.endedReason, none.surrendered, none.forfeitCause]).toEqual(['forfeit', 1, 'held']);
      }
    });

    it('reloading again and again spends the allowance once, and the replays after it are charged until the forfeit', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1]);
      let at = 2_050;
      let endedAt: number | null = null;
      for (let k = 0; k < 20 && endedAt === null; k++) {
        endedAt = rejoin(st, at, 25_000, 'reload');
        at += 31_000;
      }
      expect([st.endedReason, st.surrendered, st.forfeitCause]).toEqual(['forfeit', 1, 'held']);
      expect(st.replayUsedMs[1]).toBe(120_000);
      expect(st.stalledMs[1]).toBe(60_000);
    });

    it('the ruling of 23 Dec: past the reload allowance, the wait counts into the same two minutes as the breaks', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1]);
      // 70.1 s of drops first (two of 35.05 s, each cancelled by a reconnect inside its 60 s)...
      for (const at of [2_050, 60_050]) {
        seatGone(st, 1, at, STALL_RULE);
        play(st, at + 50, at + 35_000, [0], STALL_RULE);
        seatJoin(st, 1, 'p1', 'Guest', at + 35_050, () => [], undefined, STALL_RULE);
        play(st, at + 35_100, at + 40_000, [0, 1], STALL_RULE);
      }
      expect(st.status).toBe('running');
      const drops = st.stalledMs[1];
      expect(drops).toBe(70_100);
      // ...then reloads: the allowance first, then the other 49.9 s of the two minutes.
      let at = 120_000;
      const live = (): boolean => st.status !== 'ended';
      while (live() && at < 2_000_000) {
        seatJoin(st, 1, 'p1', 'Guest', at, () => [], undefined, STALL_RULE);
        play(st, at + 50, at + 9_000, [0], STALL_RULE);
        if (live()) play(st, at + 9_050, at + 10_000, [0, 1], STALL_RULE);
        at += 10_050;
      }
      expect([st.endedReason, st.surrendered, st.forfeitCause]).toEqual(['forfeit', 1, 'held']);
      expect([st.replayUsedMs[1], st.stalledMs[1]]).toEqual([120_000, 120_000]);
    });

    it('the replay ends at the tick it rejoined at: a stall after that is charged as any other', () => {
      const st = room();
      play(st, 50, 60_000, [0, 1]);
      expect(rejoin(st, 60_050, 10_000, 'reload')).toBeNull();
      const used = st.replayUsedMs[1];
      expect(used).toBeGreaterThan(0);
      const r = play(st, 75_100, 300_000, [0]);
      expect(r.endedAt).toBe((r.stalledAt ?? 0) + 60_000);
      expect(st.replayUsedMs[1]).toBe(used);
    });

    it('the ack that ends a replay between two clock ticks ends it with that slice still free', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1]);
      seatJoin(st, 1, 'p1', 'Guest', 2_050);
      play(st, 2_100, 12_000, [0]);
      expect(st.status).toBe('stalled');
      seatMessage(st, 1, { t: 'ack', tick: st.tick - 1 }, 12_040, mint);
      expect(st.replayTo[1]).toBeNull();
      expect(st.stalledMs[1]).toBe(0);
      play(st, 12_050, 20_000, [0, 1]);
      expect(st.stalledMs[1]).toBe(0);
    });

    it('the stall before the rejoin stays charged: a seat cannot reload away the time it already held the match', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1]);
      const held = play(st, 2_050, 32_000, [0]);
      const before = st.stalledMs[1];
      expect(before).toBe(32_000 - (held.stalledAt ?? 0));
      seatJoin(st, 1, 'p1', 'Guest', 32_020);
      expect(st.stalledMs[1]).toBe(before + 20);
      play(st, 32_050, 40_000, [0, 1]);
      expect(st.stalledMs[1]).toBe(before + 20);
    });

    it('a wake ends every replay (both seats wake caught up) and keeps what the allowance has spent', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1]);
      seatJoin(st, 1, 'p1', 'Guest', 2_050);
      play(st, 2_100, 30_000, [0]);
      const stored = structuredClone(st);
      revive(stored, stored.tick, 40_000);
      expect(stored.replayTo).toEqual([null, null]);
      expect(stored.replayUsedMs).toEqual(st.replayUsedMs);
      // The frame slot is memory: a woken room starts it again, owed by nobody.
      expect(st.slotHeld).toEqual([1]);
      expect([stored.slotHeld, stored.slotReplaying, stored.slotHeldMs, stored.lastClockMs]).toEqual([[], [false, false], [0, 0], null]);
      expect(st.replayUsedMs[1]).toBeGreaterThan(20_000);
    });
  });

  describe('a held frame costs its whole slot: a stall a seat ends 2 ms in still lost the other seat a frame', () => {
    /** Seat 1 lets itself fall exactly 40 ticks behind, stalls the room, then acks 2 ms later just enough to end the stall:
     *  every other frame slot is lost. Seat 0 acks every frame. */
    const nibble = (st: RoomState, from: number, to: number) => {
      let lost = 0;
      for (let t = from; t <= to; t += 50) {
        clockTick(st, t);
        if (st.status === 'ended') return { endedAt: t, lost };
        if (st.status === 'stalled') {
          lost++;
          seatMessage(st, 1, { t: 'ack', tick: st.tick - STALL_BEHIND_TICKS }, t + 2, mint);
        }
        if (st.tick > 0) seatMessage(st, 0, { t: 'ack', tick: st.tick - 1 }, t + 1, mint);
      }
      return { endedAt: null, lost };
    };

    it('nibbling one frame in two forfeits after 2,400 lost frames (120 s of them), not after 30,000: no wait of it is ever a break', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1]);
      const r = nibble(st, 2_050, 600_000);
      expect(r.endedAt).not.toBeNull();
      expect([st.endedReason, st.surrendered, st.forfeitCause, st.stalledMs[1]]).toEqual(['forfeit', 1, 'held', 120_000]);
      expect(r.lost).toBe(2_400);
    });

    it('a seat that drops mid-slot is charged up to its drop, and from there for the drop itself (the ruling of 23 Dec)', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1]);
      const r = play(st, 2_050, 10_000, [0]);
      expect(r.stalledAt).not.toBeNull();
      const before = st.stalledMs[1];
      seatGone(st, 1, 10_010);
      play(st, 10_050, 12_000, [0]);
      expect(st.stalledMs[1]).toBe(before + 2_000);
    });

    it('a pause that starts mid-slot charges the stall up to the pause, as a report or a drop does', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1]);
      const r = play(st, 2_050, 10_000, [0]);
      expect(r.stalledAt).not.toBeNull();
      const before = st.stalledMs[1];
      seatMessage(st, 0, { t: 'pause' }, 10_030, mint);
      play(st, 10_050, 12_000, [0]);
      expect(st.stalledMs[1]).toBe(before + 30);
    });

    it('a drop is charged under the room\'s rule: with no allowance, a replaying seat\'s last slice goes on its count', () => {
      const none: StallRule = { ...STALL_RULE, replayMs: 0 };
      const st = room();
      play(st, 50, 2_000, [0, 1]);
      seatJoin(st, 1, 'p1', 'Guest', 2_010, () => [], undefined, none);
      for (let t = 2_050; t <= 10_000; t += 50) { clockTick(st, t, none); if (st.tick > 0) seatMessage(st, 0, { t: 'ack', tick: st.tick - 1 }, t, mint, none); }
      expect(st.status).toBe('stalled');
      const before = st.stalledMs[1];
      seatGone(st, 1, 10_030, none);
      expect([st.stalledMs[1], st.replayUsedMs[1]]).toEqual([before + 30, 0]);
    });

    it('a steady stall is charged as before: the slot floor adds nothing when the clock charged the slot already', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1]);
      const r = play(st, 2_050, 200_000, [0]);
      expect(r.endedAt).toBe((r.stalledAt ?? 0) + 60_000);
    });
  });

  describe('the end of the match: a seat that has reported its result is never charged, and a seat that runs past it without reporting it voids the match', () => {
    const overAt = (st: RoomState, seat: Seat, t: number): number => { const tick = Math.floor(st.tick / 20) * 20 - 1; /* the newest hash tick the room has minted */ seatMessage(st, seat, { t: 'over', tick }, t, mint); return tick; };

    it('seat 0 reports the end and stops; seat 1 runs on past it without reporting it: one of them lies, the room cannot tell which, and the match is void at that ack', () => {
      const st = room();
      play(st, 50, 600_000, [0, 1]);
      const tick = overAt(st, 0, 600_010);
      expect(st.over[0]).toBe(tick);
      const r = play(st, 600_050, 800_000, [1]);
      expect(r.endedAt).toBe(600_100);   // its ack at 600,050 is the reported tick itself; the next is past it
      expect(ended(r.fx)).toEqual([{ t: 'ended', reason: 'void' }]);
      expect([st.endedReason, st.surrendered, st.stalledMs, recordOf(st)]).toEqual(['void', null, [0, 0], null]);
    });

    it('a forged end (the second review\'s finding A): seat 1 reports one mid-match and stops; the honest seat plays on and is never charged, and the match is void, not won', () => {
      const st = room();
      play(st, 50, 300_000, [0, 1]);
      overAt(st, 1, 300_010);
      const r = play(st, 300_050, 500_000, [0]);
      expect(r.endedAt).not.toBeNull();
      expect(r.endedAt).toBeLessThanOrEqual(300_100);
      expect([st.endedReason, st.surrendered, st.stalledMs, recordOf(st)]).toEqual(['void', null, [0, 0], null]);
    });

    it('a forged end sent from a stall the forger made: it holds the honest seat no longer, the room runs on and the match is void', () => {
      // The security read of 23 Dec: seat 1 stops acking, the room stalls on it, and it reports the end at the last minted
      // tick, which the honest seat's acks (clamped to that tick) could never pass. Waited on and never charged, it held the
      // honest seat for the room's six hours; leaving would record the forger's claimed win.
      const st = room();
      play(st, 50, 18_000, [0, 1]);
      const r = play(st, 18_050, 22_000, [0]);
      expect(r.stalledAt).not.toBeNull();
      expect(st.status).toBe('stalled');
      seatMessage(st, 1, { t: 'over', tick: st.tick - 1, result: { winner: 1, by: 'annihilation' } }, 22_010, mint);
      expect(st.over[1]).toBe(st.tick - 1);   // the room took the report
      const after = play(st, 22_050, 7_200_000, [0]);
      expect(after.endedAt).not.toBeNull();
      expect(after.endedAt).toBeLessThanOrEqual(22_200);
      expect([st.endedReason, st.surrendered, recordOf(st)]).toEqual(['void', null, null]);
    });

    it('two reports that disagree, then an ack past the earlier one: void, as any other contradiction (it no longer hangs unsettled)', () => {
      const st = room();
      play(st, 50, 600_000, [0, 1]);
      const t0 = overAt(st, 0, 600_010);
      seatMessage(st, 1, { t: 'over', tick: t0 - 20 }, 600_020, mint);   // the hash tick before
      expect([st.over, st.closeAtMs]).toEqual([[t0, t0 - 20], null]);
      seatMessage(st, 0, { t: 'ack', tick: t0 }, 600_030, mint);   // past seat 1's end
      expect([st.status, st.endedReason, recordOf(st)]).toEqual(['ended', 'void', null]);
    });

    it('two agreeing reports arm the close, and nothing after them voids the match', () => {
      const st = room();
      play(st, 50, 600_000, [0, 1]);
      const tick = overAt(st, 0, 600_010);
      overAt(st, 1, 600_020);
      play(st, 600_050, 601_000, []);   // the room mints on past the end
      expect(st.tick - 1).toBeGreaterThan(tick + 10);
      seatMessage(st, 1, { t: 'ack', tick: tick + 10 }, 601_010, mint);
      expect([st.status, st.endedReason, st.closeAtMs]).toEqual(['running', null, 600_020 + OVER_CLOSE_MS]);
    });

    it('an ack AT the reported tick is the honest one, and the room reads the ack it is sent, not an ack a wake took as caught up', () => {
      const st = room();
      play(st, 50, 600_000, [0, 1]);
      play(st, 600_050, 601_000, [0]);   // seat 1 a second behind: under the stall's 40 ticks
      const tick = overAt(st, 0, 601_010);
      expect(st.seats[1]?.lastAck).toBeLessThan(tick);
      play(st, 601_050, 604_000, []);
      // An eviction: the woken room takes both seats as caught up, past the reported end.
      const woken = structuredClone(st);
      revive(woken, st.tick, 610_000);
      expect(woken.seats[1]?.lastAck).toBeGreaterThan(tick);
      seatMessage(woken, 1, { t: 'ack', tick }, 610_010, mint);
      seatMessage(woken, 1, { t: 'over', tick }, 610_020, mint);
      expect([woken.status, woken.endedReason]).toEqual(['running', null]);
      expect(woken.closeAtMs).toBe(610_020 + OVER_CLOSE_MS);
    });

    it('a seat held behind up to its report is charged up to the report itself, the slice between two clock ticks included', () => {
      const st = room();
      play(st, 50, 600_000, [0, 1]);
      const r = play(st, 600_050, 610_000, [1]);   // seat 0 falls behind and holds the room
      expect(r.stalledAt).not.toBeNull();
      const before = st.stalledMs[0];
      expect(before).toBeGreaterThan(5_000);
      overAt(st, 0, 610_040);
      expect(st.stalledMs[0]).toBe(before + 40);
      // ...and not a millisecond more: the rest of that slot is not topped up once it has reported.
      play(st, 610_050, 620_000, [1]);
      expect(st.stalledMs[0]).toBe(before + 40);
    });

    it('both report the same end and stop: nobody is charged and nobody forfeits', () => {
      const st = room();
      play(st, 50, 600_000, [0, 1]);
      overAt(st, 0, 600_010);
      overAt(st, 1, 600_020);
      const r = play(st, 600_050, 800_000, []);
      expect(ended(r.fx).filter((m) => m.t === 'ended' && m.reason === 'forfeit')).toEqual([]);
      expect(st.stalledMs).toEqual([0, 0]);
    });

    it('a seat still catching up when the other reports the end is charged for being behind, as at any other time; the reporter is not', () => {
      const st = room();
      play(st, 50, 600_000, [0, 1]);
      overAt(st, 0, 600_010);
      play(st, 600_050, 630_000, []);   // seat 1 acks nothing for 30 s: behind, not past the end
      expect(st.stalledMs[0]).toBe(0);
      expect(st.stalledMs[1]).toBeGreaterThan(25_000);
    });
  });

  describe('the window (the manager\'s proposal to the lead: one constant, both ways tested)', () => {
    /** 40 s held, `gapMs` of honest play, then held again until it ends or `tailMs` passes. */
    const history = (rule: StallRule, gapMs: number, tailMs = 120_000) => {
      const st = room();
      play(st, 50, 2_000, [0, 1], rule);
      const a = play(st, 2_050, 2_000 + 40_000, [0], rule);
      expect(a.stalledAt).not.toBeNull();
      const caught = 2_000 + 40_050;
      play(st, caught, caught + gapMs, [0, 1], rule);
      const firstStall = st.stalledMs[1];
      expect(firstStall).toBeGreaterThan(30_000);
      const b = play(st, caught + gapMs + 50, caught + gapMs + tailMs, [0], rule);
      return { st, firstStall, b };
    };

    it('the whole match: 40 s, twenty minutes of honest play, then 20 s more ends it', () => {
      const { firstStall, b } = history(WHOLE, 20 * 60_000);
      expect(b.endedAt).toBe((b.stalledAt ?? 0) + 60_000 - firstStall);
    });

    it('with a 15-minute window: the same history does NOT end it then; only a full 60 s inside the window does', () => {
      const { st, b } = history(WINDOW, 20 * 60_000);
      expect(b.endedAt).toBe((b.stalledAt ?? 0) + 60_000);
      expect(st.stalledMs[1]).toBeGreaterThan(60_000);   // the match total is still kept, for the record
    });

    it('with a 15-minute window, stalls five minutes apart still add up', () => {
      const { firstStall, b } = history(WINDOW, 5 * 60_000);
      expect(b.endedAt).toBe((b.stalledAt ?? 0) + 60_000 - firstStall);
    });

    it('the window keeps no more buckets than it can count', () => {
      // A limit nobody reaches, so the room lives through 30 long stalls (35 minutes, inside the room's own end at its match cap
      // plus the margin) and the buckets pile up if nothing prunes them.
      const BIG: StallRule = { limitMs: 10 * 60 * 60_000, windowMs: WINDOW.windowMs, replayMs: 0 };
      const st = room();
      play(st, 50, 2_000, [0, 1], BIG);
      for (let k = 0; k < 30; k++) {
        const from = 2_050 + k * 70_000;
        play(st, from, from + 40_000, [0], BIG);
        play(st, from + 40_050, from + 69_950, [0, 1], BIG);
      }
      expect(st.status).toBe('running');
      // 30 stalls of about 38 s: well over the 91 buckets the window may keep, so the bound below fails without the pruning.
      expect(st.stalledMs[1]).toBeGreaterThan(30 * 35_000);
      expect(st.stallBuckets[1].length).toBeLessThanOrEqual(15 * 60_000 / STALL_BUCKET_MS + 1);
      expect(st.stallBuckets[0]).toEqual([]);
    });

    it('it reads up to one bucket short, never more than the truth', () => {
      const st = room();
      play(st, 50, 2_000, [0, 1], WINDOW);
      play(st, 2_050, 50_000, [0], { limitMs: 10 * 60 * 60_000, windowMs: WINDOW.windowMs, replayMs: 0 });
      const now = 50_000;
      expect(stalledFor(st, 1, now, WINDOW)).toBe(st.stalledMs[1]);
      const later = 2_000 + 15 * 60_000 + 25_000;   // the window's start is 25 s past the stall's: 25 s of it has gone
      const read = stalledFor(st, 1, later, WINDOW);
      expect(read).toBeLessThanOrEqual(st.stalledMs[1] - 23_000);
      expect(read).toBeGreaterThanOrEqual(st.stalledMs[1] - 23_000 - STALL_BUCKET_MS);
    });
  });
});

describe('GH-2958 part 2: every room has a hard end, whoever holds both seats (the manager, 24 Dec 2026)', () => {
  const VERSUS: MatchConfig = { ...CONFIG, mode: 'versus', seats: [CONFIG.seats[0], { ...CONFIG.seats[1], side: 1 }] };
  // 35 minutes, the longest match a map gives (Rujm Sawda's cap); 25 is the default.
  const LONG: MatchConfig = { ...VERSUS, map: 'rujm_sawda' };
  const PACED: MatchConfig = {
    ...VERSUS,
    seats: [{ ...VERSUS.seats[0], kind: 'bot' }, { ...VERSUS.seats[1], kind: 'bot' }],
    pace: { kind: 'paced', roundTicks: 20, roundWallMs: 600_000 },
  };
  const started = (config: MatchConfig, at = 0): RoomState => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    seatMessage(st, 0, { t: 'ready' }, at, () => config);
    seatMessage(st, 1, { t: 'ready' }, at, () => config);
    return st;
  };
  const endedMsgs = (fx: Effect[]) => sends(fx).filter((x) => x.msg.t === 'ended').map((x) => x.msg);
  /** The clock every 50 ms over [from, to], each seat in `acking` acking every frame; stops at the room's end. */
  const run = (st: RoomState, from: number, to: number, acking: readonly Seat[]): { endedAt: number | null; fx: Effect[] } => {
    const out: Effect[] = [];
    for (let t = from; t <= to; t += 50) {
      out.push(...clockTick(st, t));
      if (st.status === 'ended') return { endedAt: t, fx: out };
      for (const seat of acking) if (st.seats[seat]?.connected && st.tick > 0) out.push(...seatMessage(st, seat, { t: 'ack', tick: st.tick - 1 }, t, mint));
    }
    return { endedAt: null, fx: out };
  };

  it('the ends, in minutes: a lobby 30; a match 53 on a 25-minute map, 58 in a flag set-up room, 63 on a 35-minute map; a deployed paced one no more', () => {
    expect([LOBBY_MAX_MS, WALL_SLACK_MS, DEPLOYED_CLOCK]).toEqual([1_800_000, 600_000, { tickMs: 50, pacedWaitMs: 0 }]);
    // 31,200 ticks of 50 ms (25 minutes and the 60 s margin), 540 s of pauses, 240 s of waits, 240 s of reloads, 600 s over.
    expect(matchWallMs(VERSUS)).toBe(3_180_000);
    expect(matchWallMs({ ...VERSUS, map: 'wadi_tarfan', winMode: 'flag', flagSetup: true })).toBe(3_480_000);
    expect(matchWallMs(LONG)).toBe(3_780_000);
    expect(matchWallMs(PACED)).toBe(3_180_000);
    // The local relay's faster clock mints the same ticks sooner; the waits stay wall time.
    expect(matchWallMs(VERSUS, { tickMs: 2, pacedWaitMs: 0 })).toBe(1_682_400);
    // Each seat's two minutes of waits are the whole match's only while stalls count over the whole match. A stall window
    // would let waits repeat without limit, and this end would void honest long matches: change both together.
    expect(STALL_WINDOW_MS).toBeNull();
  });

  it('the arena\'s relay gives a paced room its six hours, as before: the share of round waits is the room\'s option', () => {
    const arena = { tickMs: 2, pacedWaitMs: ROOM_TTL_MS };
    // 31,200 ticks at 2 ms, 1,620,000 ms of the seats' time, and the six hours.
    expect(matchWallMs(PACED, arena)).toBe(23_282_400);
    const st = started(PACED);
    expect(roomDeadlineMs(st, arena)).toBe(ROOM_TTL_MS);
    expect(expire(st, ROOM_TTL_MS, arena)).toEqual([]);
    expect(endedMsgs(expire(st, ROOM_TTL_MS + 1, arena))).toEqual([{ t: 'ended', reason: 'void' }]);
    // A realtime room on the same relay keeps its own end: the option is for round waits only.
    expect(roomDeadlineMs(started(VERSUS), arena)).toBe(1_682_400);
  });

  it('a lobby nobody starts ends 30 minutes after the room was made, as expired, with both seats in it', () => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    seatMessage(st, 0, { t: 'ready' }, 60_000, mint);
    expect(expire(st, 1_800_000)).toEqual([]);
    expect(st.status).toBe('lobby');
    expect(endedMsgs(expire(st, 1_800_001))).toEqual([{ t: 'ended', reason: 'expired' }]);
    expect(st.status).toBe('ended');
    expect(st.endedReason).toBe('expired');
  });

  it('a lobby that starts inside its 30 minutes is a match from then, on the match\'s end and not the lobby\'s', () => {
    const st = started(VERSUS, 1_790_000);
    expect(st.status).toBe('running');
    expect(expire(st, 1_800_001)).toEqual([]);
    expect(st.status).toBe('running');
  });

  it('two reports of the end on different ticks void the match at once, with no result', () => {
    const st = started(VERSUS);
    run(st, 50, 3_000, []);
    expect(st.tick).toBe(40);   // nobody acks: the room stalls 40 ticks in
    seatMessage(st, 0, { t: 'over', tick: 19, result: { winner: 0, by: 'annihilation' } }, 3_000, mint);
    expect(st.status).not.toBe('ended');
    const fx = seatMessage(st, 1, { t: 'over', tick: 39, result: { winner: 0, by: 'annihilation' } }, 3_000, mint);
    expect(st.endedReason).toBe('void');
    expect(endedMsgs(fx)).toEqual([{ t: 'ended', reason: 'void' }]);
    expect(fx.filter((e) => e.kind === 'shut')).toEqual([{ kind: 'shut', seat: 0 }, { kind: 'shut', seat: 1 }]);
    expect(recordOf(st)).toBeNull();
  });

  it('two reports on the same tick with different results void it too; two that agree still close it as over', () => {
    const differ = started(VERSUS);
    run(differ, 50, 3_000, []);
    seatMessage(differ, 0, { t: 'over', tick: 39, result: { winner: 0, by: 'annihilation' } }, 3_000, mint);
    const fx = seatMessage(differ, 1, { t: 'over', tick: 39, result: { winner: 1, by: 'annihilation' } }, 3_000, mint);
    expect(differ.endedReason).toBe('void');
    expect(endedMsgs(fx)).toEqual([{ t: 'ended', reason: 'void' }]);
    const agree = started(VERSUS);
    run(agree, 50, 3_000, []);
    seatMessage(agree, 0, { t: 'over', tick: 39, result: { winner: 0, by: 'annihilation' } }, 3_000, mint);
    seatMessage(agree, 1, { t: 'over', tick: 39, result: { winner: 0, by: 'annihilation' } }, 3_000, mint);
    expect(agree.status).not.toBe('ended');
    expect(agree.closeAtMs).toBe(3_000 + OVER_CLOSE_MS);
  });

  it('a stalled sandbox room, whose stalls nobody is charged for, ends void 53 minutes after its start', () => {
    // 25 minutes of match and its 60 s margin, 6 pauses of 90 s, two seats' two minutes of waits and of reloads, 10 minutes over.
    // A sandbox partner gone this long used to be waited for up to the six hours.
    const st = started(CONFIG);
    const a = run(st, 50, 2_000, [0, 1]);
    expect(a.endedAt).toBeNull();
    const b = run(st, 2_050, 3_180_000, [0]);
    expect(b.endedAt).toBeNull();
    expect(st.status).toBe('stalled');
    const c = run(st, 3_180_050, 3_181_000, [0]);
    expect(c.endedAt).toBe(3_180_050);
    expect(st.endedReason).toBe('void');
    expect(endedMsgs(c.fx)).toEqual([{ t: 'ended', reason: 'void' }]);
  });

  it('a deployed paced room whose bots never finish a round ends void with a realtime one: round waits get no time of their own', () => {
    const st = started(PACED);
    const a = run(st, 50, 3_180_000, [0, 1]);
    expect(a.endedAt).toBeNull();
    const b = run(st, 3_180_050, 3_181_000, [0, 1]);
    expect(b.endedAt).toBe(3_180_050);
    expect(st.endedReason).toBe('void');
  });

  it('the end comes on time with no clock running: any handler that asks `expire` ends the match', () => {
    const st = started(VERSUS, 10_000);
    expect(expire(st, 10_000 + 3_180_000)).toEqual([]);
    expect(endedMsgs(expire(st, 10_000 + 3_180_001))).toEqual([{ t: 'ended', reason: 'void' }]);
    expect(st.endedReason).toBe('void');
  });

  it('a match whose close is armed is left to its close, even past the end', () => {
    const st = started(VERSUS);
    run(st, 50, 3_000, [0, 1]);
    seatMessage(st, 0, { t: 'over', tick: 39, result: { winner: 0, by: 'annihilation' } }, 3_000, mint);
    seatMessage(st, 1, { t: 'over', tick: 39, result: { winner: 0, by: 'annihilation' } }, 3_000, mint);
    expect(expire(st, 3_180_001)).toEqual([]);
    expect(st.status).not.toBe('ended');
  });

  it('the longest honest match ends on its own end, not the hard one: 35 minutes, every pause, both reloads and both seats\' waits used', () => {
    const st = started(LONG);
    let t = 50;
    const step = (to: number, acking: readonly Seat[]) => { const r = run(st, t, to, acking); t = to + 50; return r; };
    // Each seat: three full pauses, one reload replayed for 119 s, and two waits of 55 s (under a break's 10 s + 60 s; 110 s
    // of the two minutes).
    for (const seat of [0, 1] as const) {
      for (let k = 0; k < 3; k++) {
        step(t + 60_000, [0, 1]);
        seatMessage(st, seat, { t: 'pause' }, t, mint);
        step(t + PAUSE_MS, [0, 1]);
      }
      step(t + 60_000, [0, 1]);
      seatJoin(st, seat, seat === 0 ? 'p0' : 'p1', seat === 0 ? 'Host' : 'Guest', t);
      step(t + 119_000, [seat === 0 ? 1 : 0]);
      for (let k = 0; k < 2; k++) {
        step(t + 60_000, [0, 1]);
        step(t + 55_000, [seat === 0 ? 1 : 0]);
      }
    }
    expect(st.status).not.toBe('ended');
    expect(st.stalledMs.every((ms) => ms > 100_000 && ms < STALL_LIMIT_MS)).toBe(true);
    expect(st.replayUsedMs.every((ms) => ms > 110_000)).toBe(true);
    expect(st.pausesLeft).toEqual([0, 0]);
    const last = run(st, t, 4 * 3_600_000, [0, 1]);
    // Its own end: the match cap plus the margin, minted (GH-3004), and nothing earlier.
    expect(st.endedReason).toBe('expired');
    expect(st.tick).toBe(43_200);
    expect(last.endedAt).not.toBeNull();
    expect(last.endedAt ?? 0).toBeLessThan(3_780_000);
  });
});

describe('fillTo: a restarted room goes on from the newest frame a player had (GH-2958)', () => {
  /** A running match written at tick 40 and woken there; `over` changes what was written. */
  const woken = (over: (st: RoomState) => void = () => {}): RoomState => {
    const st = running();
    st.tick = 40;
    over(st);
    revive(st, 40, 10_000);
    return st;
  };
  const back = (st: RoomState): void => { seatJoin(st, 0, 'p0', 'Host', 10_000); seatJoin(st, 1, 'p1', 'Guest', 10_000); };

  it('a match that ran is asked; one that was paused, waiting for a player, settled, over or not begun is not', () => {
    expect(woken().wokeAt).toBe(40);
    expect(woken((st) => { st.status = 'stalled'; }).wokeAt).toBe(40);
    expect(woken((st) => { seatMessage(st, 0, { t: 'pause' }, 0, mint); expect(st.pause).not.toBeNull(); }).wokeAt).toBeNull();
    expect(woken((st) => { seatGone(st, 1, 0); }).wokeAt).toBeNull();
    expect(woken((st) => { st.closeAtMs = 60_000; }).wokeAt).toBeNull();
    expect(woken((st) => { st.status = 'ended'; }).wokeAt).toBeNull();
    const lobby = createRoom('ABCDEF', 'm1', 0);
    revive(lobby, 0, 10_000);
    expect(lobby.wokeAt).toBeNull();
  });

  it('a second restart before anybody is back still asks, though a seat is gone by then', () => {
    const st = woken();
    seatGone(st, 0, 10_000);
    seatGone(st, 1, 10_000);
    revive(st, 40, 20_000);
    expect(st.wokeAt).toBe(40);
  });

  it('mints the missing ticks empty, for both, and leaves a waiting order for the next frame', () => {
    const st = woken();
    seatMessage(st, 1, { t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [5] } }, 10_000, mint);
    const fx = fillTo(st, 0, 43, 99);
    expect(frames(fx)).toEqual([{ tick: 40, cmds: [] }, { tick: 41, cmds: [] }, { tick: 42, cmds: [] }]);
    expect(sends(fx).map((e) => [e.to, e.msg])).toEqual([40, 41, 42].map((tick) => ['all', { t: 'frame', tick, cmds: [] }]));
    expect(st.seats.map((s) => s?.lastAck)).toEqual([42, 39]);
    back(st);
    const [next] = frames(clockTick(st, 10_050));
    expect(next.tick).toBe(43);
    expect(next.cmds.map((c) => c.cmd)).toEqual([{ kind: 'halt', ids: [5] }]);
  });

  it('the two claims are measured from where the room woke, not from each other', () => {
    const st = woken();
    expect(frames(fillTo(st, 0, 100, 99))).toHaveLength(60);
    expect(frames(fillTo(st, 1, 140, 99))).toEqual([]);
    expect(st.tick).toBe(100);
    expect(st.seats[1]?.lastAck).toBe(39);
    expect(frames(fillTo(st, 1, 139, 99))).toHaveLength(39);
  });

  it('never past the match\'s last tick, never backwards, and never after the first new frame', () => {
    const end = 31_200;   // 25 minutes and the 60 s margin
    const late = running();
    late.tick = end - 5;
    revive(late, end - 5, 10_000);
    expect(fillTo(late, 0, end + 1, 99)).toEqual([]);
    expect(frames(fillTo(late, 0, end, 99))).toHaveLength(5);
    const st = woken();
    expect(fillTo(st, 0, 12, 99)).toEqual([]);
    expect([st.tick, st.seats[0]?.lastAck]).toEqual([40, 39]);
    back(st);
    clockTick(st, 10_050);
    expect(st.wokeAt).toBeNull();
    expect(fillTo(st, 0, 60, 99)).toEqual([]);
  });

  it('refills the frame budget on the ticks it mints, as the clock does', () => {
    const minted = woken((st) => { st.frameTokens = [0, 0]; st.sustainTokens = [0, 0]; });
    fillTo(minted, 0, 100, 99);
    const ticked = woken((st) => { st.frameTokens = [0, 0]; st.sustainTokens = [0, 0]; });
    back(ticked);
    for (let i = 0; i < 60; i++) {
      for (const seat of [0, 1] as const) seatMessage(ticked, seat, { t: 'ack', tick: ticked.tick - 1 }, 10_000 + i * 50, mint);
      clockTick(ticked, 10_050 + i * 50);
    }
    expect(ticked.tick).toBe(100);
    expect(minted.frameTokens[0]).toBeGreaterThan(0);
    expect([minted.frameTokens, minted.sustainTokens]).toEqual([ticked.frameTokens, ticked.sustainTokens]);
  });

  it('a paced room: a round the frames closed is not waited for', () => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    seatJoin(st, 1, 'p1', 'Guest', 0);
    const paced = (): MatchConfig => ({ ...CONFIG, mode: 'versus', seats: [CONFIG.seats[0], { ...CONFIG.seats[1], kind: 'bot' }], pace: { kind: 'paced', roundTicks: 20, roundWallMs: 5000 } });
    seatMessage(st, 0, { t: 'ready' }, 0, paced);
    seatMessage(st, 1, { t: 'ready' }, 0, paced);
    st.tick = 30;
    revive(st, 30, 10_000);
    fillTo(st, 0, 60, 99);
    expect(st.doneRound).toEqual([2, 2]);
    back(st);
    expect(frames(clockTick(st, 10_050)).map((f) => f.tick)).toEqual([60]);
  });
});
