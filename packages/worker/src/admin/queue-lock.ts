/**
 * POST /stats/api/members/:publicId/lock (GH-2877, casual queue design sections 7 item 3 and 10 Q8, Q9). The lead or an admin locks a member's
 * IDENTITY out of the casual queue for a term, or lifts the lock, from the member's card. Behind the same three gates as a coin correction
 * (`adminWriteGate`: the /stats password, a game session whose member is in `admin_member`, `flags.admin` = 'open'), and journalled in
 * `admin_action` (action 'lock', mode 'lock' or 'unlock') in the SAME batch as the lock rows.
 *
 * A lock is one `queue_lock` row per identity of the member (`lock-key.ts`: google, steam and passkey, keyed by the HMAC of provider and
 * subject under `QUEUE_LOCK_PEPPER`), so deleting the account and signing in again with the same Google account meets it. Without the pepper
 * no key can be made: 503 `no_pepper`, nothing written. The body names no key and no subject; the client never sees either.
 */
import type { D1Stmt, Env } from '../d1';
import { sessionJson } from '../account/session';
import { lockKeysOf } from '../queue/lock-key';
import { adminActionInsert } from './admin-write';
import { cleanReason } from './coins';
import { LOCK_DAYS_DEFAULT, LOCK_DAYS_MAX, REASON_MAX, REASON_MIN } from './config';
import { adminWriteGate, readAdminBody } from './gate';

const DAY_MS = 86_400_000;

export async function lockRoute(req: Request, env: Env, publicId: string, now: number): Promise<Response> {
  const w = await adminWriteGate(req, env, now, { requireOpen: true, countsToDay: true });
  if (w instanceof Response) return w;
  const { db, adminId, setCookie } = w;
  const body = await readAdminBody(req, setCookie);
  if (body instanceof Response) return body;
  const bad = (error: string) => sessionJson(400, { error }, setCookie);

  const action = body.action;
  if (action !== 'lock' && action !== 'unlock') return bad('action');
  let days = LOCK_DAYS_DEFAULT;
  if (body.days !== undefined) {
    if (typeof body.days !== 'number' || !Number.isInteger(body.days) || body.days < 1 || body.days > LOCK_DAYS_MAX) return bad('days');
    days = body.days;
  }
  if (typeof body.reason !== 'string') return bad('reason');
  const reason = cleanReason(body.reason);
  const chars = [...reason].length;
  if (chars < REASON_MIN || chars > REASON_MAX) return bad('reason');
  const pepper = env.QUEUE_LOCK_PEPPER;
  if (pepper === undefined || pepper === '') return sessionJson(503, { error: 'no_pepper' }, setCookie);

  const m = await db.prepare('SELECT id FROM member WHERE public_id = ?1').bind(publicId).first<{ id: string }>();
  if (m === null) return sessionJson(404, { error: 'not_found' }, setCookie);
  const keys = await lockKeysOf(db, pepper, m.id);
  if (keys.length === 0) return sessionJson(409, { error: 'no_identity' }, setCookie);

  const until = now + days * DAY_MS;
  const opId = crypto.randomUUID();
  const journal = adminActionInsert(db, {
    at: now, adminId, memberId: m.id, action: 'lock', mode: action,
    delta: action === 'lock' ? days : null, before: null, after: action === 'lock' ? until : null, reason, opId,
  });
  const statements: D1Stmt[] = [journal];
  if (action === 'lock') {
    // journal_id stays NULL: it would have to be read back from admin_action by op_id (no index), and that rowid can be reused after a
    // member's deletion, so it would mean nothing. No lock row carries a member id; only the journal does.
    for (const k of keys) {
      statements.push(db.prepare(
        `INSERT INTO queue_lock (lock_key, until, made_at, journal_id) VALUES (?1, ?2, ?3, NULL)
         ON CONFLICT (lock_key) DO UPDATE SET until = excluded.until, made_at = excluded.made_at, journal_id = excluded.journal_id`,
      ).bind(k, until, now));
    }
  } else {
    statements.push(db.prepare(`DELETE FROM queue_lock WHERE lock_key IN (SELECT value FROM json_each(?1))`).bind(JSON.stringify(keys)));
  }
  await db.batch(statements);
  return sessionJson(200, { locked: action === 'lock', until: action === 'lock' ? until : null, identities: keys.length }, setCookie);
}
