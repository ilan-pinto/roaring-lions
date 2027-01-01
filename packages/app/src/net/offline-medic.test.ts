/**
 * GH-3508 (the lead's ruling of 1 Jan 2027): matches against the computer start with a medic; online matches stay as they are.
 * The first block is the offline match. The second is the promise about rooms, and it is the one to keep red-able: a room's
 * config may not carry the field, a config that skips the validator may not build a world with it, and a room's two forces
 * are counted against literal numbers, so a medic that reached a room any other way is seen as one body too many.
 */
import { describe, expect, it } from 'vitest';
import { FACTION_MATCHUP_MAPS, VERSUS_FAIR_MAPS, factionsOfMatchup, sidesOfFactions, validateConfig, type Matchup, type MatchConfig } from '@lions/net';
import { buildMatchWorld, type MatchWorld } from './match-world';
import { scrubbedConfig } from './match-recorder';
import { offlineConfig } from './offline-match';
import { versusUnitTypes } from './versus-force';

const MEDIC = 'inf_medic_squad';

const offline = (map: string, matchup: Matchup): MatchConfig =>
  offlineConfig({ map, matchup, level: 'hard', callsign: 'Ari', computerName: 'Computer', build: 'test+0', seed: 7 });

/** A room's config as the Worker mints it: a six-letter code and two humans. */
function room(map: string, matchup: Matchup): Record<string, unknown> {
  const factions = factionsOfMatchup(matchup);
  const sides = sidesOfFactions(factions);
  const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
  return { matchId: 'M', code: 'ABCDEF', seed: 7, map, mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 };
}

const withMedic = (c: Record<string, unknown>, seat: 0 | 1, value: unknown = true): Record<string, unknown> => ({
  ...c,
  seats: (c.seats as Record<string, unknown>[]).map((s, i) => (i === seat ? { ...s, medic: value } : s)),
});

const typesOf = (w: MatchWorld, side: 0 | 1): string[] => w.bySide[side].map((id) => w.sim.unitTypes[w.sim.state.typeIdx[id]].id);
const medicsOf = (w: MatchWorld, side: 0 | 1): number => typesOf(w, side).filter((id) => id === MEDIC).length;
const sideOf = (c: MatchConfig, seat: 0 | 1): 0 | 1 => c.seats[seat].side;

const FACTION_CELLS = FACTION_MATCHUP_MAPS.flatMap((map) => (['kdf', 'sarim'] as const).map((matchup) => [map, matchup] as const));
const MIRROR_CELLS = VERSUS_FAIR_MAPS.map((map) => [map, 'mirror'] as const);

describe('GH-3508: a match against the computer', () => {
  it.each(['kdf', 'sarim'] as const)('%s: the KDF seat, and only it, starts with one medic team on top of its force', (matchup) => {
    for (const map of FACTION_MATCHUP_MAPS) {
      const c = offline(map, matchup);
      const kdf = c.seats.find((s) => s.faction === 'kdf');
      const sarim = c.seats.find((s) => s.faction === 'sarim');
      expect([kdf?.medic, sarim?.medic], map).toEqual([true, undefined]);
      const w = buildMatchWorld(c);
      const mine = (kdf as MatchConfig['seats'][number]).side;
      const theirs = (sarim as MatchConfig['seats'][number]).side;
      expect([medicsOf(w, mine), medicsOf(w, theirs)], map).toEqual([1, 0]);
      expect(w.bySide[mine].length, map).toBe(16);
    }
  });

  it('KDF against KDF: both seats start with one', () => {
    const c = offline('wadi_tarfan', 'mirror');
    expect(c.seats.map((s) => s.medic)).toEqual([true, true]);
    const w = buildMatchWorld(c);
    expect([medicsOf(w, 0), medicsOf(w, 1)]).toEqual([1, 1]);
  });

  it.each([...FACTION_CELLS, ['wadi_tarfan', 'mirror'], ['wadi_tarfan_l', 'mirror']] as const)('%s %s: every other body keeps its id, its type and its place', (map, matchup) => {
    const c = offline(map, matchup);
    const plain = { ...c, seats: c.seats.map((s) => ({ ...s, medic: undefined })) as unknown as MatchConfig['seats'] };
    const a = buildMatchWorld(plain);
    const b = buildMatchWorld(c);
    expect(b.sim.entityCount).toBe(a.sim.entityCount + (matchup === 'mirror' ? 2 : 1));
    const stood = (w: MatchWorld, i: number): number[] => [w.sim.state.typeIdx[i], w.sim.state.posX[i], w.sim.state.posY[i], w.sim.state.facing[i]];
    for (let i = 0; i < a.sim.entityCount; i++) expect(stood(b, i), `entity ${i}`).toEqual(stood(a, i));
    for (let i = a.sim.entityCount; i < b.sim.entityCount; i++) expect(b.sim.unitTypes[b.sim.state.typeIdx[i]].id).toBe(MEDIC);
  });

  it('the medic stands on a tile of its own', () => {
    for (const [map, matchup] of [...FACTION_CELLS, ['wadi_tarfan', 'mirror'] as const]) {
      const w = buildMatchWorld(offline(map, matchup));
      const st = w.sim.state;
      for (const side of [0, 1] as const) {
        const medic = w.bySide[side].find((id) => w.sim.unitTypes[st.typeIdx[id]].id === MEDIC);
        if (medic === undefined) continue;
        for (let i = 0; i < w.sim.entityCount; i++) {
          if (i === medic || w.sim.unitTypes[st.typeIdx[i]].isAir) continue;
          expect(st.posX[i] >> 16 === st.posX[medic] >> 16 && st.posY[i] >> 16 === st.posY[medic] >> 16, `${map} ${matchup}: entity ${i}`).toBe(false);
        }
      }
    }
  });

  it('its mesh is in the roster the renderer loads', () => {
    const c = offline('tel_marum', 'kdf');
    const w = buildMatchWorld(c);
    expect(versusUnitTypes(w.factions, w.swapsBySide, w.medicBySide).has(MEDIC)).toBe(true);
    expect(versusUnitTypes(w.factions, w.swapsBySide).has(MEDIC)).toBe(false);
  });

  it('a saved replay keeps the medic: the scrubbed config still validates and builds the same force', () => {
    for (const [map, matchup] of [['tel_marum', 'kdf'], ['wadi_tarfan', 'mirror']] as const) {
      const c = offline(map, matchup);
      const saved = validateConfig(scrubbedConfig(c));
      expect(saved, `${map} ${matchup}`).not.toBeNull();
      expect(saved?.seats.map((s) => s.medic)).toEqual(c.seats.map((s) => s.medic));
      expect(saved?.seats.map((s) => s.callsign)).toEqual(['Seat 0', 'Seat 1']);
      expect(buildMatchWorld(saved as MatchConfig).sim.hash()).toBe(buildMatchWorld(c).sim.hash());
    }
  });
});

describe('GH-3508: an online room has no medic', () => {
  it.each([...FACTION_CELLS, ...MIRROR_CELLS])('%s %s: a room fields its two tables and nothing else', (map, matchup) => {
    const c = validateConfig(room(map, matchup));
    expect(c).not.toBeNull();
    const w = buildMatchWorld(c as MatchConfig);
    expect(w.medicBySide).toEqual([false, false]);
    expect([medicsOf(w, 0), medicsOf(w, 1)]).toEqual([0, 0]);
    // Literals, not the tables' own lengths: KDF 15 bodies; Sarim 26, but 25 on wadi_tarfan and 27 on wadi_tarfan_l.
    const sarim = map === 'wadi_tarfan' ? 25 : map === 'wadi_tarfan_l' ? 27 : 26;
    const count = (side: 0 | 1): number => (w.factions[side] === 'kdf' ? 15 : sarim);
    expect([w.bySide[0].length, w.bySide[1].length]).toEqual([count(0), count(1)]);
    expect(w.sim.entityCount).toBe(count(0) + count(1));
  });

  it('a room config that carries the field is refused, on either seat', () => {
    for (const matchup of ['kdf', 'sarim', 'mirror'] as const) {
      for (const seat of [0, 1] as const) expect(validateConfig(withMedic(room('tel_marum', matchup), seat)), `${matchup} seat ${seat}`).toBeNull();
    }
  });

  it('a config that skipped the validator builds no world with it', () => {
    const c = withMedic(room('tel_marum', 'mirror'), 0) as unknown as MatchConfig;
    expect(() => buildMatchWorld(c)).toThrow(/medic/);
  });

  it('even under the offline word it needs a computer seat, a KDF seat and `true` itself', () => {
    const word = { matchId: 'OFFLINE', code: 'OFFLINE' };
    // Two humans.
    expect(validateConfig(withMedic({ ...room('tel_marum', 'mirror'), ...word }, 0))).toBeNull();
    const c = offline('tel_marum', 'kdf') as unknown as Record<string, unknown>;
    const sarimSeat = (c.seats as { faction: string }[]).findIndex((s) => s.faction === 'sarim') as 0 | 1;
    const kdfSeat = (1 - sarimSeat) as 0 | 1;
    expect(validateConfig(c)).not.toBeNull();
    expect(validateConfig(withMedic(c, sarimSeat))).toBeNull();
    for (const value of [false, 1, 'true']) expect(validateConfig(withMedic(c, kdfSeat, value)), String(value)).toBeNull();
    expect(validateConfig({ ...c, code: 'ABCDEF' })).toBeNull();
    expect(validateConfig({ ...c, matchId: 'M' })).toBeNull();
    expect(validateConfig({ ...c, mode: 'sandbox' })).toBeNull();
    expect(sideOf(c as unknown as MatchConfig, kdfSeat)).toBe(0);
  });
});
