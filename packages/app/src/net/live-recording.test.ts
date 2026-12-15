// GH-2062: the live recording of a versus match, against a real scripted game. Every check here was seen red under a one-line mutation of
// the implementation, listed in the commit that landed it.
import { describe, expect, it } from 'vitest';
import { canonicalOrder, type Frame, type MatchConfig } from '@lions/net';
import { LiveRecording, recordedEnd } from './live-recording';
import { dropHeldReplay, heldReplay } from './replay-store';
import { parseReplay, serializeReplay } from './replay-file';
import { ECONOMY_MATCH_TICKS, SCRIPT_BUILD, SCRIPT_TICKS, playEconomyMatch, playScriptedMatch, scriptedConfig } from './replay-game.test-helper';

const halt = (tick: number): Frame => ({ tick, cmds: canonicalOrder([{ seat: 0, seq: tick, cmd: { kind: 'halt', ids: [tick] } }]) });
const sim = (tick: number, hash = 5): { tickCount: number; hash(): number } => ({ tickCount: tick, hash: () => hash });
const won = { kind: 'won', side: 0, by: 'annihilation' } as const;

describe('the recording of a real scripted match', () => {
  it('holds the frames the live sim ran, and closes on the live sim\'s own tick and hash', () => {
    dropHeldReplay();
    expect(heldReplay()).toBeNull();
    const m = playScriptedMatch();
    expect(heldReplay()).toBe(m.file);
    expect(m.file.end.ticks).toBe(SCRIPT_TICKS);
    expect(m.file.end.referee).toEqual(m.live);
    expect(m.live.tick).toBe(SCRIPT_TICKS);
    expect(m.file.header.build).toBe(SCRIPT_BUILD);
    // The log is sparse and complete: the four scripted ticks, the forged order among them (the ownership check has not dropped it yet).
    expect(m.file.frames.map((f) => f.t)).toEqual([5, 10, 120, 260]);
    expect(m.file.frames.flatMap((f) => f.c).map((s) => [s.seat, s.cmd.kind])).toEqual([[0, 'attackMove'], [1, 'attackMove'], [0, 'move'], [1, 'move'], [0, 'attackMove']]);
  });

  it('is a file the parser reads back as the same recording, and holds no person or room', () => {
    const m = playScriptedMatch();
    const text = serializeReplay(m.file);
    expect(parseReplay(text, { build: SCRIPT_BUILD })).toEqual(m.file);
    const c = m.file.header.config;
    expect([c.matchId, c.code, c.seats[0].player, c.seats[1].callsign]).toEqual(['replay', 'REPLAY', 'seat-0', 'Seat 1']);
    expect(text).not.toMatch(/ABCDEF|"p0"|"c1"/);
  });

  it('says who won and how in the arena\'s words', () => {
    const config = scriptedConfig();
    expect(recordedEnd({ kind: 'won', side: 0, by: 'annihilation' }, config)).toEqual({ outcome: 'seat0', by: 'annihilation' });
    expect(recordedEnd({ kind: 'won', side: 1, by: 'surrender' }, config)).toEqual({ outcome: 'seat1', by: 'surrender' });
    expect(recordedEnd({ kind: 'draw', by: 'mutual' }, config)).toEqual({ outcome: 'draw', by: 'mutual' });
    // A Sarim host is side 1 in seat 0: the seat is read from the config, never taken as the side.
    const swapped: MatchConfig = { ...config, seats: [{ ...config.seats[0], side: 1 }, { ...config.seats[1], side: 0 }] };
    expect(recordedEnd({ kind: 'won', side: 0, by: 'time', forces: [1, 0] }, swapped)).toEqual({ outcome: 'seat1', by: 'time' });
  });
});

describe('a recording that cannot be whole is dropped whole, and the match plays on', () => {
  const quiet = (): void => {};
  const rec = (): LiveRecording => new LiveRecording({ build: SCRIPT_BUILD, config: scriptedConfig() });
  const warn = console.warn;
  const muted = <T>(fn: () => T): T => { console.warn = quiet; try { return fn(); } finally { console.warn = warn; } };

  it('control: frames from tick 0 in order close into a replay', () => {
    dropHeldReplay();
    const r = rec();
    for (let t = 0; t < 3; t++) r.beforeFrame(halt(t));
    expect(r.whole).toBe(true);
    const f = r.finish(sim(3), won, scriptedConfig());
    expect(f).not.toBeNull();
    expect(heldReplay()).toBe(f);
    expect(f?.end.ticks).toBe(3);
  });

  it('a match that begins past tick 0 (a rejoin from a snapshot) is not recorded', () => {
    dropHeldReplay();
    const r = rec();
    muted(() => r.beforeFrame(halt(40)));
    expect(r.whole).toBe(false);
    for (let t = 41; t < 45; t++) r.beforeFrame(halt(t));
    expect(r.finish(sim(45), won, scriptedConfig())).toBeNull();
    expect(heldReplay()).toBeNull();
  });

  it('a frame out of order drops the recording, and later frames do not bring it back', () => {
    dropHeldReplay();
    const r = rec();
    r.beforeFrame(halt(0));
    muted(() => r.beforeFrame(halt(2)));
    r.beforeFrame(halt(1));
    expect(r.whole).toBe(false);
    expect(r.finish(sim(2), won, scriptedConfig())).toBeNull();
    expect(heldReplay()).toBeNull();
  });

  it('a sim that ran other frames than were recorded is not kept, and nothing is held', () => {
    dropHeldReplay();
    const r = rec();
    for (let t = 0; t < 3; t++) r.beforeFrame(halt(t));
    expect(muted(() => r.finish(sim(4), won, scriptedConfig()))).toBeNull();
    expect(heldReplay()).toBeNull();
  });

  it('finishes once: a second call finds nothing to close', () => {
    const r = rec();
    r.beforeFrame(halt(0));
    expect(r.finish(sim(1), won, scriptedConfig())).not.toBeNull();
    expect(r.finish(sim(1), won, scriptedConfig())).toBeNull();
    expect(r.whole).toBe(false);
  });
});

// GH-2316: the room's economy is not in `sim.hash()`, so a recording of a room with a runtime also keeps the runtime's `economyHash()`, and a
// recording of a room without one keeps no such word at all (never null, never 0).
describe('the economy word at the end of a recording', () => {
  it('a unit: the runtime handed to finish is read once, after the match, and written as it reads; no runtime, no word', () => {
    const r = new LiveRecording({ build: SCRIPT_BUILD, config: scriptedConfig() });
    for (let t = 0; t < 3; t++) r.beforeFrame(halt(t));
    expect(r.finish(sim(3), won, scriptedConfig(), { economyHash: () => -4242 })?.end.economy).toBe(-4242);
    for (const rt of [null, undefined]) {
      const q = new LiveRecording({ build: SCRIPT_BUILD, config: scriptedConfig() });
      for (let t = 0; t < 3; t++) q.beforeFrame(halt(t));
      const f = q.finish(sim(3), won, scriptedConfig(), rt);
      expect(f).not.toBeNull();
      expect(f !== null && 'economy' in f.end).toBe(false);
    }
  });

  it('a recorded economy room writes the runtime\'s economy hash at the end, and it survives the file', () => {
    const m = playEconomyMatch();
    expect(m.file.end.ticks).toBe(ECONOMY_MATCH_TICKS);
    expect(m.file.end.referee).toEqual(m.live);
    expect(m.file.end.economy).toBe(m.economy);
    expect(parseReplay(serializeReplay(m.file), { build: SCRIPT_BUILD }).end.economy).toBe(m.economy);
  });

  it('a recorded mirror room (no runtime) writes no economy word, in the value or in the text', () => {
    const m = playScriptedMatch();
    expect('economy' in m.file.end).toBe(false);
    expect(serializeReplay(m.file)).not.toContain('"economy"');
  });
});
