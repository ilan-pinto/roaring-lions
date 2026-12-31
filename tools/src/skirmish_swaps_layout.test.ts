// GH-3349: a swapped-in special stands in its partner's slot, and the assembly layout seats it by ITS class (a howitzer where a
// mortar team stood is a vehicle now). So the start is checked on every match kind a swap can be made in: no two bodies inside
// each other at tick 0 and nobody standing on ground they cannot stand on, at every level, with all eight swaps and with each alone.
// Instruments are the spacing census's own (`entriesOf`, `overlaps`), the ones `start_layout_s4.test.ts` holds the standard force to.
import { describe, expect, it } from 'vitest';
import { buildMatchWorld } from '../../packages/app/src/net/match-world';
import { offlineConfig, type OfflineRequest } from '../../packages/app/src/net/offline-match';
import { entriesOf, overlaps } from './backtest/spacing-census';

const EIGHT = ['mbt_lavi_camo', 'heli_peten_gunship', 'inf_grenadier', 'at_nlos_team', 'spg_long_range', 'recon_zikit', 'ugv_recon_dog', 'demo_tzav'];
/** Every kind a swap can be made in (the design's table, GH-3345): KDF against KDF on the seven maps, and KDF against Sarim to the camp. */
const KINDS: readonly Pick<OfflineRequest, 'map' | 'matchup' | 'winMode'>[] = [
  ...['beit_sahwan_outskirts', 'milh_flats', 'milh_flats_l', 'rujm_sawda', 'tel_marum', 'wadi_tarfan', 'wadi_tarfan_l'].map((map) => ({ map, matchup: 'mirror' as const })),
  { map: 'wadi_tarfan', matchup: 'kdf', winMode: 'camp' },
  { map: 'wadi_tarfan_l', matchup: 'kdf', winMode: 'camp' },
];
const LEVELS = [undefined, 'easy', 'medium', 'hard'] as const;

function start(kind: (typeof KINDS)[number], level: (typeof LEVELS)[number], swaps: readonly string[]) {
  const w = buildMatchWorld(offlineConfig({ ...kind, callsign: 'A', computerName: 'C', build: 't', seed: 334900, ...(level !== undefined ? { level } : {}), owned: EIGHT, swaps }));
  const es = entriesOf(w.sim);
  return { w, es, bad: overlaps(es), blocked: es.filter((e) => e.onBlocked).map((e) => e.unit) };
}

describe('a force with swaps stands clear at tick 0 (GH-3349)', () => {
  it('there are nine kinds', () => {
    expect(KINDS).toHaveLength(9);
  });
  for (const kind of KINDS) {
    const name = `${kind.map} ${kind.matchup}${kind.winMode !== undefined ? ` ${kind.winMode}` : ''}`;
    it(`${name}: all eight, at every level`, () => {
      for (const level of LEVELS) {
        const { w, bad, blocked } = start(kind, level, EIGHT);
        expect(w.swapsBySide[0].length + w.swapsBySide[1].length, `${name} ${level}: swaps made`).toBeGreaterThanOrEqual(8);
        expect(bad, `${name} ${level}: overlapping pairs`).toEqual([]);
        expect(blocked, `${name} ${level}: bodies on blocked ground`).toEqual([]);
      }
    });
    it(`${name}: each one alone`, () => {
      for (const id of EIGHT) {
        const { bad, blocked } = start(kind, 'hard', [id]);
        expect(bad, `${name} ${id}: overlapping pairs`).toEqual([]);
        expect(blocked, `${name} ${id}: bodies on blocked ground`).toEqual([]);
      }
    });
  }
});
