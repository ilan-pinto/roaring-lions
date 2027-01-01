/**
 * GH-687 slice 1 (casual queue design section 3.3): the object's own SQLite. Rows are keyed by `memberHash`, never a raw member id,
 * and an ENTRY is never here: it lives in its socket's attachment. What is held:
 *   - `member`: the started count (a member leaves the newcomer pool at 5; the row stays at 5, see below), the cooldown and its rung
 *     on the ladder (GH-2723), when the member last dodged an offer at `found` (`dodged_at`, GH-2763), and the UTC day of a missed
 *     Accept that cost no wait (`missed_day`, GH-2250), cleared by the first sweep after that day. `at`, when the row was last
 *     written, a cooldown and a dodge are cleared by the first sweep an hour after them; the count ages by `started_day`, the UTC
 *     day of the last STARTED match, so nothing else a member does is kept with it;
 *   - `offer`: a minted room, by `offerId`, with the two member hashes by seat and `busy_until`. It IS `busy`: a member in an
 *     offer whose `busy_until` has not passed cannot queue. One row a pairing, written in the step that tells both seats `matched` (GH-2234 N1: never before, so a restart mid-mint leaves none);
 *   - `nonce`: a spent requeue nonce, 10 minutes.
 * The sweep deletes what has expired and runs on the alarm.
 *
 * DEVIATION from the design's wording, forced by its own check ("the newcomer pool ends after 5 started matches even when every one
 * was voided"): the design deletes the started row when it reaches 5, but a deleted row reads as 0 and the member would be a
 * newcomer again. The row is kept at 5 and swept `STARTED_KEEP_DAYS` after the last match that started.
 */
import type { DurableStorageLike } from '../do-types';
import { DAY_MS, dayOf } from '../rate-day';
import { QUEUE_LIMITS } from './protocol';

export const STARTED_KEEP_DAYS = 180;
/** The day a count from before `started_day` ages from, the queue's first (16 Dec 2026): such a row's `at` may be a cooldown's time, and
 *  its last match was no earlier. A count an older build wrote after a rollback reads the same. */
export const FIRST_QUEUE_DAY = Date.UTC(2026, 11, 16) / DAY_MS;
/** A cooldown row, and its rung on the ladder, is forgiven an hour after the last penalty. */
export const COOLDOWN_KEEP_MS = 3_600_000;
/** GH-2763 (the lead, 19 Dec): a dodge at `found` within this long of the member's previous one takes the decline cooldown. */
export const DODGE_KEEP_MS = 3_600_000;

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS member (h TEXT PRIMARY KEY, started INTEGER NOT NULL DEFAULT 0, cd_until INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, rung INTEGER NOT NULL DEFAULT 0, dodged_at INTEGER NOT NULL DEFAULT 0, missed_day INTEGER NOT NULL DEFAULT 0, started_day INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS offer (id TEXT PRIMARY KEY, code TEXT NOT NULL, s0 TEXT NOT NULL, s1 TEXT NOT NULL, busy_until INTEGER NOT NULL, keep_until INTEGER NOT NULL, poll_at INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, outcome INTEGER NOT NULL DEFAULT 0, absent INTEGER NOT NULL DEFAULT 0, day INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS nonce (n TEXT PRIMARY KEY, until INTEGER NOT NULL) WITHOUT ROWID',
];

/** `code`: the room, which the object POLLS (`/state`; the room never calls the object). `busyUntil`: the members are in a live room
 *  until then (35 minutes from the mint, or the moment the room is found over). `keepUntil`: the row is kept for the rematch hold.
 *  `pollAt`: when the one post-mint check is due (0 once it is done); `tries` is 1 once an unreachable room has been retried. */
export interface OfferRow { id: string; code: string; s0: string; s1: string; busyUntil: number; keepUntil: number; pollAt: number; tries: number;
  /** How the room ended, set once with the check: 0 unknown (never asked, or the room is gone), 1 it STARTED, 2 it ended without starting. */
  outcome: number;
  /** Seats that never said hello or left the face-off, as a bit mask (bit 0 seat 0, bit 1 seat 1): they may not take their wait back. */
  absent: number;
  /** GH-2892: the UTC day the room was minted (its place was charged to that day's count), 0 for a row from before the count. The room is
   *  one public match today for each of its two members UNTIL the check finds it ended without starting (`outcome` 2, the refund): the
   *  daily limit is counted from these rows, so it costs no row of its own. No address key is stored with it (the lead's ruling, 21 Dec). */
  day: number }

/** What the sweep puts back to 0 or to a day on a `member` row that stays: one UPDATE, so one write a row. The three numbers are the
 *  sweep's own whole numbers, written into the statement. */
function dropRunOut(today: number, old: number, aged: number): string {
  const ladder = QUEUE_LIMITS.cooldownLadderMs;
  const miss = `(missed_day > 0 AND missed_day < ${today})`;
  const dodge = `(dodged_at > 0 AND dodged_at <= ${old})`;
  // From the PENALTY, as `nextRung` counts the hour: `cd_until` less its rung's length (no rung, or one past the top, as the top).
  const length = `CASE rung ${ladder.map((ms, i) => `WHEN ${i + 1} THEN ${ms}`).join(' ')} ELSE ${Math.max(...ladder)} END`;
  const cooldown = `(cd_until > 0 AND cd_until - ${length} <= ${old})`;
  // The last started match's day as the row keeps it: 0 for no count and for one that has aged out.
  const day = `(CASE WHEN started = 0 OR (started_day > 0 AND started_day <= ${aged}) THEN 0 WHEN started_day = 0 THEN ${FIRST_QUEUE_DAY} ELSE started_day END)`;
  const clear = (col: string, when: string): string => `${col} = CASE WHEN ${when} THEN 0 ELSE ${col} END`;
  return `UPDATE member SET ${clear('missed_day', miss)}, ${clear('dodged_at', dodge)}, ${clear('cd_until', cooldown)}, ${clear('rung', cooldown)},
      at = CASE WHEN at <= ${old} THEN ${day} * ${DAY_MS} ELSE at END, ${clear('started', `${day} = 0`)}, started_day = ${day}
    WHERE ${miss} OR ${dodge} OR ${cooldown} OR (at <= ${old} AND at <> ${day} * ${DAY_MS}) OR started_day <> ${day}`;
}

export class QueueStore {
  private ready = false;
  /** Whether something may have been written since the last sweep found the tables empty: the alarm's reason to exist. */
  dirty = true;
  constructor(private readonly storage: DurableStorageLike) {}

  private sql(query: string, ...b: unknown[]): Record<string, unknown>[] {
    if (!this.ready) {
      for (const s of SCHEMA) this.storage.sql.exec(s);
      // GH-2723: a `member` table made before the ladder has no `rung`; its rows start at rung 0, which is what they were. A probe
      // that reads no row finds out (no PRAGMA: not every SQLite front end returns its rows); only a table without the column is
      // altered, and an ALTER that fails is thrown, never swallowed (the steward's reads of PR 2727).
      try { this.storage.sql.exec('SELECT rung FROM member LIMIT 0'); } catch {
        this.storage.sql.exec('ALTER TABLE member ADD COLUMN rung INTEGER NOT NULL DEFAULT 0');
      }
      // GH-2763: likewise `dodged_at`; a row from before it has never dodged (0), which is what it knew.
      try { this.storage.sql.exec('SELECT dodged_at FROM member LIMIT 0'); } catch {
        this.storage.sql.exec('ALTER TABLE member ADD COLUMN dodged_at INTEGER NOT NULL DEFAULT 0');
      }
      // GH-2250: likewise `missed_day`; a row from before it has missed nothing today (0).
      try { this.storage.sql.exec('SELECT missed_day FROM member LIMIT 0'); } catch {
        this.storage.sql.exec('ALTER TABLE member ADD COLUMN missed_day INTEGER NOT NULL DEFAULT 0');
      }
      // GH-2250: likewise `started_day`; the first sweep gives a count from before it `FIRST_QUEUE_DAY`.
      try { this.storage.sql.exec('SELECT started_day FROM member LIMIT 0'); } catch {
        this.storage.sql.exec('ALTER TABLE member ADD COLUMN started_day INTEGER NOT NULL DEFAULT 0');
      }
      // GH-2892: likewise the day's public count. A row from before it has day 0 (never counted, swept as before).
      try { this.storage.sql.exec('SELECT day FROM offer LIMIT 0'); } catch {
        this.storage.sql.exec('ALTER TABLE offer ADD COLUMN day INTEGER NOT NULL DEFAULT 0');
      }
      this.ready = true;
    }
    if (!/^SELECT/i.test(query)) this.dirty = true;
    return this.storage.sql.exec(query, ...b).toArray();
  }

  /** Matches this member has had START (both seats said hello), 0 for a member never counted. */
  started(h: string): number {
    const r = this.sql('SELECT started FROM member WHERE h = ?', h)[0];
    return typeof r?.started === 'number' ? r.started : 0;
  }
  /** The end of the member's cooldown, 0 for none. */
  cooldownUntil(h: string): number {
    const r = this.sql('SELECT cd_until FROM member WHERE h = ?', h)[0];
    return typeof r?.cd_until === 'number' ? r.cd_until : 0;
  }
  /** The newcomer facts in ONE read: the started count and the cooldown. */
  standing(h: string): { started: number; cooldownUntil: number; at: number } {
    const r = this.sql('SELECT started, cd_until, at FROM member WHERE h = ?', h)[0];
    // `at`: when the row was last written (a cooldown, a started match, a dodge at found or a miss set it to now), 0 for no row. An hour
    // later the sweep puts it back to the start of the last match's day: a waiting token lives `tokenMs`, far less than that hour.
    return { started: typeof r?.started === 'number' ? r.started : 0, cooldownUntil: typeof r?.cd_until === 'number' ? r.cd_until : 0, at: typeof r?.at === 'number' ? r.at : 0 };
  }
  /** A match started: the count rises by one, saturating at `cap`. */
  addStarted(h: string, now: number, cap: number): void {
    this.sql('INSERT INTO member (h, started, at, started_day) VALUES (?, 1, ?, ?) ON CONFLICT (h) DO UPDATE SET started = MIN(started + 1, ?), at = ?, started_day = ?', h, now, dayOf(now), cap, now, dayOf(now));
  }
  /** GH-2668: a member who went away holding an open offer (a close, a second socket's join, a `leave`). `at` moves to now, so a
   *  waiting token issued before it restores no wait (section 3.1 (b)), and `dodged_at` to now. GH-2763 (the lead, 19 Dec): the
   *  FIRST dodge is free; one within `DODGE_KEEP_MS` of the previous one takes the decline cooldown, the ladder's next rung, in
   *  the same write. Returns the end of that cooldown, or 0 for a free dodge. A corrupt `dodged_at` (not a non-negative integer)
   *  fails CLOSED: it reads as a dodge just now. One read and one write, both in the object's SQLite. The sweep
   *  clears it an hour after, as a decline, so a swept dodge was over an hour ago. */
  dodge(h: string, now: number): number {
    const r = this.sql('SELECT cd_until, rung, dodged_at FROM member WHERE h = ?', h)[0];
    const prev = r === undefined ? 0 : typeof r.dodged_at === 'number' && Number.isInteger(r.dodged_at) && r.dodged_at >= 0 ? r.dodged_at : now;
    if (prev === 0 || now - prev >= DODGE_KEEP_MS) {
      this.sql('INSERT INTO member (h, at, dodged_at) VALUES (?, ?, ?) ON CONFLICT (h) DO UPDATE SET at = ?, dodged_at = ?', h, now, now, now, now);
      return 0;
    }
    const { until, rung } = this.nextRung(r, now);
    this.sql('INSERT INTO member (h, cd_until, at, rung, dodged_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (h) DO UPDATE SET cd_until = ?, at = ?, rung = ?, dodged_at = ?', h, until, now, rung, now, until, now, rung, now);
    return until;
  }
  /** GH-2250 (the lead, 27 Dec): an offer this member left unanswered to its deadline. The first of a UTC day carries no wait; `at`
   *  moves to now, so no waiting token issued before it restores the place in the queue. Any other that day is a decline: the
   *  ladder's next rung. Returns the end of that cooldown, or 0 for a free miss. The free one leaves the ladder alone. A corrupt
   *  `missed_day` (not a day that has been) fails CLOSED: today's free miss reads as spent. One read and one write. */
  miss(h: string, now: number): number {
    const today = dayOf(now);
    const day = this.sql('SELECT missed_day FROM member WHERE h = ?', h)[0]?.missed_day ?? 0;
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day >= today) return this.setCooldown(h, now);
    this.sql('INSERT INTO member (h, at, missed_day) VALUES (?, ?, ?) ON CONFLICT (h) DO UPDATE SET at = ?, missed_day = ?', h, now, today, now, today);
    return 0;
  }
  /** A decline, a repeated lapse, a no-show or a face-off leave: the member's NEXT rung of the ladder (1, 2, 4, 8, then 15 minutes, and 15
   *  thereafter), or rung 1 again once an hour has passed since the last penalty, which is `cd_until` less its rung's length.
   *  Returns the end of the cooldown: the member may not queue until then. One read and one write, both in the object's SQLite. */
  setCooldown(h: string, now: number): number {
    const { until, rung } = this.nextRung(this.sql('SELECT cd_until, rung FROM member WHERE h = ?', h)[0], now);
    this.sql('INSERT INTO member (h, cd_until, at, rung) VALUES (?, ?, ?, ?) ON CONFLICT (h) DO UPDATE SET cd_until = ?, at = ?, rung = ?', h, until, now, rung, until, now, rung);
    return until;
  }
  /** The ladder's next rung for a member row (`cd_until` and `rung`, or none), and when the cooldown it gives ends. */
  private nextRung(r: Record<string, unknown> | undefined, now: number): { until: number; rung: number } {
    const ladder = QUEUE_LIMITS.cooldownLadderMs;
    const top = ladder.length;
    // A corrupt rung fails CLOSED: a non-integer or a negative one reads as none (the next is rung 1, never 0 ms), one above the top
    // as the top.
    const was = typeof r?.rung === 'number' && Number.isInteger(r.rung) && r.rung >= 0 ? Math.min(r.rung, top) : 0;
    const last = was > 0 && typeof r?.cd_until === 'number' ? r.cd_until - (ladder[was - 1] ?? 0) : 0;
    const rung = was === 0 || now - last >= COOLDOWN_KEEP_MS ? 1 : Math.min(was + 1, top);
    return { until: now + (ladder[rung - 1] ?? 60_000), rung };
  }

  /** Whether the member is in a live public room. */
  busy(h: string, now: number): boolean {
    return this.sql('SELECT 1 AS x FROM offer WHERE (s0 = ? OR s1 = ?) AND busy_until > ? LIMIT 1', h, h, now).length > 0;
  }
  putOffer(o: OfferRow): void {
    this.sql('INSERT OR REPLACE INTO offer (id, code, s0, s1, busy_until, keep_until, poll_at, tries, outcome, absent, day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', o.id, o.code, o.s0, o.s1, o.busyUntil, o.keepUntil, o.pollAt, o.tries, o.outcome, o.absent, o.day);
  }
  private rowOf(r: Record<string, unknown> | undefined): OfferRow | null {
    if (r === undefined || typeof r.id !== 'string' || typeof r.code !== 'string' || typeof r.s0 !== 'string' || typeof r.s1 !== 'string'
      || typeof r.busy_until !== 'number' || typeof r.keep_until !== 'number' || typeof r.poll_at !== 'number' || typeof r.tries !== 'number' || typeof r.outcome !== 'number' || typeof r.absent !== 'number'
      || typeof r.day !== 'number') return null;
    return { id: r.id, code: r.code, s0: r.s0, s1: r.s1, busyUntil: r.busy_until, keepUntil: r.keep_until, pollAt: r.poll_at, tries: r.tries, outcome: r.outcome, absent: r.absent, day: r.day };
  }
  /** The live room this member is in (the newest), or null. */
  busyOffer(h: string, now: number): OfferRow | null {
    return this.rowOf(this.sql('SELECT * FROM offer WHERE (s0 = ? OR s1 = ?) AND busy_until > ? ORDER BY busy_until DESC LIMIT 1', h, h, now)[0]);
  }
  /** Offers whose post-mint check is due, at most `limit`, and whether there are more. */
  dueOffers(now: number, limit: number): { due: OfferRow[]; more: boolean } {
    const rows = this.sql('SELECT * FROM offer WHERE poll_at > 0 AND poll_at <= ? ORDER BY poll_at LIMIT ?', now, limit + 1);
    const due = rows.slice(0, limit).map((r) => this.rowOf(r)).filter((r): r is OfferRow => r !== null);
    return { due, more: rows.length > limit };
  }
  /** The earliest pending check, or null. */
  nextPollAt(): number | null {
    const r = this.sql('SELECT MIN(poll_at) AS t FROM offer WHERE poll_at > 0')[0];
    return typeof r?.t === 'number' ? r.t : null;
  }
  /** The check is done (`pollAt` 0), or retried once (`pollAt` later, `tries` 1). */
  setPoll(id: string, pollAt: number, tries: number): void {
    this.sql('UPDATE offer SET poll_at = ?, tries = ? WHERE id = ? AND poll_at > 0', pollAt, tries, id);   // never revives a done check
  }
  /** The room is over (or never was): the members are no longer busy, and the row is kept `keepMs` for the rematch hold. */
  endOffer(id: string, now: number, keepMs: number): void {
    this.sql('UPDATE offer SET busy_until = MIN(busy_until, ?), keep_until = MIN(keep_until, ?) WHERE id = ?', now, now + keepMs, id);
  }
  /** The check is DONE: claimed ONCE, by whoever finds `poll_at > 0` (the post-mint poll and a busy rejoin can race). Records the
   *  outcome and, when the room is over, ends `busy` and shortens the keep, all in ONE write. Returns whether THIS call claimed it:
   *  only the claimant credits or penalises. A call that lost the claim still ends `busy` for an over room. */
  finishOffer(id: string, now: number, keepMs: number, outcome: number, over: boolean, absent = 0): boolean {
    const ends = over ? ', busy_until = MIN(busy_until, ?), keep_until = MIN(keep_until, ?)' : '';
    const args: unknown[] = over ? [outcome, absent, now, now + keepMs, id] : [outcome, absent, id];
    const claimed = this.sql(`UPDATE offer SET poll_at = 0, outcome = ?, absent = ?${ends} WHERE id = ? AND poll_at > 0 RETURNING id`, ...args).length > 0;
    if (!claimed && over) this.endOffer(id, now, keepMs);
    return claimed;
  }
  /** The member `h` last shared a room with, and how it ended, while that row is kept. `'unreadable'` when that row is there but
   *  does not read back (GH-2715): it is still a room the member shared, so no token may restore a wait past it (a waiting token
   *  needs NO room; a matched one needs this room's outcome, which cannot be read). Null only when there is no row. */
  lastRoom(h: string, now: number): { id: string; opponent: string; outcome: number; mineAbsent: boolean } | 'unreadable' | null {
    const r = this.sql('SELECT id, s0, s1, outcome, absent FROM offer WHERE (s0 = ? OR s1 = ?) AND keep_until > ? ORDER BY keep_until DESC LIMIT 1', h, h, now)[0];
    if (r === undefined) return null;
    if (typeof r.id !== 'string' || typeof r.s0 !== 'string' || typeof r.s1 !== 'string' || typeof r.outcome !== 'number' || typeof r.absent !== 'number') return 'unreadable';
    const seat = r.s0 === h ? 0 : 1;
    return { id: r.id, opponent: r.s0 === h ? r.s1 : r.s0, outcome: r.outcome, mineAbsent: (r.absent & (1 << seat)) !== 0 };
  }
  /** Whether a requeue nonce is already spent (a read; the spend itself comes after the join's last await). */
  nonceSpent(n: string): boolean { return this.sql('SELECT 1 AS x FROM nonce WHERE n = ?', n).length > 0; }
  /** Spends a requeue nonce; false when it was spent already. */
  spendNonce(n: string, until: number): boolean {
    return this.sql('INSERT INTO nonce (n, until) VALUES (?, ?) ON CONFLICT (n) DO NOTHING RETURNING n', n, until).length > 0;
  }

  /** GH-2892 (casual queue design 6): the public matches today of one member (`h`). A room counts from its mint until the check finds it
   *  ended WITHOUT starting (`outcome` 2: expired, a no-show, a face-off leave), which gives it back; a room whose end was never read
   *  (outcome 0) and one that started both stay counted. Per member only: the design's per-address count is not built (the lead, 21 Dec). */
  publicToday(h: string, day: number): number {
    const r = this.sql('SELECT COUNT(*) AS m FROM offer WHERE day = ? AND outcome <> 2 AND (s0 = ? OR s1 = ?)', day, h, h)[0];
    return typeof r?.m === 'number' ? r.m : 0;
  }
  /** Whether the object holds a room minted on `day`: the daily count's rows, which the sweep deletes the day after. */
  hasDay(day: number): boolean { return this.sql('SELECT 1 AS x FROM offer WHERE day = ? LIMIT 1', day).length > 0; }

  /** Deletes what has expired; returns whether any row remains that will expire later (the caller's alarm decision). */
  sweep(now: number): boolean {
    this.sql('DELETE FROM nonce WHERE until <= ?', now);
    // A room is kept past its rematch hold for the rest of its UTC day: it is the day's public count (`publicToday`).
    this.sql('DELETE FROM offer WHERE keep_until <= ? AND day < ?', now, dayOf(now));
    // A member's row goes once nothing in it is still needed. What stays with a row that does not go is dropped from it as it runs out, in one
    // write: a free miss with its day; a cooldown with its rung, and a dodge, an hour after them (`nextRung` and `dodge` read a 0 as they
    // read one that old); and `at`, an hour after it was set, back to the start of the last match's day, so it tells no other time. The
    // count goes `STARTED_KEEP_DAYS` after that day, whatever else the row holds.
    const today = dayOf(now), old = now - COOLDOWN_KEEP_MS, aged = today - STARTED_KEEP_DAYS;
    this.sql('DELETE FROM member WHERE (started = 0 OR (started_day > 0 AND started_day <= ?)) AND cd_until <= ? AND at <= ? AND missed_day < ?', aged, now, old, today);
    this.sql(dropRunOut(today, old, aged));
    const left = this.sql('SELECT (SELECT COUNT(*) FROM nonce) + (SELECT COUNT(*) FROM offer WHERE keep_until > ?) + (SELECT COUNT(*) FROM member) AS n', now)[0];
    this.dirty = typeof left?.n === 'number' && left.n > 0;
    return this.dirty;
  }
}
