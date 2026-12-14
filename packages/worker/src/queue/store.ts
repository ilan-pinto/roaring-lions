/**
 * GH-687 slice 1 (casual queue design section 3.3): the object's own SQLite. Rows are keyed by `memberHash`, never a raw member id,
 * and an ENTRY is never here: it lives in its socket's attachment. What is held:
 *   - `member`: the started count (a member leaves the newcomer pool at 5; the row stays at 5, see below) and the cooldown;
 *   - `offer`: a minted room, by `offerId`, with the two member hashes by seat and `busy_until`. It IS `busy`: a member in an
 *     offer whose `busy_until` has not passed cannot queue. One row a pairing, written when the room is made;
 *   - `nonce`: a spent requeue nonce, 10 minutes.
 * The sweep deletes what has expired and runs on the alarm.
 *
 * DEVIATION from the design's wording, forced by its own check ("the newcomer pool ends after 5 started matches even when every one
 * was voided"): the design deletes the started row when it reaches 5, but a deleted row reads as 0 and the member would be a
 * newcomer again. The row is kept at 5 and swept after `STARTED_KEEP_MS` without a new match (it holds a hash and a count).
 */
import type { DurableStorageLike } from '../do-types';

export const STARTED_KEEP_MS = 180 * 86_400_000;
/** A cooldown row is forgiven after an hour without a new one. */
export const COOLDOWN_KEEP_MS = 3_600_000;

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS member (h TEXT PRIMARY KEY, started INTEGER NOT NULL DEFAULT 0, cd_until INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS offer (id TEXT PRIMARY KEY, s0 TEXT NOT NULL, s1 TEXT NOT NULL, busy_until INTEGER NOT NULL, keep_until INTEGER NOT NULL, started INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS nonce (n TEXT PRIMARY KEY, until INTEGER NOT NULL) WITHOUT ROWID',
];

/** `busyUntil`: the members are in a live room until then (35 minutes from the mint, or the moment the room ended). `keepUntil`: the row
 *  is kept for the rematch hold and the room's late events. `started`: the room's `started` event has been counted. */
export interface OfferRow { id: string; s0: string; s1: string; busyUntil: number; keepUntil: number; started: boolean }

export class QueueStore {
  private ready = false;
  /** Whether something may have been written since the last sweep found the tables empty: the alarm's reason to exist. */
  dirty = true;
  constructor(private readonly storage: DurableStorageLike) {}

  private sql(query: string, ...b: unknown[]): Record<string, unknown>[] {
    if (!this.ready) {
      for (const s of SCHEMA) this.storage.sql.exec(s);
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
  standing(h: string): { started: number; cooldownUntil: number } {
    const r = this.sql('SELECT started, cd_until FROM member WHERE h = ?', h)[0];
    return { started: typeof r?.started === 'number' ? r.started : 0, cooldownUntil: typeof r?.cd_until === 'number' ? r.cd_until : 0 };
  }
  /** A match started: the count rises by one, saturating at `cap`. */
  addStarted(h: string, now: number, cap: number): void {
    this.sql('INSERT INTO member (h, started, at) VALUES (?, 1, ?) ON CONFLICT (h) DO UPDATE SET started = MIN(started + 1, ?), at = ?', h, now, cap, now);
  }
  /** A decline, a lapse or a no-show: the member may not queue until `until`. */
  setCooldown(h: string, until: number, now: number): void {
    this.sql('INSERT INTO member (h, cd_until, at) VALUES (?, ?, ?) ON CONFLICT (h) DO UPDATE SET cd_until = ?, at = ?', h, until, now, until, now);
  }

  /** Whether the member is in a live public room. */
  busy(h: string, now: number): boolean {
    return this.sql('SELECT 1 AS x FROM offer WHERE (s0 = ? OR s1 = ?) AND busy_until > ? LIMIT 1', h, h, now).length > 0;
  }
  putOffer(o: OfferRow): void {
    this.sql('INSERT OR REPLACE INTO offer (id, s0, s1, busy_until, keep_until, started) VALUES (?, ?, ?, ?, ?, ?)', o.id, o.s0, o.s1, o.busyUntil, o.keepUntil, o.started ? 1 : 0);
  }
  offer(id: string): OfferRow | null {
    const r = this.sql('SELECT id, s0, s1, busy_until, keep_until, started FROM offer WHERE id = ?', id)[0];
    if (r === undefined || typeof r.id !== 'string' || typeof r.s0 !== 'string' || typeof r.s1 !== 'string' || typeof r.busy_until !== 'number' || typeof r.keep_until !== 'number') return null;
    return { id: r.id, s0: r.s0, s1: r.s1, busyUntil: r.busy_until, keepUntil: r.keep_until, started: r.started === 1 };
  }
  /** The room's `started` event, counted once. */
  markStarted(id: string): void {
    this.sql('UPDATE offer SET started = 1 WHERE id = ?', id);
  }
  /** The room is over (or never began): the members are no longer busy, and the row is kept `keepMs` for the rematch hold. */
  endOffer(id: string, now: number, keepMs: number): void {
    this.sql('UPDATE offer SET busy_until = MIN(busy_until, ?), keep_until = MIN(keep_until, ?) WHERE id = ?', now, now + keepMs, id);
  }
  /** The member `h` last shared a room with, while that row is kept. */
  lastOpponent(h: string, now: number): string | null {
    const r = this.sql('SELECT s0, s1 FROM offer WHERE (s0 = ? OR s1 = ?) AND keep_until > ? ORDER BY keep_until DESC LIMIT 1', h, h, now)[0];
    if (r === undefined || typeof r.s0 !== 'string' || typeof r.s1 !== 'string') return null;
    return r.s0 === h ? r.s1 : r.s0;
  }

  /** Spends a requeue nonce; false when it was spent already. */
  spendNonce(n: string, until: number): boolean {
    return this.sql('INSERT INTO nonce (n, until) VALUES (?, ?) ON CONFLICT (n) DO NOTHING RETURNING n', n, until).length > 0;
  }

  /** Deletes what has expired; returns whether any row remains that will expire later (the caller's alarm decision). */
  sweep(now: number): boolean {
    this.sql('DELETE FROM nonce WHERE until <= ?', now);
    this.sql('DELETE FROM offer WHERE keep_until <= ?', now);
    this.sql('DELETE FROM member WHERE (started = 0 AND cd_until <= ? AND at <= ?) OR at <= ?', now, now - COOLDOWN_KEEP_MS, now - STARTED_KEEP_MS);
    const left = this.sql('SELECT (SELECT COUNT(*) FROM nonce) + (SELECT COUNT(*) FROM offer) + (SELECT COUNT(*) FROM member) AS n')[0];
    this.dirty = typeof left?.n === 'number' && left.n > 0;
    return this.dirty;
  }
}
