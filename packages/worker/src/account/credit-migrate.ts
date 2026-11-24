/**
 * The one-time credits migrate, on the Worker (GH-1680 C6, the approved design §4; the lead's rulings Q3, Q4, Q5).
 *
 * While `flags.credits` is open, every route that needs a member's `brigade_state` row (the victory grant, `credits/spend`,
 * `PUT campaign`, a coupon, `reset-free`, `credits/new-campaign`) reads it through `readOrSeed`. A member with NO row is
 * SEEDED from the campaign the server holds, `campaign_state.brigade` (the lazy seed), INSIDE that route's own batch: the
 * row is inserted through `creditWrite` (the one writer) with exactly one `migrate` journal row (nonce `'migrate'`), and
 * the route then plans on the seeded row as if it had read it, at revision 1. A claim seeds the same way from the campaign
 * that becomes the member's (`claim.ts`). Closed, nothing here is called and nothing seeds.
 *
 * GH-1680 C10: the claim no longer seeds. It writes nothing of the credits (its D1 query budget, `claim-budget.test.ts`), and
 * the seed it used to do runs in the follow-up `credits/settle` (`credit-settle.ts`), from the stored campaign the claim
 * leaves: the device's own when the member had none, else the member's (Q5). Every other route still seeds lazily as here.
 *
 * What is trusted, and the clamp, are economy's `migrateCredits` (pure). The seed carries two more things for its route:
 *   - `base`: the account the rollback MIRROR projects over (`campaign_state.brigade`), its `grants` replaced by the trusted
 *     ones, so the mirror explains the row (`canonicalCampaign` bounds a brigade's balance by its grants: an empty or
 *     untrusted list would read back clamped, the C5 review's finding);
 *   - `couponIds`: the coupons whose credits the trusted grants carry. They are written to `coupon_use` in the same batch
 *     (and the coupon route treats them as used), so redeeming one later never pays its credits a second time.
 *
 * NOTHING TO MIGRATE, NO ROW (the C6 review's blocking finding). A member with no row AND no source (no stored campaign,
 * and for a claim no campaign it will store) is not seeded: `readOrSeed` answers null and the route takes its unmigrated
 * path, as before C6 (`credits/spend` and `credits/new-campaign` 409 `refused` / `unmigrated`, a victory pays its coins and
 * no credits, a PUT, a coupon or a reset is today's write). A row seeded from nothing would be the member's one migrate
 * spent on an empty account, and a device that claimed afterwards would find the row and keep its credits out of it: the
 * device holding 310 credits that claimed after a `credits/new-campaign` lost them. So the first source the member has (the
 * campaign a PUT, a victory, a coupon or a claim stores) is the one the migrate reads, and there is still one migrate a member.
 *
 * A second migrate is refused (409 `migrated`): the seed is planned only with no row, and only when the journal holds no
 * `migrate` row either; if one slips through anyway, the journal's UNIQUE (member_id, nonce) fails the batch and
 * `budgetedOp` answers the same 409. The victory and the claim never refuse over it (a refused victory files its coins
 * away, a refused claim its whole device): they read `readOrSeedOrNone`, which answers null there and pays no credits.
 *
 * GH-1680 C9, hole 3: the seed's picks agree with the coin wallet (`migrateCredits`' `alignPicks`): where both hold a branched
 * tier the pick is the wallet's branch. A caller that has read the wallet passes it (`SeedArgs.wallet`: the claim, a victory,
 * a coin or credit route, a branch move), so the claim path reads nothing more. A caller that has not (`PUT campaign`,
 * `credits/new-campaign`, the admin page) reads it here, and only when the seed holds a branched tier at all, which needs
 * the branch switch (`@lions/data/branches-open`) open: closed, the seed holds no pick and nothing is read.
 */
import type { BrigadeAccount, Coupon, RoarWallet } from '@lions/economy';
import { creditPricesOf, migrateCredits } from '@lions/economy/credit-migrate';
import { coupons as shippedCoupons, creditBounds } from '@lions/data';
import type { D1Like, D1Stmt } from '../d1';
import { readWallet } from './coin';
import { creditWrite, migratedBefore, readBrigade, MIGRATE_NONCE, type BrigadeRow, type BrigadeState } from './credit';
import { OpReject } from './op';

const prices = creditPricesOf();

export interface Seed {
  /** The row's insert, its `migrate` journal row, then the `coupon_use` rows. */
  statements: D1Stmt[];
  /** The account the mirror projects over (the source with the trusted grants). */
  base: BrigadeAccount;
  couponIds: string[];
}

/** The member's row, as read or as just seeded (then `seed` is the statements that write it). */
export interface Held {
  row: BrigadeRow;
  seed: Seed | null;
}

export interface SeedArgs {
  opId: string;
  now: number;
  /** The coupon table (`ctx.deps.coupons` in a test, else the shipped one). */
  coupons?: readonly Coupon[];
  /** Which route seeded: `lazy` (a route's own read of the stored campaign) or `settle` (`credits/settle`, GH-1680 C10: the
   *  follow-up a claim leaves, also from the stored campaign). Recorded on the journal row. `claim` is C6's claim seed, which
   *  C10 retired (a row journalled before C10 may carry it). */
  via: 'lazy' | 'settle';
  /** GH-1680 C9: the member's coin wallet as the caller read it (settled), so the seed's picks agree with it (hole 3). */
  wallet?: Pick<RoarWallet, 'entitlements'>;
}

/**
 * The member's row, or (none yet) the seed from `source`: the account a device wrote (a canonical brigade). Null when the
 * member has no row and `source` is null (no campaign to migrate from): nothing is seeded, and the caller answers as an
 * unmigrated member. THROWS `OpReject(409, migrated)` when the member has no row but was migrated before.
 */
export async function readOrSeed(db: D1Like, memberId: string, source: BrigadeAccount | null, a: SeedArgs): Promise<Held | null> {
  const row = await readBrigade(db, memberId);
  if (row !== null) return { row, seed: null };
  if (await migratedBefore(db, memberId)) throw new OpReject(409, { error: 'migrated' });
  if (source === null) return null;
  const table = a.coupons ?? shippedCoupons;
  let m = migrateCredits(source, creditBounds, prices, table, undefined, a.wallet);
  // Hole 3: a seed holding a branched tier agrees with the wallet; one read, only when the caller had not read it.
  if (a.wallet === undefined && Object.keys(m.state.picks).length > 0) m = migrateCredits(source, creditBounds, prices, table, undefined, await readWallet(db, memberId));
  const state: BrigadeState = m.state;
  const statements = [
    ...creditWrite(db, { memberId, row: null }, state, [{ kind: 'migrate', delta: state.balance, detail: { via: a.via, ...m.detail }, opId: a.opId, nonce: MIGRATE_NONCE, at: a.now }], a.now),
    ...m.couponIds.map((id) => db.prepare('INSERT OR IGNORE INTO coupon_use (member_id, coupon_id, at) VALUES (?1, ?2, ?3)').bind(memberId, id, a.now)),
  ];
  return {
    row: { ...state, memberId, revision: 1 },
    seed: { statements, base: { ...source, grants: m.grants }, couponIds: m.couponIds },
  };
}

/**
 * What a seed of `source` WOULD hold, written nowhere (GH-1680 C7): the admin card's reading of a member with no row yet,
 * so the balance a correction starts from is the one `readOrSeed` will seed in that correction's own batch. The same
 * pure `migrateCredits` call, with the shipped coupon table. Only for a member with a source: one with no row and no
 * stored campaign is not seeded at all (`readOrSeed` answers null), and the card says so.
 *
 * GH-1680 C10: the claim prices a device's coin entitlements against it too (with the claim's coupon table and the wallet it
 * read, so the picks are aligned as `readOrSeed` would align them), and leaves the seed itself to `credits/settle`.
 */
export function seedPreview(source: BrigadeAccount, table: readonly Coupon[] = shippedCoupons, wallet?: Pick<RoarWallet, 'entitlements'>): BrigadeState {
  return migrateCredits(source, creditBounds, prices, table, undefined, wallet).state;
}

/** `readOrSeed`, with null in place of the 409 `migrated` (a member migrated before whose row is gone) as well as for
 *  nothing to migrate: for the victory and the claim, which must still pay their coins and store their campaign then. */
export async function readOrSeedOrNone(db: D1Like, memberId: string, source: BrigadeAccount | null, a: SeedArgs): Promise<Held | null> {
  try {
    return await readOrSeed(db, memberId, source, a);
  } catch (err) {
    if (err instanceof OpReject && err.status === 409) return null;
    throw err;
  }
}
