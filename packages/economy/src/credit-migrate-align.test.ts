/**
 * GH-1680 C9, hole 3 in the migrate: where both the seeded account and the coin wallet hold a branched tier, the seeded pick
 * is the WALLET's branch (`alignPicks`, applied by `migrateCredits` when it is given the wallet). Oracles are literals over an
 * inline branched table (`rifles.armour` forks at tier 3), never the shipped one (empty while `BRANCHES_OPEN` was false, and the roster's own since GH-2682).
 */
import { describe, expect, it } from 'vitest';
import type { BranchedTable } from './branches';
import { alignPicks, migrateCredits, type CreditPriceBook } from './credit-migrate';
import type { RoarWallet } from './wallet';

const BRANCHED: BranchedTable = { rifles: { armour: { tier: 3, price: 250 } } };
const PRICES: CreditPriceBook = { unlocks: {}, tiers: { rifles: { armour: [100, 150, 250] } } };
type Ent = RoarWallet['entitlements'];
const ent = (e: Record<string, unknown> | undefined): Ent => ({ units: {}, upgrades: e === undefined ? {} : { rifles: { armour: e } } }) as unknown as Ent;
const up3 = { rifles: { armour: 3 } };

describe('alignPicks (GH-1680 C9)', () => {
  it('both hold the branched tier: the pick becomes the wallet branch, and the move is named', () => {
    expect(alignPicks(up3, { rifles: { armour: 1 } }, ent({ tier: 3, paidTiers: 0, branch: 2 }), BRANCHED)).toEqual({ picks: { rifles: { armour: 2 } }, aligned: ['rifles/armour'] });
  });

  it('already equal, the wallet below the tier, the wallet with no branch, or the account below the tier: nothing moves', () => {
    expect(alignPicks(up3, { rifles: { armour: 2 } }, ent({ tier: 3, paidTiers: 0, branch: 2 }), BRANCHED)).toEqual({ picks: { rifles: { armour: 2 } }, aligned: [] });
    expect(alignPicks(up3, { rifles: { armour: 1 } }, ent({ tier: 2, paidTiers: 0 }), BRANCHED)).toEqual({ picks: { rifles: { armour: 1 } }, aligned: [] });
    expect(alignPicks(up3, { rifles: { armour: 1 } }, ent({ tier: 3, paidTiers: 0 }), BRANCHED)).toEqual({ picks: { rifles: { armour: 1 } }, aligned: [] });
    expect(alignPicks({ rifles: { armour: 2 } }, {}, ent({ tier: 3, paidTiers: 0, branch: 2 }), BRANCHED)).toEqual({ picks: {}, aligned: [] });
  });

  it('does not mutate the picks it was given', () => {
    const picks = { rifles: { armour: 1 as const } };
    alignPicks(up3, picks, ent({ tier: 3, paidTiers: 0, branch: 2 }), BRANCHED);
    expect(picks).toEqual({ rifles: { armour: 1 } });
  });
});

describe('migrateCredits with the wallet (GH-1680 C9)', () => {
  const raw = { version: 3, balance: 0, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [], upgrades: up3, picks: { rifles: { armour: 1 } }, grants: [], coupons: [] };
  it('seeds the wallet branch over the device pick, keeps the marker the account settled, and records `aligned`', () => {
    const m = migrateCredits(raw, {}, PRICES, [], BRANCHED, { entitlements: ent({ tier: 3, paidTiers: 0, branch: 2 }) });
    expect(m.state.picks).toEqual({ rifles: { armour: 2 } });
    expect(m.state.legacy).toEqual({});
    expect(m.detail.aligned).toEqual(['rifles/armour']);
  });

  it('a pre-branching tier: pick 1 and its marker from the settle, then the wallet branch; the marker stays', () => {
    const m = migrateCredits({ ...raw, picks: {} }, {}, PRICES, [], BRANCHED, { entitlements: ent({ tier: 3, paidTiers: 0, branch: 2 }) });
    expect(m.state.picks).toEqual({ rifles: { armour: 2 } });
    expect(m.state.legacy).toEqual({ rifles: { armour: true } });
  });

  it('with no wallet, or an empty table (as with the switch closed), it is the C6 migrate: no `aligned`', () => {
    const none = migrateCredits(raw, {}, PRICES, [], BRANCHED);
    expect(none.state.picks).toEqual({ rifles: { armour: 1 } });
    expect(none.detail).not.toHaveProperty('aligned');
    const closed = migrateCredits(raw, {}, PRICES, [], {}, { entitlements: ent({ tier: 3, paidTiers: 0, branch: 2 }) });
    expect(closed.state.picks).toEqual({});
    expect(closed.detail).not.toHaveProperty('aligned');
  });
});
