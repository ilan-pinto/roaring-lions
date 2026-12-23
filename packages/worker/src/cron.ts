/**
 * The daily Cron Trigger's work, in TWO passes on alternate UTC days (GH-1417; the lead's ruling of 27 Nov 2026, option 1), with every
 * delete the public /privacy page promises on a DAILY schedule run on BOTH of them.
 *
 * WHY. One `scheduled()` invocation may make 50 D1 queries on the Free plan, and `cron-budget.test.ts` meters it per statement and holds
 * it strictly under 50. The sweeps already spend 49 on their worst day, so the 180-day retention work for private privacy requests
 * has no room beside them. It does not get room by raising a limit and it does not get a second
 * Cron Trigger (a `wrangler.jsonc` change): it gets its own DAY.
 *
 *   - an ODD UTC day runs the RETENTION pass: the privacy trim (`purgePrivacyRequests`) plus the DAILY set below;
 *   - an EVEN UTC day runs the MAIN pass: the DAILY set plus the sweeps that are not promised daily (desync and snapshot-mismatch
 *     evidence, the idle-member sweep, the tombstone reconcile).
 *
 * THE DAILY SET, run on both passes so it still runs every day (the /privacy page says a day counter and the daily IP hash are deleted
 * after two days, "credits earned today" likewise, and that the ID clean-up is daily; `cron-budget.test.ts` pins each promise as
 * running on both day kinds, and `cron-trigger.test.ts` pins the trigger as daily):
 *   feedback purge (`purgeExpired`), raw events and the ID clean-up (`purgeEvents`, `purgePlayers`), the day counters (`purgeRateDays`
 *   and the accounts side's expiry batch, `accountExpiry`, which also holds the session, challenge and request-log deletes), and the
 *   admin view log (`sweepAdminViews`). Each is an idempotent DELETE or slice of what is already past its time: 24 statements at the
 *   worst (6 + 4 + 7 + 1 + 5 + 1), so the retention pass totals 26 with the trim's 2 and 27 with GH-2877's expired identity locks (retention pass only; a chat report's lines need no statement of their own, GH-2249). The main pass
 *   is the same 49 it always was: its account cron already starts with the same expiry batch, so it is not run twice.
 *
 * Each pass is metered on its own by `cron-budget.test.ts` and stays strictly under 50. The split is by `dayOf(now) % 2`, a pure
 * function of the clock: nothing is stored, so there is no state to lose, and a missed or doubled invocation cannot skip a pass for good
 * (the next day of that parity runs it).
 *
 * IDEMPOTENT AND ORDER-FREE. Every statement in either pass selects only rows that still need its work and leaves them in a state it
 * no longer selects, so a pass run twice, on the wrong day, or the retention pass before the main one, changes nothing the second
 * time and misses nothing (`privacy-request.test.ts` for the trim, `cron-budget.test.ts` for the passes). Rows the main pass touches
 * (a privacy request's contact and ids) are re-selected by the retention pass by the text and note they still hold.
 *
 * WHAT IS HALVED, honestly. Only what is not in the daily set now runs every other day, and none of it is sized by ingest:
 *   - `purgeDesyncs`, `purgeSnapMismatches`: one unbounded `DELETE` each of rows past 180 days, a handful a day; a day's delay changes
 *     nothing but the day a 180-day-old row goes (181, not 180).
 *   - the idle-member sweep: 20 members a run (`SWEEP_MEMBERS_PER_RUN`), so 10 a day on average where it was 20, against members idle
 *     for 36 months (`MEMBER_IDLE_DAYS`), of which there are none yet (the game's accounts began in 2026).
 *   - the tombstone reconcile: two pages of 1,000 keys (`RECONCILE_PAGES` x `LIST_PAGE`, GH-2310), acting on at most 180 live
 *     tombstones a run (`SCAN_LIVE_MAX`), every two days, against tombstones that last 90 days and are made at the rate of member
 *     deletions: the listing wraps inside 90 days while `keys / 2,000 + live / 40` is at most 45 runs (90,000 tombstones).
 * The feedback purge, whose slice IS sized by ingest (1,000 notes a run against the 500 a day the anonymous and global buckets admit,
 * and 30 a day more for privacy requests), is in the daily set for that reason, so it keeps its capacity. To rebalance, move a sweep
 * between the passes in `runCronPass`; never raise a slice past the budget.
 */
import type { Env } from './d1';
import { purgeEvents, purgePlayers } from './ingest';
import { purgeRateDays, dayOf } from './rate-day';
import { purgeExpired, purgePrivacyRequests } from './feedback-triage';
import { accountCron, accountExpiry } from './account/sweep';
import { sweepAdminViews } from './admin/view-sweep';
import { sweepQueueLocks } from './queue/lock-sweep';
import { statTotals } from './stat-day';
import { purgeDesyncs } from './match/desync-log';
import { purgeSnapMismatches } from './match/snap-mismatch-log';
import { errorSummary } from './match/error-summary';

export type CronPass = 'main' | 'retention';

/** Which pass a UTC day runs: odd days the retention pass, even days the main pass. */
export const passOf = (now: number): CronPass => (dayOf(now) % 2 === 1 ? 'retention' : 'main');

/** One sweep of a pass: its name, for the log, and its run. */
type Sweep = readonly [name: string, run: Promise<unknown>];

/**
 * Every sweep settled, then every failure logged by name, then the run failed (GH-2486). One failure rejects with one error, two or more with an
 * AggregateError of one per failure, whose message carries each one's, so a second failing sweep on the same day (a missed privacy
 * delete behind the first) still reaches the log. GH-2738: what is thrown is made here, from each reason's `errorSummary`, never the
 * reason itself: `scheduled()` does not catch, so the runtime logs it whole, and a sweep's reason can quote a stored value (a
 * corrupt KV cursor's `JSON.parse` failure quotes the member hashes in it).
 */
async function settleSweeps(sweeps: readonly Sweep[]): Promise<void> {
  const runs = await Promise.allSettled(sweeps.map(([, run]) => run));
  const named: string[] = [];
  runs.forEach((r, i) => {
    if (r.status === 'fulfilled') return;
    const name = sweeps[i][0];
    console.error(`cron: ${name} failed`, errorSummary(r.reason));
    named.push(`${name}: ${errorSummary(r.reason)}`);
  });
  if (named.length === 1) throw new Error(`cron: ${named[0]}`);
  if (named.length > 1) throw new AggregateError(named.map((n) => new Error(n)), `cron: ${named.length} sweeps failed -- ${named.join('; ')}`);
}

/** GH-3004: the hourly trigger (`triggers.crons` in wrangler.jsonc), which totals stored events for /stats and does nothing else. */
export const STAT_TOTALS_CRON = '43 * * * *';

/** One firing of a Cron Trigger. The hourly line is an invocation, and a budget, of its own; every other firing, one that
 *  names no line included, is the daily pass. */
export async function runCron(env: Env, now: number, cron: unknown): Promise<void> {
  if (cron === STAT_TOTALS_CRON) await settleSweeps(statTotals(env.DB, now));
  else await runCronPass(env, now, passOf(now));
}

/**
 * One pass, every sweep of it settled before any failure is raised (a missing table on one side must not keep the other's data, and a
 * failure still fails the run, as `scheduled()` always did). Each sweep is started here, in this order, before any is awaited.
 */
export async function runCronPass(env: Env, now: number, pass: CronPass): Promise<void> {
  const accountDb = env.ACCOUNTS;
  const tombs = env.ACCOUNT_TOMBSTONES;
  // The daily set, on BOTH passes: the telemetry side...
  const daily: Sweep[] = [
    ['purgeExpired', purgeExpired(env, now)],
    ['purgeEvents', purgeEvents(env.DB, now)],
    ['purgePlayers', purgePlayers(env.DB, now)],
    ['purgeRateDays', purgeRateDays(env.DB, now)],
  ];
  if (pass === 'retention') {
    // ...and the accounts side (its expiry batch carries the day counter, "credits earned today", and the sessions; the admin view log),
    // then the trim.
    // GH-2877: the identity locks past their term (one statement; the main pass has no room for it, so it runs here, every other day).
    if (accountDb !== undefined) daily.push(['accountExpiry', accountExpiry(accountDb, now)], ['sweepAdminViews', sweepAdminViews(accountDb, now)], ['sweepQueueLocks', sweepQueueLocks(accountDb, now)]);
    await settleSweeps([...daily, ['purgePrivacyRequests', purgePrivacyRequests(env, now)]]);
  } else {
    // GH-1432: the sweep and the reconciler share ONE member delete batch (a delete is 19 statements), and the reconciler's scan runs
    // even if the sweep fails. Every share of the 50 D1 queries an invocation may make is pinned by `cron-budget.test.ts`. A member
    // whose delete keeps failing is isolated by `accountCron`'s fallback (GH-1530), whose runs reject here while it is recorded, so it is seen.
    // `accountCron` starts with the same expiry batch `accountExpiry` is, so the main pass does not run it twice.
    const accounts: Sweep[] =
      accountDb !== undefined && tombs !== undefined ? [['accountCron', accountCron(accountDb, now, tombs)], ['sweepAdminViews', sweepAdminViews(accountDb, now)]] : [];
    await settleSweeps([...daily, ['purgeDesyncs', purgeDesyncs(env.DB, now)], ['purgeSnapMismatches', purgeSnapMismatches(env.DB, now)], ...accounts]);
  }
}
