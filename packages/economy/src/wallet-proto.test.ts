// GH-2573 (follow-up to GH-2557): the wallet's views and migration never write onto Object.prototype or a built-in for
// a key naming an inherited member (`__proto__`, `constructor`, `toString`, ...), wherever it comes from: a stored row
// from before GH-2557 (entitlementsOf's `touch`), a claim's device wallet (migrateRoar), a hand-made picks map (the view
// merge, coinPicks), or a body's `paid` (migratePaid). Every probe is removed again after each test.
import { afterEach, describe, expect, it } from 'vitest';
import { migrateAccount } from './brigade';
import { coinPicks, emptyRoar, entitlementsOf, migrateRoar, migrateTestWallet, singlePlayerView, type RoarWallet } from './wallet';

const PROBE = 'rl_probe_wallet';
/** `touch` writes these two fields onto whatever it returns. */
const FIELDS = ['earned', 'coins'] as const;
const SHARED = [Object, Object.prototype, Object.prototype.toString] as const;

/** What the shared objects read for every probe and field: all must be undefined. */
function leaked(): unknown[] {
  return SHARED.flatMap((o) => [PROBE, ...FIELDS].map((k) => Reflect.get(o, k)));
}
const CLEAN = SHARED.flatMap(() => [undefined, undefined, undefined]);

afterEach(() => {
  for (const o of SHARED) for (const k of [PROBE, ...FIELDS]) Reflect.deleteProperty(o, k);
});

/** A wallet whose upgrade entitlements are exactly `upgrades` (a stored shape, built by hand). */
const walletWith = (upgrades: RoarWallet['entitlements']['upgrades']): RoarWallet => ({ ...emptyRoar(), entitlements: { units: {}, upgrades } });

describe('entitlementsOf: a stored row naming an inherited member (GH-2573)', () => {
  it('an upgrades unit or track named constructor or toString writes onto no built-in, and is left out', () => {
    // Own keys, as JSON.parse of a row stored before GH-2557 made them.
    const upgrades = JSON.parse(`{"constructor":{"${PROBE}":2},"toString":{"${PROBE}":4},"mbt_lavi":{"constructor":3,"armour":1}}`) as Record<string, Record<string, number>>;
    const roar = walletWith(JSON.parse(`{"constructor":{"${PROBE}":{"tier":1,"paidTiers":0}},"mbt_lavi":{"toString":{"tier":2,"paidTiers":0}}}`));
    const ent = entitlementsOf({ unlocks: [], upgrades }, roar);
    expect(leaked()).toEqual(CLEAN);
    expect(ent.upgrades).toEqual({ mbt_lavi: { armour: { earned: 1, coins: 0 } } });
  });

  it('an unlock or a coin unit named __proto__ or constructor is left out, and units keeps the plain prototype', () => {
    const roar: RoarWallet = { ...emptyRoar(), entitlements: { units: JSON.parse('{"__proto__":{"free":true},"constructor":{"free":true},"apc_eitan":{"free":true}}'), upgrades: {} } };
    const ent = entitlementsOf({ unlocks: ['__proto__', 'constructor', 'dozer_d9'], upgrades: {} }, roar);
    expect(Object.getPrototypeOf(ent.units)).toBe(Object.prototype);
    expect(ent.units).toEqual({ dozer_d9: { earned: true, coins: false }, apc_eitan: { earned: false, coins: true } });
  });

  it('a row without such a key reads exactly as today', () => {
    const roar = walletWith({ mbt_lavi: { armour: { tier: 2, paidTiers: 0 } }, apc_eitan: { gun: { tier: 1, paidTiers: 0 } } });
    expect(entitlementsOf({ unlocks: ['dozer_d9'], upgrades: { mbt_lavi: { armour: 1, gun: 2 } } }, roar)).toEqual({
      units: { dozer_d9: { earned: true, coins: false } },
      upgrades: { mbt_lavi: { armour: { earned: 1, coins: 2 }, gun: { earned: 2, coins: 0 } }, apc_eitan: { gun: { earned: 0, coins: 1 } } },
    });
  });
});

describe('coinPicks and the view merge (GH-2573)', () => {
  it('coinPicks: a unit named constructor writes onto no built-in', () => {
    const picks = coinPicks(walletWith(JSON.parse(`{"constructor":{"${PROBE}":{"tier":3,"paidTiers":0,"branch":1}},"mbt_lavi":{"toString":{"tier":3,"paidTiers":0,"branch":1},"armour":{"tier":3,"paidTiers":0,"branch":2}}}`)));
    expect(leaked()).toEqual(CLEAN);
    expect(picks).toEqual({ mbt_lavi: { armour: 2 } });
  });

  it('the view: earned picks naming constructor write onto no built-in, and an ordinary pick is kept', () => {
    const picks = JSON.parse(`{"constructor":{"${PROBE}":1},"mbt_lavi":{"toString":2,"armour":1}}`);
    const v = singlePlayerView({ unlocks: [], upgrades: {}, picks }, emptyRoar());
    expect(leaked()).toEqual(CLEAN);
    expect(v.ownedPicks).toEqual({ mbt_lavi: { armour: 1 } });
  });
});

describe('migrateRoar: a device wallet naming an inherited member (GH-2573)', () => {
  it('__proto__ and constructor keys are dropped and every map keeps the plain prototype', () => {
    const w = migrateRoar(
      JSON.parse(
        '{"entitlements":{"units":{"__proto__":{"free":true},"constructor":{"free":true}},' +
          '"upgrades":{"__proto__":{"armour":{"tier":2}},"mbt_lavi":{"__proto__":{"tier":2},"constructor":{"tier":1},"armour":{"tier":1}}}},' +
          '"earn":{"missions":{"__proto__":{"won":true},"toString":{"won":true},"a":{"won":true}}}}'
      )
    );
    for (const m of [w.entitlements.units, w.entitlements.upgrades, w.entitlements.upgrades.mbt_lavi, w.earn.missions]) {
      expect(Object.getPrototypeOf(m)).toBe(Object.prototype);
    }
    expect(w.entitlements.units).toEqual({});
    expect(w.entitlements.upgrades).toEqual({ mbt_lavi: { armour: { tier: 1, paidTiers: 0 } } });
    expect(Object.keys(w.earn.missions)).toEqual(['a']);
  });
});

describe('migrateTestWallet: an old test wallet naming an inherited member (GH-2573)', () => {
  it('__proto__ and constructor keys are dropped and every map keeps the plain prototype', () => {
    const w = migrateTestWallet(
      JSON.parse('{"entitlements":{"units":{"__proto__":{"coins":true},"constructor":{"coins":true}},"upgrades":{"__proto__":{"armour":{"coins":2}},"mbt_lavi":{"constructor":{"coins":1},"armour":{"coins":1}}}}}')
    );
    expect(Object.getPrototypeOf(w.entitlements.units)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(w.entitlements.upgrades)).toBe(Object.prototype);
    expect(w.entitlements.units).toEqual({});
    expect(w.entitlements.upgrades).toEqual({ mbt_lavi: { armour: { tier: 1, paidTiers: 0 } } });
  });
});

describe('migratePaid: a body naming an inherited member (GH-2573)', () => {
  it('paid and campaign_paid drop toString and valueOf, and keep the rest as today', () => {
    const a = migrateAccount(JSON.parse('{"paid":{"toString":5,"a":3},"campaign_paid":{"valueOf":1,"a":3}}'));
    expect(a.paid).toEqual({ a: 3 });
    expect(a.campaign_paid).toEqual({ a: 3 });
  });
});
