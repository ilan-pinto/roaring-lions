// GH-3050 (GH-1383 slice 3), T3a: what `validateConfig` does with `SeatConfig.doctrine`. Each refusal is one mutation of a config
// the validator ACCEPTS with the same field valid, so a check that refused everything (or nothing) cannot pass. The gate is the
// function's second argument; the constant itself is pinned shut below.
import { describe, expect, it } from 'vitest';
import { DOCTRINE_IDS, DOCTRINES_OPEN, botDoctrine, doctrineAllowed, economyRoom, isDoctrineId, parseClientMsg, validateConfig, type MatchConfig, type SeatConfig } from './index';

const CONFIG: MatchConfig = {
  matchId: 'm1', code: 'ABCDEF', seed: 20260727, map: 'beit_sahwan_outskirts', mode: 'sandbox',
  seats: [
    { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p0', callsign: 'Host', kind: 'human' },
    { seat: 1, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p1', callsign: 'Guest', kind: 'human' },
  ],
  pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: '0.123.1', dataDigest: 0,
};
/** A KDF (seat 0) v Sarim (seat 1) economy room with a pick on each seat. */
const ECONOMY: MatchConfig = {
  ...CONFIG, mode: 'versus', map: 'tel_marum',
  seats: [
    { ...CONFIG.seats[0], side: 0, faction: 'kdf', doctrine: 'kdf_armour' },
    { ...CONFIG.seats[1], side: 1, faction: 'sarim', doctrine: 'sarim_raid' },
  ],
};
const json = (c: unknown): unknown => JSON.parse(JSON.stringify(c));
const withSeat0 = (extra: Record<string, unknown>, base: MatchConfig = ECONOMY): unknown => ({ ...base, seats: [{ ...base.seats[0], ...extra }, base.seats[1]] });
const OPEN = true;

describe('GH-3050 T3a: validateConfig and SeatConfig.doctrine', () => {
  it('the gate ships SHUT: no config carries a pick in this build', () => {
    expect(DOCTRINES_OPEN).toBe(false);
    expect(validateConfig(json(ECONOMY))).toBeNull();
  });

  it('ACCEPTS the valid pick on each seat while the gate is open, and returns it typed', () => {
    expect(validateConfig(json(ECONOMY), OPEN)).toEqual(ECONOMY);
  });

  it('refuses a pick while the gate is shut, on either seat (a stale or forged config fails loudly)', () => {
    expect(validateConfig(json(ECONOMY), false)).toBeNull();
    const only1 = { ...ECONOMY, seats: [{ ...ECONOMY.seats[0], doctrine: undefined }, ECONOMY.seats[1]] };
    expect(validateConfig(json(only1), false)).toBeNull();
    expect(validateConfig(json(only1), OPEN)).not.toBeNull();
  });

  it('refuses a number, an empty string, an array, an object, null and a reserved key', () => {
    for (const bad of [7, '', ['kdf_armour'], { id: 'kdf_armour' }, null, true]) {
      expect(validateConfig(withSeat0({ doctrine: bad }), OPEN), JSON.stringify(bad)).toBeNull();
    }
    for (const key of ['__proto__', 'constructor', 'prototype']) expect(validateConfig(withSeat0({ doctrine: key }), OPEN), key).toBeNull();
  });

  it("refuses the OTHER faction's pick, and an id this build does not ship (never cleaned to the base)", () => {
    expect(validateConfig(withSeat0({ doctrine: 'sarim_raid' }), OPEN)).toBeNull();
    expect(validateConfig(withSeat0({ doctrine: 'kdf_nonexistent' }), OPEN)).toBeNull();
    expect(validateConfig(withSeat0({ doctrine: 'KDF_ARMOUR' }), OPEN)).toBeNull();
    expect(validateConfig(withSeat0({ doctrine: ' kdf_armour' }), OPEN)).toBeNull();
    // ...and the same on the second seat, a Sarim seat holding a KDF id.
    expect(validateConfig({ ...ECONOMY, seats: [ECONOMY.seats[0], { ...ECONOMY.seats[1], doctrine: 'kdf_armour' }] }, OPEN)).toBeNull();
  });

  it('refuses the field in a mirror room, a win-mode room and a sandbox (only a room with a camp has a menu to change)', () => {
    const mirror: MatchConfig = { ...ECONOMY, seats: [{ ...ECONOMY.seats[0], faction: 'kdf' }, { ...ECONOMY.seats[1], faction: 'kdf', side: 1, doctrine: undefined }] };
    expect(economyRoom(mirror)).toBe(false);
    expect(validateConfig(json(mirror), OPEN)).toBeNull();
    const winMode: MatchConfig = { ...ECONOMY, winMode: 'flag' };
    expect(validateConfig(json(winMode), OPEN)).toBeNull();
    const sandbox: MatchConfig = { ...ECONOMY, mode: 'sandbox' };
    expect(validateConfig(json(sandbox), OPEN)).toBeNull();
    // the same two rooms without a pick are accepted: the refusal is the field, not the room
    const strip = (c: MatchConfig): MatchConfig => ({ ...c, seats: c.seats.map((s) => ({ ...s, doctrine: undefined })) as [SeatConfig, SeatConfig] });
    expect(validateConfig(json(strip(winMode)), OPEN)).not.toBeNull();
    expect(validateConfig(json(strip(sandbox)), OPEN)).not.toBeNull();
  });

  it('a config with no pick on either seat is accepted, gate open or shut (every room, every replay written so far)', () => {
    const none: MatchConfig = { ...ECONOMY, seats: [{ ...ECONOMY.seats[0], doctrine: undefined }, { ...ECONOMY.seats[1], doctrine: undefined }] };
    expect(validateConfig(json(none))).toEqual(json(none));
    expect(validateConfig(json(none), OPEN)).not.toBeNull();
  });

  it('an own `__proto__` key on a seat is not read as a pick', () => {
    const forged = JSON.parse(`{"seat":0,"side":0,"faction":"kdf","kit":"matched","tiers":{},"unlocks":[],"player":"p0","callsign":"Host","kind":"human","__proto__":{"doctrine":"kdf_armour"}}`) as SeatConfig;
    expect(Object.hasOwn(forged, 'doctrine')).toBe(false);
    expect(validateConfig({ ...ECONOMY, seats: [forged, { ...ECONOMY.seats[1], doctrine: undefined }] }, OPEN)).not.toBeNull();
  });

  it('doctrineAllowed (what the Worker asks before a config exists) is economyRoom (what the config is asked) over every mode, win mode and pairing', () => {
    const factions: ['kdf' | 'sarim', 'kdf' | 'sarim'][] = [['kdf', 'kdf'], ['kdf', 'sarim'], ['sarim', 'kdf'], ['sarim', 'sarim']];
    for (const mode of ['sandbox', 'versus'] as const) {
      for (const winMode of [undefined, 'flag', 'points'] as const) {
        for (const f of factions) {
          const c = { mode, ...(winMode === undefined ? {} : { winMode }), seats: [{ faction: f[0] }, { faction: f[1] }] } as unknown as Pick<MatchConfig, 'mode' | 'seats' | 'winMode'>;
          expect(doctrineAllowed({ mode, ...(winMode === undefined ? {} : { winMode }), factions: f }), `${mode}/${winMode}/${f}`).toBe(economyRoom(c));
        }
      }
    }
  });
});

describe('GH-3050: the twin table', () => {
  it('names three picks a faction, never the other faction\'s, with no reserved key', () => {
    expect(DOCTRINE_IDS.kdf).toHaveLength(3);
    expect(DOCTRINE_IDS.sarim).toHaveLength(3);
    expect(isDoctrineId('kdf', 'kdf_armour')).toBe(true);
    expect(isDoctrineId('kdf', 'sarim_raid')).toBe(false);
    expect(isDoctrineId('sarim', 'sarim_raid')).toBe(true);
    for (const key of ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty']) expect(isDoctrineId('kdf', key), key).toBe(false);
    expect(isDoctrineId('kdf', undefined)).toBe(false);
    expect(isDoctrineId('kdf', 3)).toBe(false);
  });

  it("a computer seat's pick is a pure function of the room seed and the seat, always one of its faction's", () => {
    for (const seed of [0, 1, -1, 20260727, 0x7fffffff, -0x80000000]) {
      for (const seat of [0, 1] as const) {
        for (const f of ['kdf', 'sarim'] as const) {
          const a = botDoctrine(f, seed, seat);
          expect(a).toBe(botDoctrine(f, seed, seat));
          expect(isDoctrineId(f, a), `${f} ${seed} ${seat}`).toBe(true);
        }
      }
    }
    // it is not a constant: over many seeds every id of a faction comes up
    const seen = new Set<string>();
    for (let seed = 0; seed < 300; seed++) seen.add(botDoctrine('kdf', seed * 7919, 0));
    expect([...seen].sort()).toEqual([...DOCTRINE_IDS.kdf].sort());
  });
});

describe('GH-3050: the lobby message', () => {
  it('parses a string id and nothing else', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'doctrine', id: 'kdf_armour' }))).toEqual({ t: 'doctrine', id: 'kdf_armour' });
    for (const bad of [{ t: 'doctrine' }, { t: 'doctrine', id: 3 }, { t: 'doctrine', id: '' }, { t: 'doctrine', id: ['a'] }, { t: 'doctrine', id: 'x'.repeat(49) }, { t: 'doctrine', id: null }]) {
      expect(parseClientMsg(JSON.stringify(bad)), JSON.stringify(bad)).toBeNull();
    }
  });
});
