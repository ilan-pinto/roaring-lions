/**
 * GH-2250 (casual queue design §5.1, the factory manager's ruling of 15 Dec): whether the app draws "Find an opponent" at all.
 * `GET /api/account/open` carries it as `queue: boolean`, so a dark ship shows no button that could only ever say Closed.
 *
 * True only when everything the upgrade needs is bound (`QUEUE`, `QUEUE_LIMIT`, `TICKET_SECRET`, with `ACCOUNTS` checked by the
 * caller) AND the switch `flags.casual` reads anything but closed, through the same `readCasualMode` the upgrade uses, cached 60 s
 * in the isolate. A missing row, an unbound binding or a failing read is `false`. It is a hint for drawing the entry and nothing
 * more: the upgrade still decides every join, so a member who is not a tester still gets `closed{switch}` on the socket.
 *
 * It answers a boolean and nothing else: never the flag's value, never which binding is missing.
 */
import type { D1Like, Env } from '../d1';
import { readCasualMode } from './casual-mode';
import { errorSummary } from '../match/error-summary';

export async function queueAvailable(db: D1Like, env: Env, now: number): Promise<boolean> {
  if (!env.QUEUE || !env.QUEUE_LIMIT || !env.TICKET_SECRET) return false;
  try {
    return (await readCasualMode(db, env, now)) !== 'closed';
  } catch (e) {
    console.error('queue: GET open could not read the switch, the entry is hidden', errorSummary(e));
    return false;
  }
}
