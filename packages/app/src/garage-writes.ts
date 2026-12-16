/**
 * The Garage's and the Stores' local writes to the brigade account (`lions.brigade.account`), as `main.ts`'s brigade
 * screen hands them to `creditControls` (a guest's two credit Buys, and a member's while the credits are local) and to
 * `serverControls` (a guest's Reset, GH-2445). Cut out of `main.ts` (as `coupon-redeem.ts` was) so a refused write can
 * be tested.
 *
 * A refused write (a full quota, or the claim marker `lions.account.claiming` under the guest store's
 * `refusingWhileClaiming`) buys nothing, as the coin Buy beside them and `coupon-redeem.ts` already answer (GH-2444):
 * logged, no purchase event, the account on disk unchanged, and `landed: false`. Unguarded, the throw skipped the
 * caller's answer, and the Buy the screen had already disabled stayed disabled with nothing said.
 */
import type { BranchPick } from '@lions/data';
import { buyUnlock, type BrigadeAccount } from './brigade-account';
import { buyTierWithCredits } from './credit-buy';
import type { LedgerStore } from './ledger-store';

export interface GarageWrites<S> {
  readonly store: Pick<LedgerStore, 'readAccount' | 'writeAccount' | 'readRoar'>;
  /** The screen's state as the store now stands. */
  now(): S;
  /** The purchase event (`telemetry().account('purchase', ...)`), sent only for a Buy that landed. */
  purchased(account: BrigadeAccount, item: string, price: number): void;
}

/** The account write, `false` when storage refused it: nothing was written. */
function wrote(store: GarageWrites<unknown>['store'], account: BrigadeAccount): boolean {
  try {
    store.writeAccount(account);
    return true;
  } catch (err) {
    console.error('the brigade account write was refused:', err);
    return false;
  }
}

/** A credit Buy of a unit. `landed` is THIS ask's own outcome (final review M1). */
export function creditUnitBuy<S extends { landed?: boolean }>(w: GarageWrites<S>, unitId: string, price: number): S {
  const { account, ok } = buyUnlock(w.store.readAccount(), unitId, price);
  // A refusal here is only reachable with a stale account (e.g. two tabs on the same origin both showing this row as
  // affordable) -- the control disabled itself against the balance THIS render read, so `!ok` means the account on
  // disk has since moved. Answering `now()` re-renders off the true, current state instead of leaving the row showing
  // a purchase that did not happen. `landed` is THIS ask's own outcome: the current state can own the tier a refused
  // ask asked for (another tab bought it), so the screen must not read it off the account.
  if (!ok || !wrote(w.store, account)) return { ...w.now(), landed: false };
  w.purchased(account, unitId, price);
  return { ...w.now(), landed: true };
}

/** What a tier Buy reads besides the account, FRESH at the click (Review Focus 2): the button's price is checked,
 *  never trusted. */
export interface TierRead {
  /** The track's tier prices, from the garage's view of the unit; `undefined` when the unit or track is not offered. */
  prices(): readonly number[] | undefined;
  /** The single-player view, `max(earned, coins)`. */
  owned(): Record<string, Record<string, number>>;
  /** The purchase event's item name (`tierLabel`), for the account as it was written. */
  label(account: BrigadeAccount): string;
}

/** A credit Buy of an upgrade run. */
export function creditTierBuy<S extends { landed?: boolean }>(
  w: GarageWrites<S>,
  read: TierRead,
  unitId: string,
  track: string,
  tier: number,
  price: number,
  pick?: BranchPick
): S {
  const prices = read.prices();
  if (prices === undefined) return { ...w.now(), landed: false };
  const { account, ok } = buyTierWithCredits(
    { account: w.store.readAccount(), owned: read.owned(), roar: w.store.readRoar() },
    prices,
    unitId,
    track,
    tier,
    price,
    pick
  );
  // Same reasoning as the unit Buy: the control disabled itself against a stale read, so answer with the true state
  // instead of returning silently.
  if (!ok || !wrote(w.store, account)) return { ...w.now(), landed: false };
  w.purchased(account, read.label(account), price);
  return { ...w.now(), landed: true };
}

/** A guest's Reset on the brigade screen: the account removed and the wallet's free half cleared (`resetAccount`), then
 *  the reset event (`telemetry().account('reset', ...)`), then the screen's state.
 *
 *  A refused reset (GH-2445) is logged, sends no reset event, and still answers `now()`: `resetAccount` has put the
 *  wallet back (both or neither), so the screen re-renders off the true state. Unguarded, the throw skipped the answer,
 *  and the Reset control the screen had already disabled (its Keep button hidden) stayed that way. */
export function guestReset<S>(store: Pick<LedgerStore, 'resetAccount'>, now: () => S, wasReset: (account: BrigadeAccount) => void): S {
  let account: BrigadeAccount;
  try {
    account = store.resetAccount();
  } catch (err) {
    console.error('the brigade account reset was refused:', err);
    return now();
  }
  wasReset(account);
  return now();
}
