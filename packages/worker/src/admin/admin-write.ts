/**
 * The audit table's one writer (GH-695 D9.5). Only this file contains `INSERT INTO admin_action`; test
 * `admin-append-only` fails if any other file does, or if any file updates or deletes a row (a member's deletion
 * takes theirs through `MEMBER_TABLES`, which is the one place that may). It returns the statement and never runs
 * it: a change goes into the SAME batch as the balance it records (D9.1).
 */
import type { D1Like, D1Stmt } from '../d1';

export interface AdminActionRow {
  at: number;
  /** The acting admin's internal member id; null for a view by the stats password alone. */
  adminId: string | null;
  /** The member acted on; null for the switch. */
  memberId: string | null;
  action: 'coins' | 'credits' | 'switch' | 'view' | 'tester' | 'lock';
  mode?: 'grant' | 'deduct' | 'set' | 'add' | 'remove' | 'lock' | 'unlock' | null;
  delta?: number | null;
  before?: number | null;
  after?: number | null;
  reason?: string | null;
  opId?: string | null;
  /** Written only when the statement BEFORE it in the batch changed a row (`changes() = 1`): a write that was a no-op is then not journalled (GH-2892). */
  onlyIfChanged?: boolean;
}

export function adminActionInsert(db: D1Like, r: AdminActionRow): D1Stmt {
  const cols = 'INSERT INTO admin_action (at, admin_id, member_id, action, mode, delta, before, after, reason, op_id)';
  return db
    .prepare(r.onlyIfChanged === true ? `${cols} SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 WHERE changes() = 1` : `${cols} VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`)
    .bind(r.at, r.adminId, r.memberId, r.action, r.mode ?? null, r.delta ?? null, r.before ?? null, r.after ?? null, r.reason ?? null, r.opId ?? null);
}
