// GH-3350: what a setup screen says of the owned Store specials, held to what the match's config carries.
import { describe, expect, it } from 'vitest';
import type { Matchup, WinMode } from '@lions/net';
import { OPEN_COMPUTER_CELLS } from '../net/computer/open-cells';
import { COMPUTER_SEAT, HUMAN_SEAT, offlineConfig } from '../net/offline-match';
import { fieldedSpecials, specialsOffer, specialsWay } from './skirmish-specials-model';

/** The twelve Store specials, as literals (the data's order). */
const TWELVE = ['mbt_lavi_camo', 'heli_peten_gunship', 'inf_grenadier', 'inf_medic_squad', 'at_nlos_team', 'spg_long_range', 'spg_cluster', 'recon_zikit', 'ugv_recon_dog', 'demo_tzav', 'veh_ambulance', 'air_medevac_heli'];
/** The eight with a partner, in the swap table's order, and the four without. */
const PAIRS: [string, string][] = [['mbt_lavi_camo', 'mbt_lavi'], ['heli_peten_gunship', 'heli_peten'], ['inf_grenadier', 'inf_squad'], ['at_nlos_team', 'at_team'], ['spg_long_range', 'mortar_team'], ['recon_zikit', 'jeep_shoded'], ['ugv_recon_dog', 'recon_drone'], ['demo_tzav', 'dozer_d9']];
const NO_PARTNER = ['inf_medic_squad', 'spg_cluster', 'veh_ambulance', 'air_medevac_heli'];

describe('specialsWay: how owned specials reach a match', () => {
  it('the camp menu in KDF against Sarim to annihilation, a swap in every other KDF match, nothing as Sarim', () => {
    expect(specialsWay('kdf', null)).toBe('menu');
    expect(specialsWay('mirror', null)).toBe('swap');
    for (const mode of ['points', 'flag', 'camp'] as WinMode[]) {
      expect(specialsWay('kdf', mode)).toBe('swap');
      expect(specialsWay('mirror', mode)).toBe('swap');
      expect(specialsWay('sarim', mode)).toBe('standard');
    }
    expect(specialsWay('sarim', null)).toBe('standard');
  });
});

describe('specialsOffer: the rows a player may tick', () => {
  it('a match with no camp: the owned specials with a partner, each with the unit it replaces; the rest stay home', () => {
    const all = specialsOffer('mirror', null, TWELVE);
    expect(all.way).toBe('swap');
    expect(all.rows.map((r) => [r.id, r.base])).toEqual(PAIRS);
    expect([...all.home].sort()).toEqual([...NO_PARTNER].sort());
    const some = specialsOffer('kdf', 'camp', ['demo_tzav', 'spg_cluster', 'mbt_lavi', 'no_such_unit']);
    expect(some.rows).toEqual([{ id: 'demo_tzav', base: 'dozer_d9' }]);
    expect(some.home).toEqual(['spg_cluster']);
  });
  it('a match with a camp: every owned special joins the menu, none replaces a unit, none stays home', () => {
    const o = specialsOffer('kdf', null, TWELVE);
    expect(o.way).toBe('menu');
    expect([...o.rows.map((r) => r.id)].sort()).toEqual([...TWELVE].sort());
    expect(o.rows.every((r) => r.base === null)).toBe(true);
    expect(o.home).toEqual([]);
  });
  it('as Sarim, and owning nothing: no rows', () => {
    expect(specialsOffer('sarim', null, TWELVE)).toEqual({ way: 'standard', rows: [], home: [], computer: 'standard', easier: false });
    expect(specialsOffer('mirror', null, []).rows).toEqual([]);
    expect(specialsOffer('kdf', null, ['mbt_lavi']).rows).toEqual([]);
  });
  it('the computer makes the same swaps in KDF against KDF, and plays its standard kit otherwise', () => {
    expect(specialsOffer('mirror', null, TWELVE).computer).toBe('same');
    expect(specialsOffer('mirror', 'flag', TWELVE).computer).toBe('same');
    expect(specialsOffer('kdf', null, TWELVE).computer).toBe('standard');
    expect(specialsOffer('kdf', 'camp', TWELVE).computer).toBe('standard');
    expect(specialsOffer('sarim', null, TWELVE).computer).toBe('standard');
  });
  it('easier: only against Sarim, and only with something to field', () => {
    expect(specialsOffer('kdf', null, TWELVE).easier).toBe(true);
    expect(specialsOffer('kdf', 'camp', TWELVE).easier).toBe(true);
    expect(specialsOffer('kdf', 'camp', NO_PARTNER).easier).toBe(false);
    expect(specialsOffer('kdf', null, []).easier).toBe(false);
    expect(specialsOffer('mirror', null, TWELVE).easier).toBe(false);
    expect(specialsOffer('sarim', null, TWELVE).easier).toBe(false);
  });
});

describe('fieldedSpecials: what the request carries', () => {
  it('every row at first, less the ones unticked; a name that is no row changes nothing', () => {
    const o = specialsOffer('mirror', null, TWELVE);
    expect(fieldedSpecials(o, new Set())).toEqual(PAIRS.map(([s]) => s));
    expect(fieldedSpecials(o, new Set(['mbt_lavi_camo', 'demo_tzav', 'spg_cluster', 'mbt_lavi']))).toEqual(['heli_peten_gunship', 'inf_grenadier', 'at_nlos_team', 'spg_long_range', 'recon_zikit', 'ugv_recon_dog']);
    expect(fieldedSpecials(specialsOffer('sarim', null, TWELVE), new Set())).toEqual([]);
  });
});

describe('what the screen says is what the match fields: every kind the computer plays (31 cells)', () => {
  const cells: { map: string; matchup: Matchup; winMode: WinMode | null }[] = OPEN_COMPUTER_CELLS.flatMap((c) =>
    c.winModes.map((winMode) => ({ map: c.map, matchup: c.matchup, winMode })));
  it('walks 31 kinds', () => {
    expect(cells).toHaveLength(31);
  });
  it.each(cells)('$map $matchup $winMode', ({ map, matchup, winMode }) => {
    const offer = specialsOffer(matchup, winMode, TWELVE);
    const field = fieldedSpecials(offer, new Set(['inf_grenadier']));
    const config = offlineConfig({ map, matchup, level: 'hard', callsign: 'Ari', computerName: 'Computer', build: 'test+0', seed: 7, owned: field, swaps: field, ...(winMode === null ? {} : { winMode }) });
    const human = config.seats[HUMAN_SEAT];
    const bot = config.seats[COMPUTER_SEAT];
    const want = offer.rows.map((r) => r.id).filter((id) => id !== 'inf_grenadier');
    expect([...human.unlocks].sort()).toEqual(offer.way === 'menu' ? [...want].sort() : []);
    expect(human.swaps ?? []).toEqual(offer.way === 'swap' ? want : []);
    expect(bot.swaps ?? []).toEqual(offer.computer === 'same' ? want : []);
    expect(bot.unlocks).toEqual([]);
    if (offer.way === 'standard') expect(want).toEqual([]);
  });
});
