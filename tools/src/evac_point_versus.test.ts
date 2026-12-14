// GH-1946 slice 1, D17: the rescue rejoin changes nothing in a versus room, because no versus map declares a `wounded_evac`
// marker and a room's own camp is already an aid post (`versus_aid`). That is a property of DATA, so it is pinned here: add a
// marker to a versus map and this goes red, before a room's rescue behaviour moves without the 54-cell fairness read.
import { describe, expect, it } from 'vitest';
import { versusRules } from '@lions/data';
import { maps } from '@lions/data/content';
import { sidesOfFactions, validateConfig, type MatchConfig } from '@lions/net';
import { buildMatchWorld } from '../../packages/app/src/net/match-world';
import { missionWorld } from './mission-harness';

const VERSUS_MAPS = ['long_crest', 'milh_flats_l', 'rujm_sawda', 'tel_marum', 'wadi_tarfan', 'wadi_tarfan_l'] as const; // GH-2003: The Long Crest joined at its opening (PR 2009)
const evacCount = (sim: object): number => (sim as unknown as { evacCount: number }).evacCount;

function config(map: string, factions: ['kdf' | 'sarim', 'kdf' | 'sarim']): MatchConfig {
  const sides = sidesOfFactions(factions);
  const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
  const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed: 1234, map, mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 });
  if (c === null) throw new Error('bad fixture');
  return c;
}

describe('no versus map has an evacuation point (D17)', () => {
  it('the six versus maps are exactly the six rules files (the list below is not stale)', () => {
    expect(Object.keys(versusRules).sort()).toEqual([...VERSUS_MAPS]);
  });

  it('none declares a wounded_evac marker, and a room built on each (mirror and economy) holds no evacuation point', () => {
    for (const id of VERSUS_MAPS) {
      const markers = (maps as Record<string, { markers?: Record<string, unknown> }>)[id].markers ?? {};
      expect(Object.keys(markers), id).not.toContain('wounded_evac');
      expect(evacCount(buildMatchWorld(config(id, ['kdf', 'kdf'])).sim), `${id} mirror`).toBe(0);
      expect(evacCount(buildMatchWorld(config(id, ['kdf', 'sarim'])).sim), `${id} economy`).toBe(0);
    }
  });

  it('control: a mission whose map declares the marker DOES get one (the count can read non-zero)', () => {
    expect(evacCount(missionWorld('bir_tarsha_3_clearance', {}).sim)).toBe(1);
  });
});
