/**
 * A credit Buy, decided in one place (GH-1680 C4, the approved design §3). The app's Garage and Stores and the Worker's
 * `credits/spend` route price and decide a credit purchase through the functions here, so a credit ask the screen allows
 * is one the server allows, and the server never takes a price from the request.
 *
 * `creditAsk` moved here from the app's `upgrade-pay.ts` unchanged (the app re-exports it). Its doc, as it stood:
 *
 * The credit price of an upgrade tier (store/garage spec 2026-11-07 §2.3, R3, with
 * the lead's R0.1 ruling of 7 Nov). Pure, and credits only: it never reads the wallet.
 *
 * Two records exist per track. `earned` is the brigade account's `upgrades` (paid in
 * credits); `owned` is the single-player tier, `max(earned, coins)`. A credit Buy
 * targets the next single-player tier, `owned + 1`, and fills the EARNED path below
 * it, so it pays for tiers `earned + 1 ... owned + 1`. When coins have not run ahead
 * (`owned === earned`) that is exactly the one-tier Buy.
 *
 * R0.1: when `owned` is at the top of the track there is no ask. The retired "Count
 * online" run would have sold only a catch-up whose sole effect was network play, and
 * nothing on a room path reads it, so the ask is `null`.
 *
 * `owned` rather than the coin tier is the argument (R0.2): when `owned > earned` the
 * coin tier IS `owned`, and otherwise the coin tier cannot change the ask. So no
 * caller reads the wallet to price a credit Buy.
 */
import { applyUpgrades, units, type BranchPick, type UpgradableUnit } from '@lions/data';
import { shippedBranched, type BranchedTable } from './branches';
import { buyBranch, buyUnlock, buyUpgradeRun, type BrigadeAccount } from './brigade';
import type { LedgerData } from '@lions/sim';
import { storeInputFor } from './store-input';
import { unitItem, type StoreUnit } from './stores';
import type { RoarWallet } from './wallet';

export interface CreditAsk {
  /** The first earned tier the run buys: `earned + 1`. */
  readonly from: number;
  /** The last tier the run buys: `owned + 1`. */
  readonly to: number;
  /** The run's total in credits. */
  readonly price: number;
  /** How many tiers of the run the coin path already holds (`owned - earned`). */
  readonly again: number;
}

export function creditAsk(prices: readonly number[], earned: number, owned: number): CreditAsk | null {
  const have = owned > earned ? owned : earned;
  if (have >= prices.length) return null;
  const from = earned + 1;
  const to = have + 1;
  let price = 0;
  for (let t = from; t <= to; t++) price += prices[t - 1];
  return { from, to, price, again: have - earned };
}

/**
 * The run a credit Buy ending on tier `to` makes, re-derived from THIS read: the ask is recomputed from `earned` (the
 * account's own tier) and `owned` (the single-player tier) and refused unless it ends on `to`. A run onto a BRANCHED
 * tier buys the branch `pick` names through `buyBranch`, which refuses a branch other than the one the coin wallet holds
 * there (hole 3 of GH-1680), and with no pick it is refused; every other run is `buyUpgradeRun`. `ask` is null when
 * there is no run (the track is at its top) or it does not end on `to`. Moved here from the app's `credit-buy.ts`
 * (GH-1680 C4) so the Worker decides with the same rule; the app keeps its check of the drawn price around it.
 */
export function creditRunBuy(
  account: BrigadeAccount,
  roar: Pick<RoarWallet, 'entitlements'>,
  prices: readonly number[],
  unitId: string,
  track: string,
  to: number,
  owned: number,
  pick?: BranchPick,
  branched: BranchedTable = shippedBranched()
): { account: BrigadeAccount; ok: boolean; ask: CreditAsk | null } {
  const earned = account.upgrades[unitId]?.[track] ?? 0;
  const ask = creditAsk(prices, earned, Math.max(earned, owned));
  if (ask === null || ask.to !== to) return { account, ok: false, ask: null };
  const fork = branched[unitId]?.[track];
  const out =
    fork !== undefined && ask.to >= fork.tier
      ? pick === undefined
        ? { account, ok: false }
        : buyBranch(account, roar, unitId, track, ask.from, pick, prices, branched)
      : buyUpgradeRun(account, unitId, track, ask.from, ask.to, prices, branched);
  return { ...out, ask };
}

/** A credit Buy as the server takes it: WHICH item, never a price (`credits/spend`'s body, as economy names it). */
export type CreditSpendAsk =
  | { kind: 'unit'; unitId: string }
  | { kind: 'tier'; unitId: string; track: string; to: number; pick?: BranchPick };

export type CreditSpendDecision =
  | { ok: true; account: BrigadeAccount; price: number; detail: Record<string, unknown> }
  /** `credits`: the item is on sale and the balance is short. `closed`: anything else (unknown, owned, stale, unpriced). */
  | { ok: false; reason: 'credits' | 'closed' };

/**
 * Decides a credit Buy over one read of the account, the coin wallet and the campaign ledger (the Worker's
 * `credits/spend`). Prices come from the unit JSON (`storeUnits`, the Stores' own catalogue): a unit's `unlock.price`, a
 * track's tier prices. What the Garage offers is what is sold: a unit Buy only for a unit that is not yet open (by play,
 * credits or coins: the Stores' `unitItem`), through `buyUnlock`; a tier Buy only on an open unit, through
 * `creditRunBuy`, whose `to` must be the run this read implies. An `offSale` unit (G1: play cannot reach it) is refused
 * whatever the ask. The result must be one `@lions/data`'s `applyUpgrades` accepts for the unit, or the Buy is refused. Pure.
 */
export function decideCreditSpend(
  account: BrigadeAccount,
  roar: RoarWallet,
  ledger: LedgerData,
  ask: CreditSpendAsk,
  branched: BranchedTable = shippedBranched(),
  /** The Stores' catalogue (default: the shipped units). A test passes a fixture, as no shipped unit is off sale. */
  catalog?: readonly StoreUnit[]
): CreditSpendDecision {
  const shipped = storeInputFor({ ledger, brigade: account, roar });
  const input = catalog === undefined ? shipped : { ...shipped, units: catalog };
  const unit = input.units.find((u) => u.id === ask.unitId);
  if (unit === undefined) return { ok: false, reason: 'closed' };
  const state = unitItem(unit, input).state;
  // G1 (GH-1385, the C4 review): what play cannot reach is not for sale, for credits as for coins. The Garage draws no
  // Buy for it; the server refuses one sent anyway.
  if (state === 'offSale') return { ok: false, reason: 'closed' };
  const open = state === 'earned' || state === 'coins';
  if (ask.kind === 'unit') {
    const price = unit.unlock?.price;
    if (price === undefined || open) return { ok: false, reason: 'closed' };
    const out = buyUnlock(account, ask.unitId, price);
    if (!out.ok) return { ok: false, reason: !account.unlocks.includes(ask.unitId) && account.balance < price ? 'credits' : 'closed' };
    return { ok: true, account: out.account, price, detail: { item: 'unit', unitId: ask.unitId, price } };
  }
  const tiers = unit.upgrades?.[ask.track]?.tiers;
  if (tiers === undefined || !open) return { ok: false, reason: 'closed' };
  const prices = tiers.map((x) => x.price);
  const owned = input.owned?.[ask.unitId]?.[ask.track] ?? 0;
  const out = creditRunBuy(account, roar, prices, ask.unitId, ask.track, ask.to, owned, ask.pick, branched);
  if (!out.ok || out.ask === null) return { ok: false, reason: out.ask !== null && account.balance < out.ask.price ? 'credits' : 'closed' };
  const base = (units as Record<string, unknown>)[ask.unitId] as UpgradableUnit | undefined;
  if (base === undefined) return { ok: false, reason: 'closed' };
  try {
    applyUpgrades(base, out.account.upgrades[ask.unitId] ?? {}, out.account.picks?.[ask.unitId] ?? {});
  } catch {
    return { ok: false, reason: 'closed' };
  }
  const pick = out.account.picks?.[ask.unitId]?.[ask.track];
  return {
    ok: true,
    account: out.account,
    price: out.ask.price,
    detail: { item: 'tier', unitId: ask.unitId, track: ask.track, from: out.ask.from, to: out.ask.to, price: out.ask.price, ...(pick !== undefined && ask.pick !== undefined ? { pick } : {}) },
  };
}
