/**
 * POST /stats/api/members/casual (GH-2877, casual queue design section 7 item 5 A): the /stats control for `flags.casual`, three values:
 * `closed`, `testers`, `open`. Behind the admin gates (the /stats password and an admin's game session), journalled in `admin_action`
 * (action 'switch', reason `casual:<value>`) in the SAME batch as the flag row.
 *   - `closed` is the brake, like the admin switch's own close: it works while `flags.admin` is closed and spends no day count.
 *   - `testers` and `open` need `flags.admin` = 'open' and count one write.
 *   - `open` is REFUSED (409 `no_pepper`) while `casualMode` would not honour it, i.e. `QUEUE_LOCK_PEPPER` is not bound: the page never
 *     writes a row the reader would read as something narrower. The reader (`casualMode`) still narrows a hand-written row.
 * Each step is a value the reader already knows; nothing here deletes `queue_tester`, so setting `testers` again gates by the list again.
 */
import type { Env } from '../d1';
import { sessionJson } from '../account/session';
import { bump } from '../rate-day';
import { CASUAL_VALUES, openHonoured } from '../queue/casual-mode';
import { adminActionInsert } from './admin-write';
import { ADMIN_WRITES_PER_DAY } from './config';
import { adminOpen, adminWriteGate, readAdminBody } from './gate';

export async function casualRoute(req: Request, env: Env, now: number): Promise<Response> {
  const w = await adminWriteGate(req, env, now, { requireOpen: false, countsToDay: false });
  if (w instanceof Response) return w;
  const { db, adminId, setCookie } = w;
  const body = await readAdminBody(req, setCookie);
  if (body instanceof Response) return body;
  const value = body.value;
  if (typeof value !== 'string' || !(CASUAL_VALUES as readonly string[]).includes(value)) return sessionJson(400, { error: 'body' }, setCookie);
  if (value !== 'closed') {
    if (!(await adminOpen(db))) return sessionJson(503, { error: 'closed' }, setCookie);
    if (value === 'open' && !openHonoured(env)) return sessionJson(409, { error: 'no_pepper' }, setCookie);
    if (!(await bump(db, 'admin-writes', '', now, ADMIN_WRITES_PER_DAY))) return sessionJson(429, { error: 'limit' }, setCookie);
  }
  await db.batch([
    db
      .prepare(
        `INSERT INTO flags (name, value, updated_at) VALUES ('casual', ?1, ?2)
         ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .bind(value, now),
    adminActionInsert(db, { at: now, adminId, memberId: null, action: 'switch', reason: `casual:${value}` }),
  ]);
  return sessionJson(200, { casual: value }, setCookie);
}
