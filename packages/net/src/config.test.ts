import { describe, it, expect } from 'vitest';
import { FIELD_WORKS_LOGISTICS, fieldWorksRequest, fieldWorksRoom, FLAG_SETUP_CAP_MINUTES, FLAG_SETUP_MAPS, flagSetupFor, flagSetupRoom, matchCapMinutesOf, matchCapTicksOf, missileStockRoom, MAP_CAP_MINUTES, MATCH_CAP_MINUTES_DEFAULT, endOfSeat, matchCapMinutes, matchCapTicks, maxLogCmdChars, sidesOfFactions, sidesOfMatchup, FACTION_MATCHUP_MAPS, VERSUS_FAIR_MAPS, factionsOfMatchup, isFactionPair, matchupAllowed, matchupField, validateConfig, fnv1a32, isSnapshotTick, snapshotEvery, versusMapAllowed, winModeAllowed, winModeOpen, winModeRequest, winModesOffered, WIN_MODE_FAIR_FACTION_CELLS, WIN_MODE_FAIR_MAPS, type MatchConfig } from './config';

export const CONFIG: MatchConfig = {
  matchId: 'm1', code: 'ABCDEF', seed: 20260727, map: 'beit_sahwan_outskirts', mode: 'sandbox',
  seats: [
    { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p0', callsign: 'Host', kind: 'human' },
    { seat: 1, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'p1', callsign: 'Guest', kind: 'human' },
  ],
  pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: '0.123.1', dataDigest: 0,
};

describe('validateConfig', () => {
  it('accepts the sandbox config and returns it typed', () => {
    expect(validateConfig(JSON.parse(JSON.stringify(CONFIG)))).toEqual(CONFIG);
  });
  it('accepts a Sarim host on side 1 and its KDF guest on side 0 (LD1, N3)', () => {
    const sarimHost: MatchConfig = { ...CONFIG, mode: 'versus', map: 'tel_marum', seats: [
      { ...CONFIG.seats[0], side: 1, faction: 'sarim' }, { ...CONFIG.seats[1], side: 0, faction: 'kdf' },
    ] };
    expect(validateConfig(JSON.parse(JSON.stringify(sarimHost)))).toEqual(sarimHost);
  });
  it('refuses a missing seat, a non-integer seed, a bad mode and an unknown faction', () => {
    expect(validateConfig({ ...CONFIG, seats: [CONFIG.seats[0]] })).toBeNull();
    expect(validateConfig({ ...CONFIG, seed: 1.5 })).toBeNull();
    expect(validateConfig({ ...CONFIG, mode: 'coop' })).toBeNull();
    expect(validateConfig({ ...CONFIG, seats: [CONFIG.seats[0], { ...CONFIG.seats[1], faction: 'ashwar' }] })).toBeNull();
  });
  it('GH-2045: a standard kit only: a brigade seat, a bought tier, a branch pick and a Store special are each refused', () => {
    const seat = (extra: Record<string, unknown>) => ({ ...CONFIG, seats: [{ ...CONFIG.seats[0], ...extra }, CONFIG.seats[1]] });
    expect(validateConfig(seat({}))).not.toBeNull();
    expect(validateConfig(seat({ picks: {} }))).not.toBeNull();
    expect(validateConfig(seat({ kit: 'brigade' }))).toBeNull();
    expect(validateConfig(seat({ tiers: { mbt_lavi: { armour: 2 } } }))).toBeNull();
    expect(validateConfig(seat({ picks: { mbt_lavi: { firepower: 2 } } }))).toBeNull();
    expect(validateConfig(seat({ unlocks: ['demo_tzav'] }))).toBeNull();
    // The second seat is held to the same rule, and a reserved key cannot ride in as a type or track name.
    expect(validateConfig({ ...CONFIG, seats: [CONFIG.seats[0], { ...CONFIG.seats[1], kit: 'brigade' }] })).toBeNull();
    for (const key of ['__proto__', 'constructor', 'prototype']) expect(validateConfig(seat({ tiers: JSON.parse(`{"${key}": {"armour": 1}}`) })), key).toBeNull();
    // Every remaining field of a seat still round-trips through JSON, byte for byte.
    expect(validateConfig(JSON.parse(JSON.stringify(CONFIG)))).toEqual(CONFIG);
  });
  it('GH-1389: a force handicap (`withhold`) rides a BOT seat of a versus config only, as positive bounded counts', () => {
    const versus = (seat1: Record<string, unknown>, mode = 'versus') => ({ ...CONFIG, mode, map: 'tel_marum', seats: [CONFIG.seats[0], { ...CONFIG.seats[1], ...seat1 }] });
    const bot = { kind: 'bot', withhold: { mbt_lavi: 2 } };
    expect(validateConfig(JSON.parse(JSON.stringify(versus(bot))))).toEqual(versus(bot));
    // Only a computer level sets it, so a human seat carrying one is refused, and so is a sandbox room.
    expect(validateConfig(versus({ kind: 'human', withhold: { mbt_lavi: 2 } }))).toBeNull();
    expect(validateConfig(versus(bot, 'sandbox'))).toBeNull();
    // Counts are integers from 1 to 64 (literal bounds), and no reserved key names a type.
    for (const n of [0, -1, 1.5, 65, '2']) expect(validateConfig(versus({ kind: 'bot', withhold: { mbt_lavi: n } })), String(n)).toBeNull();
    expect(validateConfig(versus({ kind: 'bot', withhold: { mbt_lavi: 64 } }))).not.toBeNull();
    expect(validateConfig(versus({ kind: 'bot', withhold: JSON.parse('{"__proto__": 1}') }))).toBeNull();
    expect(validateConfig(versus({ kind: 'bot', withhold: [2] }))).toBeNull();
    expect(validateConfig(versus({ kind: 'bot', withhold: Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`u${i}`, 1])) }))).toBeNull();
  });
  it('GH-2202: a computer level (`level`) rides a BOT seat of a versus config only, as one of easy, medium and hard', () => {
    const versus = (seat1: Record<string, unknown>, mode = 'versus') => ({ ...CONFIG, mode, map: 'tel_marum', seats: [CONFIG.seats[0], { ...CONFIG.seats[1], ...seat1 }] });
    for (const level of ['easy', 'medium', 'hard']) {
      const bot = { kind: 'bot', level };
      expect(validateConfig(JSON.parse(JSON.stringify(versus(bot)))), level).toEqual(versus(bot));
    }
    // A level names a computer, so a human seat carrying one is refused, and so is a sandbox room.
    expect(validateConfig(versus({ kind: 'human', level: 'hard' }))).toBeNull();
    expect(validateConfig(versus({ kind: 'bot', level: 'hard' }, 'sandbox'))).toBeNull();
    // Only the three names: no other string, no case variant, no number.
    for (const level of ['', 'Easy', 'expert', 'normal', 1, null, true, ['easy']]) expect(validateConfig(versus({ kind: 'bot', level })), String(level)).toBeNull();
    // Absent is a config with no level, as every match before the picker.
    expect(validateConfig(versus({ kind: 'bot' }))).not.toBeNull();
  });
  it('GH-2362 (the room guard): Store specials (`unlocks`) ride only on the HUMAN KDF seat of an OFFLINE economy match against a bot', () => {
    // An offline KDF-v-Sarim match to annihilation, the human KDF on seat 0: the one shape that may carry them. Literals throughout.
    const OFFLINE = {
      ...CONFIG, matchId: 'OFFLINE', code: 'OFFLINE', mode: 'versus', map: 'tel_marum',
      seats: [
        { ...CONFIG.seats[0], side: 0, faction: 'kdf', unlocks: ['spg_long_range', 'mbt_lavi_camo'] },
        { ...CONFIG.seats[1], side: 1, faction: 'sarim', kind: 'bot' },
      ],
    };
    const ok = validateConfig(JSON.parse(JSON.stringify(OFFLINE)));
    expect(ok).toEqual(OFFLINE);
    const withSeat0 = (extra: Record<string, unknown>, top: Record<string, unknown> = {}) => ({ ...OFFLINE, ...top, seats: [{ ...OFFLINE.seats[0], ...extra }, OFFLINE.seats[1]] });
    // A ROOM: any six-character room code (or match id), whatever else the config says, is refused.
    expect(validateConfig({ ...OFFLINE, code: 'ABCDEF' })).toBeNull();
    expect(validateConfig({ ...OFFLINE, matchId: 'm1' })).toBeNull();
    expect(validateConfig({ ...OFFLINE, code: 'offline', matchId: 'offline' })).toBeNull();
    // A friend room: two humans, even on the offline code.
    expect(validateConfig({ ...OFFLINE, seats: [OFFLINE.seats[0], { ...OFFLINE.seats[1], kind: 'human' }] })).toBeNull();
    // Two bots on the offline code, the specials on the KDF BOT: refused (the "seat is human" clause, review M06).
    expect(validateConfig({ ...OFFLINE, seats: [{ ...OFFLINE.seats[0], kind: 'bot' }, OFFLINE.seats[1]] })).toBeNull();
    // On the bot seat, on a Sarim human, in a mirror, in a win-mode match, in a sandbox: refused.
    expect(validateConfig({ ...OFFLINE, seats: [{ ...OFFLINE.seats[0], unlocks: [] }, { ...OFFLINE.seats[1], unlocks: ['spg_long_range'] }] })).toBeNull();
    expect(validateConfig({ ...OFFLINE, seats: [{ ...OFFLINE.seats[0], side: 1, faction: 'sarim' }, { ...OFFLINE.seats[1], side: 0, faction: 'kdf' }] })).toBeNull();
    expect(validateConfig({ ...OFFLINE, seats: [OFFLINE.seats[0], { ...OFFLINE.seats[1], side: 0, faction: 'kdf' }] })).toBeNull();
    expect(validateConfig(withSeat0({}, { winMode: 'points' }))).toBeNull();
    expect(validateConfig(withSeat0({}, { mode: 'sandbox' }))).toBeNull();
    // Bounded: strings, no duplicate, no reserved name, at most 16.
    for (const bad of [[1], [''], ['a', 'a'], ['__proto__'], 'spg_long_range', Array.from({ length: 17 }, (_, i) => `u${i}`)]) {
      expect(validateConfig(withSeat0({ unlocks: bad })), JSON.stringify(bad)).toBeNull();
    }
    expect(validateConfig(withSeat0({ unlocks: Array.from({ length: 16 }, (_, i) => `u${i}`) }))).not.toBeNull();
    // With none, the offline config is the one it always was (and so is every room's).
    expect(validateConfig(withSeat0({ unlocks: [] }))).not.toBeNull();
  });
  it('GH-3349 (the room guard): `swaps` ride only on a KDF seat of an OFFLINE match against a bot that has no camp', () => {
    // An offline KDF-v-KDF match to annihilation, the human on seat 0, the computer making one of the same swaps. Literals throughout.
    const MIRROR = {
      ...CONFIG, matchId: 'OFFLINE', code: 'OFFLINE', mode: 'versus', map: 'tel_marum',
      seats: [
        { ...CONFIG.seats[0], side: 0, faction: 'kdf', swaps: ['mbt_lavi_camo', 'spg_long_range'] },
        { ...CONFIG.seats[1], side: 1, faction: 'kdf', kind: 'bot', swaps: ['spg_long_range'] },
      ],
    };
    expect(validateConfig(JSON.parse(JSON.stringify(MIRROR)))).toEqual(MIRROR);
    const seats = (s0: Record<string, unknown>, s1: Record<string, unknown> = {}, top: Record<string, unknown> = {}) => ({ ...MIRROR, ...top, seats: [{ ...MIRROR.seats[0], ...s0 }, { ...MIRROR.seats[1], ...s1 }] });
    const humanOnly = { swaps: undefined };
    // The human alone (the computer's level left every partner at home), and every win mode: no camp in any of them.
    expect(validateConfig(seats({}, humanOnly))).not.toBeNull();
    for (const winMode of ['points', 'flag', 'camp']) expect(validateConfig(seats({}, {}, { winMode })), winMode).not.toBeNull();
    // KDF against Sarim to a goal: the human KDF seat may, the Sarim computer may not.
    expect(validateConfig(seats({}, { faction: 'sarim', swaps: undefined }, { winMode: 'camp' }))).not.toBeNull();
    expect(validateConfig(seats({}, { faction: 'sarim' }, { winMode: 'camp' }))).toBeNull();
    // A ROOM: any room code or match id is refused, on the human's seat alone as well.
    expect(validateConfig(seats({}, {}, { code: 'ABCDEF' }))).toBeNull();
    expect(validateConfig(seats({}, {}, { matchId: 'm1' }))).toBeNull();
    expect(validateConfig(seats({}, humanOnly, { code: 'ABCDEF' }))).toBeNull();
    expect(validateConfig(seats({}, humanOnly, { code: 'offline', matchId: 'offline' }))).toBeNull();
    // A friend match on the offline code (two humans), and a sandbox: refused.
    expect(validateConfig(seats({}, { kind: 'human', swaps: undefined }))).toBeNull();
    // Two computers naming the same swap: no human seat, so nobody owns one.
    expect(validateConfig(seats({ kind: 'bot', swaps: ['spg_long_range'] }, {}))).toBeNull();
    expect(validateConfig(seats({}, humanOnly, { mode: 'sandbox' }))).toBeNull();
    // A match WITH a camp (KDF against Sarim to annihilation): the camp menu is the way in there, never a swap.
    expect(validateConfig(seats({}, { faction: 'sarim', swaps: undefined }))).toBeNull();
    // A Sarim human: no Store special is Sarim's. And the KDF computer facing one makes no swap either.
    expect(validateConfig(seats({ faction: 'sarim' }, humanOnly, { winMode: 'camp' }))).toBeNull();
    expect(validateConfig(seats({ faction: 'sarim', swaps: undefined }, {}, { winMode: 'camp' }))).toBeNull();
    // The computer names a special the human does not: it makes the same swaps and no others.
    expect(validateConfig(seats({}, { swaps: ['spg_long_range', 'demo_tzav'] }))).toBeNull();
    expect(validateConfig(seats({ swaps: undefined }, {}))).toBeNull();
    // A works room is not an offline match's, and prices its own menu.
    expect(validateConfig(seats({}, humanOnly, { fieldWorks: true }))).toBeNull();
    // Bounded, and never empty: strings, no duplicate, no reserved name, at most 16; absent is the one spelling of "none".
    for (const bad of [[], [1], [''], ['a', 'a'], ['__proto__'], 'spg_long_range', null, Array.from({ length: 17 }, (_, i) => `u${i}`)]) {
      expect(validateConfig(seats({ swaps: bad }, humanOnly)), JSON.stringify(bad)).toBeNull();
    }
    expect(validateConfig(seats({ swaps: Array.from({ length: 16 }, (_, i) => `u${i}`) }, humanOnly))).not.toBeNull();
    // With the field absent on both seats the config is the one it always was.
    const plain = seats({ swaps: undefined }, humanOnly);
    const parsed = validateConfig(JSON.parse(JSON.stringify(plain)));
    expect(parsed).not.toBeNull();
    expect(parsed?.seats.map((s) => 'swaps' in s)).toEqual([false, false]);
  });
});

describe('fnv1a32', () => {
  it('is the standard FNV-1a of the UTF-8 bytes', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5 | 0);
    expect(fnv1a32('a')).toBe(0xe40c292c | 0);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968 | 0);
  });
});

describe('the versus matchup (2026-10-14, KDF vs Sarim)', () => {
  it('the host\'s pick names each seat\'s faction; the guest gets the other', () => {
    expect(factionsOfMatchup('kdf')).toEqual(['kdf', 'sarim']);
    expect(factionsOfMatchup('sarim')).toEqual(['sarim', 'kdf']);
    expect(factionsOfMatchup('mirror')).toEqual(['kdf', 'kdf']);
  });

  it('LD1 (N3): the KDF seat is side 0 in a faction pairing, whichever seat hosts; a mirror is seat s on side s', () => {
    expect(sidesOfMatchup('sarim')).toEqual([1, 0]);
    expect(sidesOfMatchup('kdf')).toEqual([0, 1]);
    expect(sidesOfMatchup('mirror')).toEqual([0, 1]);
    expect(sidesOfFactions(['sarim', 'kdf'])).toEqual([1, 0]);
    expect(sidesOfFactions(['kdf', 'sarim'])).toEqual([0, 1]);
    expect(sidesOfFactions(['kdf', 'kdf'])).toEqual([0, 1]);
    expect(sidesOfFactions(['sarim', 'sarim'])).toEqual([0, 1]);
  });

  it('the spawn end follows the SEAT: the host stands on the friendly anchor whatever it picked', () => {
    expect(endOfSeat(0)).toBe('friendly');
    expect(endOfSeat(1)).toBe('hostile');
  });

  it('anything a client sends that is not kdf or sarim is the mirror', () => {
    for (const v of [undefined, null, '', 'KDF', 'ashwar', 1, {}]) expect(matchupField(v)).toBe('mirror');
    expect(matchupField('kdf')).toBe('kdf');
    expect(matchupField('sarim')).toBe('sarim');
  });

  it('a faction pair is exactly two known factions', () => {
    expect(isFactionPair(['kdf', 'sarim'])).toBe(true);
    expect(isFactionPair(['kdf'])).toBe(false);
    expect(isFactionPair(['kdf', 'rif'])).toBe(false);
    expect(isFactionPair('kdf,sarim')).toBe(false);
  });

  it('KDF vs Sarim is Tel Marum, Wadi Tarfan and Wadi Tarfan (large) only; the mirror plays anywhere (the lead, 2026-10-14)', () => {
    // Was ['tel_marum', 'wadi_tarfan']: Wadi Tarfan (large) joined at GH-920 B7 (both faction cells inside 60/40 at its seats).
    expect([...FACTION_MATCHUP_MAPS]).toEqual(['tel_marum', 'wadi_tarfan', 'wadi_tarfan_l']);
    for (const map of ['tel_marum', 'wadi_tarfan', 'wadi_tarfan_l']) {
      expect(matchupAllowed('sarim', map), map).toBe(true);
      expect(matchupAllowed('kdf', map), map).toBe(true);
    }
    // Milh Flats is mirror-only: Sarim on its west seat lost 33 of 48 in the probe.
    // Rujm Sawda (GH-913 L8) is mirror-only too: its KDF-v-Sarim cells read KDF 66-74% and the tunnels cell ~96%.
    for (const map of ['beit_sahwan_outskirts', 'milh_flats', 'rujm_sawda', 'qarn_hadid', '']) {
      expect(matchupAllowed('kdf', map)).toBe(false);
      expect(matchupAllowed('sarim', map)).toBe(false);
      expect(matchupAllowed('mirror', map)).toBe(true);
    }
  });

  it('a versus room is offered only on the maps measured close to even (the lead, 2026-10-14, #561)', () => {
    // Was five maps; Wadi Tarfan (large) is the sixth and Milh Flats (large) the seventh (GH-920 B7). The faction list below stays at three.
    // GH-2003: The Long Crest is the eighth (mirror only: it is in no faction, win-mode or flag list below).
    expect([...VERSUS_FAIR_MAPS]).toEqual(['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l', 'long_crest']);
    for (const map of VERSUS_FAIR_MAPS) expect(versusMapAllowed(map)).toBe(true);
    // Every other shipped map, a tile study, and things that are not a map id at all.
    for (const map of ['qarn_hadid', 'wadi_halam_basin', 'deir_amun', 'umm_zeitoun', 'khan_rafid', 'marj_perimeter', 'tel_marum_3', 'tile_road', 'tutorial_ground', '', '__proto__', 'Tel_Marum']) {
      expect(versusMapAllowed(map), map).toBe(false);
    }
  });

  it('a map KDF can face Sarim on is a fair map too: the narrower rule sits inside the wider one', () => {
    for (const map of FACTION_MATCHUP_MAPS) expect(VERSUS_FAIR_MAPS).toContain(map);
  });
});

describe('the per-map match cap (GH-913 L8)', () => {
  it('is 25 minutes on every map but the four large ones, Rujm Sawda, Wadi Tarfan (large), Milh Flats (large) and The Long Crest, which get 35', () => {
    expect(MATCH_CAP_MINUTES_DEFAULT).toBe(25);
    // Was { rujm_sawda: 35 }: Wadi Tarfan (large) is 35 minutes too (GH-920 B3, the lead's ruling of 2 Nov: the seats are as far apart).
    expect({ ...MAP_CAP_MINUTES }).toEqual({ rujm_sawda: 35, wadi_tarfan_l: 35, milh_flats_l: 35, long_crest: 35 }); // milh_flats_l: GH-920 B3, the same seat distance; long_crest: GH-2003, seats 77.8 tiles apart
    for (const map of ['tel_marum', 'wadi_tarfan', 'milh_flats', 'beit_sahwan_outskirts', '', '__proto__', 'constructor', 'toString']) expect(matchCapMinutes(map), map).toBe(25);
    expect(matchCapMinutes(null)).toBe(25);
    expect(matchCapMinutes(undefined)).toBe(25);
    expect(matchCapMinutes('rujm_sawda')).toBe(35);
    expect(matchCapMinutes('wadi_tarfan_l')).toBe(35);
    expect(matchCapMinutes('milh_flats_l')).toBe(35);
    expect(matchCapMinutes('long_crest')).toBe(35);
  });
  it('in 20 Hz ticks: 30,000 by default, 42,000 on Rujm Sawda', () => {
    expect(matchCapTicks('tel_marum')).toBe(30_000);
    expect(matchCapTicks('rujm_sawda')).toBe(42_000);
  });
  it('scales the command-log character cap with it: 2,000,000 at 25 minutes, 2,800,000 at 35', () => {
    expect(maxLogCmdChars('tel_marum', 2_000_000)).toBe(2_000_000);
    expect(maxLogCmdChars('rujm_sawda', 2_000_000)).toBe(2_800_000);
    expect(maxLogCmdChars(undefined, 2_000_000)).toBe(2_000_000);
  });
});

describe('snapshotEveryTicks (snapshot S3)', () => {
  const withEvery = (v: unknown) => validateConfig({ ...CONFIG, snapshotEveryTicks: v });
  it('is optional: absent, 0 and 1200 are valid with hashEveryTicks 20', () => {
    expect(validateConfig(CONFIG)).not.toBeNull();
    expect(snapshotEvery(CONFIG)).toBe(0);
    expect(withEvery(0)?.snapshotEveryTicks).toBe(0);
    expect(withEvery(1200)?.snapshotEveryTicks).toBe(1200);
    expect(snapshotEvery({ snapshotEveryTicks: 1200 })).toBe(1200);
  });
  it('refuses a non-multiple of the hash cadence, a negative, a fraction, a string and a too-large value', () => {
    expect(withEvery(1210)).toBeNull();
    expect(withEvery(-20)).toBeNull();
    expect(withEvery(1.5)).toBeNull();
    expect(withEvery('1200')).toBeNull();
    expect(withEvery(72_020)).toBeNull();
    expect(withEvery(72_000)).not.toBeNull();
  });
  it('isSnapshotTick is the last tick of each interval, and never when off', () => {
    expect(isSnapshotTick(1199, 1200)).toBe(true);
    expect(isSnapshotTick(2399, 1200)).toBe(true);
    expect(isSnapshotTick(1200, 1200)).toBe(false);
    expect(isSnapshotTick(0, 1200)).toBe(false);
    expect(isSnapshotTick(1199, 0)).toBe(false);
    expect(isSnapshotTick(-1, 1200)).toBe(false);
  });
});

describe('the win mode a lobby offers and the Worker accepts (GH-976 P2, P4)', () => {
  const versus = (map: string, matchup: 'mirror' | 'kdf' | 'sarim' = 'mirror') => ({ mode: 'versus' as const, map, matchup });
  // The oracle is a literal, not a read of the tables under test (GH-976 P4): the seven open maps, and what each plays in each pairing.
  const CAMP_MAPS = ['wadi_tarfan', 'milh_flats', 'wadi_tarfan_l'];
  const SEVEN = ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'];
  const FLAG_MAPS = ['wadi_tarfan', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'];
  it('offers points on all seven open maps in the mirror (GH-976 P4), the camp on wadi_tarfan, milh_flats and wadi_tarfan_l, the flag on wadi_tarfan, rujm_sawda, wadi_tarfan_l and milh_flats_l (12 Nov relist, then milh_flats delisted), and nothing else anywhere', () => {
    for (const map of SEVEN) expect(winModesOffered(map), map).toEqual([...(CAMP_MAPS.includes(map) ? ['camp'] : []), 'points', ...(FLAG_MAPS.includes(map) ? ['flag'] : [])]);
    // camp failed the passive-seat bar at its first camps; moved forward it passes on milh_flats (GH-976) and, with wipe after_camp, on wadi_tarfan and wadi_tarfan_l (5 Nov; config.ts); milh_flats_l, rujm_sawda and tel_marum stay out; a map that is not open has no mode file
    for (const map of ['qarn_hadid', 'tel_marum_1', 'tutorial_ground', 'nowhere', '']) expect(winModesOffered(map), map).toEqual([]);
    for (const map of SEVEN) expect(winModeAllowed('camp', map), map).toBe(CAMP_MAPS.includes(map));
  });
  /** Runs `fn` with one faction cell added to the table, and takes it out again, also on a throw. The points and flag
   *  tables are empty today (GH-976 P4 review; only the camp has cells, GH-1381), so the mechanism is exercised with a cell the test adds. */
  const withCell = <T,>(mode: 'points' | 'flag', map: string, hosts: ('kdf' | 'sarim')[], fn: () => T): T => {
    const cells = WIN_MODE_FAIR_FACTION_CELLS[mode] as Record<string, readonly ('kdf' | 'sarim')[]>;
    cells[map] = hosts;
    try { return fn(); } finally { delete cells[map]; }
  };
  it('GH-1381 (GH-1378 Q11): KDF against Sarim is offered the camp on wadi_tarfan and wadi_tarfan_l from either host, and nothing else on any map', () => {
    expect(WIN_MODE_FAIR_FACTION_CELLS).toEqual({ camp: { wadi_tarfan: ['kdf', 'sarim'], wadi_tarfan_l: ['kdf', 'sarim'] }, points: {}, flag: {} });
    const FACTION_CAMP_MAPS = ['wadi_tarfan', 'wadi_tarfan_l'];   // read on 4000-4287, every camp gate, both hosts (config.ts)
    for (const map of SEVEN) for (const matchup of ['kdf', 'sarim'] as const) expect(winModesOffered(map, matchup), `${map} ${matchup}`).toEqual(FACTION_CAMP_MAPS.includes(map) ? ['camp'] : []);
    for (const matchup of ['kdf', 'sarim'] as const) {
      expect(winModeRequest('camp', versus('wadi_tarfan', matchup)), matchup).toEqual({ mode: 'camp' });
      expect(winModeRequest('camp', versus('wadi_tarfan_l', matchup)), matchup).toEqual({ mode: 'camp' });
      expect(winModeRequest('camp', versus('milh_flats', matchup)).refused, matchup).toBe('win mode not offered on this map for this matchup');   // the camp's mirror-only map
    }
    // A key that merely exists on every object is not a map: the faction table is read as own data.
    for (const map of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(winModeAllowed('points', map, 'kdf'), map).toBe(false);
      expect(winModeAllowed('flag', map, 'sarim'), map).toBe(false);
    }
  });
  it('GH-976 P4: a cell in the faction table is offered to the hosts it names and to no one else', () => {
    withCell('points', 'wadi_tarfan_l', ['kdf'], () => {
      expect(winModesOffered('wadi_tarfan_l', 'kdf')).toEqual(['camp', 'points']);
      expect(winModesOffered('wadi_tarfan_l', 'sarim')).toEqual(['camp']);
      expect(winModesOffered('wadi_tarfan', 'kdf')).toEqual(['camp']);
      expect(winModeAllowed('flag', 'wadi_tarfan_l', 'kdf')).toBe(false);
      expect(winModeAllowed('points', 'wadi_tarfan_l')).toBe(true);   // the mirror table is its own
      expect(winModeRequest('points', versus('wadi_tarfan_l', 'kdf'))).toEqual({ mode: 'points' });
      expect(winModeRequest('points', versus('wadi_tarfan_l', 'sarim')).refused).toBe('win mode not offered on this map for this matchup');
    });
    expect(winModesOffered('wadi_tarfan_l', 'kdf')).toEqual(['camp']);   // and it is out again (the camp cell is the shipped one, GH-1381)
  });
  it('GH-976 relist (12 Nov): flag is offered on exactly wadi_tarfan, rujm_sawda, wadi_tarfan_l and milh_flats_l in the mirror, with the set-up rules, and nowhere else; milh_flats is delisted (12 Nov)', () => {
    const FIVE = ['wadi_tarfan', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'];   // literals, not the table (the name is historical: four since 12 Nov)
    expect(WIN_MODE_FAIR_MAPS.flag).toEqual(FIVE);
    expect(FLAG_SETUP_MAPS).toEqual(FIVE);   // the two lists change together (GH-1139)
    for (const map of FIVE) {
      expect(winModesOffered(map)).toContain('flag');
      expect(winModeRequest('flag', versus(map))).toEqual({ mode: 'flag' });
      expect(flagSetupFor(map, 'flag'), map).toBe(true);
    }
    // Delisted 12 Nov (GH-976): refused for the flag, still offered for the modes it keeps.
    for (const map of ['milh_flats']) {
      expect(winModesOffered(map), map).not.toContain('flag');
      expect(winModeAllowed('flag', map), map).toBe(false);
      expect(winModeRequest('flag', versus(map)).refused, map).toBe('win mode not offered on this map');
      expect(winModeRequest('points', versus(map)), map).toEqual({ mode: 'points' });
    }
    expect(winModesOffered('milh_flats')).toEqual(['camp', 'points']);
    expect(winModesOffered('milh_flats_l')).toEqual(['points', 'flag']);   // kept on (lead, 12 Nov)
    // Still refused: the two staged-less open maps and the non-lobby maps in the mirror...
    for (const map of ['beit_sahwan_outskirts', 'tel_marum', 'qarn_hadid', 'tel_marum_1']) {
      expect(winModesOffered(map), map).not.toContain('flag');
      expect(winModeAllowed('flag', map), map).toBe(false);
      expect(winModeRequest('flag', versus(map)).refused, map).toBe('win mode not offered on this map');
    }
    // ...and every KDF-v-Sarim cell, on the five too, from either host.
    for (const map of [...FIVE, 'beit_sahwan_outskirts', 'tel_marum']) {
      for (const matchup of ['kdf', 'sarim'] as const) {
        expect(winModesOffered(map, matchup), `${map} ${matchup}`).not.toContain('flag');
        expect(winModeAllowed('flag', map, matchup), `${map} ${matchup}`).toBe(false);
        expect(winModeRequest('flag', versus(map, matchup)).refused, `${map} ${matchup}`).toBe('win mode not offered on this map for this matchup');
      }
    }
    expect(WIN_MODE_FAIR_FACTION_CELLS.flag).toEqual({});
    expect(winModeRequest('flag', { ...versus('wadi_tarfan'), mode: 'sandbox' }).refused).toBe('win mode is for versus rooms');
    // The other modes are untouched by it, and flag is open for a tool that is told it.
    expect(winModeRequest('points', versus('wadi_tarfan_l'))).toEqual({ mode: 'points' });
    expect([winModeOpen('flag'), winModeOpen('points'), winModeOpen('camp')]).toEqual([true, true, true]);
  });
  it('a request is annihilation (no mode), a mode on a fair map in a fair pairing, or a reason', () => {
    for (const none of [undefined, null, 'annihilation']) expect(winModeRequest(none, versus('tel_marum', 'kdf'))).toEqual({ mode: undefined });
    expect(winModeRequest('points', versus('milh_flats'))).toEqual({ mode: 'points' });
    expect(winModeRequest('points', versus('tel_marum'))).toEqual({ mode: 'points' });
    expect(winModeRequest('flag', versus('milh_flats_l'))).toEqual({ mode: 'flag' });   // kept on (lead, 12 Nov)
    expect(winModeRequest('flag', versus('milh_flats')).refused).toBe('win mode not offered on this map');   // delisted 12 Nov (GH-976)
    expect(winModeRequest('flag', versus('tel_marum')).refused).toBe('win mode not offered on this map');
    expect(winModeRequest('rally', versus('milh_flats')).refused).toBe('unknown win mode');
    expect(winModeRequest('', versus('milh_flats')).refused).toBe('unknown win mode');
    expect(winModeRequest('camp', versus('milh_flats'))).toEqual({ mode: 'camp' });
    expect(winModeRequest('camp', versus('wadi_tarfan'))).toEqual({ mode: 'camp' });
    expect(winModeRequest('camp', versus('wadi_tarfan_l'))).toEqual({ mode: 'camp' });
    for (const out of ['milh_flats_l', 'rujm_sawda', 'tel_marum']) expect(winModeRequest('camp', versus(out)).refused, out).toBe('win mode not offered on this map');
    expect(winModeRequest('points', versus('qarn_hadid')).refused).toBe('win mode not offered on this map');
    expect(winModeRequest('points', { ...versus('wadi_tarfan'), mode: 'sandbox' }).refused).toBe('win mode is for versus rooms');
  });
  it('GH-976 P4, GH-1381: the Worker\'s question for a KDF-v-Sarim room is the faction table: 4 of the 42 cells are offered (the camp on the two Wadi Tarfans, both hosts), every other is refused', () => {
    const why = 'win mode not offered on this map for this matchup';
    const OPEN = ['camp wadi_tarfan kdf', 'camp wadi_tarfan sarim', 'camp wadi_tarfan_l kdf', 'camp wadi_tarfan_l sarim'];
    const accepted: string[] = [];
    for (const map of SEVEN) for (const matchup of ['kdf', 'sarim'] as const) for (const mode of ['camp', 'points', 'flag']) {
      const cell = `${mode} ${map} ${matchup}`;
      const r = winModeRequest(mode, versus(map, matchup));
      if (OPEN.includes(cell)) { expect(r, cell).toEqual({ mode }); accepted.push(cell); } else expect(r.refused, cell).toBe(why);
    }
    expect(accepted).toEqual(OPEN);
    // The reasons the mirror and a sandbox give are unchanged.
    expect(winModeRequest('flag', versus('qarn_hadid')).refused).toBe('win mode not offered on this map');
    expect(winModeRequest('points', { ...versus('wadi_tarfan_l', 'kdf'), mode: 'sandbox' }).refused).toBe('win mode is for versus rooms');
  });
  it('a config carries a mode in a versus room only, and one of the known modes', () => {
    const versusConfig = { ...CONFIG, mode: 'versus' as const };
    expect(validateConfig({ ...versusConfig, winMode: 'points' })?.winMode).toBe('points');
    expect(validateConfig({ ...versusConfig, winMode: 'rally' })).toBeNull();
    expect(validateConfig({ ...CONFIG, winMode: 'points' })).toBeNull();
  });
});

describe('capture the flag v2: flagSetup, FLAG_SETUP_MAPS and the cap twin (GH-976 WP4, R0.8, R0.25)', () => {
  const flagRoom = (extra: Record<string, unknown> = {}, map = 'rujm_sawda') => ({ ...CONFIG, mode: 'versus', map, winMode: 'flag', ...extra });
  it('FLAG_SETUP_MAPS is the four offered maps: a flag room there is minted flagSetup, another mode or another map is not', () => {
    expect(FLAG_SETUP_MAPS).toEqual(['wadi_tarfan', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l']);
    expect(flagSetupFor('milh_flats', 'flag')).toBeUndefined();   // delisted 12 Nov (GH-976): no set-up minted
    expect(flagSetupFor('milh_flats_l', 'flag')).toBe(true);   // kept on
    expect(flagSetupFor('rujm_sawda', 'flag')).toBe(true);
    expect(flagSetupFor('rujm_sawda', 'points')).toBeUndefined();
    expect(flagSetupFor('tel_marum', 'flag')).toBeUndefined();
  });
  it('flagSetupFor mints true only for a FLAG room on a listed map (read at call time)', () => {
    const list = FLAG_SETUP_MAPS as string[];
    const before = [...list]; // restored below, never cleared
    list.push('tel_marum');
    try {
      expect(flagSetupFor('tel_marum', 'flag')).toBe(true);
      expect(flagSetupFor('tel_marum', 'points')).toBeUndefined();
      expect(flagSetupFor('tel_marum', null)).toBeUndefined();
      expect(flagSetupFor('beit_sahwan_outskirts', 'flag')).toBeUndefined();
    } finally { list.splice(0, list.length, ...before); }
  });
  it('the cap: 30 minutes (36,000 ticks) in a set-up room on rujm_sawda, 35 without it', () => {
    expect(FLAG_SETUP_CAP_MINUTES).toBe(30);
    expect(matchCapTicksOf({ map: 'rujm_sawda', winMode: 'flag', flagSetup: true })).toBe(36000);
    expect(matchCapTicksOf({ map: 'rujm_sawda', winMode: 'flag' })).toBe(42000);
    expect(matchCapTicksOf({ map: 'rujm_sawda' })).toBe(matchCapTicks('rujm_sawda'));
    // The field alone is not a set-up room: it needs the flag mode as well.
    expect(flagSetupRoom({ winMode: 'points', flagSetup: true })).toBe(false);
    expect(flagSetupRoom({ flagSetup: true })).toBe(false);
    expect(flagSetupRoom({ winMode: 'flag' })).toBe(false);
    expect(flagSetupRoom({ winMode: 'flag', flagSetup: true })).toBe(true);
    expect(matchCapMinutesOf({ map: 'wadi_tarfan_l', winMode: 'flag', flagSetup: true })).toBe(30);
  });
  it('maxLogCmdChars scales by the room\'s cap: 2,400,000 at 30 minutes, 2,800,000 at 35', () => {
    expect(maxLogCmdChars({ map: 'rujm_sawda', winMode: 'flag', flagSetup: true }, 2_000_000)).toBe(2_400_000);
    expect(maxLogCmdChars({ map: 'rujm_sawda', winMode: 'flag' }, 2_000_000)).toBe(2_800_000);
    expect(maxLogCmdChars('rujm_sawda', 2_000_000)).toBe(2_800_000);
  });
  it('validateConfig accepts flagSetup: true in a flag room and keeps it', () => {
    expect(validateConfig(flagRoom({ flagSetup: true }))?.flagSetup).toBe(true);
    expect(validateConfig(flagRoom())?.flagSetup).toBeUndefined();
  });
  it('validateConfig refuses flagSetup without winMode flag, and anything but strictly true (R0.25)', () => {
    expect(validateConfig({ ...CONFIG, mode: 'versus', flagSetup: true })).toBeNull();
    expect(validateConfig(flagRoom({ flagSetup: true, winMode: 'points' }))).toBeNull();
    expect(validateConfig({ ...CONFIG, flagSetup: true, winMode: 'flag' })).toBeNull();
    for (const bad of [1, 'true', false, null, {}, [true]]) expect(validateConfig(flagRoom({ flagSetup: bad })), String(bad)).toBeNull();
  });
});

describe('GH-3283: the missile stock travels in the config', () => {
  const versus = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    ...CONFIG, mode: 'versus', map: 'tel_marum', seats: [{ ...CONFIG.seats[0], side: 0 }, { ...CONFIG.seats[1], side: 1 }], ...extra,
  });
  it('absent is missiles without limit; strictly true plays the stock, and survives the wire', () => {
    expect(missileStockRoom(validateConfig(versus()) as MatchConfig)).toBe(false);
    const on = versus({ missileStock: true });
    expect(validateConfig(JSON.parse(JSON.stringify(on)))).toEqual(on);
    expect(missileStockRoom(validateConfig(on) as MatchConfig)).toBe(true);
  });
  it('refused with any other value, and in a sandbox room', () => {
    for (const v of [false, 1, 'true', null]) expect(validateConfig(versus({ missileStock: v })), String(v)).toBeNull();
    expect(validateConfig(CONFIG)).not.toBeNull();
    expect(validateConfig({ ...CONFIG, missileStock: true })).toBeNull();
  });
});

describe('versus field works: the room option (the lead, 18 Nov 2026: annihilation, KDF vs KDF only)', () => {
  const mirror = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    ...CONFIG, mode: 'versus', map: 'tel_marum',
    seats: [{ ...CONFIG.seats[0], side: 0 }, { ...CONFIG.seats[1], side: 1 }],
    ...extra,
  });
  it('an annihilation KDF-v-KDF room carries it, strictly true, and absent is off', () => {
    const on = mirror({ fieldWorks: true });
    expect(validateConfig(JSON.parse(JSON.stringify(on)))).toEqual(on);
    expect(fieldWorksRoom(validateConfig(on) as MatchConfig)).toBe(true);
    expect(fieldWorksRoom(validateConfig(mirror()) as MatchConfig)).toBe(false);
    expect(FIELD_WORKS_LOGISTICS).toBe(1000);
  });
  it('refused anywhere else: a win mode, a Sarim seat, a sandbox room, and any value but true', () => {
    expect(validateConfig(mirror({ fieldWorks: true, winMode: 'points' }))).toBeNull();
    expect(validateConfig(mirror({ fieldWorks: true, seats: [{ ...CONFIG.seats[0], side: 0 }, { ...CONFIG.seats[1], side: 1, faction: 'sarim' }] }))).toBeNull();
    expect(validateConfig(mirror({ fieldWorks: true, seats: [{ ...CONFIG.seats[0], side: 1, faction: 'sarim' }, { ...CONFIG.seats[1], side: 0 }] }))).toBeNull();
    expect(validateConfig({ ...CONFIG, fieldWorks: true })).toBeNull();
    for (const v of [false, 1, 'true', null]) expect(validateConfig(mirror({ fieldWorks: v })), String(v)).toBeNull();
  });
  it('fieldWorksRequest: off unless asked for with true; asked for where it is not allowed, refused (never dropped)', () => {
    expect(fieldWorksRequest(undefined, { mode: 'versus', matchup: 'mirror' })).toEqual({ on: false });
    expect(fieldWorksRequest('yes', { mode: 'versus', matchup: 'mirror' })).toEqual({ on: false });
    expect(fieldWorksRequest(true, { mode: 'versus', matchup: 'mirror' })).toEqual({ on: true });
    expect(fieldWorksRequest(true, { mode: 'versus', matchup: 'kdf' }).refused).toBeDefined();
    expect(fieldWorksRequest(true, { mode: 'versus', matchup: 'sarim' }).refused).toBeDefined();
    expect(fieldWorksRequest(true, { mode: 'versus', matchup: 'mirror', winMode: 'flag' }).refused).toBeDefined();
    expect(fieldWorksRequest(true, { mode: 'sandbox', matchup: 'mirror' }).refused).toBeDefined();
  });
});
