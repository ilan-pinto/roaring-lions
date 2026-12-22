/**
 * Redeeming a coupon against the stores that hold its two grants: credits go to the
 * brigade account (`lions.brigade.account`), Roar coins to the free wallet
 * (`lions.roar`, `roar-wallet.ts`). The two keys are separate on purpose (spec guard G3: coins never
 * become credits), so this is the one place that writes both, and it undoes the account
 * write when the wallet write fails, so a code is never spent for nothing.
 * Client-side and trust-based until the server ledger (GH-205).
 */
import { rethrowMisrouted } from './account/account-store';
import { redeemCoupon, type Coupon } from './brigade-account';
import type { LedgerStore } from './ledger-store';
import { grantCouponCoins } from './roar-wallet';

export type RedeemOutcome =
  | { result: 'ok'; credits: number; coins: number }
  | { result: 'unknown' | 'used' | 'failed' };

type RedeemStore = Pick<LedgerStore, 'readAccount' | 'writeAccount' | 'readRoar' | 'writeRoar'>;

export function redeemOnStore(
  store: RedeemStore,
  code: string,
  table: readonly Coupon[],
  hash: (text: string) => string,
  at: number
): RedeemOutcome {
  const before = store.readAccount();
  const r = redeemCoupon(before, code, table, hash, at);
  if (!r.ok) return { result: r.reason };
  try {
    store.writeAccount(r.account);
    if (r.coins > 0) store.writeRoar(grantCouponCoins(store.readRoar(), r.coins, r.ids, at));
  } catch (err) {
    try {
      store.writeAccount(before);
    } catch {
      /* storage is refusing writes; nothing more can be undone */
    }
    // GH-2566: a write that reached the wrong store goes red (after the undo), never answered as a refusal.
    rethrowMisrouted(err);
    return { result: 'failed' };
  }
  return { result: 'ok', credits: r.credits, coins: r.coins };
}
