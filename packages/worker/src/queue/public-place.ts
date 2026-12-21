/**
 * GH-2892 (casual queue design sections 3.4 and 6): where the day's PUBLIC places live in `rate_day`, in one place, so the three
 * things that touch them cannot name different rows: the upgrade's cap read (`eligibility.ts`), the mint's charge (`match/room-budget.ts`,
 * `admitRoom(.., 'public', .., { failClosed: true })`) and the refund of a place a room never used (`refundPublicPlace`).
 *
 * THIS BASE counts a public room in `rooms/all` against `roomCaps(env).publicCap`. GH-2879 (PR 2890) moves it to its own row,
 * `rooms/public`, against 22: when that lands, `PUBLIC_PLACE_KEY` becomes `ROOM_PUBLIC_KEY` (a one-line change, and `ROOM_BUDGET_KEY` no
 * longer exists there, so the build says so) and the test `public-place.test.ts` ("the cap read, the charge and the refund name ONE row")
 * stays the guard that all three still agree.
 */
import type { D1Like } from '../d1';
import { ROOM_BUDGET_KEY, ROOM_BUDGET_SCOPE, roomCaps } from '../match/room-budget';

export const PUBLIC_PLACE_SCOPE = ROOM_BUDGET_SCOPE;
export const PUBLIC_PLACE_KEY = ROOM_BUDGET_KEY;

/** The public places a day, from the same caps `admitRoom` enforces. */
export const publicCapOf = (env: Parameters<typeof roomCaps>[0]): number => roomCaps(env).publicCap;

/** Gives one place back to the UTC day it was charged to (`day`, the mint's), never today's: a room minted at 23:50 and found over at
 *  00:20 returns its place to the day that spent it. A row already gone or at 0 is left alone (`n > 0`). Throws on a database error. */
export async function refundPublicPlace(db: D1Like, day: number): Promise<void> {
  await db.prepare('UPDATE rate_day SET n = n - 1 WHERE scope = ?1 AND key = ?2 AND day = ?3 AND n > 0').bind(PUBLIC_PLACE_SCOPE, PUBLIC_PLACE_KEY, day).run();
}
