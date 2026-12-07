/**
 * The one-time credits migrate (GH-1680 C6, the approved design §4; the lead's rulings Q3, Q4 and Q5).
 *
 * A member's credits were client-trusted until the server held them: `campaign_state.brigade` (the lazy seed) or a claim's
 * `campaign.brigade` (the claim seed) is whatever a device wrote. `migrateCredits` turns that raw account into the first
 * `brigade_state` row, trusting only what the data can explain:
 *   - an EARNED grant, only at or under its mission's ceiling (`credit_bounds.json`); a grant above it, or for a mission
 *     with no bound (the tutorial pays 0, an unknown id), is dropped;
 *   - a GRANTED grant, only with a `couponId` the coupon table knows, once per id, and never above that coupon's own
 *     credits (its ceiling, as a mission's is the earned grant's);
 *   - an unlock, only of a unit with a credit price; a tier, only on a track the data has, cut to the track's length.
 * Then (hole 2 of GH-1680):
 *   balance      = min(raw balance, Σ trusted grants − Σ price of the owned unlocks and tiers), floored at 0 and capped at
 *                  `MIGRATE_MAX` (Q3: twice `CAMPAIGN_CREDITS`, 22,256);
 *   earned_total ≤ Σ trusted EARNED grants.
 * Q4: when the owned unlocks and tiers cost more than the trusted grants explain, they are KEPT, the balance is 0, and
 * `detail.cut` records by how much they overran.
 * Legacy markers: `settleAccountPicks` runs here (and in the branch-open settle of C9, nowhere else). While the branch switch
 * (`@lions/data/branches-open`) is closed the shipped branched table is empty, so `picks` and `legacy` come out empty.
 * Hole 3 (GH-1680 C9): the raw account's picks are client-trusted, the coin wallet's branches are the server's. Where BOTH
 * hold a branched tier the seeded pick is the WALLET's branch (`alignPicks`), never the device's, so the account's pick
 * equals the wallet's branch from the first row on; `detail.aligned` names each (unit, track) it moved. The marker stays the
 * account's own (it says the account's tier predates branching, which the wallet does not decide).
 *
 * Pure. Its own subpath (`@lions/economy/credit-migrate`), off the package index: only the Worker reads it.
 */
import type { CreditBound } from '@lions/data';
import { migrateAccount, type BrigadeAccount, type Coupon, type Grant } from './brigade';
import { isPick, settleAccountPicks, shippedBranched, type BranchedTable, type PicksMap } from './branches';
import type { CreditFields } from './credit-project';
import { CAMPAIGN_CREDITS, type StoreUnit } from './stores';
import { storeUnits } from './store-input';
import type { RoarWallet } from './wallet';

/** Q3 (the lead, 22 Nov): the most credits a migrate seeds, twice one campaign's optimal pay. */
export const MIGRATE_MAX = 2 * CAMPAIGN_CREDITS;

/** The credit prices the migrate charges an owned unlock or tier: what the Garage and `credits/spend` charge. */
export interface CreditPriceBook {
  /** Unit id -> its credit `unlock.price` (only units that have one). */
  readonly unlocks: Readonly<Record<string, number>>;
  /** Unit id -> track -> tier prices (tier `t` costs `[t - 1]`). */
  readonly tiers: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>>;
}

/** The price book of a Stores catalogue (default: the shipped KDF units, `storeUnits`, the one catalogue). */
export function creditPricesOf(catalog: readonly StoreUnit[] = storeUnits(new Set())): CreditPriceBook {
  const unlocks: Record<string, number> = {};
  const tiers: Record<string, Record<string, number[]>> = {};
  for (const u of catalog) {
    const price = u.unlock?.price;
    if (typeof price === 'number' && Number.isInteger(price) && price >= 1) unlocks[u.id] = price;
    for (const [track, t] of Object.entries(u.upgrades ?? {})) (tiers[u.id] ??= {})[track] = t.tiers.map((x) => x.price);
  }
  return { unlocks, tiers };
}

/** What the `migrate` journal row records. `cut` only when Q4 applied. */
export interface MigrateDetail {
  /** The raw account's balance, as `migrateAccount` reads it. */
  from: number;
  /** Σ trusted grants. */
  trusted: number;
  /** Σ price of the owned unlocks and tiers kept. */
  spent: number;
  /** How many grants were dropped as untrusted. */
  dropped: number;
  /** Q4: how far the owned items' price overran the trusted grants (the balance is then 0). */
  cut?: number;
  /** How much `MIGRATE_MAX` held back. */
  capped?: number;
  /** GH-1680 C9, hole 3: the `unit/track` pairs whose pick was set to the coin wallet's branch. */
  aligned?: string[];
}

/**
 * GH-1680 C9, hole 3: the account's picks, with the coin wallet's branch wherever both stores hold the branched tier. A
 * wallet entitlement below the tier, or with no branch, decides nothing. Pure; `aligned` lists what moved (`unit/track`).
 */
export function alignPicks(
  upgrades: Readonly<Record<string, Readonly<Record<string, number>>>>,
  picks: PicksMap,
  entitlements: RoarWallet['entitlements'],
  branched: BranchedTable,
): { picks: PicksMap; aligned: string[] } {
  const out: PicksMap = {};
  for (const [unit, tracks] of Object.entries(picks)) out[unit] = { ...tracks };
  const aligned: string[] = [];
  for (const [unit, tracks] of Object.entries(branched)) {
    for (const [track, { tier }] of Object.entries(tracks)) {
      if ((upgrades[unit]?.[track] ?? 0) < tier) continue;
      const e = entitlements.upgrades[unit]?.[track];
      if (e === undefined || e.tier < tier || !isPick(e.branch)) continue;
      if (out[unit]?.[track] === e.branch) continue;
      (out[unit] ??= {})[track] = e.branch;
      aligned.push(`${unit}/${track}`);
    }
  }
  return { picks: out, aligned };
}

export interface CreditMigration {
  /** The first `brigade_state` row's state. */
  state: CreditFields;
  /** The trusted grants, in their order: what the rollback mirror's `grants` becomes, so it explains the row. */
  grants: Grant[];
  /** The coupon ids whose credits the trusted grants carry: no later redemption pays them again. */
  couponIds: string[];
  detail: MigrateDetail;
}

const isPrice = (p: unknown): p is number => typeof p === 'number' && Number.isInteger(p) && p >= 1;

export function migrateCredits(
  raw: unknown,
  bounds: Readonly<Record<string, CreditBound>>,
  prices: CreditPriceBook,
  coupons: readonly Coupon[],
  branched: BranchedTable = shippedBranched(),
  /** GH-1680 C9: the member's coin wallet, settled (`migrateRoar`), when the seed must agree with it (hole 3). */
  wallet?: Pick<RoarWallet, 'entitlements'>,
): CreditMigration {
  const a: BrigadeAccount = migrateAccount(raw, undefined, branched);

  // Grants: earned at or under the ceiling; granted only from a known coupon, once, at or under its credits.
  const grants: Grant[] = [];
  const couponIds: string[] = [];
  let earned = 0;
  let granted = 0;
  for (const g of a.grants) {
    if (g.source === 'earned') {
      const bound = Object.hasOwn(bounds, g.missionId) ? bounds[g.missionId] : undefined;
      if (bound === undefined || g.amount > bound.ceiling) continue;
      grants.push(g);
      earned += g.amount;
    } else {
      const id = g.couponId;
      const coupon = id === undefined ? undefined : coupons.find((c) => c.id === id);
      if (id === undefined || coupon === undefined || couponIds.includes(id) || g.amount > (coupon.credits ?? 0)) continue;
      grants.push(g);
      couponIds.push(id);
      granted += g.amount;
    }
  }
  const trusted = earned + granted;

  // Owned items that exist in the data, and what they cost.
  let spent = 0;
  const unlocks: string[] = [];
  for (const id of a.unlocks) {
    const p = Object.hasOwn(prices.unlocks, id) ? prices.unlocks[id] : undefined;
    if (!isPrice(p) || unlocks.includes(id)) continue;
    unlocks.push(id);
    spent += p;
  }
  const upgrades: Record<string, Record<string, number>> = {};
  for (const [unit, tracks] of Object.entries(a.upgrades)) {
    const known = Object.hasOwn(prices.tiers, unit) ? prices.tiers[unit] : undefined;
    if (known === undefined) continue;
    for (const [track, tier] of Object.entries(tracks)) {
      const table = Object.hasOwn(known, track) ? known[track] : undefined;
      if (table === undefined) continue;
      const held = Math.min(tier, table.length);
      let cost = 0;
      let ok = held >= 1;
      for (let t = 1; ok && t <= held; t++) {
        const p = table[t - 1];
        if (isPrice(p)) cost += p;
        else ok = false;
      }
      if (!ok) continue;
      (upgrades[unit] ??= {})[track] = held;
      spent += cost;
    }
  }

  // Hole 2: the balance is what the trusted grants leave after the owned items, never more than the device said.
  const room = trusted - spent;
  const clamped = Math.max(0, Math.min(a.balance, room));
  const balance = Math.min(clamped, MIGRATE_MAX);
  const detail: MigrateDetail = {
    from: a.balance,
    trusted,
    spent,
    dropped: a.grants.length - grants.length,
    ...(room < 0 ? { cut: -room } : {}),
    ...(balance < clamped ? { capped: clamped - balance } : {}),
  };

  // The records, kept to missions that pay and to their ceilings (a record above the ceiling explains nothing).
  const record = (r: Record<string, number>): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const [m, v] of Object.entries(r)) {
      const bound = Object.hasOwn(bounds, m) ? bounds[m] : undefined;
      if (bound !== undefined && v > 0) out[m] = Math.min(v, bound.ceiling);
    }
    return out;
  };
  // `migrateAccount` already holds `campaign_paid` at or under `paid` per mission; the same ceiling keeps it there.
  const paid = record(a.paid);
  const campaignPaid = record(a.campaign_paid);

  const settled = settleAccountPicks(upgrades, a.picks ?? {}, a.legacy ?? {}, branched);
  const al = wallet === undefined ? { picks: settled.picks, aligned: [] } : alignPicks(upgrades, settled.picks, wallet.entitlements, branched);
  if (al.aligned.length > 0) detail.aligned = al.aligned;
  return {
    state: {
      balance,
      earned_total: Math.min(a.earned_total, earned),
      paid,
      campaign_paid: campaignPaid,
      unlocks,
      upgrades,
      picks: al.picks,
      legacy: settled.legacy,
    },
    grants,
    couponIds,
    detail,
  };
}
