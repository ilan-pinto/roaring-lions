/**
 * GH-3004: the room-creation switch, an operator lever that closes `POST /api/match` (versus and sandbox rooms alike) with no code
 * deploy. Rooms already made are untouched: joins, sockets, snapshots and every running match carry on. Two halves, either closes it:
 *   - env `ROOMS_CLOSED` on the GAME Worker (the one that serves `/api/match`), the deploy-free half: any value but empty, "0" or
 *     "false" closes creation, read FIRST and with no database statement (`npx wrangler secret put ROOMS_CLOSED`; a secret survives
 *     deploys, a dashboard var does not; `npx wrangler secret delete ROOMS_CLOSED` clears it);
 *   - the `flags` row `rooms` in the ACCOUNTS database (`roaring-lions-accounts`), the database the create path already reads for
 *     the day's room budget (`admitRoom`): the value 'closed' closes creation; no row, or any other value, is open.
 * Default OPEN: with neither set, players see no change.
 *
 * When the row cannot be read (no accounts database bound, a statement that throws, or no answer within `ROOM_SWITCH_TIMEOUT_MS`),
 * creation stays OPEN and the fault is logged: the same answer the create route already gives when ITS OWN accounts read fails
 * (`admitRoom` admits a friend room fail-open), so one database fault never gives two different answers on one request.
 *
 * Cost: one D1 statement on ACCOUNTS per create that reaches it (after the checks that need no database, before the session read and
 * the room budget); none when the env half closes it. Close and reopen by SQL on the PRODUCTION accounts D1:
 *   INSERT INTO flags (name, value, updated_at) VALUES ('rooms', 'closed', <epoch ms>) ON CONFLICT (name) DO UPDATE SET value = 'closed', updated_at = excluded.updated_at
 *   DELETE FROM flags WHERE name = 'rooms'
 */
import type { Env } from '../d1';
import { errorSummary } from './error-summary';
import { ROOM_BUDGET_TIMEOUT_MS } from './room-budget';

/** The longest the row's read may take before creation is left open: the room budget's own timeout. */
export const ROOM_SWITCH_TIMEOUT_MS = ROOM_BUDGET_TIMEOUT_MS;
/** What a refused create is answered: a 503 with this text. */
export const ROOMS_CLOSED_TEXT = 'rooms are closed';
export const ROOM_SWITCH_SQL = `SELECT value FROM flags WHERE name = 'rooms'`;

/** The env half, alone: true when `ROOMS_CLOSED` closes creation. Needs no database. */
export function roomsClosedByEnv(env: Pick<Env, 'ROOMS_CLOSED'>): boolean {
  const v = (env.ROOMS_CLOSED ?? '').trim().toLowerCase();
  return v !== '' && v !== '0' && v !== 'false';
}

/** Whether a room may be created now: the env half first, then the one-row read, open on any failure to read it. */
export async function roomCreationOpen(env: Pick<Env, 'ROOMS_CLOSED' | 'ACCOUNTS'>): Promise<boolean> {
  if (roomsClosedByEnv(env)) return false;
  const db = env.ACCOUNTS;
  if (db === undefined) return true;
  // The read settles to an answer, never a rejection: one that fails after the timeout has already answered is logged, not thrown.
  const read = (async (): Promise<boolean> => {
    try {
      return (await db.prepare(ROOM_SWITCH_SQL).first<{ value: string }>())?.value !== 'closed';
    } catch (e) {
      console.error('room switch: read failed, creation open', errorSummary(e));
      return true;
    }
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => { console.error('room switch: read timed out, creation open'); resolve(true); }, ROOM_SWITCH_TIMEOUT_MS);
  });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}
