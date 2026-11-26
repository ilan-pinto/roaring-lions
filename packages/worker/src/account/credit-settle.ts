/**
 * `POST credits/settle` (GH-1680 C10, the claim split): the credits work a claim leaves, in its own invocation, so the claim's
 * worst case keeps real headroom under D1's 50 queries an invocation (`claim-budget.test.ts`) and this one has its own
 * (`settle-budget.test.ts`). It is what every other credits route does first, and nothing more:
 *   - a member with no `brigade_state` row is SEEDED from the stored campaign (`readOrSeed`, the lazy seed, journalled `via:
 *     'settle'`): after a claim that is the device's campaign when the member had none, else the member's own (Q5: a second
 *     device's credits are not added; its `claim` slot keeps them). The seed's picks agree with the coin wallet read here
 *     (`alignPicks`, hole 3), and the wallet is guarded, so a coin Buy landing in between sends the seed round again. The
 *     rollback mirror rides the batch (`seedWrite`);
 *   - a row read UNSETTLED for branching (GH-1680 C9) is persisted settled (`brigadeGuard`, its one `branches` row);
 *   - anything else (a settled row, or no row and nothing to migrate from) writes nothing.
 * One migrate a member holds as everywhere: the seed is planned only with no row and no `migrate` row, and the journal's UNIQUE
 * (member_id, nonce) fails a second one; a member migrated before whose row is gone answers `credits: null`, never 409, so a
 * queued settle never wedges the app's outbox.
 *
 * Answers 200 `{ credits }` (the row, or null). Closed (`flags.credits`), the dispatcher's own 404 before a session or a body is
 * read, as `credits/spend`: the app drops the op and re-reads the state. The app's sync loop sends it once a state read says
 * `credits: null` with a campaign to migrate (the marker the claim's answer carries); it is idempotent by op id and by effect.
 */
import { budgetedOp } from './budget';
import { readCampaign, seedWrite, storedBrigade } from './campaign';
import { readWallet, walletGuard } from './coin';
import { brigadeGuard, creditsViewOf } from './credit';
import { readOrSeedOrNone } from './credit-migrate';
import { accountJson, readAccountBody } from './http';
import { creditsOpen } from './member';
import type { AccountCtx } from './routes';
import { requireSession, sessionJson } from './session';

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export async function creditSettle(ctx: AccountCtx): Promise<Response> {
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

  const out = await budgetedOp(ctx, { memberId, opId: raw.op_id, kind: 'credits.settle' }, async () => {
    const wallet = await readWallet(db, memberId);
    const camp = await readCampaign(db, memberId);
    const held = await readOrSeedOrNone(db, memberId, camp === null ? null : storedBrigade(camp), { opId: raw.op_id as string, now: ctx.now, coupons: ctx.deps.coupons, via: 'settle', wallet });
    if (held === null) return { statements: [], status: 200, response: { credits: null } };
    const { row, seed } = held;
    const statements =
      seed !== null ? [...seedWrite(db, memberId, camp, row, seed, ctx.now), walletGuard(db, wallet)] : row.branchSettle !== undefined ? brigadeGuard(db, memberId, row, ctx.now) : [];
    return { statements, status: 200, response: { credits: creditsViewOf(row, row.revision) } };
  });
  return sessionJson(out.status, out.body, setCookie);
}
