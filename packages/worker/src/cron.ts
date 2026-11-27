/**
 * The daily Cron Trigger's work, split into TWO passes on alternate UTC days (GH-1417; the lead's ruling of 27 Nov 2026, option 1).
 *
 * WHY. One `scheduled()` invocation may make 50 D1 queries on the Free plan, and `cron-budget.test.ts` meters it per statement and holds
 * it strictly under 50. The sweeps already spend 49 on their worst day, so the 180-day retention work for private privacy requests
 * (and PR 1502's report delete after it) has no room beside them. It does not get room by raising a limit and it does not get a second
 * Cron Trigger (a `wrangler.jsonc` change): it gets its own DAY.
 *
 *   - an ODD UTC day runs the RETENTION pass: the privacy trim (`purgePrivacyRequests`), and nothing else;
 *   - an EVEN UTC day runs the MAIN pass: every other sweep, exactly as they ran daily before, none of them touched.
 *
 * Each pass is metered on its own by `cron-budget.test.ts` and stays strictly under 50. The split is by `dayOf(now) % 2`, a pure
 * function of the clock: nothing is stored, so there is no state to lose, and a missed or doubled invocation cannot skip a pass for good
 * (the next day of that parity runs it). The 180-day windows are measured in days, so a pass that runs a day later trims the same rows.
 *
 * IDEMPOTENT AND ORDER-FREE. Every statement in either pass selects only rows that still need its work and leaves them in a state it
 * no longer selects, so a pass run twice, on the wrong day, or the retention pass before the main one, changes nothing the second
 * time and misses nothing (`cron-passes.test.ts`). Rows the main pass touches (a privacy request's contact and ids) are re-selected
 * by the retention pass by the text and note they still hold.
 *
 * COST. The main pass now runs every other day, not every day: each sweep's per-run slice is sized for a day of ingest, so at the
 * shipped slice sizes its capacity per run equals two days of the highest ingest. To rebalance, move a sweep from the main pass to the
 * retention pass in `runCronPass`, never raise a slice past the budget: `cron-budget.test.ts` pins each pass on its own.
 */
import type { Env } from './d1';
import { purgeEvents, purgePlayers } from './ingest';
import { purgeRateDays, dayOf } from './rate-day';
import { purgeExpired, purgePrivacyRequests } from './feedback-triage';
import { accountCron } from './account/sweep';
import { sweepAdminViews } from './admin/view-sweep';
import { purgeDesyncs } from './match/desync-log';
import { purgeSnapMismatches } from './match/snap-mismatch-log';

export type CronPass = 'main' | 'retention';

/** Which pass a UTC day runs: odd days the retention pass, even days the main pass. */
export const passOf = (now: number): CronPass => (dayOf(now) % 2 === 1 ? 'retention' : 'main');

/**
 * One pass, every sweep of it settled before any failure is raised (a missing table on one side must not keep the other's data, and a
 * failure still fails the run, as `scheduled()` always did).
 */
export async function runCronPass(env: Env, now: number, pass: CronPass): Promise<void> {
  let runs: PromiseSettledResult<unknown>[];
  if (pass === 'retention') {
    // GH-1417: the privacy trim only. PR 1502's report delete (one statement a run) joins it here, not in the main pass.
    runs = await Promise.allSettled([purgePrivacyRequests(env, now)]);
  } else {
    // GH-1432: the sweep and the reconciler share ONE member delete batch (a delete is 19 statements), and the reconciler's scan runs
    // even if the sweep fails. Every share of the 50 D1 queries an invocation may make is pinned by `cron-budget.test.ts`. A member
    // whose delete keeps failing is isolated by `accountCron`'s fallback (GH-1530), whose runs reject here while it is recorded, so it is seen.
    const accountDb = env.ACCOUNTS;
    const tombs = env.ACCOUNT_TOMBSTONES;
    const accounts = accountDb !== undefined && tombs !== undefined ? [accountCron(accountDb, now, tombs), sweepAdminViews(accountDb, now)] : [];
    runs = await Promise.allSettled([purgeExpired(env, now), purgeDesyncs(env.DB, now), purgeSnapMismatches(env.DB, now), purgeEvents(env.DB, now), purgePlayers(env.DB, now), purgeRateDays(env.DB, now), ...accounts]);
  }
  for (const r of runs) if (r.status === 'rejected') throw r.reason;
}
