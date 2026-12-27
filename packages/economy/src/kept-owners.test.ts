/**
 * GH-1384, the lead's ruling of 27 Dec 2026: the six older forks' owners keep today's tier. The switch is FLIPPED here
 * (`vi.mock`), and every case goes the way the app goes: a stored account or wallet, settled, read through the one view, patched by
 * `applyUpgrades`. Sight and armour literals are today's (the closed build's).
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { applyUpgrades, units } = await import('@lions/data');
const { shippedBranched } = await import('./branches');
const { buyBranch, buyUpgradeRun, emptyAccount, migrateAccount } = await import('./brigade');
const { legacyOffer, returnLegacy, switchLegacy } = await import('./branch-legacy');
const { stickyPicks } = await import('./branch-sticky');
const { buyBranchWithCoins, emptyRoar, migrateRoar, singlePlayerView } = await import('./wallet');

/** An account saved before branching: version 2, the top tier of each, no picks. */
const OLD = { version: 2, balance: 0, upgrades: { at_team: { sensors: 3 }, dozer_d9: { armour: 3 }, mbt_lavi: { firepower: 3 } } };
const OLD_COINS = { entitlements: { units: {}, upgrades: { at_team: { sensors: { tier: 3, paidTiers: 0 } } } } };
type Sensors = { sensors: { sight_tiles: number } };
const sight = (account: ReturnType<typeof migrateAccount>, roar = emptyRoar()): number => {
  const v = singlePlayerView(account, roar);
  return (applyUpgrades(units.at_team, v.ownedTiers.at_team ?? {}, v.ownedPicks.at_team ?? {}) as unknown as Sensors).sensors.sight_tiles;
};
const d9Front = (account: ReturnType<typeof migrateAccount>): number => {
  const v = singlePlayerView(account, emptyRoar());
  return (applyUpgrades(units.dozer_d9, v.ownedTiers.dozer_d9 ?? {}, v.ownedPicks.dozer_d9 ?? {}) as unknown as { hull: { armor: { front: number } } }).hull.armor.front;
};

describe('the six forks’ owners, along the app’s own path', () => {
  it('the shipped table marks the six and no other fork', () => {
    const kept = Object.entries(shippedBranched()).flatMap(([u, tracks]) => Object.entries(tracks).filter(([, f]) => f.keeps === true).map(([t]) => `${u}/${t}`));
    expect(kept.sort()).toEqual(['apc_kipod/armour', 'at_team/sensors', 'dozer_d9/armour', 'mortar_team/sensors', 'recon_drone/sensors', 'scout_shachaf/sensors']);
  });
  it('an old account gets a marker and NO pick on a kept fork, and pick 1 and a marker elsewhere', () => {
    const a = migrateAccount(OLD);
    expect(a.picks).toEqual({ mbt_lavi: { firepower: 1 } });
    expect(a.legacy).toEqual({ at_team: { sensors: true }, dozer_d9: { armour: true }, mbt_lavi: { firepower: true } });
    expect(migrateAccount(a)).toEqual(a);
    expect([sight(a), d9Front(a)]).toEqual([12, 300]);
  });
  it('an old coin wallet: the same, and an account below the tier still plays the coins’ full tier', () => {
    const w = migrateRoar(OLD_COINS);
    expect(w.entitlements.upgrades.at_team.sensors).toEqual({ tier: 3, paidTiers: 0, legacy: true });
    expect(migrateRoar(w)).toEqual(w);
    expect(sight(emptyAccount(), w)).toBe(12);
  });
  it('the free switch takes either option once, on every store holding the tier', () => {
    const a = migrateAccount(OLD);
    const w = migrateRoar(OLD_COINS);
    expect(legacyOffer(a, w, 'at_team', 'sensors')).toMatchObject({ canSwitch: true, canReturn: true });
    expect(switchLegacy(a, w, 'at_team', 'sensors').ok, 'no option named').toBe(false);
    for (const [to, tiles] of [[1, 11], [2, 12]] as const) {
      const r = switchLegacy(a, w, 'at_team', 'sensors', shippedBranched(), to);
      expect(r.ok).toBe(true);
      expect(r.account.picks?.at_team).toEqual({ sensors: to });
      expect(r.account.legacy?.at_team).toBeUndefined();
      expect(r.roar.entitlements.upgrades.at_team.sensors).toEqual({ tier: 3, paidTiers: 0, branch: to });
      expect(sight(r.account, r.roar)).toBe(tiles);
      expect(switchLegacy(r.account, r.roar, 'at_team', 'sensors', shippedBranched(), to === 1 ? 2 : 1).ok, 'once').toBe(false);
    }
  });
  it('a fork that already counts as a pick switches to the other one only, as built', () => {
    const a = migrateAccount(OLD);
    expect(switchLegacy(a, emptyRoar(), 'mbt_lavi', 'firepower', shippedBranched(), 1).ok).toBe(false);
    expect(switchLegacy(a, emptyRoar(), 'mbt_lavi', 'firepower').account.picks?.mbt_lavi).toEqual({ firepower: 2 });
  });
  it('a Return refunds the tier, and buying it again is a new buyer’s choice', () => {
    const r = returnLegacy(migrateAccount(OLD), emptyRoar(), 'at_team', 'sensors', 7);
    expect([r.ok, r.refund.credits, r.account.upgrades.at_team.sensors]).toEqual([true, 165, 2]);
    expect(buyUpgradeRun(r.account, 'at_team', 'sensors', 3, 3, [80, 120, 165]).ok, 'no pickless buy').toBe(false);
    const b = buyBranch(r.account, emptyRoar(), 'at_team', 'sensors', 3, 1, [80, 120, 165]);
    expect(b.ok).toBe(true);
    expect([sight(b.account), b.account.legacy?.at_team]).toEqual([11, undefined]);
  });
  it('a kept owner cannot buy a pick over the tier with coins', () => {
    const w = { ...emptyRoar(), coins: { free: 500, paid: 0 } };
    expect(buyBranchWithCoins(w, migrateAccount(OLD), 'at_team', 'sensors', 3, 2, 1, 17, 165, 7).ok).toBe(false);
  });
  it('a synced body cannot turn a kept tier into a pick: the stored tier stays as it is', () => {
    const stored = migrateAccount(OLD);
    const sent = { ...stored, picks: { ...stored.picks, at_team: { sensors: 1 as const } }, legacy: {} };
    const kept = stickyPicks(stored, sent);
    expect(kept.picks?.at_team?.sensors).toBeUndefined();
    expect(kept.legacy?.at_team).toEqual({ sensors: true });
    expect(sight(migrateAccount(kept))).toBe(12);
  });
});
