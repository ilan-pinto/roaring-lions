import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { sidesOfFactions, validateConfig, type MatchConfig, type SeatConfig } from '@lions/net';
import { buildMatchWorld } from './match-world';
import { upgradePrepass } from '../upgrade-prepass';
import { templateKey } from '@lions/render';
import { roomKitTables, screenKit } from './room-kit';
import { versusRoster } from './versus-roster';

type Faction = 'kdf' | 'sarim';
/** A standard versus config (GH-2045: the only kind a room has). */
function room(factions: [Faction, Faction] = ['kdf', 'kdf']): MatchConfig {
  // The room's own rule (LD1): the KDF seat is side 0 in a faction pairing.
  const sides = sidesOfFactions(factions);
  const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
  const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed: 1234, map: 'tel_marum', mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 });
  if (c === null) throw new Error('bad fixture');
  return c;
}
/** A config that skipped validation and claims a kit on side 1: the world must read it as nothing. */
function forged(): MatchConfig {
  const base = room();
  const seat1 = { ...base.seats[1], kit: 'brigade', tiers: { mbt_lavi: { armour: 2 } } } as unknown as SeatConfig;
  return { ...base, seats: [base.seats[0], seat1] };
}

/** The KDF ids a versus room registers (`versusRoster()`: `VERSUS_HELD_UNITS` stays out). */
const KDF_IDS = versusRoster().filter((u) => u.faction === 'kdf').map((u) => u.id);

describe('roomKitTables: a standard room draws no kit on either side (GH-2045)', () => {
  it('a standard world gives {} and level 0 for every KDF id, on both sides, whoever is viewing', () => {
    expect(KDF_IDS.length).toBeGreaterThan(0);
    for (const w of [buildMatchWorld(room()), buildMatchWorld(forged())]) {
      for (const me of [0, 1] as const) {
        const t = roomKitTables(w, me);
        for (const id of KDF_IDS) {
          expect(t.unitKitTiersBySide[0][id], id).toEqual({});
          expect(t.unitKitTiersBySide[1][id], id).toEqual({});
          expect(t.unitKit[id], id).toBe(0);
        }
      }
    }
  });
});

describe('templateKey agrees with buildMatchWorld: a standard room splits no template', () => {
  it('no id has a side-1 copy, so every id keeps its one template on both sides', () => {
    for (const factions of [['kdf', 'kdf'], ['kdf', 'sarim'], ['sarim', 'kdf']] as [Faction, Faction][]) {
      for (const w of [buildMatchWorld(room(factions)), ...(factions[0] === 'kdf' && factions[1] === 'kdf' ? [buildMatchWorld(forged())] : [])]) {
        const bySide = screenKit(upgradePrepass(Object.values(units), {}, {}), w, 0).unitKitTiersBySide;
        for (const id of KDF_IDS) {
          expect(w.typeOfBySide[1].get(id), id).toBe(w.typeOfBySide[0].get(id));
          expect(templateKey(id, 0, bySide)).toBe(id);
          expect(templateKey(id, 1, bySide)).toBe(id);
        }
      }
    }
  });
});

describe("screenKit: bootBattlefield's one choice of kit source", () => {
  const roster = Object.values(units);

  it('no versus world: the boot prepass, table for table (single-player, sandbox, sandbox room)', () => {
    const prepass = upgradePrepass(roster, { mbt_lavi: { armour: 1 } }, {});
    const k = screenKit(prepass, null, 0);
    expect(k.kitByType).toBe(prepass.kitByType);
    expect(k.unitKit).toBe(prepass.unitKit);
    expect(k.unitKitTiers).toBe(prepass.unitKitTiers);
    expect(k.unitKitTiersBySide).toBeUndefined();
  });

  it("a versus world: the room's own (standard) tables, never the boot prepass", () => {
    // A boot prepass holding a kit this account owns: a room must not read it.
    const prepass = upgradePrepass(roster, { mbt_lavi: { armour: 3, sensors: 3, firepower: 3 } }, {});
    const w = buildMatchWorld(room());
    for (const me of [0, 1] as const) {
      const k = screenKit(prepass, w, me);
      expect(k.unitKit.mbt_lavi).toBe(0);
      expect(k.kitByType.get('mbt_lavi')?.level).toBe(0);
      expect(k.unitKitTiers.mbt_lavi).toEqual({});
      expect(k.unitKitTiers).toBe(w.kitBySide[0].unitKitTiers);
      expect(k.unitKitTiersBySide?.[1].mbt_lavi).toEqual({});
    }
  });
});
