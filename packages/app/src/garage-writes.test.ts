// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyAccount, type BrigadeAccount } from './brigade-account';
import { creditTierBuy, creditUnitBuy, type GarageWrites, type TierRead } from './garage-writes';
import { memoryLedgerStore, type MemoryLedgerStore } from './ledger-store';

// Literal keys (oracles take literals): the claim marker and the brigade account.
const CLAIMING = 'lions.account.claiming';
const ACCOUNT = 'lions.brigade.account';

interface Sent {
  account: BrigadeAccount;
  item: string;
  price: number;
}

/** A guest store holding an account with 1,000 credits, the claim marker seeded when `claiming`. */
function stored(claiming: boolean): MemoryLedgerStore {
  const store = memoryLedgerStore();
  // A balance the grants log cannot explain reads back as 0 (`migrateAccount`), so the 1,000 is one coupon grant.
  store.writeAccount({ ...emptyAccount(), balance: 1000, earned_total: 0, grants: [{ source: 'granted', amount: 1000, couponId: 'fx', at: 1 }] });
  if (claiming) store.map.set(CLAIMING, '1');
  return store;
}

function writes(store: MemoryLedgerStore): { w: GarageWrites<{ balance: number; landed?: boolean }>; sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    w: {
      store,
      now: () => ({ balance: store.readAccount().balance }),
      purchased: (account, item, price) => void sent.push({ account, item, price }),
    },
  };
}

const TIER: TierRead = {
  prices: () => [100, 200, 300],
  // Tier 1 owned through coins, so the credit run is tiers 1 and 2 (`creditAsk`).
  owned: () => ({ inf_squad: { armour: 1 } }),
  label: () => 'tier label',
};

afterEach(() => vi.restoreAllMocks());

describe('a credit Buy whose account write is refused answers not landed (GH-2444)', () => {
  it('precondition: under the claim marker the guest store refuses the account write', () => {
    const store = stored(true);
    expect(() => store.writeAccount({ ...emptyAccount(), balance: 1 })).toThrow();
  });

  it('a unit Buy returns landed false, logs, sends no purchase, and leaves the stored account byte-identical', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = stored(true);
    const before = store.raw(ACCOUNT);
    const { w, sent } = writes(store);
    let out: { balance: number; landed?: boolean } | undefined;
    expect(() => (out = creditUnitBuy(w, 'inf_squad', 250))).not.toThrow();
    expect(out).toEqual({ balance: 1000, landed: false });
    expect(store.raw(ACCOUNT)).toBe(before);
    expect(sent).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('a tier Buy returns landed false, logs, sends no purchase, and leaves the stored account byte-identical', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = stored(true);
    const before = store.raw(ACCOUNT);
    const { w, sent } = writes(store);
    let out: { balance: number; landed?: boolean } | undefined;
    expect(() => (out = creditTierBuy(w, TIER, 'inf_squad', 'armour', 2, 300))).not.toThrow();
    expect(out).toEqual({ balance: 1000, landed: false });
    expect(store.raw(ACCOUNT)).toBe(before);
    expect(sent).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('unrefused, a unit Buy lands as today: the account written, one purchase sent, nothing logged', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = stored(false);
    const { w, sent } = writes(store);
    expect(creditUnitBuy(w, 'inf_squad', 250)).toEqual({ balance: 750, landed: true });
    expect(store.readAccount().balance).toBe(750);
    expect(store.readAccount().unlocks).toEqual(['inf_squad']);
    expect(sent.map((s) => [s.item, s.price, s.account.balance])).toEqual([['inf_squad', 250, 750]]);
    expect(error).not.toHaveBeenCalled();
  });

  it('unrefused, a tier Buy lands as today: the run paid, one purchase sent, nothing logged', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = stored(false);
    const { w, sent } = writes(store);
    // Tiers 1 and 2, 100 + 200.
    expect(creditTierBuy(w, TIER, 'inf_squad', 'armour', 2, 300)).toEqual({ balance: 700, landed: true });
    expect(store.readAccount().balance).toBe(700);
    expect(store.readAccount().upgrades).toEqual({ inf_squad: { armour: 2 } });
    expect(sent.map((s) => [s.item, s.price, s.account.balance])).toEqual([['tier label', 300, 700]]);
    expect(error).not.toHaveBeenCalled();
  });
});
