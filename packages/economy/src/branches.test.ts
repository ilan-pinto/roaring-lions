// GH-2380: branches.ts on its own inline table. `shippedBranched()` was empty while BRANCHES_OPEN was false (it
// ships open since GH-2682, but the table changes with the roster), so a test on it would pin the roster, not these rules; this one names one unit with one branched track at tier 3. Every oracle is a
// literal object compared with toStrictEqual, so an extra key (an `undefined` one included) fails.
import { describe, expect, it } from 'vitest';
import { accountPick, migrateLegacy, migratePicks, settleAccountPicks, settleEntitlement, type BranchedTable } from './branches';

const TABLE: BranchedTable = { fx_tank: { firepower: { tier: 3, price: 900 } } };

describe('migratePicks', () => {
  it('keeps only 1 and 2, and drops a non-object track map', () => {
    const raw = {
      fx_tank: { firepower: 1, armour: 2, zero: 0, three: 3, half: 1.5, text: '1', none: null },
      as_text: 'firepower',
      as_array: [1, 2],
      as_null: null,
    };
    expect(migratePicks(raw)).toStrictEqual({ fx_tank: { firepower: 1, armour: 2 } });
  });
  it('is empty for a non-object value', () => {
    // The array holds a TRACK map, so only the non-object check can refuse it (as a unit map it would read as one).
    for (const raw of [null, undefined, 1, 'x', [{ firepower: 1 }]]) expect(migratePicks(raw)).toStrictEqual({});
  });
});

describe('migrateLegacy', () => {
  it('keeps only a literal true, and drops a non-object track map', () => {
    const raw = { fx_tank: { firepower: true, text: 'true', one: 1, no: false }, as_array: [true], as_null: null };
    expect(migrateLegacy(raw)).toStrictEqual({ fx_tank: { firepower: true } });
  });
  it('is empty for a non-object value', () => {
    for (const raw of [null, undefined, 1, 'x', [{ firepower: true }]]) expect(migrateLegacy(raw)).toStrictEqual({});
  });
});

describe('settleAccountPicks', () => {
  it('tier 3 with no pick gets pick 1 and a legacy marker', () => {
    expect(settleAccountPicks({ fx_tank: { firepower: 3 } }, {}, {}, TABLE)).toStrictEqual({
      picks: { fx_tank: { firepower: 1 } },
      legacy: { fx_tank: { firepower: true } },
    });
  });
  it('tier 3 with pick 2 keeps 2 and gains no marker', () => {
    expect(settleAccountPicks({ fx_tank: { firepower: 3 } }, { fx_tank: { firepower: 2 } }, {}, TABLE)).toStrictEqual({
      picks: { fx_tank: { firepower: 2 } },
      legacy: {},
    });
  });
  it('tier 3 with pick 1 keeps 1 and gains no marker', () => {
    expect(settleAccountPicks({ fx_tank: { firepower: 3 } }, { fx_tank: { firepower: 1 } }, {}, TABLE)).toStrictEqual({
      picks: { fx_tank: { firepower: 1 } },
      legacy: {},
    });
  });
  it('a tier above the branched one keeps its pick, as the branched tier does', () => {
    expect(settleAccountPicks({ fx_tank: { firepower: 4 } }, { fx_tank: { firepower: 2 } }, {}, TABLE)).toStrictEqual({
      picks: { fx_tank: { firepower: 2 } },
      legacy: {},
    });
  });
  it('a unit with no upgrades entry holds nothing', () => {
    expect(settleAccountPicks({}, {}, {}, TABLE)).toStrictEqual({ picks: {}, legacy: {} });
  });
  it('tier 3 with pick 2 keeps a marker it already had', () => {
    expect(settleAccountPicks({ fx_tank: { firepower: 3 } }, { fx_tank: { firepower: 2 } }, { fx_tank: { firepower: true } }, TABLE)).toStrictEqual({
      picks: { fx_tank: { firepower: 2 } },
      legacy: { fx_tank: { firepower: true } },
    });
  });
  it('tier 2 holds neither a pick nor a marker, whatever the store said', () => {
    expect(settleAccountPicks({ fx_tank: { firepower: 2 } }, { fx_tank: { firepower: 2 } }, { fx_tank: { firepower: true } }, TABLE)).toStrictEqual({
      picks: {},
      legacy: {},
    });
  });
  it('drops a pick and a marker on a track or unit the table does not name', () => {
    const upgrades = { fx_tank: { firepower: 3, armour: 3 }, other_unit: { firepower: 3 } };
    const picks = { fx_tank: { firepower: 2, armour: 1 }, other_unit: { firepower: 2 } } as const;
    const legacy = { fx_tank: { armour: true }, other_unit: { firepower: true } } as const;
    expect(settleAccountPicks(upgrades, picks, legacy, TABLE)).toStrictEqual({
      picks: { fx_tank: { firepower: 2 } },
      legacy: {},
    });
  });
});

describe('settleEntitlement', () => {
  it('below the branched tier, branch and legacy are removed', () => {
    expect(settleEntitlement({ tier: 2, paidTiers: 1, branch: 2, legacy: true }, 3)).toStrictEqual({ tier: 2, paidTiers: 1 });
  });
  it('on a track with no branched tier, branch and legacy are removed', () => {
    expect(settleEntitlement({ tier: 3, paidTiers: 3, branch: 2, legacy: true }, undefined)).toStrictEqual({ tier: 3, paidTiers: 3 });
  });
  it('at the branched tier with no branch, it gets branch 1 and legacy true', () => {
    expect(settleEntitlement({ tier: 3, paidTiers: 0 }, 3)).toStrictEqual({ tier: 3, paidTiers: 0, branch: 1, legacy: true });
  });
  it('with branch 2 and no legacy, it keeps 2 and gains no legacy key at all', () => {
    const e = settleEntitlement({ tier: 3, paidTiers: 3, branch: 2 }, 3);
    expect(Object.hasOwn(e, 'legacy')).toBe(false);
    expect(e).toStrictEqual({ tier: 3, paidTiers: 3, branch: 2 });
  });
  it('with branch 1 and no legacy, it keeps 1 and gains no legacy key', () => {
    const e = settleEntitlement({ tier: 3, paidTiers: 3, branch: 1 }, 3);
    expect(Object.hasOwn(e, 'legacy')).toBe(false);
    expect(e).toStrictEqual({ tier: 3, paidTiers: 3, branch: 1 });
  });
  it('above the branched tier, branch 2 is kept', () => {
    expect(settleEntitlement({ tier: 4, paidTiers: 4, branch: 2 }, 3)).toStrictEqual({ tier: 4, paidTiers: 4, branch: 2 });
  });
  it('a branch that is not 1 or 2 is replaced by branch 1 and the marker', () => {
    // A stored 3 is what a hand-edited or newer wallet could hold; the type cannot say it, so the cast is the point.
    const stored = { tier: 3, paidTiers: 0, branch: 3 } as unknown as { tier: number; paidTiers: number; branch?: 1 | 2 };
    expect(settleEntitlement(stored, 3)).toStrictEqual({ tier: 3, paidTiers: 0, branch: 1, legacy: true });
  });
  it('with branch 2 and legacy true, it keeps both', () => {
    expect(settleEntitlement({ tier: 3, paidTiers: 0, branch: 2, legacy: true }, 3)).toStrictEqual({ tier: 3, paidTiers: 0, branch: 2, legacy: true });
  });
});

describe('accountPick', () => {
  it('is undefined below the tier, even with a pick stored', () => {
    expect(accountPick({ upgrades: { fx_tank: { firepower: 2 } }, picks: { fx_tank: { firepower: 2 } } }, 'fx_tank', 'firepower', 3)).toBeUndefined();
  });
  it('is the stored pick at the tier, 1 or 2', () => {
    expect(accountPick({ upgrades: { fx_tank: { firepower: 3 } }, picks: { fx_tank: { firepower: 2 } } }, 'fx_tank', 'firepower', 3)).toBe(2);
    expect(accountPick({ upgrades: { fx_tank: { firepower: 3 } }, picks: { fx_tank: { firepower: 1 } } }, 'fx_tank', 'firepower', 3)).toBe(1);
  });
  it('is the stored pick above the tier too', () => {
    expect(accountPick({ upgrades: { fx_tank: { firepower: 4 } }, picks: { fx_tank: { firepower: 2 } } }, 'fx_tank', 'firepower', 3)).toBe(2);
  });
  it('is undefined for a unit with no upgrades', () => {
    expect(accountPick({ upgrades: {}, picks: { fx_tank: { firepower: 2 } } }, 'fx_tank', 'firepower', 3)).toBeUndefined();
  });
});
