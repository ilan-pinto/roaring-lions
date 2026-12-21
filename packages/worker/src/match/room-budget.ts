/**
 * The room budget breaker (GH-687 P0, design spec §3.1 and §3.2). The account holds about 37 busy 20-minute matches a day on
 * Workers Free (rows written bind first), friend rooms included, so a day's rooms are COUNTED, and past the cap a new room is
 * refused with a 503 before any Durable Object is reached. A PUBLIC room (one a matchmaker mints, P1) is refused at a lower
 * count than a friend room, so friend rooms keep the last of the budget.
 *
 * The count is one `rate_day` row (`rooms`/`all`) in the accounts database, bumped by the existing atomic `bump`, so two
 * simultaneous creates cannot both take the last place. The day is the UTC day. Nothing but a count is stored: no code, no
 * player, no address.
 *
 * Fails OPEN, as the record breaker does: with no accounts database bound, a failing one, or one slower than the timeout, a room is admitted and
 * the fault is logged. A budget that took the game down with its own database would cost more than it saves.
 *
 * The caps are `vars` (`ROOM_DAY_CAP`, `ROOM_DAY_PUBLIC_CAP`): a bad or missing value is the default, never zero.
 */
import { bump, DAY_MS, dayOf, ipKey, ipSecret } from '../rate-day';
import type { Env } from '../d1';
import { errorSummary } from './error-summary';

/** The counter's place in `rate_day`. */
export const ROOM_BUDGET_SCOPE = 'rooms';
export const ROOM_BUDGET_KEY = 'all';

/** The counter one address has: a day's rooms from one IP (hashed with a daily key, never stored as an address). */
export const ROOM_IP_SCOPE = 'rooms-ip';
/** An address may make this many versus rooms a day (default), so one client cannot spend the whole day's budget. */
export const ROOM_DAY_IP_CAP_DEFAULT = 10;
/** The longest the count may take before the room is admitted anyway, ms. */
export const ROOM_BUDGET_TIMEOUT_MS = 800;

/** The design bound is 37.6 busy matches a day on Free's row budget (spec §3.1, measured in PR 2131), so the cap is 37, not 38
 *  (38 ran about 1% over the allowance; GH-2154); public rooms stop at 30 of them. */
export const ROOM_DAY_CAP_DEFAULT = 37;
export const ROOM_DAY_PUBLIC_CAP_DEFAULT = 30;

export type RoomKind = 'friend' | 'public';

const wholeOr = (v: string | undefined, dflt: number): number => {
  if (v === undefined || !/^[0-9]{1,6}$/.test(v)) return dflt;
  const n = Number(v);
  return n >= 1 ? n : dflt;
};

/** The caps in force. The public cap is never above the total. */
export function roomCaps(env: Pick<Env, 'ROOM_DAY_CAP' | 'ROOM_DAY_PUBLIC_CAP' | 'ROOM_DAY_IP_CAP'>): { cap: number; publicCap: number; ipCap: number } {
  const cap = wholeOr(env.ROOM_DAY_CAP, ROOM_DAY_CAP_DEFAULT);
  return { cap, publicCap: Math.min(wholeOr(env.ROOM_DAY_PUBLIC_CAP, ROOM_DAY_PUBLIC_CAP_DEFAULT), cap), ipCap: wholeOr(env.ROOM_DAY_IP_CAP, ROOM_DAY_IP_CAP_DEFAULT) };
}

/** Seconds to the next 00:00 UTC, for `Retry-After`. */
export const secondsToReset = (now: number): number => Math.max(1, Math.ceil(((dayOf(now) + 1) * DAY_MS - now) / 1000));

type BudgetEnv = Pick<Env, 'ACCOUNTS' | 'ROOM_DAY_CAP' | 'ROOM_DAY_PUBLIC_CAP' | 'ROOM_DAY_IP_CAP' | 'TICKET_SECRET' | 'STATS_PASSWORD'>;

/** What a counted room actually holds, so a failed create gives back exactly that and no more (GH-2457): `total` is true only when
 *  the day's total was bumped, `ip` is the address key only when the address was bumped. A fail-open admission holds neither. */
export interface RoomTicket { ip: string | null; total: boolean }

/**
 * Counts one room against today and answers whether it may be made, and what to give back if the create then fails.
 * Two counts, the address's first (so one client cannot spend the day's places) then the day's total; a refused room counts
 * nothing at the total. The whole thing gives up after `ROOM_BUDGET_TIMEOUT_MS` and admits (a slow database never holds a create).
 */
export async function admitRoom(env: BudgetEnv, kind: RoomKind, now: number, ip?: string, opts: { failClosed?: boolean } = {}): Promise<{ ok: boolean; ticket: RoomTicket; failed?: true }> {
  const none: RoomTicket = { ip: null, total: false };
  const db = env.ACCOUNTS;
  // GH-2892 (casual queue design 3.4): `failClosed` is a PUBLIC mint's. An object that mints for a queue of up to 500 must not read "the
  // count timed out" as "admit": the moment D1 is over its write quota is the moment the count throws. A refusal for that cause says so (`failed`).
  const failing = { ok: false, ticket: none, failed: true } as const;
  if (db === undefined) return opts.failClosed === true ? failing : { ok: true, ticket: none };
  const { cap, publicCap, ipCap } = roomCaps(env);
  const work = (async (): Promise<{ ok: boolean; ticket: RoomTicket; failed?: true }> => {
    let held: string | null = null;
    const secret = ipSecret(env);
    if (secret !== null && ip !== undefined && ip !== '') {
      held = await ipKey(secret, ip, now);
      if (!(await bump(db, ROOM_IP_SCOPE, held, now, ipCap))) return { ok: false, ticket: none };
    }
    let counted: boolean;
    try {
      counted = await bump(db, ROOM_BUDGET_SCOPE, ROOM_BUDGET_KEY, now, kind === 'public' ? publicCap : cap);
    } catch (e) {
      // GH-2457: the address was counted and the total threw. Give the address back (best effort), then admit fail-open holding nothing.
      console.error('room budget: total count failed, room admitted', errorSummary(e));
      if (held !== null) await giveBack(db, ROOM_IP_SCOPE, held, now).catch((g: unknown) => console.error('room budget: address give-back failed', errorSummary(g)));
      return opts.failClosed === true ? failing : { ok: true, ticket: none };
    }
    if (counted) return { ok: true, ticket: { ip: held, total: true } };
    if (held !== null) await giveBack(db, ROOM_IP_SCOPE, held, now);
    return { ok: false, ticket: none };
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ ok: boolean; ticket: RoomTicket; failed?: true }>((resolve) => { timer = setTimeout(() => { console.error(`room budget: count timed out, room ${opts.failClosed === true ? 'refused' : 'admitted'}`); resolve(opts.failClosed === true ? failing : { ok: true, ticket: none }); }, ROOM_BUDGET_TIMEOUT_MS); });
  try {
    return await Promise.race([work, timeout]);
  } catch (e) {
    console.error(`room budget: count failed, room ${opts.failClosed === true ? 'refused' : 'admitted'}`, errorSummary(e));
    return opts.failClosed === true ? failing : { ok: true, ticket: none };
  } finally {
    clearTimeout(timer);
  }
}

const GIVE_BACK_SQL = 'UPDATE rate_day SET n = n - 1 WHERE scope = ?1 AND key = ?2 AND day = ?3 AND n > 0';
async function giveBack(db: NonNullable<Env['ACCOUNTS']>, scope: string, key: string, now: number): Promise<void> {
  await db.prepare(GIVE_BACK_SQL).bind(scope, key, dayOf(now)).run();
}

/** A create that failed after its room was counted (the relay answered an error, or every code was taken) gives back what it counted: a fail-open admission counted nothing and gives nothing back (GH-2457).
 *  Best effort: a failing database loses at most one place and says so. */
export async function refundRoom(env: Pick<Env, 'ACCOUNTS'>, t: RoomTicket, now: number): Promise<void> {
  const db = env.ACCOUNTS;
  if (db === undefined) return;
  try {
    if (t.total) await giveBack(db, ROOM_BUDGET_SCOPE, ROOM_BUDGET_KEY, now);
    if (t.ip !== null) await giveBack(db, ROOM_IP_SCOPE, t.ip, now);
  } catch (e) {
    console.error('room budget: refund failed', errorSummary(e));
  }
}
