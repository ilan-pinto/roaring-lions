/**
 * The room budget breaker (GH-687 P0, design spec §3.1 and §3.2). The account holds about 38 busy 20-minute matches a day on
 * Workers Free (rows written bind first), friend rooms included, so a day's rooms are COUNTED, and past the cap a new room is
 * refused with a 503 before any Durable Object is reached. A PUBLIC room (one a matchmaker mints, P1) is refused at a lower
 * count than a friend room, so friend rooms keep the last of the budget.
 *
 * The count is one `rate_day` row (`rooms`/`all`) in the accounts database, bumped by the existing atomic `bump`, so two
 * simultaneous creates cannot both take the last place. The day is the UTC day. Nothing but a count is stored: no code, no
 * player, no address.
 *
 * Fails OPEN, as the record breaker does: with no accounts database bound, or a failing one, a room is admitted and the fault
 * is logged. A budget that took the game down with its own database would cost more than it saves.
 *
 * The caps are `vars` (`ROOM_DAY_CAP`, `ROOM_DAY_PUBLIC_CAP`): a bad or missing value is the default, never zero.
 */
import { bump, DAY_MS, dayOf } from '../rate-day';
import type { Env } from '../d1';

/** The counter's place in `rate_day`. */
export const ROOM_BUDGET_SCOPE = 'rooms';
export const ROOM_BUDGET_KEY = 'all';

/** About 38 busy matches fit Free's row budget a day (spec §3.1); public rooms stop at 30 of them. */
export const ROOM_DAY_CAP_DEFAULT = 38;
export const ROOM_DAY_PUBLIC_CAP_DEFAULT = 30;

export type RoomKind = 'friend' | 'public';

const wholeOr = (v: string | undefined, dflt: number): number => {
  if (v === undefined || !/^[0-9]{1,6}$/.test(v)) return dflt;
  const n = Number(v);
  return n >= 1 ? n : dflt;
};

/** The caps in force. The public cap is never above the total. */
export function roomCaps(env: Pick<Env, 'ROOM_DAY_CAP' | 'ROOM_DAY_PUBLIC_CAP'>): { cap: number; publicCap: number } {
  const cap = wholeOr(env.ROOM_DAY_CAP, ROOM_DAY_CAP_DEFAULT);
  return { cap, publicCap: Math.min(wholeOr(env.ROOM_DAY_PUBLIC_CAP, ROOM_DAY_PUBLIC_CAP_DEFAULT), cap) };
}

/** Seconds to the next 00:00 UTC, for `Retry-After`. */
export const secondsToReset = (now: number): number => Math.max(1, Math.ceil(((dayOf(now) + 1) * DAY_MS - now) / 1000));

/** Counts one room against today and answers whether it may be made. A refused room counts nothing. */
export async function admitRoom(env: Pick<Env, 'ACCOUNTS' | 'ROOM_DAY_CAP' | 'ROOM_DAY_PUBLIC_CAP'>, kind: RoomKind, now: number): Promise<boolean> {
  const db = env.ACCOUNTS;
  if (db === undefined) return true;
  const { cap, publicCap } = roomCaps(env);
  try {
    return await bump(db, ROOM_BUDGET_SCOPE, ROOM_BUDGET_KEY, now, kind === 'public' ? publicCap : cap);
  } catch (e) {
    console.error('room budget: count failed, room admitted', e instanceof Error ? e.message : String(e));
    return true;
  }
}
