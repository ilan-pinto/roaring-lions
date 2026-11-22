/**
 * A victory's credit grant (GH-1680 C3, the approved design §2, rulings Q2 and Q7). Pure planning over reads: it returns
 * the statements the victory batch appends and the `credits` the answer carries. It writes through `creditWrite`
 * (credit.ts, the one writer) and nothing else; `victory.ts` calls it only while `flags.credits` reads 'open'.
 *
 * A grant is paid only when ALL of these hold, else the plan is empty and the answer says `granted: 0`:
 *   1. the victory's nonce is plausible (the caller's check, the coins' own: a live start row, for this mission, inside
 *      its age window) and it is consumed in the same batch (`mission.start.used`), with the start's id as the journal
 *      row's `nonce`, so `credit_journal`'s UNIQUE (member_id, nonce) refuses a second grant for one start; and the start
 *      carries a stored `scope` (one stored before C2 deployed has none, and pays no credits: the safe direction);
 *   2. the body carried well-formed `credit` facts (C0's shape; a malformed one is absent, never a refusal);
 *   3. the mission has a bound in `credit_bounds.json` (the tutorial has none, so it pays 0);
 *   4. the stars those facts imply (`factStars`) equal the body's `stars` (Q7: when they differ the coins are paid and
 *      the credits are not, and it is logged);
 *   5. the member has a `brigade_state` row. A member with none has never been migrated, and a grant that CREATED the
 *      row would pre-empt the lazy seed of §4 (C6), which seeds only a member with no row: that member's device credits
 *      would then never migrate. So until C6 seeds it, a member with no row is paid nothing here (C6 seeds first).
 * What is paid: the facts clamped to the mission's bound and priced (`creditValue`), less the best this mission has
 * paid on the start's stored SCOPE's record (`campaign_paid` for 'campaign', `paid` for 'lifetime', the app's own
 * `payVictory` rule: C2), capped by what is left of today's `CAMPAIGN_CREDITS` (Q2, the `acct-credits` row of
 * `rate_day`, keyed by member, per UTC day). A capped grant records only what it paid on the records, so a later win
 * pays the remainder; the journal row's `detail.capped` says how much was held.
 *
 * Races: every grant writes `brigade_state` at the revision it read, so a second grant to the same member, which also
 * bumps the day counter, fails that guard and `budgetedOp` re-runs the build (its race check reads the brigade revision).
 * The day counter is therefore exact without a guard of its own.
 */
import { CAMPAIGN_CREDITS, emptyAccount, payMission, type CreditFacts, type CreditsView, type Grant, type PayScope } from '@lions/economy';
import { creditBoundOf, creditValue, factStars } from '@lions/economy/credit-earn';
import type { D1Like, D1Stmt } from '../d1';
import { countToday, dayOf } from '../rate-day';
import { creditWrite, creditsViewOf, readBrigade, type BrigadeRow, type BrigadeState } from './credit';

/** `rate_day`'s scope for the credits granted to a member today (key: the member id; swept like every day counter). */
export const CREDITS_DAY_SCOPE = 'acct-credits';
/** `brigade_state.balance`'s CHECK ceiling (0005_credits.sql): a grant never asks for more, so it never trips it. */
export const CREDIT_BALANCE_MAX = 10_000_000;

/** What the victory answer carries while the flag is open. `balance` is null for a member with no row. `row` (GH-1680 C5)
 *  is the member's credits after the grant, the same view `GET state` answers, so the app's cache moves with the answer;
 *  absent for a member with no row. An older client ignores both. */
export interface CreditAnswer {
  granted: number;
  balance: number | null;
  row?: CreditsView;
}

/** The plan: the statements, the answer, and (GH-1680 C5) what the victory's campaign half projects from. */
export interface CreditGrantPlan {
  statements: D1Stmt[];
  answer: CreditAnswer;
  /** The row as read (null: the member has none, and the victory keeps today's campaign write). */
  read: BrigadeRow | null;
  /** The row's state after this plan: the read state when nothing is paid. */
  state: BrigadeState | null;
  /** The earned grant the mirror's `grants` gains (empty when nothing is paid), as the client's `payMission` appends it. */
  added: Grant[];
}

export interface CreditGrantArgs {
  memberId: string;
  missionId: string;
  stars: number;
  facts: CreditFacts | null;
  /** True only for a plausible start that this batch consumes. */
  plausible: boolean;
  /** The start's stored scope (C2); null for a start stored before C2, which pays no credits. */
  scope: PayScope | null;
  /** The start's id: the journal row's never-swept `nonce`. */
  nonce: string;
  opId: string;
  now: number;
}

export async function planCreditGrant(db: D1Like, a: CreditGrantArgs): Promise<CreditGrantPlan> {
  const row = await readBrigade(db, a.memberId);
  const none: CreditGrantPlan =
    row === null
      ? { statements: [], answer: { granted: 0, balance: null }, read: null, state: null, added: [] }
      : { statements: [], answer: { granted: 0, balance: row.balance, row: creditsViewOf(row, row.revision) }, read: row, state: row, added: [] };
  if (row === null || !a.plausible || a.scope === null || a.facts === null || creditBoundOf(a.missionId) === undefined) return none;
  const implied = factStars(a.missionId, a.facts);
  if (implied !== a.stars) {
    // Q7. No member id: the log names the mission and the two grades, which is what a tuning review needs.
    console.warn('victory: the reported stars disagree with the credit facts; the coins are paid, the credits are not', {
      missionId: a.missionId,
      stars: a.stars,
      factStars: implied,
    });
    return none;
  }
  const value = creditValue(a.missionId, a.facts);
  const record = a.scope === 'campaign' ? row.campaign_paid : row.paid;
  const before = record[a.missionId] ?? 0;
  const improvement = value > before ? value - before : 0;
  const today = await countToday(db, CREDITS_DAY_SCOPE, a.memberId, a.now);
  const room = Math.max(0, Math.min(CAMPAIGN_CREDITS - today, CREDIT_BALANCE_MAX - row.balance));
  const granted = Math.min(improvement, room);
  if (granted <= 0) return none;
  const paid = payMission(
    { ...emptyAccount(), balance: row.balance, earned_total: row.earned_total, paid: row.paid, campaign_paid: row.campaign_paid },
    a.missionId,
    before + granted,
    a.now,
    a.scope,
  );
  const after: BrigadeState = {
    balance: paid.account.balance,
    earned_total: paid.account.earned_total,
    paid: paid.account.paid,
    campaign_paid: paid.account.campaign_paid,
    unlocks: row.unlocks,
    upgrades: row.upgrades,
    picks: row.picks,
    legacy: row.legacy,
  };
  const detail: Record<string, unknown> = { missionId: a.missionId, value, scope: a.scope, ...(granted < improvement ? { capped: improvement - granted } : {}) };
  const statements = [
    ...creditWrite(db, row, after, [{ kind: 'grant', delta: paid.paid, detail, opId: a.opId, nonce: a.nonce, at: a.now }], a.now),
    db
      .prepare(
        `INSERT INTO rate_day (scope, key, day, n) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (scope, key, day) DO UPDATE SET n = n + excluded.n`,
      )
      .bind(CREDITS_DAY_SCOPE, a.memberId, dayOf(a.now), paid.paid),
  ];
  return {
    statements,
    answer: { granted: paid.paid, balance: after.balance, row: creditsViewOf(after, row.revision + 1) },
    read: row,
    state: after,
    added: paid.account.grants,
  };
}
