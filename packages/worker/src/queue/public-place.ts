/**
 * GH-2892 (casual queue design sections 3.4 and 6): where the day's PUBLIC places live in `rate_day`, in one place, so the three
 * things that touch them cannot name different rows: the upgrade's cap read (`eligibility.ts`), the mint's charge (`match/room-budget.ts`,
 * `admitRoom(.., 'public', .., { failClosed: true })`, GH-2879's `ADMIT_SQL`) and the refund of a place a room never used (`refundPublicPlace`).
 *
 * A public room is the `rooms/public` row (GH-2879). `ADMIT_SQL` admits it only while that row is under `publicCap` (22), the open places
 * (`public` + `guest`) are under `openCap` (30) and the day's total (every row, the legacy `all` included) is under `cap` (37). The door
 * reads the same three sums in the eligibility statement (`publicCapReached`), so it never admits a join the mint would certainly refuse.
 */
import type { D1Like } from '../d1';
import { QUEUE_NET_SCOPE, ROOM_BUDGET_SCOPE, ROOM_OPEN_KEYS, ROOM_PUBLIC_KEY, ROOM_TOTAL_KEYS, roomCaps } from '../match/room-budget';

export const PUBLIC_PLACE_SCOPE = ROOM_BUDGET_SCOPE;
export const PUBLIC_PLACE_KEY = ROOM_PUBLIC_KEY;
/** GH-2910: an address's public matches today, one row a day key (the mint's charge writes it; the eligibility statement reads it). */
export const PUBLIC_NET_SCOPE = QUEUE_NET_SCOPE;
/** The rows the open places and the day's total are summed over (bound into the eligibility statement as JSON arrays). */
export const OPEN_PLACE_KEYS: readonly string[] = ROOM_OPEN_KEYS;
export const TOTAL_PLACE_KEYS: readonly string[] = ROOM_TOTAL_KEYS;

/** What the day has spent: the public row, the open places and the total. */
export interface PlacesToday { publicN: number; openN: number; totalN: number }

/** True when `ADMIT_SQL` would refuse a public room now: any of the three caps is full. */
export function publicCapReached(env: Parameters<typeof roomCaps>[0], used: PlacesToday): boolean {
  const caps = roomCaps(env);
  return used.publicN >= caps.publicCap || used.openN >= caps.openCap || used.totalN >= caps.cap;
}

/** Gives one place back to the UTC day it was charged to (`day`, the mint's), never today's: a room minted at 23:50 and found over at
 *  00:20 returns its place to the day that spent it. A row already gone or at 0 is left alone (`n > 0`). Throws on a database error. */
export async function refundPublicPlace(db: D1Like, day: number): Promise<void> {
  await db.prepare('UPDATE rate_day SET n = n - 1 WHERE scope = ?1 AND key = ?2 AND day = ?3 AND n > 0').bind(PUBLIC_PLACE_SCOPE, PUBLIC_PLACE_KEY, day).run();
}
