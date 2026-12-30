/**
 * The brigade account's pure rules (spec 2026-09-15 §4.1), moved to `@lions/economy` (GH-1075 A0)
 * from the app's `brigade-account.ts`, unchanged: the shape, the migrations, `payMission`,
 * the purchases and `redeemCoupon`. The storage half (`lions.brigade.account`) stays in the app.
 *
 * `payMission` is the only CONSTRUCTOR of a grant, and it only ever writes
 * `source: 'earned'`. The paid path (spec §4.6) writes `source: 'granted'` -- from a
 * server or a store entitlement, never from here -- and this module does not destroy
 * one it finds: §4.6 promises the shape of `grants` does not change the day the paid
 * path arrives, so `migrateAccount` keeps a well-formed entry of EITHER source and
 * counts both toward the balance/earned_total bound below (ruling R6).
 *
 * `payMission` is the improvement rule: a mission pays the difference between this run's
 * value and what it has paid before, never less than zero, and the record moves up.
 * Since GH-330 there are TWO records. `paid` is the lifetime best and survives a new
 * campaign, as the account does (spec 2026-09-15 §4.1). `campaign_paid` is the best in
 * THIS campaign, and `startCampaign` clears it, so a new campaign pays again while a
 * replay inside one campaign still pays improvement only. Which record a payout is
 * measured against is the caller's `scope` (`campaign-pay.ts` decides it: a mission
 * that is not open in the campaign is measured against the lifetime record, so a
 * locked mission played by address cannot repeat a payout).
 */
import { BRANCHES_OPEN } from '@lions/data';
import type { RoarWallet } from './wallet';
import {
  inheritedKey,
  isPick,
  migrateLegacy,
  migratePicks,
  settleAccountPicks,
  shippedBranched,
  type BranchedTable,
  type BranchPick,
  type LegacyMap,
  type PicksMap,
} from './branches';

/** 2 since GH-330 (`campaign_paid`): a version-1 save migrates on read. */
export const ACCOUNT_VERSION_BEFORE_BRANCHES = 2 as const;
/** 3 once branched upgrade tiers open (GH-1384: `picks`, `legacy`). A version-1 or version-2 save
 *  migrates on read: it has no `picks`, so a branched tier it holds takes pick 1 and a legacy
 *  marker (`settleAccountPicks`). */
export const ACCOUNT_VERSION_BRANCHED = 3 as const;
/** The version this build writes. While `BRANCHES_OPEN` is false it is dev's 2, and the stored
 *  account carries no `picks` or `legacy` field at all: byte for byte the shape dev writes. */
export const ACCOUNT_VERSION: 2 | 3 = BRANCHES_OPEN ? ACCOUNT_VERSION_BRANCHED : ACCOUNT_VERSION_BEFORE_BRANCHES;

/** Which improvement record a payout is measured against. */
export type PayScope = 'campaign' | 'lifetime';

/** A granted entry (the future paid path, spec §4.6) carries no `missionId` -- it was
 *  not earned by playing any one mission. An earned entry always does. */
export type Grant =
  | { source: 'earned'; amount: number; missionId: string; at: number }
  | { source: 'granted'; amount: number; missionId?: string; couponId?: string; at: number };

export interface BrigadeAccount {
  version: 2 | 3;
  /** Integer credits on hand. */
  balance: number;
  /** Every earned credit ever; never decremented. */
  earned_total: number;
  /** The best each mission has ever paid -- the lifetime record. Survives
   *  `startCampaign`. */
  paid: Record<string, number>;
  /** The best each mission has paid in THIS campaign (GH-330). Cleared by
   *  `startCampaign`; never above `paid` for the same mission. */
  campaign_paid: Record<string, number>;
  /** Unit ids opened by purchase (step 2 "Buy"). Empty in step 1. */
  unlocks: string[];
  /** Per unit type, the tier reached on each track (step 3 "Upgrade"). Empty in step 1. */
  upgrades: Record<string, Record<string, number>>;
  grants: Grant[];
  /** Ids of the coupons redeemed on this account (`redeemCoupon`). Each grants once;
   *  `resetAccount` removes the key, so a reset makes a code usable again. Absent in a
   *  save from before coupons: migrates to empty, so ACCOUNT_VERSION did not move. */
  coupons: string[];
  /** GH-1384: per unit type, per branched TRACK held at its branched last tier, which of the two
   *  branches this account owns (1 or 2). Exactly one entry for each such (unit, track), and none
   *  below the branched tier: `migrateAccount` settles it on every read. */
  picks?: PicksMap;
  /** GH-1384 §4.2: per (unit, track), `true` while this account's branched tier predates branching
   *  (an old linear tier 3, which owned both branches' numbers). It carries NO number: the one-time
   *  free Switch or full Return it offers is priced from the unit's JSON when it is taken. */
  legacy?: LegacyMap;
}

export function emptyAccount(): BrigadeAccount {
  return {
    version: ACCOUNT_VERSION,
    balance: 0,
    earned_total: 0,
    paid: {},
    campaign_paid: {},
    unlocks: [],
    upgrades: {},
    grants: [],
    coupons: [],
    // GH-1384: only once branched tiers are open, so a closed build writes dev's shape.
    ...(BRANCHES_OPEN ? { picks: {}, legacy: {} } : {}),
  };
}

const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

// `at` is wall-clock milliseconds, taken by the caller (the sim never reads a clock).
function migrateGrants(raw: unknown): Grant[] {
  if (!Array.isArray(raw)) return [];
  const out: Grant[] = [];
  for (const g of raw) {
    if (g === null || typeof g !== 'object') continue;
    const r = g as Record<string, unknown>;
    if (!isNonNegInt(r.amount) || !isNonNegInt(r.at)) continue;
    if (r.source === 'earned' && typeof r.missionId === 'string') {
      out.push({ source: 'earned', amount: r.amount, missionId: r.missionId, at: r.at });
    } else if (r.source === 'granted') {
      // No client path writes one of these (see the module comment); a local save can
      // still carry one once the paid path exists, and this module keeps it rather
      // than treating it as hand-editing. `missionId` is not part of its shape, but a
      // well-formed one is tolerated rather than stripped.
      const g: Grant = { source: 'granted', amount: r.amount, at: r.at };
      if (typeof r.missionId === 'string') g.missionId = r.missionId;
      if (typeof r.couponId === 'string') g.couponId = r.couponId;
      out.push(g);
    }
  }
  return out;
}

/** A raw per-mission record (`paid`, `campaign_paid`) -> mission id -> a non-negative integer, anything else dropped.
 *  Exported for the Worker's `brigade_state` row (GH-2580 (3)), which reads its two columns through it. */
export function migratePaid(raw: unknown): Record<string, number> {
  if (raw === null || typeof raw !== 'object') return {};
  const out: Record<string, number> = {};
  // GH-2573: an inherited-member key (`inheritedKey`) is dropped, as in migrateUpgrades.
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (isNonNegInt(v) && !inheritedKey(k)) out[k] = v;
  return out;
}

function migrateUpgrades(raw: unknown): Record<string, Record<string, number>> {
  if (raw === null || typeof raw !== 'object') return {};
  const out: Record<string, Record<string, number>> = {};
  for (const [unit, tracks] of Object.entries(raw as Record<string, unknown>)) {
    // GH-2557: `__proto__` here would set the result's prototype, and `constructor` would become an own key that a later
    // `??=` reads as the Object function (`inheritedKey`).
    if (inheritedKey(unit) || tracks === null || typeof tracks !== 'object') continue;
    const t: Record<string, number> = {};
    for (const [track, tier] of Object.entries(tracks as Record<string, unknown>)) if (isNonNegInt(tier) && !inheritedKey(track)) t[track] = tier;
    out[unit] = t;
  }
  return out;
}

/** The per-campaign record, read or derived (GH-330, D4 of the plan).
 *  A save that carries `campaign_paid` keeps it, clamped to `paid` per mission (a
 *  campaign's best can never exceed the lifetime best). A save from before it (version
 *  1) has none: the record starts as `paid` restricted to the missions DONE in the
 *  current campaign (`doneInCampaign`), so a mission already won in this campaign pays
 *  nothing new and a mission not yet won in it pays in full when it is. With no ledger
 *  to ask (`doneInCampaign` undefined) it starts as all of `paid`: conservative, it pays
 *  nothing a version-1 save would not have paid. No back-pay for abandoned campaigns. */
function migrateCampaignPaid(
  raw: unknown,
  hadField: boolean,
  paid: Record<string, number>,
  doneInCampaign: ReadonlySet<string> | undefined
): Record<string, number> {
  const out: Record<string, number> = {};
  if (hadField) {
    for (const [k, v] of Object.entries(migratePaid(raw))) {
      const cap = paid[k] ?? 0;
      if (cap > 0) out[k] = v > cap ? cap : v;
    }
    return out;
  }
  for (const [k, v] of Object.entries(paid)) if (doneInCampaign === undefined || doneInCampaign.has(k)) out[k] = v;
  return out;
}

/** Any raw value -> a valid account. Unknown fields are dropped; a balance the grants
 *  log cannot account for is reduced to what it can. This is a tidiness check against
 *  a lazy hand-edit (a `balance` bumped without a matching grant), not an integrity
 *  guarantee -- §4.6 says the account is editable by design. `doneInCampaign` is the
 *  current campaign's completed missions, read only to migrate a version-1 save's
 *  per-campaign record (see `migrateCampaignPaid`). */
export function migrateAccount(
  raw: unknown,
  doneInCampaign?: ReadonlySet<string>,
  branched: BranchedTable = shippedBranched()
): BrigadeAccount {
  if (raw === null || typeof raw !== 'object') return emptyAccount();
  const r = raw as Record<string, unknown>;
  const grants = migrateGrants(r.grants);
  let earnedFromGrants = 0;
  for (const g of grants) earnedFromGrants += g.amount;
  // Present but not an array (e.g. hand-edited to a string or an object) still counts
  // as "this save carries a grants log" -- `migrateGrants` reads it as empty, so the
  // bound below reduces the balance to 0 rather than trusting a number the log cannot
  // explain at all. So does an array with entries in it, even if every entry is dropped.
  //
  // GH-2580: an EMPTY array counts as no log. A save that had no field used to be written
  // back with `grants: []` and its balance kept, so reading that empty log as a bound read
  // the balance back as 0 on the next load (a stored 50 showed as 0 after one re-save), and
  // the Worker has stored such rows. An empty log and an absent one explain the same
  // nothing, and deleting the field was always open to a hand-edit, so trusting the balance
  // here opens nothing new; the server's credit seed bounds by its own trusted grants
  // (`credit-migrate.ts`) either way. NOT covered: once such a save earns, its log is that
  // payout alone and the next read bounds the old balance away. Writing an opening grant
  // would fix that, but no client code may create a `granted` entry (spec D6), so it waits
  // on a ruling.
  const hadGrantsField = Array.isArray(r.grants) ? r.grants.length > 0 : 'grants' in r;
  // A save with no grants log at all is an older or partial write: trust its balance.
  // A save WITH one is bounded by it: a balance the log cannot explain is reduced to
  // what it can, never raised.
  const balanceRaw = isNonNegInt(r.balance) ? r.balance : 0;
  const balance = hadGrantsField ? (balanceRaw > earnedFromGrants ? earnedFromGrants : balanceRaw) : balanceRaw;
  const earnedTotalRaw = isNonNegInt(r.earned_total) ? r.earned_total : 0;
  const paid = migratePaid(r.paid);
  const upgrades = migrateUpgrades(r.upgrades);
  // GH-1384: picks and markers settled against the tiers (pick 1 and a marker for a pickless branched tier).
  // With no branched track in force (the shipped table while `BRANCHES_OPEN` is false), the account keeps
  // dev's shape: version 2 and no `picks` or `legacy` field, whatever an older open build stored.
  const branching = Object.keys(branched).length > 0;
  const settled = settleAccountPicks(upgrades, migratePicks(r.picks), migrateLegacy(r.legacy), branched);
  return {
    version: branching ? ACCOUNT_VERSION_BRANCHED : ACCOUNT_VERSION_BEFORE_BRANCHES,
    balance,
    earned_total: hadGrantsField ? (earnedTotalRaw > earnedFromGrants ? earnedFromGrants : earnedTotalRaw) : earnedTotalRaw,
    paid,
    campaign_paid: migrateCampaignPaid(r.campaign_paid, 'campaign_paid' in r, paid, doneInCampaign),
    unlocks: Array.isArray(r.unlocks) ? r.unlocks.filter((u): u is string => typeof u === 'string') : [],
    upgrades,
    grants,
    coupons: Array.isArray(r.coupons) ? r.coupons.filter((u): u is string => typeof u === 'string') : [],
    ...(branching ? { picks: settled.picks, legacy: settled.legacy } : {}),
  };
}

/** The improvement rule (spec §4.2 D2). Pure: returns the account unchanged, by
 *  identity, when nothing is paid. `scope` names the record the run is measured
 *  against (GH-330): `'lifetime'` is the rule as it stood before, `'campaign'` measures
 *  against this campaign's best. Either way both records move up to the run's value
 *  where it beats them, so the lifetime best stays the best ever paid. */
export function payMission(
  account: BrigadeAccount,
  missionId: string,
  value: number,
  at: number,
  scope: PayScope = 'lifetime'
): { account: BrigadeAccount; paid: number } {
  const record = scope === 'campaign' ? account.campaign_paid : account.paid;
  const before = record[missionId] ?? 0;
  const paid = value > before ? value - before : 0;
  if (paid === 0) return { account, paid: 0 };
  const lifetime = account.paid[missionId] ?? 0;
  const inCampaign = account.campaign_paid[missionId] ?? 0;
  return {
    account: {
      ...account,
      balance: account.balance + paid,
      earned_total: account.earned_total + paid,
      paid: value > lifetime ? { ...account.paid, [missionId]: value } : account.paid,
      campaign_paid: value > inCampaign ? { ...account.campaign_paid, [missionId]: value } : account.campaign_paid,
      grants: [...account.grants, { source: 'earned', amount: paid, missionId, at }],
    },
    paid,
  };
}

/** Buying an unlock (spec §4.4): one step, no refunds. Refuses — returning the same account
 *  by identity — when the price is not a positive integer (the schema's own minimum is 1;
 *  `unlock.price` authors nothing at 0), the balance is short, or the unit is already
 *  bought. Spending writes no grant: `grants` is the earned history, and `earned_total`
 *  never moves on a purchase. */
export function buyUnlock(
  account: BrigadeAccount,
  unitId: string,
  price: number
): { account: BrigadeAccount; ok: boolean } {
  if (!isNonNegInt(price) || price < 1) return { account, ok: false };
  if (account.unlocks.includes(unitId)) return { account, ok: false };
  if (account.balance < price) return { account, ok: false };
  return {
    account: { ...account, balance: account.balance - price, unlocks: [...account.unlocks, unitId] },
    ok: true,
  };
}

/** Buying a RUN of upgrade tiers on the earned path (store/garage spec §2.3, R3, GH-1146):
 *  `from` ... `to`, priced HERE. `prices` is the track's tier price table (tier `t` costs
 *  `prices[t - 1]`, the same table `creditAsk` sums), and the run costs the sum of
 *  `prices[from - 1 .. to - 1]`. There is no caller-supplied total to trust or forge.
 *  Refuses -- returning the same account by identity -- unless `from` is exactly
 *  `earned + 1`, `to >= from`, `to` is inside the table, every priced tier is a positive
 *  integer and the balance covers the sum. Sets `earned = to`. Spending writes no grant:
 *  `grants` is the earned history, and `earned_total` never moves on a purchase (G3).
 *
 *  GH-1384: a run that reaches a BRANCHED tier is refused here, since it cannot say which branch;
 *  `buyBranch` is the only credit path onto a branched tier. */
export function buyUpgradeRun(
  account: BrigadeAccount,
  unitId: string,
  track: string,
  from: number,
  to: number,
  prices: readonly number[],
  branched: BranchedTable = shippedBranched()
): { account: BrigadeAccount; ok: boolean } {
  const fork = branched[unitId]?.[track];
  if (fork !== undefined && to >= fork.tier) return { account, ok: false };
  return runUpgrade(account, unitId, track, from, to, prices);
}

/** The one writer of an earned tier run, shared by `buyUpgradeRun` and `buyBranch`. */
function runUpgrade(
  account: BrigadeAccount,
  unitId: string,
  track: string,
  from: number,
  to: number,
  prices: readonly number[]
): { account: BrigadeAccount; ok: boolean } {
  const currentTier = account.upgrades[unitId]?.[track] ?? 0;
  if (!Number.isInteger(from) || !Number.isInteger(to)) return { account, ok: false };
  if (from !== currentTier + 1 || to < from || to > prices.length) return { account, ok: false };
  let price = 0;
  for (let t = from; t <= to; t++) {
    const p = prices[t - 1];
    if (!isNonNegInt(p) || p < 1) return { account, ok: false };
    price += p;
  }
  if (account.balance < price) return { account, ok: false };
  return {
    account: {
      ...account,
      balance: account.balance - price,
      upgrades: {
        ...account.upgrades,
        [unitId]: { ...(account.upgrades[unitId] ?? {}), [track]: to },
      },
    },
    ok: true,
  };
}

/** Buying an upgrade tier (spec §4.3): buys exactly the NEXT tier of a track, no refunds.
 *  The `from === to` case of `buyUpgradeRun`, which is the one writer, priced from the
 *  same `prices` table: it refuses -- returning the same account by identity -- when
 *  `tier` is not exactly `(account.upgrades[unitId]?.[track] ?? 0) + 1`, when the tier has
 *  no valid price in the table, or when the balance is short. */
export function buyUpgrade(
  account: BrigadeAccount,
  unitId: string,
  track: string,
  tier: number,
  prices: readonly number[],
  branched: BranchedTable = shippedBranched()
): { account: BrigadeAccount; ok: boolean } {
  return buyUpgradeRun(account, unitId, track, tier, tier, prices, branched);
}

/**
 * Buying a BRANCH on the earned path (GH-1384 §4.3): the run `from` ... the branched tier, priced
 * and checked exactly as `buyUpgradeRun` (`from` must be `earned + 1`), whose last tier carries
 * `pick`. A fresh branch buy is FINAL (the lead, Q2) and writes no legacy marker. Refused -- the
 * same account back -- when (unit, track) is not branched, `pick` is not 1 or 2, or the coin wallet
 * already holds the branched tier with the OTHER pick: both branches can never be owned at once.
 * Buying the SAME branch the coins hold stays legal (a GH-1143 double payment).
 */
export function buyBranch(
  account: BrigadeAccount,
  roar: Pick<RoarWallet, 'entitlements'>,
  unitId: string,
  track: string,
  from: number,
  pick: BranchPick,
  prices: readonly number[],
  branched: BranchedTable = shippedBranched()
): { account: BrigadeAccount; ok: boolean } {
  const fork = branched[unitId]?.[track];
  if (fork === undefined || !isPick(pick)) return { account, ok: false };
  const coin = roar.entitlements.upgrades[unitId]?.[track];
  if (coin !== undefined && coin.tier >= fork.tier && coin.branch !== pick) return { account, ok: false };
  const run = runUpgrade(account, unitId, track, from, fork.tier, prices);
  if (!run.ok) return run;
  return {
    account: { ...run.account, picks: { ...run.account.picks, [unitId]: { ...(run.account.picks?.[unitId] ?? {}), [track]: pick } } },
    ok: true,
  };
}

/** "New campaign" (GH-330): the per-campaign record starts empty, so every mission
 *  pays in full again the first time it is won in the new campaign. Nothing else moves:
 *  balance, `earned_total`, the lifetime `paid`, unlocks, upgrades and grants are the
 *  brigade's, and survive a new campaign (spec §4.1). Pure; returns the account by
 *  identity when the record is already empty. */
export function startCampaign(account: BrigadeAccount): BrigadeAccount {
  if (Object.keys(account.campaign_paid).length === 0) return account;
  return { ...account, campaign_paid: {} };
}

/** One coupon as `data/coupons.json` holds it: the SHA-256 of the code, never the code.
 *  An entry grants brigade credits, Roar coins (into the free wallet), or both. Several entries may share
 *  one hash (one code, several grants); each is redeemed once per account on its own id,
 *  so a grant added later is still claimable by someone who used the code before. */
export interface Coupon {
  readonly id: string;
  readonly sha256: string;
  readonly credits?: number;
  readonly coins?: number;
}

export type Redemption =
  | { ok: true; account: BrigadeAccount; credits: number; coins: number; ids: string[] }
  | { ok: false; reason: 'unknown' | 'used'; account: BrigadeAccount };

/** Redeem a coupon code (client-side, trust-based until the server ledger, GH-205).
 *  Pure. The code is trimmed and matched CASE-SENSITIVELY against each entry's SHA-256
 *  (`hash` is injected so this module stays free of a hashing dependency). EVERY entry
 *  under that hash not yet redeemed on this account is granted, each once: its id goes
 *  in `coupons`. A code whose entries are all redeemed refuses with `'used'` and returns
 *  the account by identity. The credits become one `source: 'granted'` entry per coupon
 *  (so `migrateAccount`'s balance bound can explain them) plus a balance change;
 *  `earned_total` is for credits EARNED and does not move. The COINS belong to the Roar
 *  wallet (`roar-wallet.ts`, its own key), not to this account: the total comes back
 *  for the caller to hand to `grantCouponCoins`, so credits never become coins or the
 *  reverse. */
export function redeemCoupon(
  account: BrigadeAccount,
  code: string,
  table: readonly Coupon[],
  hash: (text: string) => string,
  at: number
): Redemption {
  const digest = hash(code.trim());
  const matches = table.filter((c) => c.sha256 === digest);
  if (matches.length === 0) return { ok: false, reason: 'unknown', account };
  const fresh = matches.filter((c) => !account.coupons.includes(c.id));
  if (fresh.length === 0) return { ok: false, reason: 'used', account };
  let credits = 0;
  let coins = 0;
  const grants: Grant[] = [];
  for (const c of fresh) {
    const cr = c.credits ?? 0;
    credits += cr;
    coins += c.coins ?? 0;
    if (cr > 0) grants.push({ source: 'granted', amount: cr, couponId: c.id, at });
  }
  return {
    ok: true,
    ids: fresh.map((c) => c.id),
    credits,
    coins,
    account: {
      ...account,
      balance: account.balance + credits,
      coupons: [...account.coupons, ...fresh.map((c) => c.id)],
      grants: [...account.grants, ...grants],
    },
  };
}
