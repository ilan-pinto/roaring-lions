/**
 * GH-1384, the lead's ruling of 27 Dec 2026 ("Yes, keep them"): a player who owns today's top tier of the six older forks keeps
 * today's full values; new buyers choose. "Owns it and has no recorded pick" is that player. Every literal below is today's tier 3,
 * read off `dev` (the closed build), never off the code under test. `open` is passed true: the switch itself stays closed.
 */
import { describe, expect, it } from 'vitest';
import { applyUpgrades, ownerPicks, units, type BranchPicks } from './index';
import { OWNERS_KEEP_TIER, ownersKeepTier } from './kept-owners';

type Stats = { sensors: { optics: number; sight_tiles: number }; hull: { hp: number; armor: { front: number; side: number; rear: number } } };
const read = (id: keyof typeof units, track: string, picks: BranchPicks, tier = 3): Stats => applyUpgrades(units[id], { [track]: tier }, picks, true) as unknown as Stats;
const sensors = (s: Stats): number[] => [Math.round(s.sensors.optics * 100) / 100, s.sensors.sight_tiles];
const armour = (s: Stats): number[] => [s.hull.hp, s.hull.armor.front, s.hull.armor.side, s.hull.armor.rear];

describe('the six forks whose owners keep today’s tier', () => {
  it('is exactly the six of the ruling', () => {
    expect(OWNERS_KEEP_TIER).toEqual({ at_team: 'sensors', mortar_team: 'sensors', recon_drone: 'sensors', scout_shachaf: 'sensors', dozer_d9: 'armour', apc_kipod: 'armour' });
    for (const [u, t] of [['mbt_lavi', 'firepower'], ['mbt_lavi_camo', 'firepower'], ['ifv_namer', 'firepower'], ['heli_peten', 'firepower'], ['inf_squad', 'firepower'], ['jeep_shoded', 'armour']]) {
      expect(ownersKeepTier(u, t), `${u}/${t}`).toBe(false);
    }
    expect(ownersKeepTier('at_team', 'armour')).toBe(false);
    expect(ownersKeepTier('constructor', 'name')).toBe(false);
  });
  it('an owner with no recorded pick plays today’s full values', () => {
    expect(sensors(read('at_team', 'sensors', {}))).toEqual([1.38, 12]);
    expect(sensors(read('mortar_team', 'sensors', {}))).toEqual([1.13, 10]);
    expect(sensors(read('recon_drone', 'sensors', {}))).toEqual([2.5, 19]);
    expect(sensors(read('scout_shachaf', 'sensors', {}))).toEqual([2.37, 19]);
    expect(armour(read('dozer_d9', 'armour', {}))).toEqual([3000, 300, 212, 138]);
    expect(armour(read('apc_kipod', 'armour', {}))).toEqual([2188, 325, 200, 125]);
  });
  it('an owner who picks follows the new rule', () => {
    expect(sensors(read('at_team', 'sensors', { sensors: 1 }))).toEqual([1.38, 11]);
    expect(sensors(read('at_team', 'sensors', { sensors: 2 }))).toEqual([1.27, 12]);
    expect(armour(read('dozer_d9', 'armour', { armour: 1 }))).toEqual([3000, 276, 196, 126]);
  });
  it('gives nothing below the branched tier: tier 2 owned is tier 2', () => {
    expect(sensors(read('at_team', 'sensors', {}, 2))).toEqual([1.27, 11]);
  });
  it('any other fork with no pick still stops at the tier below', () => {
    const lavi = applyUpgrades(units.mbt_lavi, { firepower: 3 }, {}, true) as unknown as { weapons: { accuracy: number }[] };
    expect(Math.round(lavi.weapons[0].accuracy * 100) / 100).toBe(0.91);
  });
  it('ownerPicks is the upgraded player on the day the switch opens: no pick on the six, branch 1 elsewhere', () => {
    expect(ownerPicks(units.at_team)).toEqual({});
    expect(ownerPicks(units.apc_kipod)).toEqual({});
    expect(ownerPicks(units.mbt_lavi)).toEqual({ firepower: 1 });
    expect(ownerPicks(units.jeep_shoded)).toEqual({ armour: 1 });
  });
});
