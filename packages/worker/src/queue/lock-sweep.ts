/**
 * GH-2877: the cron drops an identity lock once its term has run (design section 7 item 3). One idempotent DELETE of rows that are already
 * ignored (the reads compare `until` to the clock), so a late or doubled run changes nothing a join can see. It runs in the RETENTION pass
 * (odd UTC days): the main pass's budget is 49 of 50 and has no room (`cron.ts`), so an expired row is gone within two days, which
 * `/privacy` says. Nothing reads or deletes any other table here, and no member is named: the table holds none.
 */
import type { D1Like } from '../d1';

/** Deletes locks whose `until` is at or before `now`; the cron ignores the count. */
export async function sweepQueueLocks(db: D1Like, now: number): Promise<void> {
  await db.prepare('DELETE FROM queue_lock WHERE until <= ?1').bind(now).run();
}
