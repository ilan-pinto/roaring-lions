/** The admin page's constants (GH-695, spec 2026-11-14-admin-account-page-design.md D2, D5, D10). */

/** D2.7: a write body is at most 2 KiB. */
export const ADMIN_BODY_MAX_BYTES = 2048;
/** D10: day caps in the accounts `rate_day`, global (key ''). */
export const ADMIN_READS_PER_DAY = 500;
export const ADMIN_WRITES_PER_DAY = 50;
/** D5: a display-name search needs this many code points, and lists at most this many members. */
export const FIND_NAME_MIN = 3;
export const FIND_NAME_MAX = 20;
export const FIND_MAX = 20;
/** D6: journal rows a page. */
export const JOURNAL_PAGE = 50;
/** D7.3, D10: a coin write moves at most this many coins, and at most this many may be granted a day (positive deltas). */
export const ADMIN_COINS_PER_ACTION = 100_000;
export const ADMIN_COINS_GRANTED_PER_DAY = 250_000;
/**
 * D8 as GH-1680 C7 builds it (the spec's Q2 default): a credit correction moves at most this many credits, and the
 * balance stays within `brigade_state`'s own CHECK (`0005_credits.sql`: BETWEEN 0 AND 10000000; pinned by a test that
 * reads the migration). Outside it the route answers 409 `range` before any write, as the coin route does: a CHECK trip
 * is reserved for the revision guard.
 */
export const ADMIN_CREDITS_PER_ACTION = 100_000;
export const CREDITS_BALANCE_MAX = 10_000_000;
/** D7.1: the reason is 8 to 200 characters after cleaning. */
export const REASON_MIN = 8;
export const REASON_MAX = 200;
/** GH-2877: an identity lock's term in days, the default for a first lock (design Q9: 30) and the longest an admin may set. */
export const LOCK_DAYS_DEFAULT = 30;
export const LOCK_DAYS_MAX = 365;
