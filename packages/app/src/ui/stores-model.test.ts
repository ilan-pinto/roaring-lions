import { describe, expect, it } from 'vitest';
import { isOfficerUnit, units } from '@lions/data';
import { emptyRoar, grantCouponCoins, networkView, singlePlayerView } from '../roar-wallet';
import { emptyAccount } from '../brigade-account';
import { validateConfig } from '@lions/net';
import { offlineConfig } from '../net/offline-match';
import type { LedgerData, MissionResult, UnlockGate } from '@lions/sim';
import {
  buyEnabled,
  buyWithCoins,
  CAMPAIGN_CREDITS,
  LADDER_MISSIONS,
  PLAY_MAX_CONDUCT,
  PLAY_MAX_STARS,
  coinCost,
  coinPrice,
  meanPay,
  reachableByPlay,
  storeItems,
  tierItem,
  unitItem,
  type StoreInput,
  type StoreUnit,
} from './stores-model';

/** Every KDF unit straight off its JSON, the way `main.ts` hands the garage
 *  its roster -- the authored `unlock` field names mapped to `UnlockGate`. */
function kdfUnits(bought: ReadonlySet<string> = new Set()): StoreUnit[] {
  return Object.values(units)
    .filter((u) => u.faction === 'kdf' && !isOfficerUnit(u)) // no officer is on a shelf (GH-298 S9b)
    .map((u) => {
      const raw = 'unlock' in u ? (u.unlock as { roe_rating_min?: number; stars_min?: number; after_mission?: string; price?: number }) : undefined;
      const unlock: UnlockGate | undefined = raw && {
        roeMin: raw.roe_rating_min,
        starsMin: raw.stars_min,
        afterMission: raw.after_mission,
        price: raw.price,
        bought: bought.has(u.id),
      };
      return { id: u.id, name: u.name, unlock, upgrades: 'upgrades' in u ? u.upgrades : undefined };
    });
}

const input = (over: Partial<StoreInput> = {}): StoreInput => ({
  units: kdfUnits(),
  ledger: {},
  credits: 0,
  owned: {},
  ...over,
});

describe('coinPrice: 1 coin = 10 credits, rounded UP to a multiple of 5', () => {
  it('prices the spec table exactly', () => {
    // Spec §1.3's B table, item by item.
    expect(coinPrice(220)).toBe(25);
    expect(coinPrice(720)).toBe(75);
    expect(coinPrice(850)).toBe(85);
    expect(coinPrice(1800)).toBe(180);
    expect(coinPrice(3200)).toBe(320);
    expect(coinPrice(4250)).toBe(425);
    expect(coinPrice(8000)).toBe(800);
    expect(coinPrice(25)).toBe(5);
    expect(coinPrice(950)).toBe(95);
  });

  it('rounds up, never to nearest', () => {
    expect(coinPrice(851)).toBe(90); // 85.1 -> 90, not 85
    expect(coinPrice(801)).toBe(85); // 80.1 -> 85
    expect(coinPrice(1)).toBe(5);
    expect(coinPrice(50)).toBe(5);
    expect(coinPrice(51)).toBe(10);
  });

  it('answers 0 for no price at all', () => {
    expect(coinPrice(0)).toBe(0);
    expect(coinPrice(-5)).toBe(0);
    expect(coinPrice(12.5)).toBe(0);
  });
});

describe('prices are derived from the unit JSON, never keyed', () => {
  it('every priced unit and every rung: coins*10 covers credits, and 5 coins less would not', () => {
    const { units: unitItems, tiers } = storeItems(input());
    let checked = 0;
    for (const u of kdfUnits()) {
      const item = unitItems.find((i) => i.id === u.id);
      if (u.unlock?.price === undefined) {
        expect(item).toBeUndefined();
        continue;
      }
      expect(item?.credits).toBe(u.unlock.price);
      const c = item?.coins ?? -1;
      expect(c % 5).toBe(0);
      expect(c * 10).toBeGreaterThanOrEqual(u.unlock.price);
      expect((c - 5) * 10).toBeLessThan(u.unlock.price);
      checked++;
    }
    for (const tier of tiers) {
      if (tier.next === null) continue;
      const json = kdfUnits().find((u) => u.id === tier.unitId)?.upgrades?.[tier.track]?.tiers[tier.next.tier - 1];
      expect(tier.next.credits).toBe(json?.price);
      expect(tier.next.coins % 5).toBe(0);
      expect(tier.next.coins * 10).toBeGreaterThanOrEqual(tier.next.credits);
      expect((tier.next.coins - 5) * 10).toBeLessThan(tier.next.credits);
      checked++;
    }
    // A sweep that saw nothing would pass forever.
    expect(checked).toBeGreaterThan(40);
  });

  it('a retuned price re-prices itself', () => {
    const shifted = kdfUnits().map((u) =>
      u.id === 'apc_kipod' && u.unlock ? { ...u, unlock: { ...u.unlock, price: 3201 } } : u
    );
    const kipod = storeItems(input({ units: shifted })).units.find((i) => i.id === 'apc_kipod');
    expect(kipod?.coins).toBe(325);
  });
});

describe('item states', () => {
  const ratings = (mean: number): LedgerData => ({ 'roe.mission_ratings': { m1: mean } });
  const byId = (i: StoreInput, id: string) => storeItems(i).units.find((u) => u.id === id);

  it('earned by a gate play opened (Conduct 70 met)', () => {
    const item = byId(input({ ledger: ratings(75) }), 'recon_drone');
    expect(item?.state).toBe('earned');
    expect(item?.honest).toEqual({ kind: 'earnedGate' });
  });

  it('earned by credits (the account bought it)', () => {
    const item = byId(input({ units: kdfUnits(new Set(['apc_kipod'])) }), 'apc_kipod');
    expect(item?.state).toBe('earned');
    expect(item?.honest).toEqual({ kind: 'earnedCredits' });
  });

  it('affordable in credits while the gate is shut', () => {
    const item = byId(input({ credits: 400, ledger: ratings(60) }), 'recon_drone');
    expect(item?.state).toBe('affordable');
    expect(item?.honest).toEqual({ kind: 'conduct', floor: 70 });
  });

  // F2 (GH-1385 C1): no test tried credits EQUAL to the price, so `>=` -> `>` in either
  // affordability line (`unitItem`, `tierItem`) went unseen.
  it('credits that cover the price exactly are affordable; one short is not (unit and tier)', () => {
    const drone = byId(input({ credits: 220 }), 'recon_drone');
    expect(drone?.credits).toBe(220);
    expect(drone?.state).toBe('affordable');
    expect(byId(input({ credits: 219 }), 'recon_drone')?.state).toBe('locked');
    const kipod = kdfUnits().find((u) => u.id === 'apc_kipod');
    if (kipod === undefined) throw new Error('apc_kipod missing');
    const owned = { apc_kipod: { armour: 1 } };
    expect(tierItem(kipod, 'armour', input({ credits: 335, owned }), true).state).toBe('affordable');
    expect(tierItem(kipod, 'armour', input({ credits: 334, owned }), true).state).toBe('locked');
  });

  it('locked when the credits fall short; the stars line counts missions', () => {
    // 18 stars over 6 graded missions = 3 a mission; 44 - 18 = 26 -> 9 missions.
    const results: Record<string, MissionResult> = {};
    for (let i = 0; i < 6; i++) results[`m${i}`] = { stars: 3, roe: 90, ticks: 0, lost: 0 };
    const item = byId(input({ credits: 1240, ledger: { 'campaign.mission_results': results } }), 'apc_kipod');
    expect(item?.state).toBe('locked');
    expect(item?.honest).toEqual({ kind: 'stars', missions: 9, have: 18, need: 44 });
  });

  it('the stars estimate uses this player\'s own rate', () => {
    // 12 stars over 6 missions = 2 a mission; 32 short -> 16 missions.
    const results: Record<string, MissionResult> = {};
    for (let i = 0; i < 6; i++) results[`m${i}`] = { stars: 2, roe: 90, ticks: 0, lost: 0 };
    const item = byId(input({ ledger: { 'campaign.mission_results': results } }), 'apc_kipod');
    expect(item?.honest).toEqual({ kind: 'stars', missions: 16, have: 12, need: 44 });
  });

  // GH-330: a new campaign pays again, so a bought-only unit priced past one
  // campaign's pay is reachable across campaigns and is NOT off sale (G1).
  it('G1: a bought-only unit priced past one campaign of pay stays on the shelf', () => {
    // Qasr Liwan (2026-11-15) lifted one campaign's pay to 8,115, past the gunship's 8,000 (Bir Tarsha took it to 9,242, past the first ghost price of 9,000; Jurf Nadi took it to 10,026, past the second, 10,000), so the gunship is no longer the
    // case this spec exists for; a ghost unit priced above one campaign is. The gunship's own lines below still hold.
    // (Mina Sahil took it to 10,212, past the ghost's 10,000; Jurf Nadi and Mina Sahil together to 10,996, so the ghost is 12,000; with Khan Rafid IV it is 11,176, 11,128 after GH-1963 and GH-1907, and 11,148 with GH-1807.)
    const GHOST_PRICE = 12000;
    expect(GHOST_PRICE).toBeGreaterThan(CAMPAIGN_CREDITS);
    const ghost: StoreUnit = { id: 'ghost_unit', name: 'Ghost', unlock: { price: GHOST_PRICE } };
    const past = unitItem(ghost, input({ units: [ghost], credits: 0 }));
    expect(past.state).toBe('locked');
    expect(past.honest).toEqual({ kind: 'pay', missions: Math.ceil(GHOST_PRICE / meanPay(undefined)) });
    expect(8000).toBeLessThanOrEqual(CAMPAIGN_CREDITS);
    const gunship = byId(input({ credits: 0 }), 'heli_peten_gunship');
    expect(gunship?.state).toBe('locked');
    expect(gunship?.honest).toEqual({ kind: 'pay', missions: Math.ceil(8000 / meanPay(undefined)) });
    expect(byId(input({ credits: 9000 }), 'heli_peten_gunship')?.state).toBe('affordable');
    // ...while a bought-only unit play CAN reach stays on the shelf.
    const zikit = byId(input({ credits: 0 }), 'recon_zikit');
    expect(zikit?.state).toBe('locked');
    expect(zikit?.honest).toEqual({ kind: 'pay', missions: Math.ceil(4250 / meanPay(undefined)) });
  });

  it('the pay line uses the account\'s own mean pay when it has one', () => {
    const zikit = byId(input({ credits: 250, paid: { a: 200, b: 300 } }), 'recon_zikit');
    expect(zikit?.honest).toEqual({ kind: 'pay', missions: Math.ceil((4250 - 250) / 250) });
  });

  it('a tier of a locked unit asks for the unit first; a maxed track is owned', () => {
    const kipod = kdfUnits().find((u) => u.id === 'apc_kipod');
    if (kipod === undefined) throw new Error('apc_kipod missing');
    const shut = tierItem(kipod, 'armour', input({ credits: 99999 }), false);
    expect(shut.state).toBe('locked');
    expect(shut.honest).toEqual({ kind: 'unlockFirst' });
    const maxed = tierItem(kipod, 'armour', input({ owned: { apc_kipod: { armour: 3 } } }), true);
    expect(maxed.state).toBe('earned');
    expect(maxed.next).toBeNull();
    const next = tierItem(kipod, 'armour', input({ credits: 340, owned: { apc_kipod: { armour: 1 } } }), true);
    expect(next.state).toBe('affordable');
    expect(next.next).toEqual({ tier: 2, credits: 335, coins: 35 });
  });

  it('a starting-roster unit gets no unit card, but its tracks do', () => {
    const items = storeItems(input());
    expect(items.units.some((u) => u.id === 'inf_squad')).toBe(false);
    expect(items.tiers.some((t) => t.unitId === 'inf_squad')).toBe(true);
    expect(unitItem({ id: 'x', name: 'X' }, input()).state).toBe('earned');
  });
});

describe('G-P1: a live wallet enables a Buy exactly when it covers the price; packs never', () => {
  it('for every item, at one coin short, exact and one over', () => {
    const items = storeItems(input({ credits: 0 }));
    const all = [...items.units, ...items.tiers];
    let enabled = 0;
    for (const item of all) {
      const cost = coinCost(item);
      for (const coins of [0, 1, (cost ?? 1) - 1, cost ?? 1, (cost ?? 1) + 1, 1_000_000]) {
        const want = cost !== null && cost > 0 && coins >= cost;
        expect(buyEnabled(item, { live: true, coins }), `${item.kind}:${'id' in item ? item.id : item.unitId} at ${coins} coins`).toBe(want);
        if (want) enabled++;
      }
    }
    expect(enabled).toBeGreaterThan(100); // the sweep is not vacuous
  });
});

describe('buyEnabled: no Buy without a live wallet, whatever it holds', () => {
  it('a preview wallet enables nothing, even one rich enough for everything', () => {
    const items = storeItems(input({ credits: 0 }));
    const all = [...items.units, ...items.tiers];
    const rich = { live: false, coins: 1_000_000 };
    expect(all.length).toBeGreaterThan(40);
    expect(all.filter((i) => buyEnabled(i, rich))).toEqual([]);
    // ...while the same wallet, live, does enable some: the guard is not vacuous.
    expect(all.filter((i) => buyEnabled(i, { ...rich, live: true })).length).toBeGreaterThan(10);
  });
});

// The lead (25 Oct): the special (credit-priced, bought-only) units can be bought with
// Roar coins. The store already prices them in coins (`coinPrice` of `unlock.price`), so
// this walks the real flow: a coupon fills the wallet, the wallet buys.
describe('special units are bought with coins (single-player)', () => {
  const SPECIAL = ['mbt_lavi_camo', 'spg_long_range', 'at_nlos_team', 'veh_ambulance', 'air_medevac_heli', 'inf_medic_squad', 'inf_grenadier', 'ugv_recon_dog', 'spg_cluster'];
  const funded = () => grantCouponCoins(emptyRoar(), 100000, ['lead_roar_coins_100k'], 1);

  it('every special unit is a bought-only card with a coin price, and buyable from a coupon-funded wallet', () => {
    const items = storeItems(input({ credits: 0 })).units;
    const wallet = { live: true, coins: funded().coins.free };
    for (const id of SPECIAL) {
      const item = items.find((u) => u.id === id);
      expect(item?.specialForces, id).toBe(true);
      expect(item?.coins, id).toBe(coinPrice(item?.credits ?? 0));
      expect(buyEnabled(item as NonNullable<typeof item>, wallet), id).toBe(true);
    }
  });

  it('buying spends coins only, opens the unit for single-player and offline skirmish against the computer, and not for a room', () => {
    const before = funded();
    const { account, ok } = buyWithCoins(input({ credits: 0 }), before, { kind: 'unit', unitId: 'spg_long_range' }, 9);
    expect(ok).toBe(true);
    expect(account.coins.free).toBe(100000 - coinPrice(6500));
    expect(account.coins.free).toBe(100000 - 650);
    expect(account.receipts.at(-1)).toMatchObject({ kind: 'unit', unitId: 'spg_long_range', coins: { free: 650, paid: 0 }, credits: 6500 });
    const brigade = emptyAccount();
    const single = singlePlayerView(brigade, account).boughtUnits;
    expect(single.has('spg_long_range')).toBe(true);
    // GH-2362 (the lead's ruling of 15 Dec 2026, option B): the single-player view is what an offline skirmish against the computer
    // reads (`main.ts`'s playComputer), so the special rides the human seat of that match's config...
    const offline = offlineConfig({ map: 'tel_marum', matchup: 'kdf', callsign: 'Ari', computerName: 'Computer', build: 'test', seed: 1, owned: single });
    expect(offline.seats[0].unlocks).toEqual(['spg_long_range']);
    // ...and no room: the network view (earned only) does not open it, and since GH-2045 a room reads no account at all; a room
    // config that carries it anyway is refused by the validator (`offline-specials.test.ts` holds the rest).
    expect(networkView(brigade, account).boughtUnits.has('spg_long_range')).toBe(false);
    expect(validateConfig({ ...offline, matchId: 'M', code: 'ABCDEF' })).toBeNull();
    // ...and the card now reads "bought with coins", with nothing left to buy.
    const after = unitItem(
      kdfUnits(new Set(['spg_long_range'])).find((u) => u.id === 'spg_long_range') as StoreUnit,
      input({ coin: { earnedUnits: new Set(), coinUnits: new Set(['spg_long_range']), earnedTiers: {}, coinTiers: {} } })
    );
    expect(after.state).toBe('coins');
  });

  it('an unfunded wallet buys nothing, and 100,000 coins is enough for all nine', () => {
    expect(buyWithCoins(input({ credits: 0 }), emptyRoar(), { kind: 'unit', unitId: 'spg_long_range' }, 1).ok).toBe(false);
    let wallet = funded();
    for (const id of SPECIAL) {
      const r = buyWithCoins(input({ credits: 0 }), wallet, { kind: 'unit', unitId: id }, 1);
      expect(r.ok, id).toBe(true);
      wallet = r.account;
    }
    expect(wallet.coins.free).toBeGreaterThan(0);
    expect(wallet.receipts[0].kind).toBe('coupon');
  });
});

// GH-1385. G1 ("reachable by play") had no predicate: `unitItem` never returned `offSale`, so the G1 test above ("stays on the
// shelf") could not fail whatever the catalogue said. These inputs are constructed to make it fail: a gate no play can open.
describe('G1 can fail: an item play cannot reach goes off sale (GH-1385)', () => {
  const gated = (unlock: UnlockGate): StoreUnit => ({ id: 'ghost_unit', name: 'Ghost', unlock });
  const one = (unlock: UnlockGate, credits = 99999) => unitItem(gated(unlock), input({ units: [gated(unlock)], credits }));
  it('the bounds are what play can reach: conduct tops out at 100, a mission grades to 3 stars', () => {
    expect(PLAY_MAX_CONDUCT).toBe(100);
    expect(LADDER_MISSIONS).toBe(48); // Was 39 before Khan Rafid IV, Jurf Nadi I to IV and the four Mina Sahil missions
    expect(PLAY_MAX_STARS).toBe(144); // Was 117
  });
  it('a Conduct floor above 100 is off sale, and 100 is not', () => {
    const off = one({ roeMin: 101, price: 500 });
    expect(off.state).toBe('offSale');
    expect(off.honest).toEqual({ kind: 'unreachable', lifetime: CAMPAIGN_CREDITS });
    expect(one({ roeMin: 100, price: 500 }).state).toBe('affordable');
  });
  it('a star floor above 3 a mission over the ladder is off sale, and the ceiling itself is not', () => {
    expect(one({ starsMin: 145, price: 500 }).state).toBe('offSale'); // Was 118 and 117 over 39 missions
    expect(one({ starsMin: 144, price: 500 }).state).toBe('affordable');
  });
  it('a price that no number of campaigns can pay is off sale', () => {
    expect(one({ roeMin: 50, price: Number.POSITIVE_INFINITY }).state).toBe('offSale');
    expect(one({ roeMin: 50, price: Number.NaN }).state).toBe('offSale');
  });
  it('an off-sale item cannot be bought with coins, and the screen offers no Buy for it', () => {
    const unit = gated({ roeMin: 101, price: 500 });
    const inp = input({ units: [unit] });
    const funded = grantCouponCoins(emptyRoar(), 100000, ['lead_roar_coins_100k'], 1);
    const item = unitItem(unit, inp);
    expect(coinCost(item)).toBeNull();
    expect(buyEnabled(item, { live: true, coins: 100000 } as never)).toBe(false);
    expect(buyWithCoins(inp, funded, { kind: 'unit', unitId: 'ghost_unit' }, 1).ok).toBe(false);
  });
  it('reachableByPlay is the predicate itself: an open gate, and each way to be unreachable', () => {
    expect(reachableByPlay({ roeMin: 90, starsMin: 44, price: 4250 })).toBe(true);
    expect(reachableByPlay({ price: 12000 })).toBe(true); // past one campaign of pay (11,148), still finite
    expect(reachableByPlay({ roeMin: 101 })).toBe(false);
    expect(reachableByPlay({ starsMin: 145 })).toBe(false); // Was 130 over 129 stars (144 over 48 missions)
    expect(reachableByPlay({ price: -1 })).toBe(false);
  });
  it('every shipped priced KDF unit is on sale (26 of them), so the predicate is read against the real catalogue', () => {
    const priced = kdfUnits().filter((u) => u.unlock?.price !== undefined);
    expect(priced.length).toBe(26); // a count, so an empty catalogue cannot pass
    for (const u of priced) {
      const item = unitItem(u, input());
      expect(item.state, u.id).not.toBe('offSale');
    }
    expect(storeItems(input()).units.filter((x) => x.state === 'offSale')).toEqual([]);
  });
});
