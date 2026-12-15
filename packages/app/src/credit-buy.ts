/**
 * The Garage's credit Buy, as the handler in `main.ts` runs it (store/garage WP5).
 * Pure: the caller hands in a FRESH read of the account and of the single-player view,
 * and writes the answer. Kept out of `main.ts` so the stale-ask refusal can be tested.
 */
import type { BranchPick } from '@lions/data';
import { creditRunBuy, shippedBranched, type BranchedTable, type RoarWallet } from '@lions/economy';
import type { BrigadeAccount } from './brigade-account';
export { buildCoinHalf } from '@lions/economy';

export interface CreditBuyRead {
  readonly account: BrigadeAccount;
  /** The single-player view, `max(earned, coins)` (what `accountView` returns). */
  readonly owned: Record<string, Record<string, number>>;
  /** GH-1384: the coin wallet, read with the account, so a run onto a branched tier refuses the
   *  branch the coins do not hold (`buyBranch`'s guard). */
  readonly roar: Pick<RoarWallet, 'entitlements'>;
}

export function buyTierWithCredits(
  read: CreditBuyRead,
  prices: readonly number[],
  unitId: string,
  track: string,
  to: number,
  price: number,
  /** GH-1384: the branch the Garage's fork chose, for a run onto a branched tier; ignored otherwise. */
  pick?: BranchPick,
  branched: BranchedTable = shippedBranched()
): { account: BrigadeAccount; ok: boolean; item: string } {
  // Recompute the ask from THIS read and refuse unless it is the one the button drew
  // (Review Focus 2): the draw may be stale (a coin Buy in another tab). Never trust
  // the button's price. `owned` is the single-player view, `earned` the account's own.
  // GH-1680 C4: the run itself is `creditRunBuy` (economy), the rule the Worker's `credits/spend` decides by; this
  // wrapper adds only the drawn price's check, which the server never takes.
  // R0.5: the item names the tier the run ends on; `price` is the run's total.
  // GH-1384: a run onto a branched tier buys the branch the fork chose, and with no pick it is
  // refused (`buyBranch` refuses a pick that is not 1 or 2); every other run is the plain tier run.
  const item = `${unitId}.${track}.${to}`;
  const out = creditRunBuy(read.account, read.roar, prices, unitId, track, to, read.owned[unitId]?.[track] ?? 0, pick, branched);
  if (out.ask === null || out.ask.price !== price) return { account: read.account, ok: false, item };
  return { account: out.account, ok: out.ok, item };
}
