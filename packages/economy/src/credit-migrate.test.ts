/**
 * GH-1680 C6: the one-time credits migrate (the approved design §4; rulings Q3, Q4). Every oracle is a literal over a
 * fixture bounds table, price book and coupon table, never the code under test or the shipped data (one test pins the
 * shipped price book against literals read off the unit JSON).
 */
import { describe, expect, it } from 'vitest';
import type { CreditBound } from '@lions/data';
import { creditPricesOf, migrateCredits, MIGRATE_MAX, type CreditPriceBook } from './credit-migrate';
import type { Coupon, Grant } from './brigade';

const BOUNDS: Record<string, CreditBound> = {
  m_a: { carrying: 0, force: 9, failBelow: null, ceiling: 300 },
  m_b: { carrying: 2, force: 10, failBelow: null, ceiling: 500 },
  m_big: { carrying: 0, force: 9, failBelow: null, ceiling: 25_000 },
};
const PRICES: CreditPriceBook = {
  unlocks: { tank: 400, drone: 200 },
  tiers: { rifles: { armour: [100, 150, 250], sensors: [50, 75] } },
};
const COUPONS: Coupon[] = [
  { id: 'gift', sha256: 'x', credits: 500 },
  { id: 'coins_only', sha256: 'y', coins: 50 },
];
const earned = (missionId: string, amount: number): Grant => ({ source: 'earned', amount, missionId, at: 1 });
const account = (o: Record<string, unknown>) => ({ version: 2, balance: 0, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, grants: [], coupons: [], ...o });
const run = (raw: unknown) => migrateCredits(raw, BOUNDS, PRICES, COUPONS, {});

describe('migrateCredits (GH-1680 C6)', () => {
  it('hole 2: grants 1000, spends 600 and a balance of 900 migrate to 400', () => {
    // 300 + 300 + 400 = 1000 trusted; tank 400 + drone 200 = 600 spent; the device claimed 900.
    const m = run(account({ balance: 900, earned_total: 1000, grants: [earned('m_a', 300), earned('m_a', 300), earned('m_b', 400)], unlocks: ['tank', 'drone'] }));
    expect(m.state.balance).toBe(400);
    expect(m.state.unlocks).toEqual(['tank', 'drone']);
    expect(m.state.earned_total).toBe(1000);
    expect(m.detail).toEqual({ from: 900, trusted: 1000, spent: 600, dropped: 0 });
  });

  it('keeps a balance the grants explain: the device\'s own balance is a ceiling, never raised', () => {
    const m = run(account({ balance: 150, earned_total: 1000, grants: [earned('m_a', 300), earned('m_b', 400), earned('m_a', 300)], unlocks: ['drone'] }));
    expect(m.state.balance).toBe(150);
  });

  // Was 18,484 (twice 9,242): dev's Act IV content moved `CAMPAIGN_CREDITS` to 11,176, and GH-1907 with GH-1963 to 11,128, GH-1807 to 11,148, GH-1889 T1 to 11,168, GH-2206 to 11,174, GH-1360 S5b to 11,171 and GH-2829 to 11,227 and GH-3158 to 11,219, the epoch-11 tree to 11,269, GH-3271 to 11,279, GH-3293 to 11,151 and GH-1387 to 10,947, so the cap is 21,894; the
  // fixture moved from 20,000 to 24,000 so it still sits above the cap.
  it('caps the balance at MIGRATE_MAX, 21,894 (Q3), and records what it held back', () => {
    expect(MIGRATE_MAX).toBe(21_894);
    const m = run(account({ balance: 24_000, earned_total: 24_000, grants: [earned('m_big', 24_000)] }));
    expect(m.state.balance).toBe(21_894);
    expect(m.detail.capped).toBe(2_106);
    // earned_total is a history, not spendable: it is bounded by the earned grants, not by the cap.
    expect(m.state.earned_total).toBe(24_000);
  });

  it('Q4: tiers that cost more than the trusted grants are kept, the balance is 0, and detail.cut says by how much', () => {
    // 300 trusted; rifles armour 3 = 100 + 150 + 250 = 500 spent: over by 200.
    const m = run(account({ balance: 300, earned_total: 300, grants: [earned('m_a', 300)], upgrades: { rifles: { armour: 3 } } }));
    expect(m.state.balance).toBe(0);
    expect(m.state.upgrades).toEqual({ rifles: { armour: 3 } });
    expect(m.detail.cut).toBe(200);
  });

  it('drops an earned grant above its mission\'s ceiling, and one for a mission with no bound (the tutorial pays 0)', () => {
    const m = run(account({ balance: 5000, earned_total: 5000, grants: [earned('m_a', 301), earned('m_a', 300), earned('tutorial', 50), earned('m_b', 500)] }));
    expect(m.grants).toEqual([earned('m_a', 300), earned('m_b', 500)]);
    expect(m.state.balance).toBe(800);
    expect(m.state.earned_total).toBe(800);
    expect(m.detail.dropped).toBe(2);
  });

  it('a coupon grant counts only with a known couponId, once per id, and never above the coupon\'s credits', () => {
    const g = (couponId: string | undefined, amount: number): Grant => ({ source: 'granted', amount, at: 1, ...(couponId === undefined ? {} : { couponId }) });
    const m = run(account({ balance: 9999, grants: [g(undefined, 300), g('forged', 300), g('gift', 501), g('gift', 500), g('gift', 500), g('coins_only', 10)] }));
    expect(m.grants).toEqual([g('gift', 500)]);
    expect(m.couponIds).toEqual(['gift']);
    expect(m.state.balance).toBe(500);
    // Granted credits are not EARNED: they never raise earned_total.
    expect(m.state.earned_total).toBe(0);
  });

  it('keeps only what exists in the data: an unknown unlock, unit or track is dropped and a tier is cut to its track', () => {
    const m = run(
      account({
        balance: 5000,
        grants: [earned('m_b', 500), earned('m_b', 500)],
        unlocks: ['tank', 'no_such', 'tank'],
        upgrades: { rifles: { armour: 1, sensors: 9, nope: 2 }, ghost: { armour: 1 } },
      }),
    );
    expect(m.state.unlocks).toEqual(['tank']);
    expect(m.state.upgrades).toEqual({ rifles: { armour: 1, sensors: 2 } });
    // 1000 trusted - (tank 400 + armour 100 + sensors 50 + 75) = 375.
    expect(m.detail.spent).toBe(625);
    expect(m.state.balance).toBe(375);
  });

  it('holds the records to missions that pay, at most their ceiling', () => {
    const m = run(account({ paid: { m_a: 999, tutorial: 10, m_b: 200 }, campaign_paid: { m_a: 999, m_b: 100 } }));
    expect(m.state.paid).toEqual({ m_a: 300, m_b: 200 });
    expect(m.state.campaign_paid).toEqual({ m_a: 300, m_b: 100 });
  });

  it('settles picks and legacy markers: empty with no branched table (BRANCHES_OPEN false), pick 1 and a marker with one', () => {
    const raw = account({ balance: 0, grants: [earned('m_b', 500)], upgrades: { rifles: { armour: 3 } } });
    expect([run(raw).state.picks, run(raw).state.legacy]).toEqual([{}, {}]);
    const branched = { rifles: { armour: { tier: 3, price: 250 } } };
    const m = migrateCredits(raw, BOUNDS, PRICES, COUPONS, branched);
    expect([m.state.picks, m.state.legacy]).toEqual([{ rifles: { armour: 1 } }, { rifles: { armour: true } }]);
  });

  it('a missing or malformed account migrates to an empty row', () => {
    for (const raw of [null, undefined, 'x', 7]) {
      expect(run(raw).state).toEqual({ balance: 0, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, picks: {}, legacy: {} });
    }
  });

  it('the shipped price book charges what the unit JSON authors (mbt_lavi 720, inf_squad armour 115/175/250)', () => {
    const book = creditPricesOf();
    expect(book.unlocks.mbt_lavi).toBe(720);
    expect(book.tiers.inf_squad?.armour).toEqual([115, 175, 250]);
    expect(book.unlocks.inf_squad).toBeUndefined();
  });
});
