/**
 * GH-1680 C4: the credit Buy's one decision (`creditRunBuy`, `decideCreditSpend`), shared by the Garage and the
 * Worker's `credits/spend`. Prices are literals: mbt_lavi `unlock.price` 720, inf_squad armour 115, 175, 250.
 */
import { describe, expect, it } from 'vitest';
import { creditRunBuy, decideCreditSpend } from './credit-spend';
import { emptyAccount, type BrigadeAccount } from './brigade';
import { emptyRoar, type RoarWallet } from './wallet';
import type { BranchedTable } from './branches';

const acct = (over: Partial<BrigadeAccount> = {}): BrigadeAccount => ({ ...emptyAccount(), ...over });
const roarWith = (upgrades: RoarWallet['entitlements']['upgrades'] = {}, units: RoarWallet['entitlements']['units'] = {}): RoarWallet => ({
  ...emptyRoar(),
  entitlements: { units, upgrades },
});

describe('creditRunBuy: a run onto a branched tier (hole 3 of GH-1680)', () => {
  // A fixture track whose branched tier (3) is not the last, so the coin wallet can hold it while a credit run still has
  // somewhere to go: the only shape in which the wallet's branch and the account's pick can be asked to disagree.
  const PRICES = [100, 200, 300, 400];
  const BRANCHED: BranchedTable = { fx_tank: { firepower: { tier: 3, price: 300 } } };
  const earned2 = acct({ balance: 10_000, upgrades: { fx_tank: { firepower: 2 } } });

  it('refuses the branch the coin wallet does not hold, and sells the one it does', () => {
    const roar = roarWith({ fx_tank: { firepower: { tier: 3, paidTiers: 0, branch: 2 } } });
    const other = creditRunBuy(earned2, roar, PRICES, 'fx_tank', 'firepower', 4, 3, 1, BRANCHED);
    expect(other.ok).toBe(false);
    expect(other.account).toBe(earned2);
    const same = creditRunBuy(earned2, roar, PRICES, 'fx_tank', 'firepower', 4, 3, 2, BRANCHED);
    expect(same.ok).toBe(true);
    expect(same.account.picks).toEqual({ fx_tank: { firepower: 2 } });
  });

  it('with the wallet below the branched tier, either branch sells; with no pick, none does', () => {
    const roar = roarWith({ fx_tank: { firepower: { tier: 2, paidTiers: 0 } } });
    for (const pick of [1, 2] as const) expect(creditRunBuy(earned2, roar, PRICES, 'fx_tank', 'firepower', 3, 2, pick, BRANCHED).ok).toBe(true);
    expect(creditRunBuy(earned2, roar, PRICES, 'fx_tank', 'firepower', 3, 2, undefined, BRANCHED).ok).toBe(false);
  });

  it('refuses a `to` that is not the run this read implies', () => {
    const roar = roarWith();
    expect(creditRunBuy(earned2, roar, PRICES, 'fx_tank', 'firepower', 4, 2, 1, BRANCHED)).toMatchObject({ ok: false, ask: null });
    expect(creditRunBuy(earned2, roar, PRICES, 'fx_tank', 'firepower', 2, 2, 1, BRANCHED)).toMatchObject({ ok: false, ask: null });
  });
});

describe('decideCreditSpend (GH-1680 C4)', () => {
  it('prices a unit from its JSON (720) and a tier run from the track (115, then 115 + 175 over a coin tier)', () => {
    const lavi = decideCreditSpend(acct({ balance: 1000 }), roarWith(), {}, { kind: 'unit', unitId: 'mbt_lavi' });
    expect(lavi).toMatchObject({ ok: true, price: 720, account: { balance: 280, unlocks: ['mbt_lavi'] } });
    const one = decideCreditSpend(acct({ balance: 1000 }), roarWith(), {}, { kind: 'tier', unitId: 'inf_squad', track: 'armour', to: 1 });
    expect(one).toMatchObject({ ok: true, price: 115, detail: { from: 1, to: 1, price: 115 } });
    const run = decideCreditSpend(acct({ balance: 1000 }), roarWith({ inf_squad: { armour: { tier: 1, paidTiers: 0 } } }), {}, { kind: 'tier', unitId: 'inf_squad', track: 'armour', to: 2 });
    expect(run).toMatchObject({ ok: true, price: 290, account: { balance: 710, upgrades: { inf_squad: { armour: 2 } } } });
  });

  it('short is `credits`; a locked unit\'s tier, an owned or starting unit, an unknown id is `closed`', () => {
    expect(decideCreditSpend(acct({ balance: 719 }), roarWith(), {}, { kind: 'unit', unitId: 'mbt_lavi' })).toEqual({ ok: false, reason: 'credits' });
    expect(decideCreditSpend(acct({ balance: 114 }), roarWith(), {}, { kind: 'tier', unitId: 'inf_squad', track: 'armour', to: 1 })).toEqual({ ok: false, reason: 'credits' });
    const closed = [
      decideCreditSpend(acct({ balance: 5000 }), roarWith(), {}, { kind: 'tier', unitId: 'mbt_lavi', track: 'armour', to: 1 }),
      decideCreditSpend(acct({ balance: 5000, unlocks: ['mbt_lavi'] }), roarWith(), {}, { kind: 'unit', unitId: 'mbt_lavi' }),
      decideCreditSpend(acct({ balance: 5000 }), roarWith({}, { mbt_lavi: { free: true } }), {}, { kind: 'unit', unitId: 'mbt_lavi' }),
      decideCreditSpend(acct({ balance: 5000 }), roarWith(), {}, { kind: 'unit', unitId: 'inf_squad' }),
      decideCreditSpend(acct({ balance: 5000 }), roarWith(), {}, { kind: 'unit', unitId: 'no_such_unit' }),
    ];
    for (const c of closed) expect(c).toEqual({ ok: false, reason: 'closed' });
  });

  // The C4 review: G1 (GH-1385) was enforced for coins but not credits. No shipped unit is off sale (stores-model.test.ts
  // pins that), so the catalogue is a fixture: one gate no play can open (Conduct above 100), and its reachable twin.
  it('an off-sale unit is `closed`, however rich the account; the same unit one Conduct point lower sells', () => {
    const ghost = (roeMin: number) => [{ id: 'ghost_unit', name: 'Ghost', unlock: { roeMin, price: 500 } }];
    const ask = { kind: 'unit', unitId: 'ghost_unit' } as const;
    expect(decideCreditSpend(acct({ balance: 9_999 }), roarWith(), {}, ask, undefined, ghost(101))).toEqual({ ok: false, reason: 'closed' });
    expect(decideCreditSpend(acct({ balance: 9_999 }), roarWith(), {}, ask, undefined, ghost(100))).toMatchObject({ ok: true, price: 500, account: { balance: 9_499, unlocks: ['ghost_unit'] } });
  });
});
