// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyAccount, type BrigadeAccount } from './brigade-account';
import { creditTierBuy, creditUnitBuy, guestReset, type GarageWrites, type TierRead } from './garage-writes';
import { memoryLedgerStore, type MemoryLedgerStore } from './ledger-store';
import { emptyRoar } from './roar-wallet';

// Literal keys (oracles take literals): the claim marker and the brigade account.
const CLAIMING = 'lions.account.claiming';
const ACCOUNT = 'lions.brigade.account';
const ROAR = 'lions.roar';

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
  // The account has earned no tier; the single-player view owns tier 1 through coins. A credit run starts at the
  // first tier the ACCOUNT lacks and ends one past the view (`creditAsk`), so it buys tiers 1 and 2, for 100 + 200.
  owned: () => ({ inf_squad: { armour: 1 } }),
  // Built from the account it is handed, so the item pins that the label reads the account AS WRITTEN.
  label: (account) => `tier label at ${account.balance}`,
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
    expect(sent.map((s) => [s.item, s.price, s.account.balance])).toEqual([['tier label at 700', 300, 700]]);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('the guest Reset survives a refused storage write (GH-2445)', () => {
  /** The reset as `main.ts` hands it in: the screen's state, and every reset event sent. */
  function reset(store: MemoryLedgerStore): { out: () => { balance: number }; resets: BrigadeAccount[] } {
    const resets: BrigadeAccount[] = [];
    return { resets, out: () => guestReset(store, () => ({ balance: store.readAccount().balance }), (a) => void resets.push(a)) };
  }

  it('precondition: under the claim marker resetAccount throws, with and without a wallet stored', () => {
    expect(() => stored(true).resetAccount()).toThrow();
    const withWallet = stored(false);
    withWallet.writeRoar(emptyRoar());
    withWallet.map.set(CLAIMING, '1');
    expect(() => withWallet.resetAccount()).toThrow();
  });

  it('no wallet stored: the Reset returns the state, logs, sends no reset event, and leaves the account unchanged', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = stored(true);
    const before = store.raw(ACCOUNT);
    const { out, resets } = reset(store);
    let state: { balance: number } | undefined;
    expect(() => (state = out())).not.toThrow();
    expect(state).toEqual({ balance: 1000 });
    expect(store.raw(ACCOUNT)).toBe(before);
    expect(resets).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('a wallet stored: the same, and the wallet is unchanged too', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = stored(false);
    store.writeRoar(emptyRoar());
    store.map.set(CLAIMING, '1');
    const account = store.raw(ACCOUNT);
    const wallet = store.raw(ROAR);
    expect(wallet).not.toBeNull();
    const { out, resets } = reset(store);
    expect(() => out()).not.toThrow();
    expect(store.raw(ACCOUNT)).toBe(account);
    expect(store.raw(ROAR)).toBe(wallet);
    expect(resets).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('unrefused, the Reset clears the account and sends one reset event, as today', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = stored(false);
    const { out, resets } = reset(store);
    expect(out()).toEqual({ balance: 0 });
    expect(store.raw(ACCOUNT)).toBeNull();
    expect(resets.map((a) => a.balance)).toEqual([0]);
    expect(error).not.toHaveBeenCalled();
  });
});
