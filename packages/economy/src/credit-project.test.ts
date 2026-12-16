/**
 * GH-2331: `projectCredits`, the one projection of a `brigade_state` row onto a brigade account (GH-1680 C5). The app's
 * `readAccount`, the Worker's answers and its rollback mirror all go through it, so its rules are pinned here on their own:
 *   - the eight credit fields are the row's;
 *   - the version, `grants` and `coupons` stay the account's, and nothing else of the row's (its `revision`) is laid on;
 *   - `picks` and `legacy` each appear only where the account already carries the key or the row's map is non-empty, so a
 *     build with branching closed keeps dev's shape: no `picks` or `legacy` key at all.
 * Every account, row and expected value is a literal: nothing is built with `emptyAccount` (whose shape follows
 * `BRANCHES_OPEN`) or computed by the code under test. `toStrictEqual` is used throughout because `toEqual` would let an
 * own key holding `undefined` pass for an absent key, which is exactly the shape rule.
 */
import { describe, expect, it } from 'vitest';
import { projectCredits, type CreditFields } from './credit-project';
import type { BrigadeAccount } from './brigade';
import type { CreditsView } from './account-wire';

/** An account with every field set, and every credit field unlike the row's below. No `picks` or `legacy` key. */
const ACCOUNT: BrigadeAccount = {
  version: 2,
  balance: 11,
  earned_total: 22,
  paid: { m_a: 33 },
  campaign_paid: { m_a: 44 },
  unlocks: ['jeep_shoded'],
  upgrades: { inf_squad: { armour: 1 } },
  grants: [{ source: 'granted', amount: 5, couponId: 'c_one', at: 1000 }],
  coupons: ['c_one'],
};

/** A row whose every credit field differs from the account's, with empty branch maps. */
const ROW: CreditFields = {
  balance: 900,
  earned_total: 1200,
  paid: { m_b: 300 },
  campaign_paid: { m_b: 250 },
  unlocks: ['mbt_lavi'],
  upgrades: { mbt_lavi: { firepower: 2 } },
  picks: {},
  legacy: {},
};

describe('projectCredits (GH-2331)', () => {
  it('takes the eight credit fields from the row and keeps the version, grants and coupons of the account', () => {
    const r = projectCredits(ACCOUNT, ROW);
    expect(r).toStrictEqual({
      version: 2,
      balance: 900,
      earned_total: 1200,
      paid: { m_b: 300 },
      campaign_paid: { m_b: 250 },
      unlocks: ['mbt_lavi'],
      upgrades: { mbt_lavi: { firepower: 2 } },
      grants: [{ source: 'granted', amount: 5, couponId: 'c_one', at: 1000 }],
      coupons: ['c_one'],
    });
  });

  it('with branching closed (no key on the account, both maps empty in the row) has no picks or legacy key at all', () => {
    const r = projectCredits(ACCOUNT, ROW);
    expect(Object.keys(r).sort()).toStrictEqual([
      'balance',
      'campaign_paid',
      'coupons',
      'earned_total',
      'grants',
      'paid',
      'unlocks',
      'upgrades',
      'version',
    ]);
    expect('picks' in r).toBe(false);
    expect('legacy' in r).toBe(false);
  });

  it("lays the row's maps on where the account carries the keys, even empty, over the account's own", () => {
    const a: BrigadeAccount = { ...ACCOUNT, picks: { mbt_lavi: { firepower: 1 } }, legacy: { mbt_lavi: { firepower: true } } };
    const r = projectCredits(a, ROW);
    expect(r.picks).toStrictEqual({});
    expect(r.legacy).toStrictEqual({});
    expect('picks' in r && 'legacy' in r).toBe(true);
  });

  it('lays the row\'s maps on where the row holds one, though the account has no key', () => {
    const c: CreditFields = { ...ROW, picks: { mbt_lavi: { firepower: 2 } }, legacy: { inf_squad: { armour: true } } };
    const r = projectCredits(ACCOUNT, c);
    expect(r.picks).toStrictEqual({ mbt_lavi: { firepower: 2 } });
    expect(r.legacy).toStrictEqual({ inf_squad: { armour: true } });
  });

  it('decides picks and legacy apart: one present, the other absent', () => {
    const withPicksKey = projectCredits({ ...ACCOUNT, picks: {} }, ROW);
    expect('picks' in withPicksKey).toBe(true);
    expect('legacy' in withPicksKey).toBe(false);
    const withLegacyRow = projectCredits(ACCOUNT, { ...ROW, legacy: { inf_squad: { armour: true } } });
    expect('picks' in withLegacyRow).toBe(false);
    expect(withLegacyRow.legacy).toStrictEqual({ inf_squad: { armour: true } });
  });

  it("does not carry the row's revision (the app passes a whole CreditsView) and leaves both inputs as they were", () => {
    const view: CreditsView = { ...ROW, revision: 7 };
    const a: BrigadeAccount = { ...ACCOUNT, picks: { mbt_lavi: { firepower: 1 } } };
    const r = projectCredits(a, view);
    expect('revision' in r).toBe(false);
    expect(a.picks).toStrictEqual({ mbt_lavi: { firepower: 1 } });
    expect(a.balance).toBe(11);
    expect(view.balance).toBe(900);
    expect(view.revision).toBe(7);
  });
});
