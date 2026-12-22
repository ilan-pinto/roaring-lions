/**
 * `POST credits/spend` (GH-1680 C4, the approved design §3): a credit Buy on the server, behind `flags.credits`.
 *
 * Closed (no row, or any value but 'open'), the route answers exactly what the dispatcher answered for this path before
 * C4, a 404 `not_found`, before it reads a session or a body: the app keeps today's local credits path.
 *
 * Open, the body names WHICH item, never a price: `{op_id, item: 'unit', unitId}` or `{op_id, item: 'tier', unitId,
 * track, to, pick?}`. A `price` (or any other field) is ignored. The prices come from the unit JSON, and economy's
 * `decideCreditSpend` decides (`buyUnlock`, or `creditRunBuy`: `buyUpgradeRun` / `buyBranch`), re-deriving the run's
 * first tier and price from THIS read of `brigade_state` and the coin wallet, and requiring `applyUpgrades` to accept
 * the result. It sells what the Garage offers: a unit that is not yet open, a tier of a unit that is (the campaign
 * ledger, client-trusted as ever, says which; it is not guarded, as a gate a moment old opens nothing it should not). `pick` is read only while `BRANCHES_OPEN` is true; closed, the shipped branched table is empty and no run
 * reaches a branch, exactly as today. `buyBranch` refuses a branch other than the one the coin wallet holds (hole 3).
 *
 * Answers: 200 `{ credits }`; 409 `refused` with `reason` `credits` (the item is on sale and the balance is short) or
 * `closed` (anything else: unknown, owned, a stale `to`); 409 `migrated` (a member with no row who was migrated before);
 * 400 `body` for a malformed ask. GH-1680 C6: a member with no `brigade_state` row is seeded from the stored campaign in
 * this batch (`readOrSeed`), and the Buy is decided on the seeded row; a refused Buy still writes the seed (and its
 * mirror), so the 409's `credits` is a row that exists. A member with no row AND no stored campaign has nothing to migrate
 * and is not seeded: 409 `refused` / `unmigrated` with `credits: null`, as before C6, so the member's one migrate waits
 * for a real source (a claim's campaign keeps its credits; the C6 review's blocking finding).
 *
 * The batch (R2 order): the `brigade_state` write through `creditWrite` (the one writer) with its `spend` journal row,
 * then the wallet guard (`walletGuard`), then the op `budgetedOp` appends. A coin Buy that lands between the read and
 * the batch moves the wallet's revision, so the guard fails the batch and `budgetedOp` re-reads and re-decides; the coin
 * `spend` guards `brigade_state` the same way (`brigadeGuard`), so a coin Buy and a credit Buy priced off one read can
 * never both land.
 *
 * GH-1680 C5: the batch also rewrites `campaign_state.brigade` as the row's projection (`mirrorWrite`, the rollback mirror),
 * guarded on the campaign revision it read; and `credits/new-campaign` lives here too.
 */
import { decideCreditSpend, emptyAccount, isPick, type BrigadeAccount, type CreditSpendAsk } from '@lions/economy';
import { BRANCHES_OPEN } from '@lions/data/branches-open';
import { budgetedOp } from './budget';
import { mirrorBrigade, mirrorWrite, readCampaign, seedWrite, storedBrigade, storedLedger } from './campaign';
import { asRoar, readWallet, walletGuard } from './coin';
import { creditWrite, creditsViewOf, type BrigadeRow, type BrigadeState } from './credit';
import { readOrSeed } from './credit-migrate';
import { accountJson, readAccountBody } from './http';
import { creditsOpen } from './member';
import { OpReject } from './op';
import type { AccountCtx } from './routes';
import { requireSession, sessionJson } from './session';

/** No row and nothing to migrate from (GH-1680 C6): nothing is sold, no row is made. */
const UNMIGRATED = { error: 'refused', reason: 'unmigrated', credits: null } as const;
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The ask, or null for anything that is not exactly one of the two shapes. A `pick` is read only while branching is open. */
export function parseCreditAsk(v: Record<string, unknown>, branchesOpen: boolean = BRANCHES_OPEN): CreditSpendAsk | null {
  if (typeof v.unitId !== 'string' || v.unitId === '') return null;
  if (v.item === 'unit') return { kind: 'unit', unitId: v.unitId };
  if (v.item === 'tier' && typeof v.track === 'string' && v.track !== '' && typeof v.to === 'number' && Number.isInteger(v.to) && v.to >= 1) {
    if (branchesOpen && v.pick !== undefined) {
      if (!isPick(v.pick)) return null;
      return { kind: 'tier', unitId: v.unitId, track: v.track, to: v.to, pick: v.pick };
    }
    return { kind: 'tier', unitId: v.unitId, track: v.track, to: v.to };
  }
  return null;
}

/** The row as the account the economy rules take: the credit fields are the row's; the rest is empty (not theirs). */
export function accountOfRow(row: BrigadeState): BrigadeAccount {
  return {
    ...emptyAccount(),
    balance: row.balance,
    earned_total: row.earned_total,
    paid: row.paid,
    campaign_paid: row.campaign_paid,
    unlocks: row.unlocks,
    upgrades: row.upgrades,
    picks: row.picks,
    legacy: row.legacy,
  };
}

const stateOfAccount = (row: BrigadeRow, a: BrigadeAccount): BrigadeState => ({
  balance: a.balance,
  earned_total: row.earned_total,
  paid: row.paid,
  campaign_paid: row.campaign_paid,
  unlocks: a.unlocks,
  upgrades: a.upgrades,
  picks: a.picks ?? row.picks,
  legacy: a.legacy ?? row.legacy,
});

export async function creditSpend(ctx: AccountCtx): Promise<Response> {
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return accountJson(503, { error: 'accounts are not configured' });
  if (!(await creditsOpen(db))) return accountJson(404, { error: 'not_found' });
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  const { setCookie } = got;
  const memberId = got.session.memberId;
  const raw = await readAccountBody<unknown>(ctx.req);
  if (raw === 'too_large') return sessionJson(413, { error: 'too_large' }, setCookie);
  const ask = isRec(raw) ? parseCreditAsk(raw) : null;
  if (!isRec(raw) || ask === null) return sessionJson(400, { error: 'body' }, setCookie);

  const out = await budgetedOp(ctx, { memberId, opId: raw.op_id, kind: 'credits.spend' }, async () => {
    const wallet = await readWallet(db, memberId);
    const roar = asRoar(wallet, []);
    // The ledger decides only whether the unit is open (the Garage's rule); it is the campaign's, client-trusted as ever.
    const camp = await readCampaign(db, memberId);
    const held = await readOrSeed(db, memberId, camp === null ? null : storedBrigade(camp), { opId: raw.op_id as string, now: ctx.now, coupons: ctx.deps.coupons, via: 'lazy', wallet });
    // Nothing to migrate from (no row, no stored campaign): nothing is sold and no row is made, as before C6.
    if (held === null) throw new OpReject(409, UNMIGRATED);
    const { row, seed } = held;
    const base = seed?.base ?? storedBrigade(camp);
    const decided = decideCreditSpend(accountOfRow(row), roar, storedLedger(camp), ask);
    if (!decided.ok) {
      const refused = { error: 'refused', reason: decided.reason, credits: creditsViewOf(row, row.revision) };
      if (seed === null) throw new OpReject(409, refused);
      return { statements: seedWrite(db, memberId, camp, row, seed, ctx.now), status: 409, response: refused };
    }
    const after = stateOfAccount(row, decided.account);
    const entry = { kind: 'spend' as const, delta: after.balance - row.balance, detail: decided.detail, opId: raw.op_id as string, nonce: null, at: ctx.now };
    return {
      // GH-1680 C5: the rollback mirror rides the same batch (`campaign_state.brigade` = the row's projection).
      statements: [...(seed?.statements ?? []), ...creditWrite(db, row, after, [entry], ctx.now), walletGuard(db, wallet), ...mirrorWrite(db, memberId, camp, mirrorBrigade(base, after), ctx.now)],
      status: 200,
      response: { credits: creditsViewOf(after, row.revision + 1) },
    };
  });
  return sessionJson(out.status, out.body, setCookie);
}

/**
 * `POST credits/new-campaign` (GH-1680 C5, the approved design §5): "New campaign"'s credit half while the server holds the
 * member's credits. It clears `campaign_paid`, the per-campaign improvement record (GH-330), and nothing else, through
 * `creditWrite` with NO journal row: the balance never moves, so the invariant needs none. An already empty record writes
 * nothing at all. The rollback mirror rides the same batch. Closed (`flags.credits`), it answers the dispatcher's own 404,
 * as `credits/spend` does. GH-1680 C6: open with no row, the member is seeded in this batch first (`readOrSeed`); with no
 * row and no stored campaign, nothing is seeded and the answer is 409 `refused` / `unmigrated`, as before C6.
 */
export async function creditNewCampaign(ctx: AccountCtx): Promise<Response> {
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return accountJson(503, { error: 'accounts are not configured' });
  if (!(await creditsOpen(db))) return accountJson(404, { error: 'not_found' });
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  const { setCookie } = got;
  const memberId = got.session.memberId;
  const raw = await readAccountBody<unknown>(ctx.req);
  if (raw === 'too_large') return sessionJson(413, { error: 'too_large' }, setCookie);
  if (!isRec(raw)) return sessionJson(400, { error: 'op_id' }, setCookie);

  const out = await budgetedOp(ctx, { memberId, opId: raw.op_id, kind: 'credits.new-campaign' }, async () => {
    const camp = await readCampaign(db, memberId);
    const held = await readOrSeed(db, memberId, camp === null ? null : storedBrigade(camp), { opId: raw.op_id as string, now: ctx.now, coupons: ctx.deps.coupons, via: 'lazy' });
    if (held === null) throw new OpReject(409, UNMIGRATED);
    const { row, seed } = held;
    if (Object.keys(row.campaign_paid).length === 0) {
      return { statements: seed === null ? [] : seedWrite(db, memberId, camp, row, seed, ctx.now), status: 200, response: { credits: creditsViewOf(row, row.revision) } };
    }
    const after: BrigadeState = { ...row, campaign_paid: {} };
    return {
      statements: [...(seed?.statements ?? []), ...creditWrite(db, row, after, [], ctx.now), ...mirrorWrite(db, memberId, camp, mirrorBrigade(seed?.base ?? storedBrigade(camp), after), ctx.now)],
      status: 200,
      response: { credits: creditsViewOf(after, row.revision + 1) },
    };
  });
  return sessionJson(out.status, out.body, setCookie);
}
