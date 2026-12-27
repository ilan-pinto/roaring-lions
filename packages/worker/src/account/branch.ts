/**
 * `POST branch/switch` and `POST branch/return` (GH-1384 §4.2, §4.3; the lead's Q4, Q8, Q11 and R12): a member's one-time choice on a
 * track whose branched tier predates branching. Registered only while branching is open (`routes.ts`), so a closed Worker answers
 * both as any unknown route.
 *
 * The request names a unit and a track, nothing else: no branch, no price, no flag. Both stores are read here, the wallet settled
 * (`readWallet`) and the campaign's account settled (its canonical text), and the economy's `switchLegacy` / `returnLegacy` decide
 * and price it, in one pair. The wallet and the campaign go in ONE `budgetedOp` batch whose revision guards serialise two writes.
 *
 *   - **Switch** moves every store holding the branched tier to the other branch and clears its marker. The coins do not move, so no
 *     journal row is written.
 *   - **Return** drops every store holding a LEGACY marker to the tier below and refunds it. The coins are a `tier` journal row with
 *     `detail.refund: true` and a positive `free_delta` (the lead, Q4: the `kind` CHECK does not change), so
 *     `wallet.free = SUM(free_delta)` holds; the credits are the account's balance. A fresh branch buy is never refunded (R12).
 *   The wallet is always rewritten (a revision bump), because the offer read it: a concurrent coin buy makes the batch fail and
 *   `budgetedOp` re-reads and re-decides.
 *
 * GH-1680 C5: while `flags.credits` is open and the member has a `brigade_state` row, the account half is the ROW (laid over the
 * stored brigade, `projectCredits`), and it is written through `creditWrite`: a Switch with no journal row, a Return with one
 * `refund` row of the credits paid back. The campaign's brigade is the row's projection in the same batch (the rollback mirror).
 * Closed, or with no row, it is as before.
 *
 * GH-1680 C9 (the branch switch's prerequisites): open, the row is read through `readOrSeed`, as every other credits route
 * reads it, so a member with no row yet is SEEDED in this batch (the lazy seed, its picks agreeing with the wallet read
 * here) rather than moved on the client-trusted campaign brigade; with no row and no stored campaign there is nothing to
 * migrate and the move is today's. The row it decides on is settled for branching (`readBrigade`'s branch-open settle), so
 * a pre-branching tier on the row carries its marker and the move is offered; the write persists the settle. These routes
 * stay unregistered while the branch switch (`@lions/data/branches-open`) is closed (`routes.ts`): it may open only once C9
 * has merged and the lead has opened `flags.credits` (C8).
 */
import { campaignViewOf, campaignWrite, mirrorBrigade, mirrorWrite, readCampaign, storedBrigade } from './campaign';
import { branchForkOf, emptyAccount, isPick, projectCredits, returnLegacy, shippedBranched, switchLegacy, type CampaignBody } from '@lions/economy';
import { budgetedOp } from './budget';
import { asRoar, readWallet, receiptsOf, walletWrite, type JournalEntry } from './coin';
import { brigadeGuard, creditWrite, creditsViewOf, type BrigadeState, type CreditEntry } from './credit';
import { readOrSeed } from './credit-migrate';
import { creditsOpen } from './member';
import type { D1Stmt } from '../d1';
import { accountJson, readAccountBody } from './http';
import { OpReject } from './op';
import type { AccountCtx } from './routes';
import { requireSession, sessionJson } from './session';
import { viewAt, viewOf } from './spend';

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID_MAX = 64;
const TRACK_MAX = 32;
const SLUG = /^[A-Za-z0-9_.-]+$/;
const slug = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && SLUG.test(v);

async function move(ctx: AccountCtx, which: 'switch' | 'return'): Promise<Response> {
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return accountJson(503, { error: 'accounts are not configured' });
  const { session, setCookie } = got;
  const raw = await readAccountBody<unknown>(ctx.req);
  if (raw === 'too_large') return sessionJson(413, { error: 'too_large' }, setCookie);
  if (!isRec(raw)) return sessionJson(400, { error: 'op_id' }, setCookie);
  if (!slug(raw.unitId, ID_MAX) || !slug(raw.track, TRACK_MAX)) return sessionJson(400, { error: 'body' }, setCookie);
  const { unitId, track } = raw;
  // The option a kept owner switches TO (the lead, 27 Dec 2026). Absent elsewhere: the other branch of the one held.
  if (raw.pick !== undefined && !isPick(raw.pick)) return sessionJson(400, { error: 'body' }, setCookie);
  const pick = raw.pick;
  const memberId = session.memberId;
  const credits = await creditsOpen(db);

  const out = await budgetedOp(ctx, { memberId, opId: raw.op_id, kind: `branch.${which}` }, async () => {
    const wallet = await readWallet(db, memberId);
    const camp = await readCampaign(db, memberId);
    const receipts = await receiptsOf(db, memberId);
    const roar = asRoar(wallet, receipts);
    const stored: CampaignBody = camp === null ? { ledger: {}, brigade: emptyAccount(), tutorialDone: false } : (JSON.parse(camp.text) as CampaignBody);
    // GH-1680 C5: the server's credits, when it holds them, are the account this move decides on. C9: read or seeded.
    const held = credits ? await readOrSeed(db, memberId, camp === null ? null : storedBrigade(camp), { opId: raw.op_id as string, now: ctx.now, coupons: ctx.deps.coupons, via: 'lazy', wallet }) : null;
    const row = held?.row ?? null;
    const seed = held?.seed ?? null;
    const base = seed?.base ?? storedBrigade(camp);
    const body: CampaignBody = row === null ? stored : { ...stored, brigade: projectCredits(base, row) };
    const fork = branchForkOf(shippedBranched(), unitId, track);
    const r = which === 'switch' ? switchLegacy(body.brigade, roar, unitId, track, shippedBranched(), pick) : returnLegacy(body.brigade, roar, unitId, track, ctx.now);
    // A refund that would put paid coins in the wallet cannot be written (`walletWrite` keeps paid at 0): refused, not a 500.
    if (!r.ok || fork === undefined || r.roar.coins.paid !== roar.coins.paid) {
      throw new OpReject(409, { error: 'refused', wallet: viewOf(wallet, roar, false), campaign: camp === null ? null : await campaignViewOf(camp) });
    }
    const refund = 'refund' in r ? r.refund : null;
    const entries: JournalEntry[] = [];
    if (refund !== null && r.roar !== roar) {
      entries.push({
        kind: 'tier',
        delta: r.roar.coins.free - roar.coins.free,
        receipt: r.roar.receipts[r.roar.receipts.length - 1] ?? null,
        detail: { unitId, track, tier: fork.tier, refund: true },
        opId: raw.op_id as string,
        at: ctx.now,
      });
    }
    const accountMoved = r.account !== body.brigade;
    // GH-1680 C5: the row moves with the account, through the one writer; a Return's credits are its `refund` row.
    const creditStatements: D1Stmt[] = [];
    let creditsRow: ReturnType<typeof creditsViewOf> | undefined;
    let mirrored = r.account;
    // C9: a seed leads the credit statements; its insert is its own guard of the row.
    if (seed !== null) creditStatements.push(...seed.statements);
    if (row !== null) {
      if (accountMoved) {
        const a = r.account;
        const after: BrigadeState = { ...row, balance: a.balance, unlocks: a.unlocks, upgrades: a.upgrades, picks: a.picks ?? {}, legacy: a.legacy ?? {} };
        const entries: CreditEntry[] =
          after.balance === row.balance
            ? []
            : [{ kind: 'refund', delta: after.balance - row.balance, detail: { unitId, track, tier: fork.tier }, opId: raw.op_id as string, nonce: null, at: ctx.now }];
        creditStatements.push(...creditWrite(db, row, after, entries, ctx.now));
        mirrored = mirrorBrigade(base, after);
        creditsRow = creditsViewOf(after, row.revision + 1);
      } else {
        if (seed === null) creditStatements.push(...brigadeGuard(db, memberId, row, ctx.now));
        creditsRow = creditsViewOf(row, row.revision);
      }
    }
    const next: CampaignBody = { ...body, brigade: mirrored };
    // The offer read the campaign: if another device wrote it since, this guard trips `campaign_state`'s CHECK and `budgetedOp`
    // re-reads and re-decides (as `spend` does). A write at the read revision is its own guard.
    // C9: a seed with no account move still moves the mirror (the migrate's clamp); `mirrorWrite` guards the campaign too.
    const campaignStatements = accountMoved
      ? await campaignWrite(db, memberId, camp === null ? null : camp.revision, next, ctx.now)
      : seed !== null && row !== null
        ? mirrorWrite(db, memberId, camp, mirrorBrigade(base, row), ctx.now)
        : camp === null
        ? [db.prepare('UPDATE campaign_state SET bytes = 262145 WHERE member_id = ?1').bind(memberId)]
        : [db.prepare('UPDATE campaign_state SET bytes = CASE WHEN revision = ?2 THEN bytes ELSE 262145 END WHERE member_id = ?1').bind(memberId, camp.revision)];
    return {
      statements: [...walletWrite(db, wallet, { roar: r.roar, earnLifetime: wallet.earnLifetime }, entries), ...creditStatements, ...campaignStatements],
      status: 200,
      response: {
        wallet: viewOf(wallet, r.roar, true),
        campaign: accountMoved ? await viewAt(next, (camp?.revision ?? 0) + 1) : camp === null ? null : await campaignViewOf(camp),
        ...(refund === null ? {} : { refund }),
        ...(creditsRow !== undefined ? { creditsRow } : {}),
      },
    };
  });
  return sessionJson(out.status, out.body, setCookie);
}

export const branchSwitch = (ctx: AccountCtx): Promise<Response> => move(ctx, 'switch');
export const branchReturn = (ctx: AccountCtx): Promise<Response> => move(ctx, 'return');
