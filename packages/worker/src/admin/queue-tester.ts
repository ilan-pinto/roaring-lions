/**
 * POST /stats/api/members/:publicId/tester (GH-2892, casual queue design section 7 item 5 B). The lead or an admin adds a member to the queue's
 * tester allow-list (`queue_tester`) or removes them, from the member's card. Behind the same three gates as a coin correction
 * (`adminWriteGate`: the /stats password, a game session whose member is in `admin_member`, `flags.admin` = 'open': refused 503 `closed`
 * while the switch is closed), and journalled in `admin_action` (action 'tester', mode 'add' or 'remove', before and after 0 or 1) in the SAME
 * batch as the write.
 *
 * Never a client value decides who is a tester: the body names an action and a reason, the member is the Player ID in the path, and the
 * admin is the game session's member. A change that changes nothing (adding a tester, removing a non-tester) is a 409 and writes nothing; a race
 * past that read is a write that changes no row, and the journal row (`onlyIfChanged`) is then not written either. `added_by` is the admin's member id (the row says who, the export never does).
 */
import type { D1Stmt, Env } from '../d1';
import { sessionJson } from '../account/session';
import { adminActionInsert } from './admin-write';
import { cleanReason } from './coins';
import { REASON_MAX, REASON_MIN } from './config';
import { adminWriteGate, readAdminBody } from './gate';

export async function testerRoute(req: Request, env: Env, publicId: string, now: number): Promise<Response> {
  const w = await adminWriteGate(req, env, now, { requireOpen: true, countsToDay: true });
  if (w instanceof Response) return w;
  const { db, adminId, setCookie } = w;
  const body = await readAdminBody(req, setCookie);
  if (body instanceof Response) return body;
  const bad = (error: string) => sessionJson(400, { error }, setCookie);

  const action = body.action;
  if (action !== 'add' && action !== 'remove') return bad('action');
  if (typeof body.reason !== 'string') return bad('reason');
  const reason = cleanReason(body.reason);
  const chars = [...reason].length;
  if (chars < REASON_MIN || chars > REASON_MAX) return bad('reason');

  const m = await db
    .prepare('SELECT m.id AS id, EXISTS (SELECT 1 FROM queue_tester t WHERE t.member_id = m.id) AS tester FROM member m WHERE m.public_id = ?1')
    .bind(publicId)
    .first<{ id: string; tester: number }>();
  if (m === null) return sessionJson(404, { error: 'not_found' }, setCookie);
  const was = m.tester === 1;
  if (was === (action === 'add')) return sessionJson(409, { error: 'no_change' }, setCookie);

  // The write FIRST, then the journal row only if the write changed a row (`changes() = 1`, same batch): two simultaneous adds that both passed the
  // read above journal once, not twice.
  const statements: D1Stmt[] = [
    action === 'add'
      ? db.prepare('INSERT INTO queue_tester (member_id, added_at, added_by) VALUES (?1, ?2, ?3) ON CONFLICT (member_id) DO NOTHING').bind(m.id, now, adminId)
      : db.prepare('DELETE FROM queue_tester WHERE member_id = ?1').bind(m.id),
    adminActionInsert(db, {
      at: now, adminId, memberId: m.id, action: 'tester', mode: action, before: was ? 1 : 0, after: was ? 0 : 1, reason, opId: crypto.randomUUID(), onlyIfChanged: true,
    }),
  ];
  await db.batch(statements);
  return sessionJson(200, { tester: action === 'add', at: now }, setCookie);
}
