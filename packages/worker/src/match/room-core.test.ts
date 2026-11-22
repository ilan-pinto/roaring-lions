import { describe, it, expect } from 'vitest';
import { FORFEIT_MS, OVER_CLOSE_MS, PAUSE_MS, type ClientMsg, type MatchConfig, type OverResult } from '@lions/net';
import { createRoom, logParts, seatJoin, seatMessage, seatGone, clockTick, closeIfDue, expire, forfeitDueAt, forfeitIfDue, persistKey, revive, endedMsg, recordOf, ACK_EVERY, STALL_BEHIND_TICKS, STALL_SILENT_MS, MAX_LOG_CMD_CHARS, logCmdCharsOf, type RoomState, type Effect } from './room-core';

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
    expect(sends(fx).find((s) => s.msg.t === 'stall')?.msg).toEqual({ t: 'stall', reason: 'behind', seat: 1 });
    const back = seatMessage(st, 1, { t: 'ack', tick: STALL_BEHIND_TICKS - 1 }, 50 * (STALL_BEHIND_TICKS + 2), mint);
    expect(st.status).toBe('running');
    expect(sends(back).some((s) => s.msg.t === 'resume')).toBe(true);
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

  it('expires six hours after creation', () => {
    const st = running();
    const fx = clockTick(st, 6 * 3600 * 1000 + 1);
    expect(st.status).toBe('ended');
    expect(sends(fx).find((s) => s.msg.t === 'ended')?.msg).toEqual({ t: 'ended', reason: 'expired' });
  });

  it('expires a lobby too, once, with no clock running (expire, run from every DO handler)', () => {
    const st = createRoom('ABCDEF', 'm1', 0);
    seatJoin(st, 0, 'p0', 'Host', 0);
    expect(expire(st, 6 * 3600 * 1000)).toEqual([]);
    expect(st.status).toBe('lobby');
    expect(sends(expire(st, 6 * 3600 * 1000 + 1)).map((s) => s.msg)).toEqual([{ t: 'ended', reason: 'expired' }]);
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

  it('different ticks never arm it (a desync the hash check answers), nor does one report with the other seat still here', () => {
    const differ = minted();
    seatMessage(differ, 0, { t: 'over', tick: 399 }, 1000, mint);
    seatMessage(differ, 1, { t: 'over', tick: 419 }, 1000, mint);
    expect(differ.closeAtMs).toBeNull();
    expect(firstEnding(differ, 1050, 1000 + 2 * OVER_CLOSE_MS)).toBeNull();
    const alone = minted();
    seatMessage(alone, 0, { t: 'over', tick: 399 }, 1000, mint);
    expect(firstEnding(alone, 1050, 1000 + 2 * OVER_CLOSE_MS)).toBeNull();
  });

  it('different ticks stay unarmed when a seat then goes (review fix): a lone-report rule must not rescue a disagreement', () => {
    for (const gone of [0, 1] as const) {
      const st = minted();
      seatMessage(st, 0, { t: 'over', tick: 399 }, 1000, mint);
      seatMessage(st, 1, { t: 'over', tick: 419 }, 1000, mint);
      seatGone(st, gone, 2000);
      expect(st.closeAtMs, `seat ${gone} gone`).toBeNull();
      expect(firstEnding(st, 2050, 2000 + 2 * OVER_CLOSE_MS), `seat ${gone} gone`).toBeNull();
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
  /** The clock, every 50 ms from `from` to `to` inclusive; the effects of every tick. */
  const run = (st: RoomState, from: number, to: number): Effect[] => {
    const out: Effect[] = [];
    for (let t = from; t <= to; t += 50) out.push(...clockTick(st, t));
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
    expect(st.endedReason).toBe('left');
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

// GH-1417 S3, design acceptance row (privacy): no chat line is stored anywhere outside a report. A room only relays a line; it keeps no
// text in its state, which is what the Durable Object persists, and the relay answers with sends alone.
describe('chat is relayed and never kept (design acceptance, privacy)', () => {
  it('a chat line produces only sends, and the room state holds none of its text', () => {
    const st = running();
    const text = 'UNIQUE-CHAT-LINE-7f3a9c';
    const fx = seatMessage(st, 0, { t: 'chat', text }, 1000, mint);
    expect(fx.length).toBeGreaterThan(0);
    expect(fx.every((e) => e.kind === 'send')).toBe(true);
    expect(JSON.stringify(st)).not.toContain(text);
  });
  it('the relay\'s source touches no storage or database: room-core.ts names none', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(__dirname, 'room-core.ts'), 'utf8').split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
    for (const bad of ['env.DB', '.prepare(', 'storage.', 'INSERT', 'localStorage']) expect(src.includes(bad), bad).toBe(false);
  });
});

