/**
 * `budgetedOp` (GH-1075 A2): the one wrapper every account write goes through. Its order is the contract:
 *   1. a malformed op id is a 400;
 *   2. a stored answer comes back as stored, before any budget (a retry spends nothing: §0.3);
 *   3. the optional `before` read (GH-2515; the revisions are read just ahead of it), whose `OpReject` answers with nothing charged;
 *      then the optional extra check, then the member's day budget, then the extra bump: any refusal is a 429 `limit` that says when
 *      the count starts again (`retryAfter`, the seconds to the next UTC day, as a read's day limit answers; `opJson` sends it) (the bump is a guarded UPSERT, so two racing claims cannot both take the last unit);
 *   4. `withOp`, up to `CAS_TRIES` times while its batch fails a CHECK (or the credit journal's nonce UNIQUE) and a
 *      re-read shows a wallet, campaign or brigade revision moved (§0.32, §0.35; GH-1680 C3 added the brigade). Each
 *      attempt re-runs `build`, which re-reads. The budget is charged ONCE. A failure the route names in `lostRace` (the
 *      claim's `device_claim` key) is a lost race too, and re-runs the same way.
 *   5. a CHECK failure with no revision moved is a real bug and answers 500, never the lost-race 409. Exhausted
 *      tries answer 409 `busy`. A cap guard that trips answers 409 `cap` (or `s.capError`).
 * An `OpReject` thrown by `build` answers its status and body and writes nothing.
 */
import type { D1Like, D1Stmt } from '../d1';
import { isCapFailure, isCasFailure, isDeviceCapFailure } from './coin';
import { isNonceReplay, migratedBefore, readBrigade } from './credit';
import { CAS_TRIES } from './config';
import { opBudget } from './limits';
import { secondsToNextDay } from '../rate-day';
import { OpReject, storedAnswer, validOpId, withOp, type OpAnswer } from './op';
import type { AccountCtx } from './routes';
import { sessionJson } from './session';
import { errorSummary } from '../match/error-summary';

export interface OpSpec {
  memberId: string;
  opId: unknown;
  kind: string;
  /** A read (the claim's `acct-claim` count) before the member's budget, and the bump after it. */
  extra?: { check: (db: D1Like) => Promise<boolean>; bump: (db: D1Like) => Promise<boolean> };
  /**
   * GH-2515: a read that runs after the stored-answer replay and BEFORE any budget is checked or charged (the route's own
   * first read, moved, never an extra one). An `OpReject` it throws is answered as the build's would be: nothing charged,
   * nothing written, nothing stored.
   */
  before?: (db: D1Like) => Promise<void>;
  /**
   * GH-2515 F2: a failure of the route's own key that means another request for the same thing landed first (the claim: a
   * second `device_claim` row for one device). A lost race: the build re-runs and re-reads, within `CAS_TRIES`.
   */
  lostRace?: (err: unknown) => boolean;
  /** R24: a tripped slot guard re-runs `build` (within `CAS_TRIES`) instead of answering 409 `cap`; the re-read decides. */
  retryOnCap?: boolean;
  /** The error a tripped cap guard answers; `cap` unless a route says otherwise (`claim_cap`). */
  capError?: string;
  /** The error a tripped DEVICE guard (`member.created_at`) answers: `claim_cap` for the claim; `cap` by default. */
  deviceCapError?: string;
}

export interface BuiltOp {
  statements: D1Stmt[];
  status: number;
  response: unknown;
}

/** The wallet, campaign and brigade revisions: a CHECK failure is a lost race only if one of these moved since before
 *  `build` read. The brigade's (GH-1680 C3): a credit grant guards `brigade_state` like the wallet, so a lost credit
 *  race must retry, never answer 500. A member with no row reads null, and a racing seed moves it to a number. */
async function revisions(db: D1Like, memberId: string): Promise<string> {
  const r = await db
    .prepare(
      `SELECT (SELECT revision FROM wallet WHERE member_id = ?1) AS w, (SELECT revision FROM campaign_state WHERE member_id = ?1) AS c,
        (SELECT revision FROM brigade_state WHERE member_id = ?1) AS b`,
    )
    .bind(memberId)
    .first<{ w: number | null; c: number | null; b: number | null }>();
  return JSON.stringify(r);
}

/** A write's answer as a response: `sessionJson`, plus `retry-after` when a day's count refused it. Every route that calls
 *  `budgetedOp` answers through this, so none can drop the header (`budget.test.ts` calls every write route over budget). */
export function opJson(out: OpAnswer, setCookie: string | null): Response {
  const res = sessionJson(out.status, out.body, setCookie);
  if (out.retryAfter !== undefined) res.headers.set('retry-after', String(out.retryAfter));
  return res;
}

export async function budgetedOp(ctx: AccountCtx, s: OpSpec, build: () => Promise<BuiltOp>): Promise<OpAnswer> {
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return { status: 503, body: { error: 'accounts are not configured' } };
  if (!validOpId(s.opId)) return { status: 400, body: { error: 'op_id' } };
  const hit = await storedAnswer(db, s.memberId, s.opId);
  if (hit !== null) return hit;
  // The revisions a failed batch is judged against. With a `before` read they are read FIRST: the build reuses that read, so
  // a write landing between it and the batch (another tab, in the budget charges below) must read as moved, a lost race
  // that re-runs, never as "nothing moved". Without one, they are read after the charges, as always. Either way one read.
  let seen = s.before === undefined ? null : await revisions(db, s.memberId);
  if (s.before !== undefined) {
    try {
      await s.before(db);
    } catch (err) {
      if (err instanceof OpReject) return { status: err.status, body: err.body };
      throw err;
    }
  }
  // Every count below is a day's count, so each refusal says when it starts again. The per-minute limiter's 429 (routes.ts) says
  // nothing of the kind, which is how the app tells "tomorrow" from "in a minute".
  const full: OpAnswer = { status: 429, body: { error: 'limit' }, retryAfter: secondsToNextDay(ctx.now) };
  if (s.extra !== undefined && !(await s.extra.check(db))) return full;
  if (!(await opBudget(db, s.memberId, ctx.now))) return full;
  if (s.extra !== undefined && !(await s.extra.bump(db))) return full;
  // The claim's query budget (`claim-budget.test.ts`): the revisions read after a lost race is the next try's `seen`, never
  // read twice back to back (only `withOp`'s stored-answer read runs between them, and it moves no revision). A tripped
  // slot guard re-reads, as the re-run does.
  seen ??= await revisions(db, s.memberId);
  for (let attempt = 0; attempt < CAS_TRIES; attempt++) {
    try {
      return await withOp(db, s.memberId, s.opId, s.kind, ctx.now, build);
    } catch (err) {
      if (err instanceof OpReject) return { status: err.status, body: err.body };
      if (isDeviceCapFailure(err)) return { status: 409, body: { error: s.deviceCapError ?? 'cap' } };
      if (s.lostRace?.(err) === true) {
        seen = await revisions(db, s.memberId);
        continue;
      }
      if (isCapFailure(err) && s.retryOnCap === true) {
        seen = await revisions(db, s.memberId);
        continue;
      }
      if (isCapFailure(err)) return { status: 409, body: { error: s.capError ?? 'cap' } };
      // A replayed grant nonce (credit.ts) is a lost race too: the racer consumed the same start, and its grant moved the
      // brigade revision, so the re-run reads the start as used and pays nothing. With nothing moved it is the bug below.
      if (!isCasFailure(err) && !isNonceReplay(err)) throw err;
      const after = await revisions(db, s.memberId);
      if (after === seen) {
        // GH-1680 C6: a seed's `migrate` row tripped the journal's UNIQUE with nothing moved: the member was migrated
        // before (and has no row now, or the seed would not have been planned). A second migrate is refused, never a 500.
        if (isNonceReplay(err) && (await readBrigade(db, s.memberId)) === null && (await migratedBefore(db, s.memberId))) {
          return { status: 409, body: { error: 'migrated' } };
        }
        console.error('account op failed a CHECK with no revision moved', s.kind, errorSummary(err));
        return { status: 500, body: { error: 'server' } };
      }
      seen = after;
    }
  }
  return { status: 409, body: { error: 'busy' } };
}
