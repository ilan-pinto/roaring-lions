/**
 * The wire contract of the account routes (GH-1075 A2): types only, imported by the app's
 * account client and by the Worker's routes, so the two cannot drift. Every write body carries
 * `op_id` (a UUID, `validOpId`). `toCoinAsk` is the one converter to `stores.ts`'s `CoinAsk`; `creditFacts` the one from
 * `@lions/sim`'s `CreditInput` to a victory's `credit` (GH-1680 C0).
 */
import type { BranchPick } from './branches';
import type { CoinAsk } from './stores';
import type { BrigadeAccount } from './brigade';
import type { SaveSlot } from './slot';
import type { EarnRecord, RoarReceipt, RoarWallet } from './wallet';
import type { CreditInput, LedgerData } from '@lions/sim';

/**
 * GH-1680 C0: the credit facts a member's victory carries, client-reported at the same trust as `stars`: the carrying
 * secondaries completed, the starting force fielded and lost, and the run's Conduct (0..100). Integers. The Worker
 * checks their shape and otherwise IGNORES them until C3 pays credits from them; an older client sends none.
 */
export interface CreditFacts { carrying: number; fielded: number; lost: number; roe: number }
/** The one converter (GH-1680 C0): the facts are the very `CreditInput` the app handed `creditsFor`, renamed, never recomputed. */
export const creditFacts = (i: Pick<CreditInput, 'carryingComplete' | 'fielded' | 'lost' | 'roe'>): CreditFacts => ({
  carrying: i.carryingComplete,
  fielded: i.fielded,
  lost: i.lost,
  roe: i.roe,
});

export interface WalletView { free: number; paid: 0; entitlements: RoarWallet['entitlements']; earn: EarnRecord; receipts: RoarReceipt[]; revision: number }
export interface CampaignBody { ledger: LedgerData; brigade: BrigadeAccount; tutorialDone: boolean }
export interface CampaignView extends CampaignBody { revision: number; digest: string }
// `savedAt` + `bytes` is the change token (§0.44); `digest` is present only in PUT slots/:id and claim answers.
export interface SlotMetaView { id: string; name: string; savedAt: number; build: string; origin: 'player' | 'claim' | 'conflict'; bytes: number; digest?: string }
/**
 * GH-1680 C4: the member's server-held brigade credits (a projection of `brigade_state`), as `GET state` and
 * `credits/spend` answer them. Field names are the BrigadeAccount's, so the app overlays them on its account read.
 */
export interface CreditsView {
  balance: number;
  earned_total: number;
  paid: Record<string, number>;
  campaign_paid: Record<string, number>;
  unlocks: string[];
  upgrades: Record<string, Record<string, number>>;
  picks: Record<string, Record<string, BranchPick>>;
  legacy: Record<string, Record<string, true>>;
  revision: number;
}
/**
 * `credits` (GH-1680 C4) is ABSENT while `flags.credits` is closed, so a closed Worker's state is byte-identical to before
 * C4 and the app keeps its local credits path. While the flag is open it is the member's row, or null for a member with
 * no row yet (never migrated: the app then keeps its local path too, and the server sells nothing until C6 seeds one).
 */
export interface ServerState { campaign: CampaignView | null; wallet: WalletView; slots: SlotMetaView[]; credits?: CreditsView | null }
/**
 * GH-1680 C4: `POST credits/spend`'s ask. WHICH item, never a price: a unit's unlock, or the credit run on `track`
 * that ends on tier `to` (the server re-derives the run's first tier and its price). `pick` names the branch of a
 * BRANCHED tier, read only while branching is open.
 */
export type CreditAskWire = { item: 'unit'; unitId: string } | { item: 'tier'; unitId: string; track: string; to: number; pick?: BranchPick };
/** `credits/spend`'s 200. Its 409 `refused` carries `credits` too (null for a member with no row). */
export interface CreditSpendAnswer { credits: CreditsView }
/** `PUT campaign`'s 409: `campaign` is null when the server holds no campaign row (R19). */
export interface CampaignStaleAnswer { error: 'stale'; campaign: CampaignView | null; conflict: ConflictAnswer }
export type ConflictAnswer = { slot: SlotMetaView } | { held: true };
export type InventoryItem =
  | { deviceId: string; status: 'stored'; serverId: string; digest: string }
  | { deviceId: string; status: 'rejected'; reason: 'cap' | 'size' | 'invalid' };
// Not `CoinAsk`: that name is stores.ts's `{ kind }` type (§0.45). `toCoinAsk` converts.
/** `branch` (GH-1384) names the branch of a BRANCHED tier and is absent on every other ask: the server reads it only while branching is open. */
export type CoinAskWire = { item: 'unit'; unitId: string } | { item: 'tier'; unitId: string; track: string; tier: number; branch?: BranchPick };

export interface ClaimBody {
  op_id: string;
  device_id: string;                 // a UUID (validOpId), minted by ensureDeviceId
  campaign: CampaignBody | null;     // null: the device has no campaign
  slots: { id: string; slot: SaveSlot }[];   // at most 32; valid slots only; damaged ones are never sent (§0.15)
  wallet: unknown;                   // the device's RoarWallet as stored; the server runs migrateRoar on it
  coupons: string[];                 // at most 16: brigade.coupons plus every coupon receipt's couponIds
}
export interface ClaimResult {
  coins: number;                     // net free coins credited by this claim
  earned: number;                    // the earn difference against earn_lifetime
  coupons: { id: string; credited: number; capped: boolean }[];
  carried: CoinAskWire[];
  notCarried: { ask: CoinAskWire; reason: 'coins' | 'closed' | 'owned' }[];
  campaign: InventoryItem | null;    // deviceId 'campaign'
  slots: InventoryItem[];            // one per sent slot, by the device's own id
  state: ServerState;                // read fresh, also on a repeated device_id
}

/** The wire form of a coin ask, as `stores.ts` names it. */
export function toCoinAsk(w: CoinAskWire): CoinAsk {
  return w.item === 'unit'
    ? { kind: 'unit', unitId: w.unitId }
    : { kind: 'tier', unitId: w.unitId, track: w.track, tier: w.tier, ...(w.branch !== undefined ? { branch: w.branch } : {}) };
}

// GH-1075 A3: `GET /api/account/matches`. The opponent's name is read NOW (a rename follows, §5.3).
export type MatchBotModel = { id: string } | { id: 'other'; name: string };
export type MatchOpponent =
  | { kind: 'member'; name: string; publicId: string }
  | { kind: 'guest' }
  | { kind: 'bot'; model: MatchBotModel | null }
  | { kind: 'deleted' };
export interface MatchView {
  code: string;
  startedAt: number;
  endedAt: number;
  map: string;
  matchup: string;
  winMode: string | null;
  kit: string;
  reason: string;
  /** The winning seat, or null for a draw. */
  winnerSeat: 0 | 1 | null;
  ticks: number;
  /** False: a lone report, listed but never counted in `record`. */
  agreed: boolean;
  /** The member's own seat. */
  seat: 0 | 1;
  side: string;
  opponent: MatchOpponent;
}
export interface MatchesView {
  matches: MatchView[];
  /** The `before` of the next page (opaque: `<started_at>.<code>`), or null on the last. */
  next: string | null;
  record: { won: number; lost: number; drawn: number };
}

// GH-1370 C1: `GET /api/account/coins`. The member's own coin journal, picked field by field; wording is the app's.
export type CoinWhat =
  | { kind: 'earn'; source: string; missionId?: string }
  | { kind: 'move' }
  | { kind: 'unit'; unitId: string; moved: boolean }
  /** `refund` (GH-1384, Q4): a Return of a legacy tier 3, journalled as a `tier` row with a positive delta. Absent on a purchase. */
  | { kind: 'tier'; unitId: string; track: string; tier: number; moved: boolean; refund?: true }
  | { kind: 'coupon' }
  | { kind: 'reset' }
  | { kind: 'team'; note?: string }
  | { kind: 'other' };
export interface CoinRowView {
  at: number;
  delta: number;
  what: CoinWhat;
}
export interface CoinsView {
  rows: CoinRowView[];
  /** The `before` of the next page (the last row's journal id), or null on the last. */
  next: string | null;
}
