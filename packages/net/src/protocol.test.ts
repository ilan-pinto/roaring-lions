import { describe, it, expect } from 'vitest';
import { cleanCommand, endingLoser, isQuickChatId, parseClientMsg, parseServerMsg, FORFEIT_MS, MAX_MESSAGE_BYTES, MAX_CMD_IDS, OVER_CLOSE_MS, QUICK_CHAT_IDS } from './protocol';
import type { MatchConfig } from './config';
import { MAX_PATROL_WAYPOINTS } from '@lions/sim';

const CFG: MatchConfig = {
  matchId: 'm1', code: 'ABCDEF', seed: 7, map: 'beit_sahwan_outskirts', mode: 'sandbox',
  seats: [
    { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p0', callsign: 'Host', kind: 'human' },
    { seat: 1, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p1', callsign: 'Guest', kind: 'human' },
  ],
  pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: '0.1', dataDigest: 0,
};

describe('parseClientMsg', () => {
  it('accepts every client kind', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'hello', ticket: 'abc', build: '0.1' }))).toEqual({ t: 'hello', ticket: 'abc', build: '0.1' });
    expect(parseClientMsg(JSON.stringify({ t: 'ready' }))).toEqual({ t: 'ready' });
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 3, cmd: { kind: 'halt', ids: [1] } }))).toEqual({ t: 'cmd', seq: 3, cmd: { kind: 'halt', ids: [1] } });
    expect(parseClientMsg(JSON.stringify({ t: 'ack', tick: 40 }))).toEqual({ t: 'ack', tick: 40 });
    expect(parseClientMsg(JSON.stringify({ t: 'hash', tick: 20, h: -5 }))).toEqual({ t: 'hash', tick: 20, h: -5 });
    expect(parseClientMsg(JSON.stringify({ t: 'bye' }))).toEqual({ t: 'bye' });
  });
  it('an ack or hash tick outside 0..0x7fffffff is refused, like hello.from; the bounds themselves parse (GH-2595)', () => {
    for (const tick of [-1, 2147483648, 9007199254740991]) {
      expect(parseClientMsg(`{"t":"ack","tick":${tick}}`), `ack ${tick}`).toBeNull();
      expect(parseClientMsg(`{"t":"hash","tick":${tick},"h":7}`), `hash ${tick}`).toBeNull();
    }
    expect(parseClientMsg('{"t":"ack","tick":0}')).toEqual({ t: 'ack', tick: 0 });
    expect(parseClientMsg('{"t":"ack","tick":2147483647}')).toEqual({ t: 'ack', tick: 2147483647 });
    expect(parseClientMsg('{"t":"hash","tick":0,"h":-5}')).toEqual({ t: 'hash', tick: 0, h: -5 });
    expect(parseClientMsg('{"t":"hash","tick":2147483647,"h":7}')).toEqual({ t: 'hash', tick: 2147483647, h: 7 });
  });
  it('returns null on malformed JSON, an unknown kind, a wrong field type, and a message over the cap', () => {
    expect(parseClientMsg('{not json')).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'teleport' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'ack', tick: 'soon' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 1, cmd: { kind: 'halt' } }))).toBeNull();
    const big = JSON.stringify({ t: 'cmd', seq: 1, cmd: { kind: 'halt', ids: Array.from({ length: 2000 }, (_, i) => i) } });
    expect(big.length).toBeGreaterThan(MAX_MESSAGE_BYTES);
    expect(parseClientMsg(big)).toBeNull();
  });
  it('refuses a command whose kind the sim does not have', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 1, cmd: { kind: 'nuke', ids: [1] } }))).toBeNull();
  });
  it('passes every declared field of a command through', () => {
    const cmd = { kind: 'attackMove', ids: [1, 2], x: 65536, y: 131072, sweep: true, append: true, exact: false };
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 2, cmd }))).toEqual({ t: 'cmd', seq: 2, cmd });
  });
  it('#559 H-1: rebuilds a command from its declared fields, so an unknown field never reaches a frame', () => {
    const pad = 'A'.repeat(3000);
    const cases: [Record<string, unknown>, Record<string, unknown>][] = [
      [{ kind: 'halt', ids: [0], pad }, { kind: 'halt', ids: [0] }],
      [{ kind: 'move', ids: [1], x: 0, y: 0, pad }, { kind: 'move', ids: [1], x: 0, y: 0 }],
      [{ kind: 'attackMove', ids: [1], x: 0, y: 0, sweep: true, pad }, { kind: 'attackMove', ids: [1], x: 0, y: 0, sweep: true }],
      [{ kind: 'garrison', ids: [1], structure: 2, pad }, { kind: 'garrison', ids: [1], structure: 2 }],
      [{ kind: 'demolish', ids: [1], structure: 2, pad }, { kind: 'demolish', ids: [1], structure: 2 }],
      [{ kind: 'load', ids: [1], carrier: 2, pad }, { kind: 'load', ids: [1], carrier: 2 }],
      [{ kind: 'unload', ids: [1], pad }, { kind: 'unload', ids: [1] }],
      // GH-698: unload-at-point's point survives the rebuild.
      [{ kind: 'unload', ids: [1], x: 3, y: 4, pad }, { kind: 'unload', ids: [1], x: 3, y: 4 }],
      [{ kind: 'chargeTunnel', ids: [1], tunnel: 0, pad }, { kind: 'chargeTunnel', ids: [1], tunnel: 0 }],
      [{ kind: 'reveal', side: 0, x: 1, y: 2, pad }, { kind: 'reveal', side: 0, x: 1, y: 2 }],
      [{ kind: 'callStrike', caller: 3, x: 1, y: 2, pad }, { kind: 'callStrike', caller: 3, x: 1, y: 2 }],
      // F1 Task 6 (F-R5): the fire-support profile survives the rebuild.
      [{ kind: 'callStrike', caller: 3, x: 1, y: 2, profile: 1, pad }, { kind: 'callStrike', caller: 3, x: 1, y: 2, profile: 1 }],
      [{ kind: 'smoke', ids: [1], x: 1, y: 2, pad }, { kind: 'smoke', ids: [1], x: 1, y: 2 }],
      [{ kind: 'attack', ids: [1, 2], target: 14, pad }, { kind: 'attack', ids: [1, 2], target: 14 }],
      [{ kind: 'rescue', ids: [1, 2], target: 14, pad }, { kind: 'rescue', ids: [1, 2], target: 14 }],
    ];
    for (const [sent, kept] of cases) {
      const parsed = parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: sent }));
      expect(parsed).toEqual({ t: 'cmd', seq: 0, cmd: kept });
      expect(JSON.stringify(parsed)).not.toContain('AAAA');
    }
  });
  // Mutations: `mode` dropped and the rest kept (the order then reaches every seat as a plain demolition); any string let through.
  it('GH-3031: a breach rides the wire WITH its mode, in a fixed key order; any other mode voids the order, never a plain demolition', () => {
    const cmd = (c: Record<string, unknown>): string => JSON.stringify({ t: 'cmd', seq: 0, cmd: c });
    const breach = parseClientMsg(cmd({ mode: 'breach', structure: 2, pad: 'AAAA', ids: [1], kind: 'demolish' }));
    expect(breach).toEqual({ t: 'cmd', seq: 0, cmd: { kind: 'demolish', ids: [1], structure: 2, mode: 'breach' } });
    // The key order is the cleaner's, not the sender's, and nothing else is carried.
    expect(JSON.stringify(breach)).toBe('{"t":"cmd","seq":0,"cmd":{"kind":"demolish","ids":[1],"structure":2,"mode":"breach"}}');
    // Any other defined value: the order is void, so a later or forged mode is not let through as a demolition either.
    for (const mode of ['x', 'raze', 'Breach', 'breach ', '', null, 0, 1, true, false, ['breach'], { breach: true }]) {
      expect(parseClientMsg(cmd({ kind: 'demolish', ids: [1], structure: 2, mode })), JSON.stringify(mode)).toBeNull();
    }
    // A breach is still a demolish order: its other fields are held to the same rules.
    expect(parseClientMsg(cmd({ kind: 'demolish', ids: [1], structure: 2.5, mode: 'breach' }))).toBeNull();
    expect(parseClientMsg(cmd({ kind: 'demolish', ids: 'x', structure: 2, mode: 'breach' }))).toBeNull();
    expect(parseClientMsg(cmd({ kind: 'demolish', structure: 2, mode: 'breach' }))).toBeNull();
    expect(parseClientMsg(cmd({ kind: 'demolish', ids: [1], structure: 2 }))).toEqual({ t: 'cmd', seq: 0, cmd: { kind: 'demolish', ids: [1], structure: 2 } });
    expect(JSON.stringify(parseClientMsg(cmd({ kind: 'demolish', ids: [1], structure: 2 })))).not.toContain('mode');
  });
  it('GH-698: an unload point is both coordinates, integers, or neither; anything else voids the order', () => {
    const parse = (cmd: Record<string, unknown>) => parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd }));
    expect(parse({ kind: 'unload', ids: [1], x: 65536, y: 131072 })).toEqual({ t: 'cmd', seq: 0, cmd: { kind: 'unload', ids: [1], x: 65536, y: 131072 } });
    expect(parse({ kind: 'unload', ids: [1] })).toEqual({ t: 'cmd', seq: 0, cmd: { kind: 'unload', ids: [1] } });
    for (const bad of [{ x: 1 }, { y: 1 }, { x: 1.5, y: 1 }, { x: '1', y: 1 }, { x: 1, y: null }]) {
      expect(parse({ kind: 'unload', ids: [1], ...bad }), JSON.stringify(bad)).toBeNull();
    }
  });
  it('F1 Task 6 (F-R5): a callStrike profile is optional, an index into FIRE_SUPPORT, and refused otherwise', () => {
    const parse = (cmd: Record<string, unknown>) => parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd }));
    const base = { kind: 'callStrike', caller: 3, x: 1, y: 2 };
    for (const profile of [0, 1, 2, 3]) {
      expect(parse({ ...base, profile })).toEqual({ t: 'cmd', seq: 0, cmd: { ...base, profile } });
    }
    expect(parse(base)).toEqual({ t: 'cmd', seq: 0, cmd: base });
    // Four profiles ship (air strike, barrage, smoke screen, GH-298 S6's priority call): 4 is one past the table.
    for (const profile of [4, -1, 1.5, '1', null]) expect(parse({ ...base, profile })).toBeNull();
  });
  it('#559 F2: dedupes ids, keeps their first order, and refuses more than MAX_CMD_IDS distinct ids', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [3, 1, 3, 3, 1, 2] } })))
      .toEqual({ t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [3, 1, 2] } });
    const ids = (n: number) => Array.from({ length: n }, (_, i) => i);
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: ids(MAX_CMD_IDS) } }))).not.toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: ids(MAX_CMD_IDS + 1) } }))).toBeNull();
    // Duplicates do not count against the cap: what is kept is what is bounded.
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: { kind: 'halt', ids: [...ids(MAX_CMD_IDS), 0, 1, 2] } }))).not.toBeNull();
  });
  it('GH-972: a group garrison keeps its spread flag and a group load its carriers, through the rebuild', () => {
    const parse = (cmd: Record<string, unknown>) => parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd }));
    const g = { kind: 'garrison', ids: [1, 2], structure: 4, spread: true };
    expect(parse(g)).toEqual({ t: 'cmd', seq: 0, cmd: g });
    expect(parse({ ...g, pad: 'x' })).toEqual({ t: 'cmd', seq: 0, cmd: g });
    const l = { kind: 'load', ids: [1, 2], carrier: 7, carriers: [7, 8, 9] };
    expect(parse(l)).toEqual({ t: 'cmd', seq: 0, cmd: l });
    // Duplicate carriers collapse, as ids do; the rest is refused rather than turned into a plain order.
    expect(parse({ ...l, carriers: [7, 8, 8] })).toEqual({ t: 'cmd', seq: 0, cmd: { ...l, carriers: [7, 8] } });
    expect(parse({ ...g, spread: 'yes' })).toBeNull();
    expect(parse({ ...l, carriers: 'all' })).toBeNull();
    expect(parse({ ...l, carriers: [7, 1.5] })).toBeNull();
  });
  it('GH-420: accepts an attack with ids and an integer target, and refuses the rest', () => {
    const ok = { kind: 'attack', ids: [1, 2], target: 14 };
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: ok }))).toEqual({ t: 'cmd', seq: 0, cmd: ok });
    for (const bad of [
      { kind: 'attack', ids: [1] },
      { kind: 'attack', ids: [1], target: 1.5 },
      { kind: 'attack', ids: [1], target: '14' },
      { kind: 'attack', target: 14 },
    ]) {
      expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: bad }))).toBeNull();
    }
  });
  it('GH-298 S5: the three officer orders round-trip; the officer rides in its own field, and ids sent with one are dropped', () => {
    const cmd = (c: unknown) => parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: c }));
    for (const ok of [{ kind: 'rally', officer: 4 }, { kind: 'digIn', officer: 4 }, { kind: 'assaultOrder', officer: 4, squads: [2, 1] }]) {
      expect(cmd(ok)).toEqual({ t: 'cmd', seq: 0, cmd: ok });
      expect(cmd({ ...ok, pad: 1, ids: [7] })).toEqual({ t: 'cmd', seq: 0, cmd: ok }); // rebuilt: never `ids`, never a stray field
    }
    expect(cmd({ kind: 'assaultOrder', officer: 4, squads: [2, 2, 1] })).toEqual({ t: 'cmd', seq: 0, cmd: { kind: 'assaultOrder', officer: 4, squads: [2, 1] } });
    for (const bad of [
      { kind: 'rally' }, { kind: 'rally', officer: 1.5 }, { kind: 'rally', officer: '4' }, { kind: 'digIn', ids: [4] },
      { kind: 'assaultOrder', officer: 4 }, { kind: 'assaultOrder', officer: 4, squads: [1.5] }, { kind: 'assaultOrder', squads: [1] },
    ]) {
      expect(cmd(bad), JSON.stringify(bad)).toBeNull();
    }
  });
  it('GH-298 S6: a priority call round-trips, rebuilt from its side and its point alone', () => {
    const ok = { kind: 'priorityCall', side: 0, x: 131072, y: 196608 };
    expect(cleanCommand(ok)).toEqual(ok);
    expect(cleanCommand({ ...ok, caller: 4, profile: 3, ids: [4] })).toEqual(ok);
    for (const bad of [
      { kind: 'priorityCall', x: 1, y: 2 }, { kind: 'priorityCall', side: 0, y: 2 }, { kind: 'priorityCall', side: 0, x: 1 },
      { kind: 'priorityCall', side: 0, x: 1.5, y: 2 }, { kind: 'priorityCall', side: 0, x: 1, y: '2' }, { kind: 'priorityCall', side: 0.5, x: 1, y: 2 },
    ]) expect(cleanCommand(bad), JSON.stringify(bad)).toBeNull();
  });
  it('GH-1946: a tend round-trips exactly, and is refused without ids or an integer target', () => {
    const ok = { kind: 'tend', ids: [3, 1], target: 9 };
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: ok }))).toEqual({ t: 'cmd', seq: 0, cmd: ok });
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: { ...ok, pad: 1 } }))).toEqual({ t: 'cmd', seq: 0, cmd: ok }); // rebuilt, never passed through
    for (const bad of [{ kind: 'tend', ids: [1] }, { kind: 'tend', ids: [1], target: 2.5 }, { kind: 'tend', ids: [1], target: '9' }, { kind: 'tend', target: 9 }]) {
      expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: bad }))).toBeNull();
    }
  });
  // GH-7 S3. Mutations: the `defuse` case dropped from cleanCommand (the order is refused); its isInt check dropped (a string device
  // reaches the sim); the rebuild replaced by a pass-through (the pad survives).
  it('GH-7 S3: a defuse round-trips exactly, and is refused without ids or an integer device', () => {
    const ok = { kind: 'defuse', ids: [3, 1], device: 2 };
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: ok }))).toEqual({ t: 'cmd', seq: 0, cmd: ok });
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: { ...ok, pad: 1 } }))).toEqual({ t: 'cmd', seq: 0, cmd: ok });
    for (const bad of [{ kind: 'defuse', ids: [1] }, { kind: 'defuse', ids: [1], device: 0.5 }, { kind: 'defuse', ids: [1], device: '2' }, { kind: 'defuse', device: 2 }]) {
      expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: bad }))).toBeNull();
    }
  });
  it('GH-10 S3: a repair round-trips exactly, rebuilt, and is refused without ids or an integer target', () => {
    const ok = { kind: 'repair', ids: [3, 1], target: 9 };
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: ok }))).toEqual({ t: 'cmd', seq: 0, cmd: ok });
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: { ...ok, pad: 1, x: 5 } }))).toEqual({ t: 'cmd', seq: 0, cmd: ok }); // rebuilt, never passed through
    for (const bad of [
      { kind: 'repair', ids: [1] },
      { kind: 'repair', ids: [1], target: 2.5 },
      { kind: 'repair', ids: [1], target: '9' },
      { kind: 'repair', ids: [1], target: null },
      { kind: 'repair', target: 9 },
      { kind: 'repair', ids: [1.5], target: 9 },
      { kind: 'repair', ids: 'all', target: 9 },
    ]) {
      expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: bad })), JSON.stringify(bad)).toBeNull();
    }
  });
  it('GH-707: a rescue round-trips exactly, and is refused without ids or an integer target', () => {
    const ok = { kind: 'rescue', ids: [3, 1], target: 9 };
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: ok }))).toEqual({ t: 'cmd', seq: 0, cmd: ok });
    for (const bad of [
      { kind: 'rescue', ids: [1] },
      { kind: 'rescue', ids: [1], target: 2.5 },
      { kind: 'rescue', ids: [1], target: '9' },
      { kind: 'rescue', target: 9 },
    ]) {
      expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: bad }))).toBeNull();
    }
  });
  it('checks attack-move sweep as a boolean when present', () => {
    const ok = { kind: 'attackMove', ids: [1], x: 0, y: 0, sweep: true };
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: ok }))).toEqual({ t: 'cmd', seq: 0, cmd: ok });
    const bad = { kind: 'attackMove', ids: [1], x: 0, y: 0, sweep: 'yes' };
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 0, cmd: bad }))).toBeNull();
  });
});

describe('parseServerMsg: a log in parts (#559 H-1)', () => {
  it('keeps part and parts when both are sane, and refuses a part outside its count', () => {
    expect(parseServerMsg(JSON.stringify({ t: 'log', config: CFG, frames: [], part: 1, parts: 3 }))).toEqual({ t: 'log', config: CFG, frames: [], part: 1, parts: 3 });
    expect(parseServerMsg(JSON.stringify({ t: 'log', config: CFG, frames: [], part: 3, parts: 3 }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'log', config: CFG, frames: [], part: 0 }))).toBeNull();
  });
});

describe('parseServerMsg', () => {
  it('round-trips a frame and refuses a frame whose cmds are not stamped', () => {
    const frame = { t: 'frame', tick: 7, cmds: [{ seat: 1, seq: 0, cmd: { kind: 'halt', ids: [4] } }] };
    expect(parseServerMsg(JSON.stringify(frame))).toEqual(frame);
    expect(parseServerMsg(JSON.stringify({ t: 'frame', tick: 7, cmds: [{ cmd: { kind: 'halt', ids: [4] } }] }))).toBeNull();
  });
  it('validates the config in start, lobby and log instead of casting it', () => {
    expect(parseServerMsg(JSON.stringify({ t: 'start', config: {} }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'start', config: CFG }))).toEqual({ t: 'start', config: CFG });
    expect(parseServerMsg(JSON.stringify({ t: 'log', config: {}, frames: [] }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'log', config: CFG, frames: [] }))).toEqual({ t: 'log', config: CFG, frames: [] });
    const seats = [{ seat: 0, callsign: 'Host', connected: true, ready: false }];
    expect(parseServerMsg(JSON.stringify({ t: 'lobby', config: null, seats, you: 0, map: 'm' }))).toEqual({ t: 'lobby', config: null, seats, you: 0, map: 'm' });
    expect(parseServerMsg(JSON.stringify({ t: 'lobby', config: CFG, seats, you: 0, map: 'm' }))).toEqual({ t: 'lobby', config: CFG, seats, you: 0, map: 'm' });
    expect(parseServerMsg(JSON.stringify({ t: 'lobby', config: {}, seats, you: 0, map: 'm' }))).toBeNull();
  });
  it('GH-2045: a lobby seat names no Store specials: a stale `specials` list is dropped, whatever a room sends', () => {
    const seat = { seat: 0, callsign: 'Host', connected: true, ready: false };
    const lobby = (specials: unknown) => JSON.stringify({ t: 'lobby', config: null, seats: [{ ...seat, specials }], you: 0, map: 'm' });
    for (const sent of [['mbt_lavi_camo'], [], 'x', [7]]) {
      expect(parseServerMsg(lobby(sent)), JSON.stringify(sent)).toEqual({ t: 'lobby', config: null, seats: [seat], you: 0, map: 'm' });
    }
  });
  it('accepts only the declared error codes', () => {
    expect(parseServerMsg(JSON.stringify({ t: 'error', code: 'full' }))).toEqual({ t: 'error', code: 'full' });
    // GH-954: a build_mismatch may name the room's build; anything that is not a short printable string is dropped.
    expect(parseServerMsg(JSON.stringify({ t: 'error', code: 'build_mismatch', build: '0.1.0+abc1234' }))).toEqual({ t: 'error', code: 'build_mismatch', build: '0.1.0+abc1234' });
    expect(parseServerMsg(JSON.stringify({ t: 'error', code: 'build_mismatch', build: 'x'.repeat(81) }))).toEqual({ t: 'error', code: 'build_mismatch' });
    expect(parseServerMsg(JSON.stringify({ t: 'error', code: 'build_mismatch', build: 'a\nb' }))).toEqual({ t: 'error', code: 'build_mismatch' });
    expect(parseServerMsg(JSON.stringify({ t: 'error', code: 'build_mismatch', build: 7 }))).toEqual({ t: 'error', code: 'build_mismatch' });
    expect(parseServerMsg(JSON.stringify({ t: 'error', code: 'teapot' }))).toBeNull();
  });
});

describe('quick chat messages (GH-1417 S1b)', () => {
  it('the phrase list is twelve distinct ids, and exactly those are quick-chat ids', () => {
    expect(QUICK_CHAT_IDS).toHaveLength(12);
    expect(new Set(QUICK_CHAT_IDS).size).toBe(12);
    for (const id of QUICK_CHAT_IDS) expect(isQuickChatId(id), id).toBe(true);
    for (const no of ['', 'GG', 'gg ', 'hello', '__proto__', 'constructor', 'toString', 5, null, undefined, {}]) expect(isQuickChatId(no), String(no)).toBe(false);
  });
  it('a client may say any listed id and nothing else', () => {
    for (const id of QUICK_CHAT_IDS) expect(parseClientMsg(JSON.stringify({ t: 'quick', id }))).toEqual({ t: 'quick', id });
    for (const id of ['hello', 'GG', '', 5, null]) expect(parseClientMsg(JSON.stringify({ t: 'quick', id })), String(id)).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'quick' }))).toBeNull();
    // free text cannot ride in: an extra field is dropped, not relayed
    expect(parseClientMsg(JSON.stringify({ t: 'quick', id: 'gg', text: 'anything' }))).toEqual({ t: 'quick', id: 'gg' });
  });
  it('a server message carries the seat and a listed id', () => {
    expect(parseServerMsg(JSON.stringify({ t: 'quick', seat: 1, id: 'wp' }))).toEqual({ t: 'quick', seat: 1, id: 'wp' });
    expect(parseServerMsg(JSON.stringify({ t: 'quick', seat: 3, id: 'wp' }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'quick', seat: 0, id: 'nope' }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'quick', seat: 0 }))).toBeNull();
  });
});

describe('N1b messages', () => {
  it('parses the four new client messages', () => {
    for (const m of [{ t: 'pause' }, { t: 'resume' }, { t: 'surrender' }, { t: 'chat', text: 'gg' }]) {
      expect(parseClientMsg(JSON.stringify(m))).toEqual(m);
    }
  });
  it('refuses chat that is not a string or is over the cap', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'chat', text: 5 }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'chat', text: 'x'.repeat(281) }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'chat', text: 'x'.repeat(280) }))).not.toBeNull();
  });
  it('parses paused, chat, a lobby with its map, and a surrender', () => {
    const paused = { t: 'paused', seat: 1, remainingMs: 90000, pausesLeft: [3, 2] };
    expect(parseServerMsg(JSON.stringify(paused))).toEqual(paused);
    expect(parseServerMsg(JSON.stringify({ t: 'chat', seat: 0, text: 'hi' }))).toEqual({ t: 'chat', seat: 0, text: 'hi' });
    expect(parseServerMsg(JSON.stringify({ t: 'cmdRefused' }))).toEqual({ t: 'cmdRefused' });
    expect(parseClientMsg(JSON.stringify({ t: 'cmdRefused' }))).toBeNull();
    const lobby = { t: 'lobby', config: null, seats: [], you: 0, map: 'tel_marum' };
    expect(parseServerMsg(JSON.stringify(lobby))).toEqual(lobby);
    expect(parseServerMsg(JSON.stringify({ t: 'ended', reason: 'surrender', seat: 1 }))).toEqual({ t: 'ended', reason: 'surrender', seat: 1 });
    expect(parseServerMsg(JSON.stringify({ t: 'ended', reason: 'boredom' }))).toBeNull();
  });
  it('a lobby carries the room\'s win mode when there is one, and refuses a mode that is not one (GH-976 P2)', () => {
    const lobby = { t: 'lobby', config: null, seats: [], you: 1, map: 'wadi_tarfan', factions: ['kdf', 'kdf'] };
    expect(parseServerMsg(JSON.stringify({ ...lobby, winMode: 'points' }))).toEqual({ ...lobby, winMode: 'points' });
    expect(parseServerMsg(JSON.stringify(lobby))).toEqual(lobby);   // absent stays absent
    expect(parseServerMsg(JSON.stringify({ ...lobby, winMode: 'rally' }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ ...lobby, winMode: 3 }))).toBeNull();
  });
  it('a lobby carries field works when the host opened the room with them, and refuses anything but true (versus field works)', () => {
    const lobby = { t: 'lobby', config: null, seats: [], you: 1, map: 'tel_marum', factions: ['kdf', 'kdf'] };
    expect(parseServerMsg(JSON.stringify({ ...lobby, fieldWorks: true }))).toEqual({ ...lobby, fieldWorks: true });
    expect(parseServerMsg(JSON.stringify(lobby))).toEqual(lobby);   // absent stays absent
    expect(parseServerMsg(JSON.stringify({ ...lobby, fieldWorks: false }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ ...lobby, fieldWorks: 'yes' }))).toBeNull();
  });
  it('GH-2718: a lobby carries chat: false when the chat kill switch is on, and refuses anything but false', () => {
    const lobby = { t: 'lobby', config: null, seats: [], you: 1, map: 'tel_marum', factions: ['kdf', 'kdf'] };
    expect(parseServerMsg(JSON.stringify({ ...lobby, chat: false }))).toEqual({ ...lobby, chat: false });
    expect(parseServerMsg(JSON.stringify(lobby))).toEqual(lobby);   // absent stays absent: chat is open
    expect(parseServerMsg(JSON.stringify({ ...lobby, chat: true }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ ...lobby, chat: 'off' }))).toBeNull();
  });
  it('GH-2045: a lobby names no kit rule but matched: a brigade lobby (or any other rule) is refused whole', () => {
    const lobby = { t: 'lobby', config: null, seats: [], you: 1, map: 'tel_marum', factions: ['kdf', 'kdf'] };
    expect(parseServerMsg(JSON.stringify({ ...lobby, kit: 'matched' }))).toEqual({ ...lobby, kit: 'matched' });
    expect(parseServerMsg(JSON.stringify({ ...lobby, kit: 'brigade' }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ ...lobby, kit: 'everything' }))).toBeNull();
    expect(parseServerMsg(JSON.stringify(lobby))).toEqual(lobby);
  });
  it('a lobby carries the factions by seat when it has them, and refuses a malformed pair (2026-10-14)', () => {
    const lobby = { t: 'lobby', config: null, seats: [], you: 1, map: 'tel_marum', factions: ['sarim', 'kdf'] };
    expect(parseServerMsg(JSON.stringify(lobby))).toEqual(lobby);
    expect(parseServerMsg(JSON.stringify({ ...lobby, factions: ['sarim'] }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ ...lobby, factions: ['sarim', 'rif'] }))).toBeNull();
  });

  it('refuses a paused with a negative remainingMs or a pausesLeft entry outside 0..3; the bounds parse (GH-2595)', () => {
    expect(parseServerMsg('{"t":"paused","seat":0,"remainingMs":-1,"pausesLeft":[3,3]}')).toBeNull();
    expect(parseServerMsg('{"t":"paused","seat":0,"remainingMs":1,"pausesLeft":[-3,3]}')).toBeNull();
    expect(parseServerMsg('{"t":"paused","seat":0,"remainingMs":1,"pausesLeft":[3,99]}')).toBeNull();
    expect(parseServerMsg('{"t":"paused","seat":0,"remainingMs":1,"pausesLeft":[3,4]}')).toBeNull();
    expect(parseServerMsg('{"t":"paused","seat":1,"remainingMs":0,"pausesLeft":[0,3]}')).toEqual({ t: 'paused', seat: 1, remainingMs: 0, pausesLeft: [0, 3] });
  });
  it('refuses a lobby with no map, and malformed paused, chat and ended seats', () => {
    expect(parseServerMsg(JSON.stringify({ t: 'lobby', config: null, seats: [], you: 0 }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'lobby', config: null, seats: [], you: 0, map: 3 }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'paused', seat: 2, remainingMs: 1, pausesLeft: [3, 3] }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'paused', seat: 0, remainingMs: 1.5, pausesLeft: [3, 3] }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'paused', seat: 0, remainingMs: 1, pausesLeft: [3] }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'paused', seat: 0, remainingMs: 1, pausesLeft: [3, 'x'] }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'chat', seat: 0, text: 5 }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'chat', seat: 3, text: 'hi' }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'ended', reason: 'surrender', seat: 5 }))).toBeNull();
  });
  it('keeps the client and server resume tags apart', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'paused', seat: 0, remainingMs: 1, pausesLeft: [3, 3] }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'pause' }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'surrender' }))).toBeNull();
  });
});

describe('the room closes itself after the result (L-1, R-B26)', () => {
  it('parses over with a non-negative integer tick, and nothing else', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'over', tick: 0 }))).toEqual({ t: 'over', tick: 0 });
    expect(parseClientMsg(JSON.stringify({ t: 'over', tick: 1199 }))).toEqual({ t: 'over', tick: 1199 });
    expect(parseClientMsg(JSON.stringify({ t: 'over', tick: -1 }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'over', tick: 1.5 }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'over', tick: '19' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'over' }))).toBeNull();
  });
  it('over carries a result', () => {
    const ok = { t: 'over', tick: 40, result: { winner: 1, by: 'annihilation' } };
    expect(parseClientMsg(JSON.stringify(ok))).toEqual(ok);
    const draw = { t: 'over', tick: 40, result: { winner: null, by: 'mutual' } };
    expect(parseClientMsg(JSON.stringify(draw))).toEqual(draw);
    expect(parseClientMsg(JSON.stringify({ t: 'over', tick: 40 }))).toEqual({ t: 'over', tick: 40 });
    expect(parseClientMsg(JSON.stringify({ t: 'over', tick: 40, result: { winner: 2, by: 'annihilation' } }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'over', tick: 40, result: { winner: 0, by: 'surrender' } }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'over', tick: 40, result: 'won' }))).toBeNull();
  });
  it('parses ended over, and the server never takes over from a client', () => {
    expect(parseServerMsg(JSON.stringify({ t: 'ended', reason: 'over' }))).toEqual({ t: 'ended', reason: 'over' });
    expect(parseServerMsg(JSON.stringify({ t: 'over', tick: 19 }))).toBeNull();
  });
  it('closes two minutes after the result', () => {
    expect(OVER_CLOSE_MS).toBe(120_000);
  });

  it('parses dropped, back and ended forfeit, and refuses them malformed', () => {
    expect(parseServerMsg(JSON.stringify({ t: 'dropped', seat: 1, remainingMs: 60_000 }))).toEqual({ t: 'dropped', seat: 1, remainingMs: 60_000 });
    expect(parseServerMsg(JSON.stringify({ t: 'dropped', seat: 2, remainingMs: 1 }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'dropped', seat: 1, remainingMs: -1 }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'dropped', seat: 1 }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'back', seat: 0 }))).toEqual({ t: 'back', seat: 0 });
    expect(parseServerMsg(JSON.stringify({ t: 'back' }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'ended', reason: 'forfeit', seat: 0 }))).toEqual({ t: 'ended', reason: 'forfeit', seat: 0 });
    // GH-2958 part 2: a forfeit for holding the match keeps its cause; a cause on anything else, or any other cause, is dropped.
    expect(parseServerMsg(JSON.stringify({ t: 'ended', reason: 'forfeit', seat: 1, cause: 'held' }))).toEqual({ t: 'ended', reason: 'forfeit', seat: 1, cause: 'held' });
    expect(parseServerMsg(JSON.stringify({ t: 'ended', reason: 'surrender', seat: 1, cause: 'held' }))).toEqual({ t: 'ended', reason: 'surrender', seat: 1 });
    expect(parseServerMsg(JSON.stringify({ t: 'ended', reason: 'forfeit', seat: 1, cause: 'gone' }))).toEqual({ t: 'ended', reason: 'forfeit', seat: 1 });
    expect(parseServerMsg(JSON.stringify({ t: 'ended', reason: 'forfeit', seat: 2, cause: 'held' }))).toBeNull();
    expect(FORFEIT_MS).toBe(60_000);
  });
  it('endingLoser: a surrender, a leave and a forfeit name who lost; anything else, or no seat, names nobody', () => {
    expect(endingLoser('surrender', 1)).toBe(1);
    expect(endingLoser('left', 0)).toBe(0);
    expect(endingLoser('forfeit', 1)).toBe(1);
    expect(endingLoser('left', undefined)).toBeNull();
    for (const r of ['void', 'expired', 'over']) expect(endingLoser(r, 0)).toBeNull();
  });
});

describe('N4a: advisor, done, advisors and the round stall', () => {
  const MOVE = { kind: 'move', ids: [1], x: 3, y: 4 };
  it('parseClientMsg returns an advisor message CLEANED, and refuses one it cannot clean', () => {
    const raw = JSON.stringify({ t: 'advisor', a: { kind: 'proposal', id: 2, cmd: { ...MOVE, pad: 'x'.repeat(5000) }, note: 'go' } });
    expect(raw.length).toBeGreaterThan(MAX_MESSAGE_BYTES);
    expect(parseClientMsg(raw)).toBeNull();   // over the cap, whatever it carries
    const small = JSON.stringify({ t: 'advisor', a: { kind: 'proposal', id: 2, cmd: { ...MOVE, pad: 'x'.repeat(100) }, note: 'go‮' } });
    expect(parseClientMsg(small)).toEqual({ t: 'advisor', a: { kind: 'proposal', id: 2, cmd: MOVE, note: 'go' } });
    expect(parseClientMsg(JSON.stringify({ t: 'advisor', a: { kind: 'ping', x: 256, y: 0 } }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'advisor' }))).toBeNull();
  });
  it('done carries a round that is a non-negative integer', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'done', round: 4 }))).toEqual({ t: 'done', round: 4 });
    expect(parseClientMsg(JSON.stringify({ t: 'done', round: 0 }))).toEqual({ t: 'done', round: 0 });
    expect(parseClientMsg(JSON.stringify({ t: 'done', round: -1 }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'done', round: 1.5 }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'done' }))).toBeNull();
  });
  it('parseServerMsg: advisor relays a cleaned message and its sender', () => {
    expect(parseServerMsg(JSON.stringify({ t: 'advisor', from: 'advisor', a: { kind: 'text', text: 'hi‮' } })))
      .toEqual({ t: 'advisor', from: 'advisor', a: { kind: 'text', text: 'hi' } });
    expect(parseServerMsg(JSON.stringify({ t: 'advisor', from: 'human', a: { kind: 'accept', id: 1 } })))
      .toEqual({ t: 'advisor', from: 'human', a: { kind: 'accept', id: 1 } });
    expect(parseServerMsg(JSON.stringify({ t: 'advisor', from: 'bot', a: { kind: 'accept', id: 1 } }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'advisor', from: 'human', a: { kind: 'accept', id: 1.5 } }))).toBeNull();
  });
  it('parseServerMsg: advisors accepts null or a scope per seat, and refuses the rest', () => {
    expect(parseServerMsg(JSON.stringify({ t: 'advisors', present: [null, 'assist'] }))).toEqual({ t: 'advisors', present: [null, 'assist'] });
    expect(parseServerMsg(JSON.stringify({ t: 'advisors', present: ['advise', null] }))).toEqual({ t: 'advisors', present: ['advise', null] });
    expect(parseServerMsg(JSON.stringify({ t: 'advisors', present: ['command', null] }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'advisors', present: [null] }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'advisors', present: [null, null, null] }))).toBeNull();
    expect(parseServerMsg(JSON.stringify({ t: 'advisors' }))).toBeNull();
  });
  it('a stall with reason round parses; an unknown reason does not', () => {
    expect(parseServerMsg(JSON.stringify({ t: 'stall', reason: 'round', seat: 1 }))).toEqual({ t: 'stall', reason: 'round', seat: 1 });
    expect(parseServerMsg(JSON.stringify({ t: 'stall', reason: 'later', seat: 1 }))).toBeNull();
    // GH-2958 part 2 (text 4): a replay's percent, a whole number 0-100, or nothing at all.
    expect(parseServerMsg(JSON.stringify({ t: 'stall', reason: 'behind', seat: 1, replay: 37 }))).toEqual({ t: 'stall', reason: 'behind', seat: 1, replay: 37 });
    expect(parseServerMsg(JSON.stringify({ t: 'stall', reason: 'behind', seat: 1, replay: 0 }))).toEqual({ t: 'stall', reason: 'behind', seat: 1, replay: 0 });
    // A first load, which has no percent; anything but `true` is no first load, never a refused message.
    expect(parseServerMsg(JSON.stringify({ t: 'stall', reason: 'behind', seat: 1, loading: true }))).toEqual({ t: 'stall', reason: 'behind', seat: 1, loading: true });
    expect(parseServerMsg(JSON.stringify({ t: 'stall', reason: 'behind', seat: 1, loading: 'yes' }))).toEqual({ t: 'stall', reason: 'behind', seat: 1 });
    for (const bad of [101, -1, 3.5, '37', null]) expect(parseServerMsg(JSON.stringify({ t: 'stall', reason: 'behind', seat: 1, replay: bad }))).toBeNull();
  });
});

describe('cleanCommand: setStance', () => {
  it('setStance: hold takes no radius; ambush takes an optional integer radius in (0, 10 tiles]', () => {
    expect(cleanCommand({ kind: 'setStance', ids: [1], stance: 'hold' })).toEqual({ kind: 'setStance', ids: [1], stance: 'hold' });
    expect(cleanCommand({ kind: 'setStance', ids: [1], stance: 'ambush' })).toEqual({ kind: 'setStance', ids: [1], stance: 'ambush' });
    expect(cleanCommand({ kind: 'setStance', ids: [1], stance: 'ambush', radius: 196608 })).toEqual({ kind: 'setStance', ids: [1], stance: 'ambush', radius: 196608 });
    const bad: unknown[] = [
      { kind: 'setStance', ids: [1], stance: 'patrol' },
      { kind: 'setStance', ids: [1], stance: 'hold', radius: 196608 },
      { kind: 'setStance', ids: [1], stance: 'ambush', radius: 0 },
      { kind: 'setStance', ids: [1], stance: 'ambush', radius: -65536 },
      { kind: 'setStance', ids: [1], stance: 'ambush', radius: 655361 },
      { kind: 'setStance', ids: [1], stance: 'ambush', radius: 3.5 },
      { kind: 'setStance', stance: 'hold' },
    ];
    for (const b of bad) expect(cleanCommand(b), JSON.stringify(b)).toBeNull();
    // An unknown key is stripped, not carried (the #566 rule this function exists for).
    expect(cleanCommand({ kind: 'setStance', ids: [1], stance: 'ambush', pad: 'x'.repeat(4000) })).toEqual({ kind: 'setStance', ids: [1], stance: 'ambush' });
  });
  it('N3 Task 9: patrol takes 2 to MAX_PATROL_WAYPOINTS integer pairs, rebuilt pair by pair, and no radius', () => {
    const two = [[65536, 65536], [655360, 131072]];
    expect(cleanCommand({ kind: 'setStance', ids: [1, 1], stance: 'patrol', waypoints: two })).toEqual({ kind: 'setStance', ids: [1], stance: 'patrol', waypoints: two });
    const four = [[0, 0], [1, 1], [2, 2], [3, 3]];
    expect(MAX_PATROL_WAYPOINTS).toBe(4);
    expect(cleanCommand({ kind: 'setStance', ids: [1], stance: 'patrol', waypoints: four })).toEqual({ kind: 'setStance', ids: [1], stance: 'patrol', waypoints: four });
    // A pair carries nothing but its two integers.
    const extra = [[0, 0, 7], [1, 1]];
    const bad: unknown[] = [
      { kind: 'setStance', ids: [1], stance: 'patrol', waypoints: [[0, 0]] },               // one point is not a beat
      { kind: 'setStance', ids: [1], stance: 'patrol', waypoints: [...four, [4, 4]] },      // five
      { kind: 'setStance', ids: [1], stance: 'patrol', waypoints: [] },
      { kind: 'setStance', ids: [1], stance: 'patrol', waypoints: [[0, 0], [1.5, 1]] },     // not Q16.16 integers
      { kind: 'setStance', ids: [1], stance: 'patrol', waypoints: [[0, 0], ['1', 1]] },
      { kind: 'setStance', ids: [1], stance: 'patrol', waypoints: extra },
      { kind: 'setStance', ids: [1], stance: 'patrol', waypoints: [[0, 0], { x: 1, y: 1 }] },
      { kind: 'setStance', ids: [1], stance: 'patrol', waypoints: { 0: [0, 0], 1: [1, 1], length: 2 } },
      { kind: 'setStance', ids: [1], stance: 'patrol', waypoints: two, radius: 196608 },
      { kind: 'setStance', ids: [1], stance: 'hold', waypoints: two },                     // a hold has no beat
      { kind: 'setStance', stance: 'patrol', waypoints: two },
    ];
    for (const b of bad) expect(cleanCommand(b), JSON.stringify(b)).toBeNull();
    const padded = cleanCommand({ kind: 'setStance', ids: [1], stance: 'patrol', waypoints: two, pad: 'x' });
    expect(padded).toEqual({ kind: 'setStance', ids: [1], stance: 'patrol', waypoints: two });
  });
});

describe('cleanCommand: build and support (N2)', () => {
  it('rebuilds both shapes from their declared fields, and refuses a bad unit id, kind, point or side', () => {
    expect(cleanCommand({ kind: 'build', side: 0, unit: 'inf_squad' })).toEqual({ kind: 'build', side: 0, unit: 'inf_squad' });
    expect(cleanCommand({ kind: 'support', side: 0, support: 'drone_sweep', x: 131072, y: 196608 }))
      .toEqual({ kind: 'support', side: 0, support: 'drone_sweep', x: 131072, y: 196608 });
    const bad: unknown[] = [
      { kind: 'build', side: 0, unit: 'Inf Squad' },
      { kind: 'build', side: 0, unit: 'x'.repeat(33) },
      { kind: 'build', side: 0, unit: 3 },
      { kind: 'build', unit: 'inf_squad' },
      { kind: 'build', side: 0.5, unit: 'inf_squad' },
      { kind: 'support', side: 0, support: 'nuke', x: 0, y: 0 },
      { kind: 'support', side: 0, support: 'air_strike', x: 1.5, y: 0 },
      { kind: 'support', side: 0, support: 'air_strike', x: 0, y: 2.5 },
      { kind: 'support', support: 'air_strike', x: 0, y: 0 },
    ];
    for (const b of bad) expect(cleanCommand(b), JSON.stringify(b)).toBeNull();
    // An unknown key is stripped, not carried (#566).
    expect(cleanCommand({ kind: 'build', side: 0, unit: 'inf_squad', pad: 'x'.repeat(4000) })).toEqual({ kind: 'build', side: 0, unit: 'inf_squad' });
    expect(cleanCommand({ kind: 'support', side: 0, support: 'smoke_screen', x: 1, y: 2, pad: 'x'.repeat(4000) }))
      .toEqual({ kind: 'support', side: 0, support: 'smoke_screen', x: 1, y: 2 });
  });
});

describe('cleanCommand: the formation field (GH-859 P1a)', () => {
  it('a formation move and attack-move round-trip, unknown keys still stripped', () => {
    const move = { kind: 'move', ids: [1, 2], x: 65536, y: 131072, formation: 'column' };
    const atk = { kind: 'attackMove', ids: [3], x: 0, y: 0, sweep: true, append: true, formation: 'attack' };
    expect(cleanCommand(move)).toEqual(move);
    expect(cleanCommand(atk)).toEqual(atk);
    expect(cleanCommand({ ...move, pad: 'x'.repeat(4000) })).toEqual(move);
  });
  it('a move without the field is unchanged, and carries no formation key', () => {
    const plain = { kind: 'move', ids: [1], x: 5, y: 6 };
    expect(cleanCommand(plain)).toEqual(plain);
    expect(Object.keys(cleanCommand(plain) as object)).toEqual(['kind', 'ids', 'x', 'y']);
  });
  it('a non-string, an empty string, a 33-character id, an upper-case one and a separator each void the order', () => {
    for (const bad of [7, '', 'a'.repeat(33), 'Column', 'a-b', '1column', null, ['column']]) {
      expect(cleanCommand({ kind: 'move', ids: [1], x: 0, y: 0, formation: bad }), JSON.stringify(bad)).toBeNull();
      expect(cleanCommand({ kind: 'attackMove', ids: [1], x: 0, y: 0, formation: bad }), JSON.stringify(bad)).toBeNull();
    }
    // the longest legal one is 32 characters
    expect(cleanCommand({ kind: 'move', ids: [1], x: 0, y: 0, formation: 'a'.repeat(32) })).not.toBeNull();
  });
  it('smoke carries no formation: the key is stripped, not honoured', () => {
    expect(cleanCommand({ kind: 'smoke', ids: [1], x: 1, y: 2, formation: 'column' })).toEqual({ kind: 'smoke', ids: [1], x: 1, y: 2 });
  });
});

describe('cleanCommand: the line verbs (F4 Task 5b)', () => {
  it('rebuilds the clean shapes and strips unknown keys', () => {
    const pad = 'x'.repeat(4000);
    const ok: [Record<string, unknown>, Record<string, unknown>][] = [
      [{ kind: 'build', side: 0, unit: 'inf_squad', line: 0 }, { kind: 'build', side: 0, unit: 'inf_squad', line: 0 }],
      [{ kind: 'cancelBuild', side: 0, line: 3, index: -1 }, { kind: 'cancelBuild', side: 0, line: 3, index: -1 }],
      [{ kind: 'cancelBuild', side: 0, line: 0, index: 15 }, { kind: 'cancelBuild', side: 0, line: 0, index: 15 }],
      [{ kind: 'setRally', side: 0, line: 1, x: 5, y: 6 }, { kind: 'setRally', side: 0, line: 1, x: 5, y: 6 }],
      [{ kind: 'clearRally', side: 0, line: 2 }, { kind: 'clearRally', side: 0, line: 2 }],
    ];
    for (const [raw, clean] of ok) {
      expect(cleanCommand(raw), JSON.stringify(raw)).toEqual(clean);
      expect(cleanCommand({ ...raw, pad }), JSON.stringify(raw)).toEqual(clean);
    }
  });
  it('refuses a line or index out of range, a non-integer, a string and a missing line', () => {
    const bad: unknown[] = [
      { kind: 'build', side: 0, unit: 'inf_squad', line: -1 },
      { kind: 'build', side: 0, unit: 'inf_squad', line: 4 },
      { kind: 'build', side: 0, unit: 'inf_squad', line: 1.5 },
      { kind: 'build', side: 0, unit: 'inf_squad', line: '0' },
      { kind: 'cancelBuild', side: 0, line: 0, index: -2 },
      { kind: 'cancelBuild', side: 0, line: 0, index: 16 },
      { kind: 'cancelBuild', side: 0, index: 0 },
      { kind: 'setRally', side: 0, line: 0, x: 1.5, y: 2 },
      { kind: 'setRally', side: 0, x: 1, y: 2 },
      { kind: 'clearRally', side: 0 },
    ];
    for (const b of bad) expect(cleanCommand(b), JSON.stringify(b)).toBeNull();
  });
});

describe('cleanCommand: field works (GH-277)', () => {
  it('refuses the sim-level construct and cancelConstruct, well-formed as they are', () => {
    expect(cleanCommand({ kind: 'construct', ids: [1], structType: 0, x: 4, y: 4 })).toBeNull();
    expect(cleanCommand({ kind: 'cancelConstruct', site: 0 })).toBeNull();
  });
  it('rebuilds raiseWorks and cancelWorks, deduplicating ids and stripping unknown keys', () => {
    const pad = 'x'.repeat(4000);
    expect(cleanCommand({ kind: 'raiseWorks', side: 0, works: 'kdf_outpost', x: 4, y: 5, ids: [3, 3, 1], pad }))
      .toEqual({ kind: 'raiseWorks', side: 0, works: 'kdf_outpost', x: 4, y: 5, ids: [3, 1] });
    expect(cleanCommand({ kind: 'cancelWorks', side: 0, site: 2, pad })).toEqual({ kind: 'cancelWorks', side: 0, site: 2 });
  });
  it('refuses a bad works id, a non-integer tile, missing ids, or a missing site', () => {
    const bad: unknown[] = [
      { kind: 'raiseWorks', side: 0, works: 'KDF-outpost', x: 4, y: 5, ids: [] },
      { kind: 'raiseWorks', side: 0, works: 'x'.repeat(33), x: 4, y: 5, ids: [] },
      { kind: 'raiseWorks', side: 0, works: 'kdf_outpost', x: 4.5, y: 5, ids: [] },
      { kind: 'raiseWorks', side: 0, works: 'kdf_outpost', x: 4, y: 5 },
      { kind: 'raiseWorks', works: 'kdf_outpost', x: 4, y: 5, ids: [] },
      { kind: 'cancelWorks', side: 0 },
      { kind: 'cancelWorks', side: 0, site: 0.5 },
    ];
    for (const b of bad) expect(cleanCommand(b), JSON.stringify(b)).toBeNull();
  });
});

describe('cleanCommand: versus tunnels (GH-681)', () => {
  it('enterTunnel carries ids and an integer route; vent carries ids and raid or exit; extra keys are stripped', () => {
    expect(cleanCommand({ kind: 'enterTunnel', ids: [1, 2], tunnel: 0, pad: 'x' })).toEqual({ kind: 'enterTunnel', ids: [1, 2], tunnel: 0 });
    expect(cleanCommand({ kind: 'vent', ids: [1], mode: 'raid', pad: 'x' })).toEqual({ kind: 'vent', ids: [1], mode: 'raid' });
    expect(cleanCommand({ kind: 'vent', ids: [1], mode: 'exit' })).toEqual({ kind: 'vent', ids: [1], mode: 'exit' });
  });
  it('refuses a missing or malformed route, mode or id list', () => {
    for (const bad of [
      { kind: 'enterTunnel', ids: [1] },
      { kind: 'enterTunnel', ids: [1], tunnel: 0.5 },
      { kind: 'enterTunnel', ids: 'x', tunnel: 0 },
      { kind: 'vent', ids: [1] },
      { kind: 'vent', ids: [1], mode: 'stay' },
      { kind: 'vent', ids: [1], mode: 1 },
      { kind: 'vent', mode: 'raid' },
    ]) {
      expect(cleanCommand(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('hello.from and the log from echo (snapshot S3, D6)', () => {
  const hello = (extra: Record<string, unknown>) => parseClientMsg(JSON.stringify({ t: 'hello', ticket: 'abc', build: '0.1', ...extra }));
  it('a hello without from parses to exactly { t, ticket, build }, with no from key', () => {
    const m = hello({});
    expect(m).toStrictEqual({ t: 'hello', ticket: 'abc', build: '0.1' });
    expect(Object.keys(m ?? {})).toEqual(['t', 'ticket', 'build']);
  });
  it('from 0, 1200 and 0x7fffffff round-trip', () => {
    for (const from of [0, 1200, 0x7fffffff]) expect(hello({ from })).toStrictEqual({ t: 'hello', ticket: 'abc', build: '0.1', from });
  });
  it('from -1, 1.5, "5", null and 2^31 refuse the whole hello', () => {
    for (const from of [-1, 1.5, '5', null, 2 ** 31]) expect(hello({ from })).toBeNull();
  });
  it('a log with from round-trips (whole and in parts) and one without it is unchanged', () => {
    const wire = (o: Record<string, unknown>) => parseServerMsg(JSON.stringify({ t: 'log', config: CFG, frames: [], ...o }));
    expect(wire({ from: 1200 })).toStrictEqual({ t: 'log', config: CFG, frames: [], from: 1200 });
    expect(wire({ from: 0, part: 1, parts: 3 })).toStrictEqual({ t: 'log', config: CFG, frames: [], part: 1, parts: 3, from: 0 });
    const plain = wire({});
    expect(plain).toStrictEqual({ t: 'log', config: CFG, frames: [] });
    expect(Object.keys(plain ?? {})).toEqual(['t', 'config', 'frames']);
  });
  it('a log whose from is -1, 1.5, "5", null or 2^31 is refused', () => {
    for (const from of [-1, 1.5, '5', null, 2 ** 31]) {
      expect(parseServerMsg(JSON.stringify({ t: 'log', config: CFG, frames: [], from }))).toBeNull();
    }
  });
});

describe('cleanCommand: the set-up commands (GH-976 v2, R0.9)', () => {
  it('rebuilds setupReady, fortify and unfortify from their declared fields, and drops a stray one', () => {
    expect(cleanCommand({ kind: 'setupReady', side: 1 })).toEqual({ kind: 'setupReady', side: 1 });
    expect(cleanCommand({ kind: 'fortify', side: 0, kit: 2, x: 10, y: 11 })).toEqual({ kind: 'fortify', side: 0, kit: 2, x: 10, y: 11 });
    expect(cleanCommand({ kind: 'unfortify', side: 0, x: 10, y: 11 })).toEqual({ kind: 'unfortify', side: 0, x: 10, y: 11 });
    const pad = 'x'.repeat(4000);
    expect(cleanCommand({ kind: 'setupReady', side: 0, pad })).toEqual({ kind: 'setupReady', side: 0 });
    expect(cleanCommand({ kind: 'fortify', side: 0, kit: 0, x: 1, y: 2, pad, ids: [1] })).toEqual({ kind: 'fortify', side: 0, kit: 0, x: 1, y: 2 });
    expect(cleanCommand({ kind: 'unfortify', side: 0, x: 1, y: 2, pad })).toEqual({ kind: 'unfortify', side: 0, x: 1, y: 2 });
    expect(Object.keys(cleanCommand({ kind: 'fortify', side: 0, kit: 0, x: 1, y: 2, pad }) as object)).toEqual(['kind', 'side', 'kit', 'x', 'y']);
  });
  it('refuses a missing or non-integer field', () => {
    const bad: unknown[] = [
      { kind: 'setupReady' }, { kind: 'setupReady', side: '0' }, { kind: 'setupReady', side: 0.5 },
      { kind: 'fortify', side: 0, kit: 0, x: 1 }, { kind: 'fortify', side: 0, x: 1, y: 2 }, { kind: 'fortify', side: 0, kit: 0.5, x: 1, y: 2 },
      { kind: 'fortify', side: 0, kit: 0, x: '1', y: 2 }, { kind: 'fortify', kit: 0, x: 1, y: 2 },
      { kind: 'unfortify', side: 0, x: 1 }, { kind: 'unfortify', x: 1, y: 2 }, { kind: 'unfortify', side: 0, x: 1.5, y: 2 },
    ];
    for (const b of bad) expect(cleanCommand(b), JSON.stringify(b)).toBeNull();
  });
});

describe('lobby seat labels (GH-1075 A3 Task 3.5)', () => {
  const seat = (extra: Record<string, unknown>) => ({ seat: 1, callsign: 'G', connected: true, ready: false, ...extra });
  const lobby = (seats: unknown[]) => parseServerMsg(JSON.stringify({ t: 'lobby', config: null, seats, you: 0, map: 'tel_marum' }));
  const seatsOf = (m: ReturnType<typeof lobby>) => (m !== null && m.t === 'lobby' ? m.seats : []);

  it('drops a 25 code point member and keeps the rest of the lobby', () => {
    const seats = seatsOf(lobby([seat({ member: { name: 'x'.repeat(25), publicId: '7K3M9Q2X' } }), { ...seat({}), seat: 0 }]));
    expect(seats).toHaveLength(2);
    expect(seats[0]).not.toHaveProperty('member');
    expect(seats[0]?.callsign).toBe('G');
  });

  it('keeps a good member, with and without a record, and drops a bad record or id', () => {
    const good = { name: 'Alpha', publicId: '7K3M9Q2X' };
    expect(seatsOf(lobby([seat({ member: good })]))[0]?.member).toEqual(good);
    const rec = { won: 2, lost: 0, drawn: 1 };
    expect(seatsOf(lobby([seat({ member: { ...good, record: rec } })]))[0]?.member).toEqual({ ...good, record: rec });
    expect(seatsOf(lobby([seat({ member: { ...good, record: { won: -1, lost: 0, drawn: 0 } } })]))[0]).not.toHaveProperty('member');
    expect(seatsOf(lobby([seat({ member: { ...good, publicId: 'short' } })]))[0]).not.toHaveProperty('member');
  });

  it('drops an other botModel with no name, round-trips a listed one', () => {
    const bad = seatsOf(lobby([seat({ kind: 'bot', botModel: { id: 'other' } })]))[0];
    expect(bad).not.toHaveProperty('botModel');
    expect(bad?.kind).toBe('bot');
    expect(seatsOf(lobby([seat({ kind: 'bot', botModel: { id: 'claude-sonnet-5-5' } })]))[0]?.botModel).toEqual({ id: 'claude-sonnet-5-5' });
  });
});

// GH-2736 (GH-1417 S4): the room's chat switch after the start, its own message.
describe('chatState (GH-2736)', () => {
  it('parses chat true and false, and refuses anything else', () => {
    expect(parseServerMsg('{"t":"chatState","chat":false}')).toEqual({ t: 'chatState', chat: false });
    expect(parseServerMsg('{"t":"chatState","chat":true}')).toEqual({ t: 'chatState', chat: true });
    for (const raw of ['{"t":"chatState"}', '{"t":"chatState","chat":"false"}', '{"t":"chatState","chat":0}']) expect(parseServerMsg(raw), raw).toBeNull();
  });
});


describe('cleanCommand: raiseWorks carries a run\'s dir and len (GH-73 B1)', () => {
  const base = { kind: 'raiseWorks', side: 0, works: 'kdf_wire', x: 4, y: 5, ids: [1] };
  it('a footprint request is the bytes it always was: no dir, no len', () => {
    expect(cleanCommand(base)).toEqual({ kind: 'raiseWorks', side: 0, works: 'kdf_wire', x: 4, y: 5, ids: [1] });
    expect(Object.keys(cleanCommand(base) ?? {})).not.toContain('dir');
  });
  it('a run keeps both, as integers', () => {
    expect(cleanCommand({ ...base, dir: 1, len: 6 })).toEqual({ ...base, dir: 1, len: 6 });
  });
  it('a dir or len that is not an integer refuses the command (the sim checks the range)', () => {
    for (const bad of [{ dir: 1.5, len: 2 }, { dir: '1', len: 2 }, { dir: 1, len: null }, { dir: 0, len: 2.5 }]) {
      expect(cleanCommand({ ...base, ...bad }), JSON.stringify(bad)).toBeNull();
    }
  });
});
