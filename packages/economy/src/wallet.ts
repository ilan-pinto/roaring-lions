/**
 * The Roar coin wallet's pure rules (GH-317), moved to `@lions/economy` (GH-1075 A0)
 * from the app's `roar-wallet.ts`, byte for byte: the shape, the migrations, the
 * purchases and the two views. The storage half (`lions.roar`, `loadRoar`, `saveRoar`)
 * stays in the app. Design: `docs/superpowers/specs/2026-11-04-roar-coin-wallet-design.md`.
 *
 * The balance is split `{ free, paid }`. The game is sold once and has no paid coins (the lead, 4 Dec 2026, GH-2043):
 * `migrateRoar` clamps `paid` to 0 whatever a file says and no code in this repository raises it (G-M1). The field keeps its
 * place in the shape because the account wire and the saved files carry it; whether it goes is GH-2046's.
 * It never touches the brigade account's money fields: a coin purchase debits `coins`
 * here and nothing else (spec guard G3). `singlePlayerView` reads `earned OR coins`;
 * `networkView` reads `earned` only.
 */
import type { BrigadeAccount } from './brigade';
import { BRANCHES_OPEN } from '@lions/data';
import { inheritedKey, isPick, settleEntitlement, shippedBranched, type BranchedTable, type BranchPick, type PicksMap } from './branches';

/** 2 once branched upgrade tiers open (GH-1384: an entitlement's `branch` and `legacy`, a tier
 *  receipt's `branch` and `refund`); a version-1 wallet migrates on read, and a branched tier it
 *  holds takes branch 1 and a legacy marker. While `BRANCHES_OPEN` is false this build writes
 *  dev's version 1, with none of those fields. */
export const ROAR_VERSION_BRANCHED = 2 as const;
export const ROAR_VERSION: 1 | 2 = BRANCHES_OPEN ? ROAR_VERSION_BRANCHED : 1;

/** The most the free balance may hold. */
export const MAX_COINS = 1_000_000;
/** The receipts kept, newest last. Lifetime earning is a few dozen rows. */
export const RECEIPT_CAP = 500;

export interface CoinSplit {
  free: number;
  paid: number;
}

/** Which kind of coin bought a unit. */
export type UnitEntitlement = { free: true } | { paid: true };
/** A track on the coin path: the tier reached, and how many of its tiers a paid
 *  coin bought. */
export interface TrackEntitlement {
  tier: number;
  paidTiers: number;
  /** GH-1384: which branch of the track's branched last tier the coins hold; present exactly
   *  when `tier` reaches that tier (`migrateRoar` settles it). */
  branch?: BranchPick;
  /** GH-1384 §4.2: the coin tier predates branching (it owned both branches' numbers). No number. */
  legacy?: true;
}

export type EarnSource = 'welcome' | 'first_win' | 'star' | 'campaign' | 'backfill' | 'challenge';
const EARN_SOURCES: readonly string[] = ['welcome', 'first_win', 'star', 'campaign', 'backfill', 'challenge'];

/** One mission's lifetime record. `challenge` (GH-1395, lead ruling D1): its challenge's 10 coins have been paid,
 *  once per account; written only when true, so a record that never paid one keeps its old shape byte for byte. */
export interface EarnMission {
  won: boolean;
  stars: number;
  challenge?: true;
}


export type RoarReceipt =
  | { kind: 'earn'; id: string; at: number; coins: CoinSplit; source: EarnSource; missionId?: string }
  | { kind: 'coupon'; id: string; at: number; coins: CoinSplit; couponIds: string[]; source?: 'test' }
  | { kind: 'unit'; id: string; at: number; coins: CoinSplit; unitId: string; credits: number; source?: 'test' }
  | {
      kind: 'tier';
      id: string;
      at: number;
      coins: CoinSplit;
      unitId: string;
      track: string;
      tier: number;
      credits: number;
      source?: 'test';
      /** GH-1384: the branch a branched tier was bought at. */
      branch?: BranchPick;
      /** GH-1384 §4.2, the guest twin of the members' journal row (the lead, Q4): a legacy Return,
       *  whose `coins` were PAID BACK into the wallet, not spent. */
      refund?: true;
    };

/** What has been paid out, ever. Lifetime only: "New campaign" does not clear it. */
export interface EarnRecord {
  /** The welcome issue has landed (on the first campaign victory). */
  welcomed: boolean;
  /** The campaign-complete bonus has landed. */
  campaignDone: boolean;
  /** The one-time back-payment from the campaign ledger has been settled
   *  (`roarBackfill`), whether it paid or not. Lives here, in the wallet, never in a slot. */
  backfilled: boolean;
  /** Per mission: won at least once, the best stars ever paid for, and whether its challenge has paid (GH-1395). */
  missions: Record<string, EarnMission>;
}

export interface RoarWallet {
  version: 1 | 2;
  coins: CoinSplit;
  entitlements: {
    units: Record<string, UnitEntitlement>;
    upgrades: Record<string, Record<string, TrackEntitlement>>;
  };
  earn: EarnRecord;
  /** Oldest first on disk. The Receipts shelf shows them newest first. */
  receipts: RoarReceipt[];
}

export function emptyRoar(): RoarWallet {
  return {
    version: ROAR_VERSION,
    coins: { free: 0, paid: 0 },
    entitlements: { units: {}, upgrades: {} },
    earn: { welcomed: false, campaignDone: false, backfilled: false, missions: {} },
    receipts: [],
  };
}

const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function migrateSplit(raw: unknown): CoinSplit {
  const s = isObj(raw) ? raw : {};
  const free = isNonNegInt(s.free) ? Math.min(s.free, MAX_COINS) : 0;
  // G-M1: no money exists in this game, so the paid side is always 0 whatever a file says.
  return { free, paid: 0 };
}

function migrateReceipt(raw: unknown, branching: boolean): RoarReceipt | null {
  if (!isObj(raw)) return null;
  const { kind, id, at } = raw;
  if (typeof id !== 'string' || !isNonNegInt(at) || !isObj(raw.coins)) return null;
  const coins = migrateSplit(raw.coins);
  const source = raw.source === 'test' ? ({ source: 'test' } as const) : {};
  if (kind === 'earn') {
    if (typeof raw.source !== 'string' || !EARN_SOURCES.includes(raw.source)) return null;
    const r: RoarReceipt = { kind, id, at, coins, source: raw.source as EarnSource };
    if (typeof raw.missionId === 'string') r.missionId = raw.missionId;
    return r;
  }
  if (kind === 'coupon') {
    const couponIds = Array.isArray(raw.couponIds) ? raw.couponIds.filter((c): c is string => typeof c === 'string') : [];
    return { kind, id, at, coins, couponIds, ...source };
  }
  if (typeof raw.unitId !== 'string' || !isNonNegInt(raw.credits)) return null;
  if (kind === 'unit') return { kind, id, at, coins, unitId: raw.unitId, credits: raw.credits, ...source };
  if (kind === 'tier' && typeof raw.track === 'string' && isNonNegInt(raw.tier)) {
    return {
      kind, id, at, coins, unitId: raw.unitId, credits: raw.credits, track: raw.track, tier: raw.tier, ...source,
      ...(branching && isPick(raw.branch) ? { branch: raw.branch } : {}),
      ...(branching && raw.refund === true ? { refund: true as const } : {}),
    };
  }
  return null;
}

/** Any raw value -> a valid wallet. Malformed parts drop to empty, and `paid`
 *  reads 0 whatever the file says (G-M1). GH-1384: each
 *  entitlement's `branch` and `legacy` are settled against `branched` (`settleEntitlement`). */
export function migrateRoar(raw: unknown, branched: BranchedTable = shippedBranched()): RoarWallet {
  if (!isObj(raw)) return emptyRoar();
  const out = emptyRoar();
  // With no branched track in force (the shipped table while `BRANCHES_OPEN` is false) the wallet keeps dev's shape.
  const branching = Object.keys(branched).length > 0;
  out.version = branching ? ROAR_VERSION_BRANCHED : 1;
  out.coins = migrateSplit(raw.coins);
  const ent = isObj(raw.entitlements) ? raw.entitlements : {};
  if (isObj(ent.units)) {
    // GH-2573: a key naming an inherited member is dropped at every level (`inheritedKey`, GH-2557): assigned, `__proto__`
    // resets the map's prototype and `constructor` becomes an own key a later `??=` reads as the Object function.
    for (const [id, v] of Object.entries(ent.units)) {
      if (inheritedKey(id) || !isObj(v)) continue;
      if (v.free === true || v.paid === true) out.entitlements.units[id] = { free: true };
    }
  }
  if (isObj(ent.upgrades)) {
    for (const [unit, tracks] of Object.entries(ent.upgrades)) {
      if (inheritedKey(unit) || !isObj(tracks)) continue;
      const kept: Record<string, TrackEntitlement> = {};
      for (const [track, v] of Object.entries(tracks)) {
        if (inheritedKey(track) || !isObj(v) || !isNonNegInt(v.tier)) continue;
        const e: TrackEntitlement = { tier: v.tier, paidTiers: 0 };
        if (isPick(v.branch)) e.branch = v.branch;
        if (v.legacy === true) e.legacy = true;
        kept[track] = settleEntitlement(e, branched[unit]?.[track]?.tier, branched[unit]?.[track]?.keeps === true);
      }
      out.entitlements.upgrades[unit] = kept;
    }
  }
  const earn = isObj(raw.earn) ? raw.earn : {};
  out.earn.welcomed = earn.welcomed === true;
  out.earn.campaignDone = earn.campaignDone === true;
  out.earn.backfilled = earn.backfilled === true;
  if (isObj(earn.missions)) {
    for (const [id, v] of Object.entries(earn.missions)) {
      if (inheritedKey(id) || !isObj(v)) continue;
      out.earn.missions[id] = { won: v.won === true, stars: isNonNegInt(v.stars) ? Math.min(v.stars, 3) : 0, ...(v.challenge === true ? { challenge: true as const } : {}) };
    }
  }
  if (Array.isArray(raw.receipts)) {
    for (const r of raw.receipts) {
      const m = migrateReceipt(r, branching);
      if (m !== null) out.receipts.push(m);
    }
  }
  return out;
}

/**
 * The retired TEST wallet (`lions.roar.test`, v1) -> a v1 wallet, once.
 *
 * What carries over: every coin-bought unit and tier (as FREE entitlements with
 * their receipts, marked `source: 'test'`), and the coins a COUPON put in the
 * wallet (the sum of its coupon receipts, never more than the balance it still
 * holds). What does not: a `?testcoins` seed or Grant, which were never earned
 * (G-S5).
 */
export function migrateTestWallet(raw: unknown): RoarWallet {
  const out = emptyRoar();
  if (!isObj(raw)) return out;
  const balance = isNonNegInt(raw.coins) ? raw.coins : 0;
  const ent = isObj(raw.entitlements) ? raw.entitlements : {};
  if (isObj(ent.units)) {
    for (const [id, v] of Object.entries(ent.units)) if (!inheritedKey(id) && isObj(v) && v.coins === true) out.entitlements.units[id] = { free: true };
  }
  if (isObj(ent.upgrades)) {
    for (const [unit, tracks] of Object.entries(ent.upgrades)) {
      if (inheritedKey(unit) || !isObj(tracks)) continue;
      const kept: Record<string, TrackEntitlement> = {};
      for (const [track, v] of Object.entries(tracks)) if (!inheritedKey(track) && isObj(v) && isNonNegInt(v.coins) && v.coins > 0) kept[track] = { tier: v.coins, paidTiers: 0 };
      if (Object.keys(kept).length > 0) out.entitlements.upgrades[unit] = kept;
    }
  }
  let coupon = 0;
  const receipts = Array.isArray(raw.receipts) ? raw.receipts : [];
  for (const r of receipts) {
    if (!isObj(r) || typeof r.id !== 'string' || !isNonNegInt(r.at) || !isNonNegInt(r.coins)) continue;
    const split: CoinSplit = { free: r.coins, paid: 0 };
    if (r.kind === 'coupon') {
      coupon += r.coins;
      const couponIds = Array.isArray(r.couponIds) ? r.couponIds.filter((c): c is string => typeof c === 'string') : [];
      out.receipts.push({ kind: 'coupon', id: r.id, at: r.at, coins: split, couponIds, source: 'test' });
    } else if (r.kind === 'unit' && typeof r.unitId === 'string' && isNonNegInt(r.credits)) {
      out.receipts.push({ kind: 'unit', id: r.id, at: r.at, coins: split, unitId: r.unitId, credits: r.credits, source: 'test' });
    } else if (r.kind === 'tier' && typeof r.unitId === 'string' && typeof r.track === 'string' && isNonNegInt(r.tier) && isNonNegInt(r.credits)) {
      out.receipts.push({ kind: 'tier', id: r.id, at: r.at, coins: split, unitId: r.unitId, track: r.track, tier: r.tier, credits: r.credits, source: 'test' });
    }
  }
  out.coins.free = Math.min(coupon, balance, MAX_COINS);
  return out;
}

/** Coins on hand that a Buy may spend. */
export const spendable = (w: RoarWallet): number => w.coins.free + w.coins.paid;

const receiptId = (w: RoarWallet, at: number): string => `${at}-${w.receipts.length + 1}`;
const capReceipts = (r: RoarReceipt[]): RoarReceipt[] => (r.length > RECEIPT_CAP ? r.slice(r.length - RECEIPT_CAP) : r);

/** Spends `price`, free first and then paid (G-M2). `null` when the wallet is short. */
function spend(coins: CoinSplit, price: number): { left: CoinSplit; spent: CoinSplit } | null {
  if (coins.free + coins.paid < price) return null;
  const fromFree = Math.min(coins.free, price);
  const fromPaid = price - fromFree;
  return { left: { free: coins.free - fromFree, paid: coins.paid - fromPaid }, spent: { free: fromFree, paid: fromPaid } };
}

/** Adds FREE coins (capped at `MAX_COINS`) with one receipt. Used by a coupon and
 *  by earning; there is deliberately no function that adds to `paid`. */
export function grantFree(w: RoarWallet, n: number, receipt: (id: string, coins: CoinSplit) => RoarReceipt, at: number): RoarWallet {
  if (!isNonNegInt(n) || n < 1) return w;
  const free = Math.min(w.coins.free + n, MAX_COINS);
  const added = free - w.coins.free;
  if (added === 0) return w;
  return { ...w, coins: { ...w.coins, free }, receipts: capReceipts([...w.receipts, receipt(receiptId(w, at), { free: added, paid: 0 })]) };
}

/** Coins from a redeemed coupon (`redeemCoupon`'s `coins`) into the FREE balance,
 *  capped at `MAX_COINS`, with a `coupon` receipt naming the entries. */
export function grantCouponCoins(w: RoarWallet, n: number, couponIds: readonly string[], at: number): RoarWallet {
  return grantFree(w, n, (id, coins) => ({ kind: 'coupon', id, at, coins, couponIds: [...couponIds] }), at);
}

/** Buys a unit with coins. It refuses (`ok: false`, the same object back) when
 *  the price is not positive, the unit is already coin-bought, or the wallet
 *  is short. Whether the unit is FOR SALE at all is the caller's question,
 *  answered by the Stores' own `storeItems`, so the screen and the purchase
 *  cannot disagree. */
export function buyUnitWithCoins(
  w: RoarWallet,
  unitId: string,
  coins: number,
  credits: number,
  at: number
): { account: RoarWallet; ok: boolean } {
  if (!isNonNegInt(coins) || coins < 1) return { account: w, ok: false };
  if (w.entitlements.units[unitId] !== undefined) return { account: w, ok: false };
  const paid = spend(w.coins, coins);
  if (paid === null) return { account: w, ok: false };
  const entitlement: UnitEntitlement = paid.spent.paid > 0 ? { paid: true } : { free: true };
  return {
    account: {
      ...w,
      coins: paid.left,
      entitlements: { ...w.entitlements, units: { ...w.entitlements.units, [unitId]: entitlement } },
      receipts: capReceipts([...w.receipts, { kind: 'unit', id: receiptId(w, at), at, unitId, coins: paid.spent, credits }]),
    },
    ok: true,
  };
}

/** Buys exactly the next tier of a track with coins. `tier` must be
 *  `current + 1`, where `current` is the SINGLE-PLAYER tier,
 *  `max(earned, coins)`. It refuses the same way `buyUnitWithCoins` does.
 *  GH-1384: a BRANCHED tier is refused here (it cannot say which branch);
 *  `buyBranchWithCoins` is the only coin path onto one. */
export function buyTierWithCoins(
  w: RoarWallet,
  unitId: string,
  track: string,
  tier: number,
  current: number,
  coins: number,
  credits: number,
  at: number,
  branched: BranchedTable = shippedBranched()
): { account: RoarWallet; ok: boolean } {
  const fork = branched[unitId]?.[track];
  if (fork !== undefined && tier >= fork.tier) return { account: w, ok: false };
  return coinTier(w, unitId, track, tier, current, coins, credits, at, undefined);
}

/**
 * GH-1384 (the lead, 27 Dec 2026): a kept owner's branched tier, carried by a member's claim as it is held on the device: no
 * branch, the marker set. Only where owners keep their tier; a Store never sells one (`buyWithCoins` passes it on for a claim).
 */
export function carryKeptTierWithCoins(
  w: RoarWallet,
  unitId: string,
  track: string,
  tier: number,
  current: number,
  coins: number,
  credits: number,
  at: number,
  branched: BranchedTable = shippedBranched()
): { account: RoarWallet; ok: boolean } {
  const fork = branched[unitId]?.[track];
  if (fork?.keeps !== true || tier !== fork.tier) return { account: w, ok: false };
  const r = coinTier(w, unitId, track, tier, current, coins, credits, at, undefined);
  if (!r.ok) return r;
  const tracks = r.account.entitlements.upgrades[unitId];
  const upgrades = { ...r.account.entitlements.upgrades, [unitId]: { ...tracks, [track]: { ...tracks[track], legacy: true as const } } };
  return { account: { ...r.account, entitlements: { ...r.account.entitlements, upgrades } }, ok: true };
}

/**
 * Buys a BRANCH with coins (GH-1384 §4.3): exactly the branched tier, at `pick`, under the same
 * rules as `buyTierWithCoins` (`tier` is `current + 1`, `current` the single-player tier). A fresh
 * branch buy is FINAL (the lead, Q2) and writes no legacy marker. Refused -- the same wallet back --
 * when (unit, track) is not branched at `tier`, `pick` is not 1 or 2, or the brigade account already
 * holds the branched tier with the OTHER pick. Buying the branch the account holds stays legal.
 */
export function buyBranchWithCoins(
  w: RoarWallet,
  account: Pick<BrigadeAccount, 'upgrades' | 'picks'>,
  unitId: string,
  track: string,
  tier: number,
  current: number,
  pick: BranchPick,
  coins: number,
  credits: number,
  at: number,
  branched: BranchedTable = shippedBranched()
): { account: RoarWallet; ok: boolean } {
  const fork = branched[unitId]?.[track];
  if (fork === undefined || tier !== fork.tier || !isPick(pick)) return { account: w, ok: false };
  if ((account.upgrades[unitId]?.[track] ?? 0) >= fork.tier && account.picks?.[unitId]?.[track] !== pick) return { account: w, ok: false };
  return coinTier(w, unitId, track, tier, current, coins, credits, at, pick);
}

/** The one writer of a coin tier, shared by `buyTierWithCoins` and `buyBranchWithCoins`. */
function coinTier(
  w: RoarWallet,
  unitId: string,
  track: string,
  tier: number,
  current: number,
  coins: number,
  credits: number,
  at: number,
  pick: BranchPick | undefined
): { account: RoarWallet; ok: boolean } {
  if (!isNonNegInt(coins) || coins < 1) return { account: w, ok: false };
  if (tier !== current + 1) return { account: w, ok: false };
  const paid = spend(w.coins, coins);
  if (paid === null) return { account: w, ok: false };
  const tracks = w.entitlements.upgrades[unitId] ?? {};
  const before = tracks[track]?.paidTiers ?? 0;
  return {
    account: {
      ...w,
      coins: paid.left,
      entitlements: {
        ...w.entitlements,
        upgrades: {
          ...w.entitlements.upgrades,
          [unitId]: { ...tracks, [track]: { tier, paidTiers: before + (paid.spent.paid > 0 ? 1 : 0), ...(pick !== undefined ? { branch: pick } : {}) } },
        },
      },
      receipts: capReceipts([
        ...w.receipts,
        { kind: 'tier', id: receiptId(w, at), at, unitId, track, tier, coins: paid.spent, credits, ...(pick !== undefined ? { branch: pick } : {}) },
      ]),
    },
    ok: true,
  };
}

/**
 * The brigade screen's reset, for the wallet: the FREE half goes (balance, free
 * entitlements, the earn record) and the paid half stays (G-S3's twin). The earn
 * record goes with the free coins it paid out, so the account starts over as a new
 * one would. A track keeps only the tiers a paid coin bought.
 */
export function resetFree(w: RoarWallet, branched: BranchedTable = shippedBranched()): RoarWallet {
  const units: Record<string, UnitEntitlement> = {};
  for (const [id, e] of Object.entries(w.entitlements.units)) if ('paid' in e) units[id] = e;
  const upgrades: Record<string, Record<string, TrackEntitlement>> = {};
  for (const [unit, tracks] of Object.entries(w.entitlements.upgrades)) {
    const kept: Record<string, TrackEntitlement> = {};
    for (const [track, v] of Object.entries(tracks)) {
      if (v.paidTiers <= 0) continue;
      // GH-1384: a kept tier keeps its branch only when a paid coin reached the branched tier;
      // a legacy marker never survives (the free tiers it was about are gone).
      const fork = branched[unit]?.[track]?.tier;
      const e: TrackEntitlement = { tier: v.paidTiers, paidTiers: v.paidTiers };
      if (fork !== undefined && v.paidTiers >= fork && v.branch !== undefined) e.branch = v.branch;
      kept[track] = e;
    }
    if (Object.keys(kept).length > 0) upgrades[unit] = kept;
  }
  return {
    version: ROAR_VERSION,
    coins: { free: 0, paid: w.coins.paid },
    entitlements: { units, upgrades },
    // Reset must not reopen the back-payment: the ledger survives it.
    earn: { welcomed: false, campaignDone: false, backfilled: true, missions: {} },
    receipts: w.receipts.filter((r) => r.coins.paid > 0),
  };
}

type Tiers = Record<string, Record<string, number>>;
/** GH-1384: `picks` is optional so a caller holding only the tiers (an older fixture) still reads;
 *  every stored account carries it (`migrateAccount`). */
type EarnedHalf = Pick<BrigadeAccount, 'unlocks' | 'upgrades'> & { readonly picks?: PicksMap };

/** The coin path's picks: unit -> track -> branch, for every entitlement holding one. */
export function coinPicks(w: RoarWallet): PicksMap {
  const out: PicksMap = {};
  for (const [unit, tracks] of Object.entries(w.entitlements.upgrades)) {
    if (inheritedKey(unit)) continue; // GH-2573: `out[unit] ??= {}` would read a built-in
    for (const [track, v] of Object.entries(tracks)) if (v.branch !== undefined && !inheritedKey(track)) (out[unit] ??= {})[track] = v.branch;
  }
  return out;
}

/** The coin path's tiers as a plain tier map. */
export function coinTiers(w: RoarWallet): Tiers {
  const out: Tiers = {};
  for (const [unit, tracks] of Object.entries(w.entitlements.upgrades)) {
    // GH-2580 (5): the guard `coinPicks` has. A migrated wallet holds no inherited-member key, but assigned, `__proto__`
    // would reset `out`'s prototype and `constructor` would land beside the built-in.
    if (inheritedKey(unit)) continue;
    const row: Record<string, number> = {};
    for (const [track, v] of Object.entries(tracks)) if (!inheritedKey(track)) row[track] = v.tier;
    out[unit] = row;
  }
  return out;
}

/** Spec §1.5's shape: every entitlement with its source. For a unit, `earned`
 *  means the brigade account's credit purchase (`unlocks`). A gate that play
 *  opened is not an entitlement anyone holds; it is read from the ledger,
 *  where the gate is. */
export function entitlementsOf(
  account: EarnedHalf,
  roar: RoarWallet
): {
  units: Record<string, { earned: boolean; coins: boolean }>;
  upgrades: Record<string, Record<string, { earned: number; coins: number }>>;
} {
  // GH-2573: the spend and claim routes reach this with a stored row, which may predate GH-2557's migration guard, so an
  // id naming an inherited member (`inheritedKey`) is left out here too. In `touch`, `upgrades[u] ??= {}` would read the
  // Object function for `constructor` and the next write would land on it; such a pair gets a slot no map holds.
  const units: Record<string, { earned: boolean; coins: boolean }> = {};
  for (const id of account.unlocks) if (!inheritedKey(id)) units[id] = { earned: true, coins: false };
  for (const id of Object.keys(roar.entitlements.units)) if (!inheritedKey(id)) units[id] = { earned: units[id]?.earned ?? false, coins: true };
  const upgrades: Record<string, Record<string, { earned: number; coins: number }>> = {};
  const touch = (u: string, t: string): { earned: number; coins: number } => {
    if (inheritedKey(u) || inheritedKey(t)) return { earned: 0, coins: 0 };
    upgrades[u] ??= {};
    upgrades[u][t] ??= { earned: 0, coins: 0 };
    return upgrades[u][t];
  };
  for (const [u, tracks] of Object.entries(account.upgrades)) for (const [t, n] of Object.entries(tracks)) touch(u, t).earned = n;
  for (const [u, tracks] of Object.entries(roar.entitlements.upgrades)) for (const [t, v] of Object.entries(tracks)) touch(u, t).coins = v.tier;
  return { units, upgrades };
}

/** A view: the units and tiers owned, and (GH-1384) the ONE branch owned per branched (unit, track)
 *  held at its branched tier. Where both stores hold it and their picks still disagree (a hand-edit,
 *  or an older build's strip), the EARNED pick wins (§4.3), so the view never holds two. */
export interface AccountViewHalf {
  boughtUnits: Set<string>;
  ownedTiers: Tiers;
  ownedPicks: PicksMap;
}

function view(account: EarnedHalf, roar: RoarWallet, coinsCount: boolean): AccountViewHalf {
  const ent = entitlementsOf(account, roar);
  const boughtUnits = new Set<string>();
  for (const [id, e] of Object.entries(ent.units)) if (e.earned || (coinsCount && e.coins)) boughtUnits.add(id);
  const ownedTiers: Tiers = {};
  for (const [u, tracks] of Object.entries(ent.upgrades)) {
    ownedTiers[u] = {};
    for (const [t, e] of Object.entries(tracks)) ownedTiers[u][t] = coinsCount ? Math.max(e.earned, e.coins) : e.earned;
  }
  const ownedPicks: PicksMap = {};
  const earnedPicks = account.picks ?? {};
  const fromCoins = coinsCount ? coinPicks(roar) : {};
  for (const source of [fromCoins, earnedPicks]) {
    for (const [u, tracks] of Object.entries(source)) {
      if (inheritedKey(u)) continue; // GH-2573: `ownedPicks[u] ??= {}` would read a built-in
      for (const [t, p] of Object.entries(tracks)) if (!inheritedKey(t)) (ownedPicks[u] ??= {})[t] = p; // earned last: earned wins
    }
  }
  return { boughtUnits, ownedTiers, ownedPicks };
}

/** Single-player (campaign, sandbox, and an offline skirmish against the computer: GH-2362, its Store specials only):
 *  `earned OR coins`, and a tier is `max(earned, coins)`. */
export function singlePlayerView(account: EarnedHalf, roar: RoarWallet): AccountViewHalf {
  return view(account, roar, true);
}

/** Network play (a room: co-op, 1v1): `earned` only (spec §1.5, 1 Oct ruling 3). Since GH-2045 a room fields the standard kit and
 *  reads no account at all; an offline skirmish against the computer is not network play (GH-2362). */
export function networkView(account: EarnedHalf, roar: RoarWallet): AccountViewHalf {
  return view(account, roar, false);
}
