// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyAccount, type BrigadeAccount, type Coupon } from './brigade-account';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ServerCoinsError, ServerCreditsError } from './account/account-store';
import { creditTierBuy, creditUnitBuy, guestHandlers, guestReset, type GarageWrites, type GuestStore, type TierRead } from './garage-writes';
import { memoryLedgerStore, type MemoryLedgerStore } from './ledger-store';
import { emptyRoar } from './roar-wallet';
import type { GarageState } from './ui/brigade';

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

/** The store `stored(false)` gives, with one method replaced by a throw of `err` (a write that reached the wrong store). */
function misrouting<K extends 'writeAccount' | 'writeRoar' | 'resetAccount'>(key: K, err: () => Error): MemoryLedgerStore {
  const store = stored(false);
  return { ...store, [key]: (): never => { throw err(); } };
}

const MISROUTED: [string, () => Error][] = [
  ['ServerCreditsError', () => new ServerCreditsError('writeAccount')],
  ['ServerCoinsError', () => new ServerCoinsError('writeRoar')],
];

describe('a write that reached the wrong store is not a refusal: it goes red (GH-2566 item 1)', () => {
  for (const [name, err] of MISROUTED) {
    it(`a credit unit Buy rethrows ${name}, and logs nothing`, () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { w } = writes(misrouting('writeAccount', err));
      expect(() => creditUnitBuy(w, 'spg_long_range', 100)).toThrow(name === 'ServerCreditsError' ? ServerCreditsError : ServerCoinsError);
      expect(error).not.toHaveBeenCalled();
    });
    it(`a credit tier Buy rethrows ${name}`, () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { w } = writes(misrouting('writeAccount', err));
      expect(() => creditTierBuy(w, TIER, 'inf_squad', 'armour', 2, 300)).toThrow(err().constructor as typeof Error);
    });
    it(`the guest Reset rethrows ${name}, and sends no reset event`, () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const resets: BrigadeAccount[] = [];
      expect(() => guestReset(misrouting('resetAccount', err), () => 0, (a) => void resets.push(a))).toThrow(err().constructor as typeof Error);
      expect(resets).toEqual([]);
    });
  }
  it('precondition: a plain refusal still answers not landed (the rethrow is the two classes only)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { w } = writes(misrouting('writeAccount', () => new DOMException('full', 'QuotaExceededError')));
    expect(creditUnitBuy(w, 'spg_long_range', 100).landed).toBe(false);
  });
});

// A test-only code and its hash (oracles take literals; the shipped table is empty).
const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex');
const COUPONS: Coupon[] = [{ id: 'fx_garage', sha256: hashOf('Fixture-Garage'), credits: 200, coins: 300 }];
const UNIT_ASK = { kind: 'unit', unitId: 'spg_long_range' } as const;

/** A guest with 100,000 free coins and 1,000 credits, the claim marker seeded when `claiming`. */
function funded(claiming: boolean): MemoryLedgerStore {
  const store = stored(false);
  store.writeRoar({ ...emptyRoar(), coins: { free: 100000, paid: 0 } });
  if (claiming) store.map.set(CLAIMING, '1');
  return store;
}

/** `main.ts`'s guest handlers over `store()`, the screen's state the account and wallet as stored, and every reset event. */
function guest(store: () => GuestStore) {
  const resets: BrigadeAccount[] = [];
  const now = (): GarageState => {
    const s = store();
    return { credits: s.readAccount().balance, coins: s.readRoar().coins.free } as unknown as GarageState;
  };
  const h = guestHandlers(store, now, { coupons: COUPONS, hash: hashOf, clock: () => 7, wasReset: (a) => void resets.push(a) });
  return { h, resets };
}

describe("the guest's coin Buy, Reset and Redeem, as main.ts wires them (GH-2566 item 2, GH-2699 item 4)", () => {
  it('precondition: unrefused, the coin Buy spends coins and the Redeem lands both grants', () => {
    const store = funded(false);
    const { h } = guest(() => store);
    const bought = h.buy(UNIT_ASK) as unknown as { coins: number };
    expect(bought.coins).toBeLessThan(100000);
    expect(store.readRoar().entitlements.units).toHaveProperty('spg_long_range');
    const out = h.redeem('Fixture-Garage') as { state: { credits: number }; result: string };
    expect(out.result).toBe('ok');
    // The state answered is the one AFTER the redeem, never the one before it.
    expect(out.state.credits).toBe(1200);
  });

  it('refused (the claim marker), the coin Buy answers the state, logs once, and the wallet is byte-identical', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = funded(true);
    const wallet = store.raw(ROAR);
    const { h } = guest(() => store);
    let state: unknown;
    expect(() => (state = h.buy(UNIT_ASK))).not.toThrow();
    expect(state).toEqual({ credits: 1000, coins: 100000 });
    expect(store.raw(ROAR)).toBe(wallet);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('refused, the Reset and the Redeem answer too, and the Reset sends no event', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = funded(true);
    const { h, resets } = guest(() => store);
    expect(h.reset()).toEqual({ credits: 1000, coins: 100000 });
    expect(resets).toEqual([]);
    expect((h.redeem('Fixture-Garage') as { result: string }).result).toBe('failed');
  });

  it('the Reset and the Redeem read the store at each click too', () => {
    let current = funded(false);
    const { h, resets } = guest(() => current);
    const later = funded(false);
    current = later;
    expect((h.redeem('Fixture-Garage') as { result: string }).result).toBe('ok');
    expect(later.readAccount().balance).toBe(1200);
    const third = funded(false);
    current = third;
    h.reset();
    expect(third.raw(ACCOUNT)).toBeNull();
    expect(later.raw(ACCOUNT)).not.toBeNull();
    expect(resets).toHaveLength(1);
  });

  it('the store is read at each click, never kept from the mount', () => {
    let current = funded(false);
    const { h } = guest(() => current);
    const later = funded(false);
    later.writeRoar({ ...emptyRoar(), coins: { free: 50000, paid: 0 } });
    current = later;
    expect((h.buy(UNIT_ASK) as unknown as { coins: number }).coins).toBeLessThan(50000);
  });

  it("main.ts hands the guest handlers the store getter, so the mount never keeps a store (source pin)", () => {
    const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
    expect(main).toMatch(/guest: \(\) =>\s+guestHandlers\(\(\) => ledgerStore, now, \{/);
    expect(main).not.toMatch(/ledgerStore\.writeRoar\(/);
    // The reset event is the one a landed Reset sends (GH-2445), wired to the guest's `wasReset`.
    expect(main).toMatch(/guestHandlers\([^]*?wasReset: \(account\) => telemetry\(\)\.account\('reset', account\),[^]*?\}\)/);
  });

  for (const [name, err] of MISROUTED) {
    it(`the coin Buy rethrows ${name} from the wallet write, and logs nothing`, () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const store = { ...funded(false), writeRoar: (): never => { throw err(); } };
      const { h } = guest(() => store);
      expect(() => h.buy(UNIT_ASK)).toThrow(err().constructor as typeof Error);
      expect(error).not.toHaveBeenCalled();
    });
    it(`the Redeem rethrows ${name} from either write, after putting the account back`, () => {
      for (const key of ['writeAccount', 'writeRoar'] as const) {
        const real = funded(false);
        const account = real.readAccount();
        const store = { ...real, [key]: (): never => { throw err(); } };
        const { h } = guest(() => store);
        expect(() => h.redeem('Fixture-Garage')).toThrow(err().constructor as typeof Error);
        expect(real.readAccount()).toEqual(account);
      }
    });
  }
});
