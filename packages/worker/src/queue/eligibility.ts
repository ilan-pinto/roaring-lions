/**
 * GH-687 slice 1 (casual queue design sections 2.2 and 7 item 5): the ONE statement that decides whether a member may queue and
 * what the entry carries. It reads, for the member the session cookie named:
 *   - the account age (`member.created_at`): under 24 hours is `closed{new}`;
 *   - tester status (`queue_tester`): while the switch reads `testers`, a non-tester is `closed{switch}`;
 *   - the member's AGREED versus record, as `memberRecord` counts it (`match_seat` joined to `match_record` with `agreed = 1`):
 *     games and wins decide the newcomer pool; the same three counts are the seat's `SeatMemberInfo.record`, so the record is
 *     read once;
 *   - the service record in credits, `brigade_state.paid` (the server-held lifetime best of each mission) or, when the member has
 *     no such row (credits closed), the stored campaign's brigade `paid`, summed in SQL and cut into bands 0 to 4 here;
 *   - the identity fields of `SeatMemberInfo` (public id, display name, show-record).
 * GH-2715 (F3 of the PR 2697 read): a `brigade_state.paid` that is not a JSON object is the GH-2482 contract's unreadable row
 * (`BrigadeUnreadable`, as every account route reads it), not "no credits": the same statement says so (`paid_unreadable`, the
 * column's length, or NULL for a good column or no row; `paid` is NOT NULL, so a bad one always has a length), and the join is refused `unavailable` (`upgrade.ts` fails closed),
 * logged with the member, the column and its length, never its text. The stored campaign's brigade, read only when there is no
 * row, stays as it was: a malformed one reads as band 0.
 * GH-2877 (slice 4): the identity lock. The Worker computes the member's lock keys from the identity rows (`lock-key.ts`, one read and one HMAC
 * each) and binds them here as a JSON array (?2), with the time (?3); `locked` is whether any key has an unexpired `queue_lock` row. No keys,
 * no lock read: `[]` matches nothing. The statement stays ONE, so the upgrade stays inside its seven.
 * GH-2892 (slice 2): the day's public places used (`public_n`, `open_n`, `total_n`: the public row, the open places and the day's total in `rate_day`, the three sums `ADMIT_SQL` admits on, named in `public-place.ts`) ride in the same statement (?4 scope, ?5 key, ?6 day, ?7 and ?8 the open and total keys as JSON), so the
 * upgrade can say `closed{cap, until}` before the object is reached and the statement is still ONE.
 * GH-2910: the address's public matches today (`net_n`, the `queue-ip` rows of the entry's two day keys, ?9 scope, ?10 `netKey`, ?11 `netPrev`,
 * summed over today: a room minted after 00:00 UTC for an entry that joined before it is counted under yesterday's key) ride in it too, so
 * the upgrade says `closed{daily, until}` before the object is reached. Still ONE statement.
 */
import type { D1Like } from '../d1';
import { BrigadeUnreadable } from '../account/credit';
import type { SeatMemberInfo } from '../account/seat-member';
import { QUEUE_LIMITS } from './protocol';
import { dayOf } from '../rate-day';
import { OPEN_PLACE_KEYS, PUBLIC_NET_SCOPE, PUBLIC_PLACE_KEY, PUBLIC_PLACE_SCOPE, TOTAL_PLACE_KEYS, type PlacesToday } from './public-place';

/** A twin of `LADDER_CREDITS` in tools/src/backtest/playtest.ts (the whole ladder's pay, pinned there). The band is a soft
 *  preference, so a drift moves a tie-break and nothing else; the Worker cannot import tools. */
export const QUEUE_LADDER_CREDITS = 11174;
export const ACCOUNT_MIN_AGE_MS = 24 * 3_600_000;

export const ELIGIBILITY_SQL = `
WITH rec AS (
  SELECT COALESCE(SUM(CASE WHEN r.winner_seat = s.seat THEN 1 ELSE 0 END), 0) AS won,
         COALESCE(SUM(CASE WHEN r.winner_seat IS NOT NULL AND r.winner_seat <> s.seat THEN 1 ELSE 0 END), 0) AS lost,
         COALESCE(SUM(CASE WHEN r.winner_seat IS NULL THEN 1 ELSE 0 END), 0) AS drawn
  FROM match_seat s JOIN match_record r ON r.code = s.code AND r.started_at = s.started_at
  WHERE s.member_id = ?1 AND r.agreed = 1),
src AS (
  SELECT COALESCE((SELECT paid FROM brigade_state WHERE member_id = ?1), (SELECT CASE WHEN json_valid(brigade) THEN json_extract(brigade, '$.paid') END FROM campaign_state WHERE member_id = ?1), '{}') AS j),
pay AS (
  SELECT COALESCE(SUM(CASE WHEN typeof(e.value) IN ('integer', 'real') AND e.value > 0 THEN e.value ELSE 0 END), 0) AS credits
  FROM src, json_each(CASE WHEN json_valid(src.j) AND json_type(src.j) = 'object' THEN src.j ELSE '{}' END) e)
SELECT m.created_at AS created_at, m.public_id AS public_id, p.display_name AS display_name, p.show_record AS show_record,
       EXISTS (SELECT 1 FROM queue_tester t WHERE t.member_id = ?1) AS tester,
       (EXISTS (SELECT 1 FROM queue_lock l WHERE l.until > ?3 AND l.lock_key IN (SELECT value FROM json_each(?2)))
        OR EXISTS (SELECT 1 FROM admin_action a WHERE (a.member_id = m.id AND a.action = 'lock' AND a.mode = 'lock' AND a.after > ?3 AND a.id = (SELECT MAX(b.id) FROM admin_action b WHERE b.member_id = m.id AND b.action = 'lock')))) AS locked,
       COALESCE((SELECT n FROM rate_day WHERE scope = ?4 AND key = ?5 AND day = ?6), 0) AS public_n,
       (SELECT COALESCE(SUM(n), 0) FROM rate_day WHERE scope = ?4 AND day = ?6 AND key IN (SELECT value FROM json_each(?7))) AS open_n,
       (SELECT COALESCE(SUM(n), 0) FROM rate_day WHERE scope = ?4 AND day = ?6 AND key IN (SELECT value FROM json_each(?8))) AS total_n,
       (SELECT COALESCE(SUM(n), 0) FROM rate_day WHERE scope = ?9 AND day = ?6 AND key IN (?10, ?11)) AS net_n,
       rec.won AS won, rec.lost AS lost, rec.drawn AS drawn, pay.credits AS credits,
       (SELECT CASE WHEN json_valid(paid) AND json_type(paid) = 'object' THEN NULL ELSE length(paid) END FROM brigade_state WHERE member_id = ?1) AS paid_unreadable
FROM member m LEFT JOIN profile p ON p.member_id = m.id, rec, pay
WHERE m.id = ?1`;

interface Row {
  created_at: number; public_id: string; display_name: string | null; show_record: number | null;
  tester: number; locked: number; public_n: number; open_n: number; total_n: number; net_n: number; won: number; lost: number; drawn: number; credits: number;
  paid_unreadable: number | null;
}

export interface Eligibility {
  createdAt: number;
  tester: boolean;
  /** An unexpired identity lock (GH-2877) on any of the member's keys. */
  locked: boolean;
  /** The day's places used (GH-2892): the upgrade asks `publicCapReached` of them. */
  places: PlacesToday;
  /** The address's public matches today (GH-2910): the door refuses `daily` at `QUEUE_LIMITS.publicPerNetDay`. */
  netN: number;
  band: number;
  newcomer: boolean;
  member: SeatMemberInfo;
}

/** Credits of service record, cut into five bands 0 to 4 (the PM design's section 1.1). */
export const bandOf = (credits: number): number => Math.max(0, Math.min(4, Math.floor((5 * credits) / QUEUE_LADDER_CREDITS)));

/** The member's eligibility facts, or null when the member no longer exists. A failing read THROWS (the caller refuses the join),
 *  and so does an unreadable `brigade_state.paid` (a `BrigadeUnreadable`, GH-2715). */
export async function readEligibility(db: D1Like, memberId: string, lockKeys: readonly string[], now: number, nets: { netKey: string; netPrev: string }): Promise<Eligibility | null> {
  const r = await db.prepare(ELIGIBILITY_SQL).bind(memberId, JSON.stringify(lockKeys), now, PUBLIC_PLACE_SCOPE, PUBLIC_PLACE_KEY, dayOf(now), JSON.stringify(OPEN_PLACE_KEYS), JSON.stringify(TOTAL_PLACE_KEYS), PUBLIC_NET_SCOPE, nets.netKey, nets.netPrev).first<Row>();
  if (r === null) return null;
  if (r.paid_unreadable !== null) {
    console.error('brigade_state row does not read back', memberId, 'paid', 'shape', r.paid_unreadable);
    throw new BrigadeUnreadable();
  }
  const games = r.won + r.lost + r.drawn;
  return {
    createdAt: r.created_at,
    tester: r.tester === 1,
    locked: r.locked === 1,
    places: { publicN: r.public_n, openN: r.open_n, totalN: r.total_n },
    netN: r.net_n,
    band: bandOf(r.credits),
    newcomer: games < QUEUE_LIMITS.newcomerStarted && r.won < QUEUE_LIMITS.newcomerWins,
    member: { memberId, publicId: r.public_id, name: r.display_name ?? '', showRecord: r.show_record === 1, record: { won: r.won, lost: r.lost, drawn: r.drawn } },
  };
}
