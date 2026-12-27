/**
 * Daily write budgets in D1 (#559 M-3, M-4). Cloudflare's rate-limit
 * bindings count per minute and per location, which bounds a burst but not a
 * day; D1 Free allows 100,000 rows written a day across everything, so the
 * public endpoints also count their writes per day here, in `rate_day`.
 *
 * An IP is never stored. `ipKey` is HMAC-SHA256(salt, ip), with the salt
 * itself HMAC-SHA256(secret, "rl-ip-salt:<day>") -- a key derived each UTC
 * day from an existing Worker secret -- truncated to 128 bits. Without the
 * secret a row cannot be linked to an address, and a day's keys cannot be
 * linked to the next day's. The `ip` it hashes is `ipBudgetAddress(ip)`: an IPv4 address as is, an IPv6 one
 * reduced to its /64 (GH-2901), so a client that rotates addresses inside the /64 its provider gave it is one
 * address to every per-address day count (rooms, reports, accounts), not a new one per address.
 */
import type { D1Like, Env } from './d1';

export const DAY_MS = 86_400_000;
export const dayOf = (now: number): number => Math.floor(now / DAY_MS);
/** The wait a refusal by one of these counters answers: whole seconds to the next UTC midnight, at least 1. */
export const secondsToNextDay = (now: number): number => Math.max(1, Math.ceil((DAY_MS - (now % DAY_MS)) / 1000));

/** The secret the IP salt is derived from: the ticket secret, else the stats
 *  password. Null when neither is set; callers then skip their per-IP count
 *  (the per-minute binding still applies). */
export function ipSecret(env: Pick<Env, 'TICKET_SECRET' | 'STATS_PASSWORD'>): string | null {
  return env.TICKET_SECRET || env.STATS_PASSWORD || null;
}

async function hmac(key: string | Uint8Array<ArrayBuffer>, msg: string): Promise<Uint8Array<ArrayBuffer>> {
  const raw = typeof key === 'string' ? new TextEncoder().encode(key) : key;
  const k = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)));
}

/** The address a per-address count counts: an IPv4 address as is, an IPv6 one reduced to its /64 (one subscriber holds a whole
 *  /64, so per-address counting would be no limit). Anything unparseable is returned unchanged, and so is an address already
 *  reduced (its `/64` is not a group), so applying it twice is applying it once. `ipKey` applies it (GH-2901), and so does
 *  every per-minute rate-limit binding's key (GH-2906: the /stats login, feedback, crash, ingest, match, account, the queue). */
export function ipBudgetAddress(ip: string): string {
  if (!ip.includes(':')) return ip;
  const zone = ip.split('%')[0] ?? ip;
  const halves = zone.split('::');
  if (halves.length > 2) return ip;
  const head = halves[0] === '' ? [] : (halves[0] ?? '').split(':');
  const tail = halves.length === 2 && halves[1] !== '' ? (halves[1] ?? '').split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const groups = [...head, ...Array<string>(Math.max(fill, 0)).fill('0'), ...tail];
  if (groups.length < 4 || groups.some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g))) return ip;
  return groups.slice(0, 4).map((g) => g.toLowerCase().padStart(4, '0')).join(':') + '::/64';
}

export async function ipKey(secret: string, ip: string, now: number): Promise<string> {
  const salt = await hmac(secret, `rl-ip-salt:${dayOf(now)}`);
  const mac = await hmac(salt, ipBudgetAddress(ip));
  let bin = '';
  for (const b of mac.subarray(0, 16)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Counts one against `scope`/`key` for today; false, and nothing written,
 *  when today's count has already reached `cap`. One row written when it
 *  counts (the table is WITHOUT ROWID: no second index entry). */
export async function bump(db: D1Like, scope: string, key: string, now: number, cap: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO rate_day (scope, key, day, n) VALUES (?1, ?2, ?3, 1)
       ON CONFLICT (scope, key, day) DO UPDATE SET n = n + 1 WHERE rate_day.n < ?4
       RETURNING n`
    )
    .bind(scope, key, dayOf(now), cap)
    .first<{ n: number }>();
  return row !== null;
}

/** As `bump`, for a request that counts `amount` at once: all of it is counted, or none, when today's count and `amount` would pass
 *  `cap`, on the day's first count as on any later one. `amount` is at least 1. */
export async function bumpBy(db: D1Like, scope: string, key: string, now: number, cap: number, amount: number): Promise<boolean> {
  if (amount > cap) return false; // the statement's own test is on a count that exists: a day's first count is tested here
  const row = await db
    .prepare(
      `INSERT INTO rate_day (scope, key, day, n) VALUES (?1, ?2, ?3, ?5)
       ON CONFLICT (scope, key, day) DO UPDATE SET n = n + ?5 WHERE rate_day.n + ?5 <= ?4
       RETURNING n`
    )
    .bind(scope, key, dayOf(now), cap, amount)
    .first<{ n: number }>();
  return row !== null;
}

/** Today's count, without counting. */
export async function countToday(db: D1Like, scope: string, key: string, now: number): Promise<number> {
  const row = await db.prepare('SELECT n FROM rate_day WHERE scope = ? AND key = ? AND day = ?').bind(scope, key, dayOf(now)).first<{ n: number }>();
  return row?.n ?? 0;
}

/** One of today's counters and the count at which it refuses. */
export interface DayBudget {
  scope: string;
  key: string;
  cap: number;
  /** How much this request counts: 1 when left out. */
  amount?: number;
}

/** Today's count of each of `budgets`, as `c0`, `c1`, ... (null with no row), read in ONE statement of primary-key reads without
 *  counting. `also` adds columns to that statement, for a route with one more fact to read before it writes; `?1` in them is today. */
export async function countsToday(db: D1Like, budgets: readonly DayBudget[], now: number, also: readonly string[] = []): Promise<Record<string, number | string | null>> {
  const cols = budgets.map((_, i) => `(SELECT n FROM rate_day WHERE scope = ?${2 * i + 2} AND key = ?${2 * i + 3} AND day = ?1) AS c${i}`);
  const row = await db
    .prepare(`SELECT ${[...cols, ...also].join(', ')}`)
    .bind(dayOf(now), ...budgets.flatMap((b) => [b.scope, b.key]))
    .first<Record<string, number | string | null>>();
  return row ?? {};
}

/** Budget by budget, in the order given, in the counts `countsToday` read: true where that count has no room for what this
 *  request counts (GH-3129 asks which). */
export const spentFlags = (budgets: readonly DayBudget[], counts: Record<string, number | string | null>): boolean[] =>
  budgets.map((b, i) => Number(counts[`c${i}`] ?? 0) + (b.amount ?? 1) > b.cap);

/** True when any of `budgets` has no room for what this request counts, in the counts `countsToday` read. */
export const spentIn = (budgets: readonly DayBudget[], counts: Record<string, number | string | null>): boolean =>
  spentFlags(budgets, counts).some(Boolean);

/** True when any of `budgets` has no room today for what this request counts, read in ONE statement (a primary-key read each) without counting. A route asks this first, so
 *  a request any of them refuses writes nothing; `bumpAll` after it is still what holds each cap. */
export async function anySpent(db: D1Like, budgets: readonly DayBudget[], now: number): Promise<boolean> {
  return spentIn(budgets, await countsToday(db, budgets, now));
}

/** `anySpent`'s one statement, answered budget by budget, in the order given: true where that count has no room (GH-3129). */
export async function spentEach(db: D1Like, budgets: readonly DayBudget[], now: number): Promise<boolean[]> {
  return spentFlags(budgets, await countsToday(db, budgets, now));
}

/** Today's count of each of `budgets`, in order (0 with no row), in ONE statement (`countsToday`): the feedback intake's reader. */
export async function dayCounts(db: D1Like, budgets: readonly DayBudget[], now: number): Promise<number[]> {
  const read = await countsToday(db, budgets, now);
  return budgets.map((_, i) => Number(read[`c${i}`] ?? 0));
}

/** Counts the request against each of `budgets`, in order, stopping at the first that has no room: false then. */
export async function bumpAll(db: D1Like, budgets: readonly DayBudget[], now: number): Promise<boolean> {
  return (await firstFull(db, budgets, now)) === -1;
}

/** `bumpAll`, saying which: the index of the budget that had no room and stopped the counting, or -1 when every one was
 *  counted (GH-3129). */
export async function firstFull(db: D1Like, budgets: readonly DayBudget[], now: number): Promise<number> {
  for (const [i, b] of budgets.entries()) {
    const counted = b.amount === undefined ? bump(db, b.scope, b.key, now, b.cap) : bumpBy(db, b.scope, b.key, now, b.cap, b.amount);
    if (!(await counted)) return i;
  }
  return -1;
}

/** The statement the daily cron runs, bound to `dayOf(now) - 1`: counters older than yesterday go. `sweepAccounts` batches it. */
export const RATE_DAY_PURGE_SQL = 'DELETE FROM rate_day WHERE day < ?';

/** The daily cron: counters older than yesterday go. Returns the rows deleted. */
export async function purgeRateDays(db: D1Like, now: number): Promise<number> {
  const gone = await db.prepare(`${RATE_DAY_PURGE_SQL} RETURNING scope`).bind(dayOf(now) - 1).all<{ scope: string }>();
  return gone.results.length;
}
