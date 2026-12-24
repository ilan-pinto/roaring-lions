/**
 * The room budget breaker (GH-687 P0, design spec §3.1 and §3.2; the casual queue design's Q3, ruled by the lead for GH-2879).
 * The account holds about 37 busy 20-minute matches a day on Workers Free (rows written bind first), so a day's rooms are
 * COUNTED, and past a cap a new room is refused with a 503 before any Durable Object is reached.
 *
 * Who may take which places (GH-2879, the lead's 30 Nov ruling in the Q3 shape: "before strangers play, account holders are
 * exempt from the daily room cap, so guests cannot crowd out friend rooms"):
 *  - every room counts against the hard total, 37 (`ROOM_DAY_CAP`): Free's allowance is not negotiable;
 *  - a MEMBER's friend room (the session cookie names a member, `seatMemberOf`) is refused by that total and nothing else;
 *  - a GUEST's friend room and a PUBLIC room share the open places (`rooms/open` in the design: the sum of the two kinds'
 *    rows), 30 (`ROOM_DAY_OPEN_CAP`), with a sub-cap each: public 22
 *    (`ROOM_DAY_PUBLIC_CAP`, `rooms/public`) and guest 8 (`ROOM_DAY_GUEST_CAP`, `rooms/guest`), so three anonymous
 *    addresses cannot close the queue for the day, and guests and the queue together leave members at least 7 of the 37 (and
 *    30/37 of any lowered total, `roomCaps`).
 * The per-address cap (`rooms-ip`, 10) applies to every friend room, a member's included. A GUEST's friend room is held to a lower
 * one on the same row, 3 (`ROOM_DAY_GUEST_IP_CAP`, GH-2891), so one address cannot spend every one of the 8 guest places for the
 * day: it takes at most 3, and the other 5 stay for other guests. The row counts every friend room the address made, so a guest
 * behind an address that already made 3 rooms that day (as a member or a guest) is refused, and a member's 10 counts the guest
 * rooms made from that address just as it did before: members are held to exactly what GH-2879 ruled. Everyone behind one
 * address shares the 3: a carrier-grade NAT (a mobile network, a campus) gets 3 guest rooms a day, where it had 10.
 *
 * The counts are disjoint `rate_day` rows, one per kind (`rooms/public`, `rooms/guest`, `rooms/member`), so a room is ONE row:
 * one guarded statement admits it (`ADMIT_SQL`: its own row bumps only while its own cap, the open places' sum and the day's
 * total sum all have room) and one statement gives it back. That keeps a public mint at the one statement the queue's wake
 * budget was measured with (at most 34 D1 statements and 45 outside calls a wake, under Free's 50). One statement is atomic, so
 * two simultaneous creates cannot both take the last place. The per-address count (`rooms-ip`) comes first, as before. The day
 * is the UTC day. Nothing but a count is stored: no code, no player, no address.
 *
 * GH-2910: a PUBLIC mint also counts each seat's ADDRESS in the same statement (`PUBLIC_NET_ADMIT_SQL`, scope `queue-ip`, keyed by the
 * entry's `netKey`, the day's keyed hash of the address, the /64 for IPv6): the public row and the two address rows are written together
 * or not at all, so the address limit costs the wake no statement. An address row is a keyed hash and a number, never beside a member.
 *
 * Fails OPEN for a friend room, as the record breaker does (a PUBLIC mint passes `failClosed` and is REFUSED instead, holding nothing, GH-2892): with no accounts database bound, a failing one, or one slower than the timeout, a
 * room is admitted holding nothing and the fault is logged. A count that THREW gives back the address it had taken; a count
 * that TIMED OUT may still land after the room was admitted, and those places are then never given back (an over-count, the
 * safe direction). A budget that took the
 * game down with its own database would cost more than it saves.
 *
 * The caps are `vars`: a bad or missing value is the default, never zero, and no sub-cap is ever above the cap it sits under.
 */
import { bump, DAY_MS, dayOf, ipKey, ipSecret } from '../rate-day';
import type { Env } from '../d1';
import { errorSummary } from './error-summary';

/** The counters' scope in `rate_day`, and each kind's row. */
export const ROOM_BUDGET_SCOPE = 'rooms';
export const ROOM_PUBLIC_KEY = 'public';
export const ROOM_GUEST_KEY = 'guest';
export const ROOM_MEMBER_KEY = 'member';
/** The one row the budget kept before GH-2879, every room in it. It is never bumped now, but it is still summed into the
 *  day's total, so the day this ships cannot hand out a second 37 on top of the morning's rooms. Swept with every old day. */
export const ROOM_LEGACY_KEY = 'all';
/** The rows the day's total is the sum of, and the rows the open places (guests and the queue, Q3) are the sum of. A member's
 *  friend room is in the first and never in the second: that is the exemption. */
export const ROOM_TOTAL_KEYS: readonly string[] = [ROOM_PUBLIC_KEY, ROOM_GUEST_KEY, ROOM_MEMBER_KEY, ROOM_LEGACY_KEY];
export const ROOM_OPEN_KEYS: readonly string[] = [ROOM_PUBLIC_KEY, ROOM_GUEST_KEY];

/** The counter one address has: a day's rooms from one IP (hashed with a daily key, never stored as an address). */
export const ROOM_IP_SCOPE = 'rooms-ip';
/** An address may make this many versus rooms a day (default), so one client cannot spend the whole day's budget. */
export const ROOM_DAY_IP_CAP_DEFAULT = 10;
/** GH-3004: a member's friend rooms today, one row a member a day, keyed by the member id. */
export const ROOM_MEMBER_SCOPE = 'rooms-member';
/** GH-3004: a member may make this many friend rooms a day. */
export const ROOM_DAY_MEMBER_CAP = 5;
/** GH-2910: a public match's per-address count (one row an address a day, the key the entry's `netKey`). */
export const QUEUE_NET_SCOPE = 'queue-ip';
/** A guest's friend room is refused once its address has this many rooms today (default; GH-2891), so one address cannot spend
 *  all 8 guest places. `roomCaps` keeps it under the per-address cap and under the guest places. */
export const ROOM_DAY_GUEST_IP_CAP_DEFAULT = 3;
/** The longest the count may take before the room is admitted anyway, ms. */
export const ROOM_BUDGET_TIMEOUT_MS = 800;

/** The design bound is 37.6 busy matches a day on Free's row budget (spec §3.1, measured in PR 2131), so the cap is 37, not 38
 *  (38 ran about 1% over the allowance; GH-2154). Guests and the queue share 30 of them, public 22 and guest friend rooms 8
 *  (the casual queue design's Q3 and Q4, GH-2879). */
export const ROOM_DAY_CAP_DEFAULT = 37;
export const ROOM_DAY_OPEN_CAP_DEFAULT = 30;
export const ROOM_DAY_PUBLIC_CAP_DEFAULT = 22;
export const ROOM_DAY_GUEST_CAP_DEFAULT = 8;

/** Who a room is for, which decides the places it may take: a matchmaker's room, a guest's friend room, a member's friend room.
 *  `member` is only ever the session cookie's verdict (`seatMemberOf`), never a field of a request. */
export type RoomKind = 'public' | 'guest' | 'member';

const wholeOr = (v: string | undefined, dflt: number): number => {
  if (v === undefined || !/^[0-9]{1,6}$/.test(v)) return dflt;
  const n = Number(v);
  return n >= 1 ? n : dflt;
};

type CapEnv = Pick<Env, 'ROOM_DAY_CAP' | 'ROOM_DAY_OPEN_CAP' | 'ROOM_DAY_PUBLIC_CAP' | 'ROOM_DAY_GUEST_CAP' | 'ROOM_DAY_IP_CAP' | 'ROOM_DAY_GUEST_IP_CAP'>;
export interface RoomCaps { cap: number; openCap: number; publicCap: number; guestCap: number; ipCap: number; guestIpCap: number }

/** The caps in force. The guests' per-address cap is never above everyone's, and always under the guest places (one less,
 *  at least 1), whatever the vars say, so one address never takes them all while there are two. Neither sub-cap is above the
 *  open places, and the open places are never above 30/37 of the total (at
 *  least 1), so members keep their share of a LOWERED total too: an emergency `ROOM_DAY_CAP` of 20 leaves 16 open places and
 *  members 4, never 20 open and members none (the GH-2879 security read). */
export function roomCaps(env: CapEnv): RoomCaps {
  const cap = wholeOr(env.ROOM_DAY_CAP, ROOM_DAY_CAP_DEFAULT);
  const openCeiling = Math.max(1, Math.floor((cap * ROOM_DAY_OPEN_CAP_DEFAULT) / ROOM_DAY_CAP_DEFAULT));
  const openCap = Math.min(wholeOr(env.ROOM_DAY_OPEN_CAP, ROOM_DAY_OPEN_CAP_DEFAULT), openCeiling);
  const ipCap = wholeOr(env.ROOM_DAY_IP_CAP, ROOM_DAY_IP_CAP_DEFAULT);
  const guestCap = Math.min(wholeOr(env.ROOM_DAY_GUEST_CAP, ROOM_DAY_GUEST_CAP_DEFAULT), openCap);
  return {
    cap,
    openCap,
    publicCap: Math.min(wholeOr(env.ROOM_DAY_PUBLIC_CAP, ROOM_DAY_PUBLIC_CAP_DEFAULT), openCap),
    guestCap,
    ipCap,
    guestIpCap: Math.min(wholeOr(env.ROOM_DAY_GUEST_IP_CAP, ROOM_DAY_GUEST_IP_CAP_DEFAULT), ipCap, Math.max(1, guestCap - 1)),
  };
}

/** The row a room of this kind is counted in, and the caps its admission checks: its own cap (a member's is the total), whether
 *  it is one of the open places, and the total. */
export function roomRow(kind: RoomKind, caps: RoomCaps): { key: string; own: number; open: boolean } {
  if (kind === 'member') return { key: ROOM_MEMBER_KEY, own: caps.cap, open: false };
  return kind === 'public' ? { key: ROOM_PUBLIC_KEY, own: caps.publicCap, open: true } : { key: ROOM_GUEST_KEY, own: caps.guestCap, open: true };
}

/** The key lists are written into the SQL, so a key is a bare lower-case word or the module does not load. */
const inList = (keys: readonly string[]): string => keys.map((k) => {
  if (!/^[a-z]+$/.test(k)) throw new Error(`room budget: key ${JSON.stringify(k)} cannot be written into SQL`);
  return `'${k}'`;
}).join(', ');
const sumOf = (keys: readonly string[]): string => `(SELECT COALESCE(SUM(n), 0) FROM rate_day WHERE scope = ?1 AND day = ?3 AND key IN (${inList(keys)}))`;
/** Room left in the day's total and, for a guest's or a public room (?6 = 1), in the open places. */
const GUARD = `${sumOf(ROOM_TOTAL_KEYS)} < ?5 AND (?6 = 0 OR ${sumOf(ROOM_OPEN_KEYS)} < ?7)`;
/** ONE statement: the kind's row is made at 1, or bumped while under its own cap (?4), and only while the guard holds; no row
 *  back is a refusal, and a refusal writes nothing. (`INSERT ... SELECT` needs its own WHERE before an upsert clause; it is the
 *  guard, and a new row's own count, 0, is under any cap.) */
export const ADMIT_SQL = `INSERT INTO rate_day (scope, key, day, n) SELECT ?1, ?2, ?3, 1 WHERE ${GUARD}
       ON CONFLICT (scope, key, day) DO UPDATE SET n = n + 1 WHERE rate_day.n < ?4 AND ${GUARD}
       RETURNING n`;

/** GH-3004: a friend room's admission reads first, ONE statement writing nothing: the kind's own row, the open places' sum,
 *  the day's total and the member's own rooms today, judged by the caps `ADMIT_SQL` judges (`refusedBySums`) and
 *  `ROOM_DAY_MEMBER_CAP`, so a create the day refuses is refused before the address is bumped and writes no row. ?1 the rooms
 *  scope, ?2 the kind's key, ?3 the day, ?4 the member scope, ?5 the member ('' for a guest). The guarded bumps still decide a race. */
export const FRIEND_PRE_READ_SQL = `SELECT COALESCE((SELECT n FROM rate_day WHERE scope = ?1 AND key = ?2 AND day = ?3), 0) AS own,
       ${sumOf(ROOM_OPEN_KEYS)} AS open, ${sumOf(ROOM_TOTAL_KEYS)} AS total,
       COALESCE((SELECT n FROM rate_day WHERE scope = ?4 AND key = ?5 AND day = ?3), 0) AS mine`;

/** Whether the day's sums refuse a room of this row: its own cap, the open places when it takes one (a member's never does: it is
 *  refused by the total alone, GH-2879), and the total. The same three conditions as `ADMIT_SQL`. */
export function refusedBySums(sums: { own: number; open: number; total: number }, row: { own: number; open: boolean }, caps: RoomCaps): boolean {
  return sums.own >= row.own || (row.open && sums.open >= caps.openCap) || sums.total >= caps.cap;
}

/** GH-2910: a PUBLIC charge with both seats' address counts, ONE statement. The source is the public row and one `queue-ip` row a seat
 *  (a `UNION`, so two equal keys are one row); the WHERE is ADMIT_SQL's guard for the public row (its own cap ?4, the day's total ?5,
 *  the open places ?7) and each SEAT's address under its cap (?11): today's rows of its key AND of its key for the day before (?12, ?13,
 *  the entries' `netPrev`), so mints under yesterday's key after 00:00 count against a fresh entry of the same address (the Opus read's
 *  S1). The bump goes to the entry's own key. SQLite computes an `INSERT ... SELECT` that reads its own target before it writes a row, so
 *  the guard is read once, before any of the three is written: all of them are written, or none (pinned on SQLite by
 *  room-budget-nets.test.ts, "a charge one under every cap writes all three rows"). ?8 the address scope, ?9 and ?10 the seats' keys. */
const seatSum = (key: string, prev: string): string => `(SELECT COALESCE(SUM(n), 0) FROM rate_day WHERE scope = ?8 AND day = ?3 AND key IN (${key}, ${prev}))`;
export const PUBLIC_NET_ADMIT_SQL = `INSERT INTO rate_day (scope, key, day, n)
       SELECT s, k, ?3, 1 FROM (SELECT ?1 AS s, ?2 AS k UNION SELECT ?8, ?9 UNION SELECT ?8, ?10)
       WHERE COALESCE((SELECT n FROM rate_day WHERE scope = ?1 AND key = ?2 AND day = ?3), 0) < ?4 AND ${GUARD}
         AND ${seatSum('?9', '?12')} < ?11 AND ${seatSum('?10', '?13')} < ?11
       ON CONFLICT (scope, key, day) DO UPDATE SET n = n + 1
       RETURNING n`;
/** GH-2910: the public place and both address counts given back, ONE statement (a row at 0 is left alone). */
export const PUBLIC_NET_GIVE_BACK_SQL = 'UPDATE rate_day SET n = n - 1 WHERE day = ?3 AND n > 0 AND ((scope = ?1 AND key = ?2) OR (scope = ?4 AND key IN (?5, ?6)))';
/** GH-2910: why a charge was refused, ONE read: each seat's address count today (its key and its `netPrev`, as the guard sums them), and
 *  the three sums the guard refuses the public row on. ?1 the address scope, ?2 the day, ?3 to ?6 the keys, ?7 the rooms scope, ?8 the public key. */
const roomSum = (keys: readonly string[]): string => `(SELECT COALESCE(SUM(n), 0) FROM rate_day WHERE scope = ?7 AND day = ?2 AND key IN (${inList(keys)}))`;
export const PUBLIC_NET_READ_SQL = `SELECT (SELECT COALESCE(SUM(n), 0) FROM rate_day WHERE scope = ?1 AND day = ?2 AND key IN (?3, ?5)) AS a,
       (SELECT COALESCE(SUM(n), 0) FROM rate_day WHERE scope = ?1 AND day = ?2 AND key IN (?4, ?6)) AS b,
       COALESCE((SELECT n FROM rate_day WHERE scope = ?7 AND key = ?8 AND day = ?2), 0) AS p,
       ${roomSum(ROOM_OPEN_KEYS)} AS o, ${roomSum(ROOM_TOTAL_KEYS)} AS t`;

/** Seconds to the next 00:00 UTC, for `Retry-After`. */
export const secondsToReset = (now: number): number => Math.max(1, Math.ceil(((dayOf(now) + 1) * DAY_MS - now) / 1000));

type BudgetEnv = Pick<Env, 'ACCOUNTS' | 'TICKET_SECRET' | 'STATS_PASSWORD'> & CapEnv;

/** What a counted room actually holds, so a failed create gives back exactly that and no more (GH-2457): `key` is the `rooms`
 *  row it bumped, `ip` the address key only when the address was bumped. A fail-open admission holds neither. */
export interface RoomTicket { ip: string | null; key: string | null;
  /** GH-3004: the member whose day count was bumped, when it was. */
  member?: string;
  /** GH-2910: the two seats' address keys a public charge counted with it (`PUBLIC_NET_ADMIT_SQL`), held in memory only. */
  nets?: readonly [string, string] }

/** GH-2910: a public mint's seats, by address: their day keys (`netKey`, which the charge bumps), the same addresses' keys for the day
 *  before (`netPrev`, summed with them), and the limit an address has. */
export interface PublicNets { keys: readonly [string, string]; prev: readonly [string, string]; cap: number }

const NONE: RoomTicket = { ip: null, key: null };

/** An admission's answer. GH-3004: `refused` says which limit refused a friend room, for the player's message: `mine` the
 *  member's own (`ROOM_DAY_MEMBER_CAP`), `share` the kind's own share or the open places while the day's total has room (a
 *  member's room would still be made), `day` the day's rooms otherwise. Absent on any other refusal (an address's count), which
 *  keeps today's answer. */
export interface Admission { ok: boolean; ticket: RoomTicket; failed?: true; refused?: 'mine' | 'share' | 'day' }

/**
 * Counts one room against today and answers whether it may be made, and what to give back if the create then fails.
 * The address first (so one client cannot spend the day's places; a guest's at its own lower cap, the same one statement), then
 * the kind's row under every cap at once (`ADMIT_SQL`);
 * a refused room gives the address back and holds nothing. The whole thing gives up after `ROOM_BUDGET_TIMEOUT_MS` and admits
 * (a slow database never holds a create).
 */
export async function admitRoom(env: BudgetEnv, kind: RoomKind, now: number, ip?: string, opts: { failClosed?: boolean; nets?: PublicNets; member?: string } = {}): Promise<Admission> {
  const db = env.ACCOUNTS;
  // GH-2892 (casual queue design 3.4): `failClosed` is a PUBLIC mint's. An object that mints for a queue of up to 500 must not read "the count
  // timed out" as "admit": the moment D1 is over its write quota is the moment the count throws. A missing database, a throw (the address's count
  // or `ADMIT_SQL`) and a timeout are then a REFUSAL that says so (`failed`), holding nothing: what was taken is given back, and a count that
  // lands AFTER a timeout is given back when it does. A friend room keeps the fail-open path below.
  const closed = opts.failClosed === true;
  const failing = { ok: false, ticket: NONE, failed: true } as const;
  if (db === undefined) return closed ? failing : { ok: true, ticket: NONE };
  const caps = roomCaps(env);
  const row = roomRow(kind, caps);
  const nets = opts.nets;
  // GH-2910: the address counts ride only on a public charge that fails closed; an empty key would be one shared count, so it is refused.
  if (nets !== undefined && (kind !== 'public' || !closed || [...nets.keys, ...nets.prev].some((k) => k === ''))) return failing;
  const work = (async (): Promise<Admission> => {
    if (nets !== undefined) {
      const got = await db.prepare(PUBLIC_NET_ADMIT_SQL).bind(ROOM_BUDGET_SCOPE, row.key, dayOf(now), row.own, caps.cap, 1, caps.openCap, QUEUE_NET_SCOPE, nets.keys[0], nets.keys[1], nets.cap, nets.prev[0], nets.prev[1]).first<{ n: number }>();
      return got !== null ? { ok: true, ticket: { ip: null, key: row.key, nets: nets.keys } } : { ok: false, ticket: NONE };
    }
    // GH-3004: the day's sums first, so a refusal writes nothing; inside `work`, so a throw or the timeout takes the paths below.
    // GH-3004: a member's own rooms today are counted too; the member is the session cookie's, never a field of a request.
    const member = kind === 'member' && opts.member !== undefined && opts.member !== '' ? opts.member : null;
    const sums = await db.prepare(FRIEND_PRE_READ_SQL).bind(ROOM_BUDGET_SCOPE, row.key, dayOf(now), ROOM_MEMBER_SCOPE, member ?? '').first<{ own: number; open: number; total: number; mine: number }>();
    if (sums !== null && refusedBySums(sums, row, caps)) return { ok: false, ticket: NONE, refused: sums.total < caps.cap ? 'share' : 'day' };
    if (sums !== null && member !== null && sums.mine >= ROOM_DAY_MEMBER_CAP) return { ok: false, ticket: NONE, refused: 'mine' };
    let held: string | null = null;
    const secret = ipSecret(env);
    if (secret !== null && ip !== undefined && ip !== '') {
      held = await ipKey(secret, ip, now);
      if (!(await bump(db, ROOM_IP_SCOPE, held, now, kind === 'guest' ? caps.guestIpCap : caps.ipCap))) return { ok: false, ticket: NONE };
    }
    if (member !== null && !(await bump(db, ROOM_MEMBER_SCOPE, member, now, ROOM_DAY_MEMBER_CAP))) {
      if (held !== null) await giveBack(db, ROOM_IP_SCOPE, held, now);
      return { ok: false, ticket: NONE, refused: 'mine' };
    }
    const mine = member === null ? {} : { member };
    const giveBackMember = async (): Promise<void> => { if (member !== null) await giveBack(db, ROOM_MEMBER_SCOPE, member, now); };
    let counted: boolean;
    try {
      counted = (await db.prepare(ADMIT_SQL).bind(ROOM_BUDGET_SCOPE, row.key, dayOf(now), row.own, caps.cap, row.open ? 1 : 0, caps.openCap).first<{ n: number }>()) !== null;
    } catch (e) {
      // GH-2457: the address was counted and the day's count threw. Give the address back (best effort), then admit fail-open holding nothing.
      console.error(`room budget: total count failed, room ${closed ? 'refused' : 'admitted'}`, errorSummary(e));
      if (held !== null) await giveBack(db, ROOM_IP_SCOPE, held, now).catch((g: unknown) => console.error('room budget: address give-back failed', errorSummary(g)));
      await giveBackMember().catch((g: unknown) => console.error('room budget: member give-back failed', errorSummary(g)));
      return closed ? failing : { ok: true, ticket: NONE };
    }
    if (counted) return { ok: true, ticket: { ip: held, key: row.key, ...mine } };
    if (held !== null) await giveBack(db, ROOM_IP_SCOPE, held, now);
    await giveBackMember();
    return { ok: false, ticket: NONE, refused: 'day' };
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Admission>((resolve) => { timer = setTimeout(() => { console.error(`room budget: count timed out, room ${closed ? 'refused' : 'admitted'}`); resolve(closed ? failing : { ok: true, ticket: NONE }); }, ROOM_BUDGET_TIMEOUT_MS); });
  // A closed count that LANDS after its timeout holds a place for a room that was refused: it is given back when it does.
  const late = (): void => { if (closed) void work.then((r) => (r.ok ? refundRoom(env, r.ticket, now) : undefined), () => undefined); };
  try {
    const res = await Promise.race([work, timeout]);
    if (res.failed === true) late();
    return res;
  } catch (e) {
    console.error(`room budget: count failed, room ${closed ? 'refused' : 'admitted'}`, errorSummary(e));
    late();
    return closed ? failing : { ok: true, ticket: NONE };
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
    if (t.nets !== undefined && t.key !== null) await db.prepare(PUBLIC_NET_GIVE_BACK_SQL).bind(ROOM_BUDGET_SCOPE, t.key, dayOf(now), QUEUE_NET_SCOPE, t.nets[0], t.nets[1]).run();
    else if (t.key !== null) await giveBack(db, ROOM_BUDGET_SCOPE, t.key, now);
    if (t.ip !== null) await giveBack(db, ROOM_IP_SCOPE, t.ip, now);
    if (t.member !== undefined) await giveBack(db, ROOM_MEMBER_SCOPE, t.member, now);
  } catch (e) {
    console.error('room budget: refund failed', errorSummary(e));
  }
}

/** GH-2910: why a public charge was refused, ONE read: which seat's address is at its limit (`over`, by seat), and whether the public
 *  places are full (`full`: the public row, the open places or the day's total at its cap). Neither means the counts moved between the
 *  charge and this read (a late charge given back meanwhile): the caller requeues rather than closing anyone. Throws on a database error. */
export async function netsOver(env: Pick<Env, 'ACCOUNTS'> & CapEnv, now: number, nets: PublicNets): Promise<{ over: [boolean, boolean]; full: boolean }> {
  const db = env.ACCOUNTS;
  if (db === undefined) throw new Error('no accounts database');
  const r = await db.prepare(PUBLIC_NET_READ_SQL).bind(QUEUE_NET_SCOPE, dayOf(now), nets.keys[0], nets.keys[1], nets.prev[0], nets.prev[1], ROOM_BUDGET_SCOPE, ROOM_PUBLIC_KEY).first<{ a: number; b: number; p: number; o: number; t: number }>();
  if (r === null) throw new Error('the address counts read no row');
  const caps = roomCaps(env);
  return { over: [r.a >= nets.cap, r.b >= nets.cap], full: r.p >= caps.publicCap || r.o >= caps.openCap || r.t >= caps.cap };
}
