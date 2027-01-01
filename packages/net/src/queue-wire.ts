/**
 * GH-687 (casual queue design §3.1, §5.1): what the casual queue's socket carries, in ONE place both ends import. The Worker's
 * `queue/protocol.ts` re-exports these under its own names and keeps the parsing of a client text; the app's Find an opponent
 * screen (slice 3) imports them from here, so the client is built against the server's shapes, never a copy of them.
 *
 * No id travels from the client: the member is the session cookie's, read by the Worker at the upgrade, and the upgrade URL
 * carries no query string.
 */

/** The socket's path on the game's own origin. */
export const QUEUE_WS_PATH = '/api/queue/ws';

export type QueueSide = 'kdf' | 'sarim';
export const QUEUE_SIDES: readonly QueueSide[] = ['kdf', 'sarim'];

/** The casual pool on Workers Free (§5.2): the four 25-minute versus maps. The large maps join on Paid (Q6). */
export const CASUAL_MAPS = ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats'] as const;
export type CasualMap = (typeof CASUAL_MAPS)[number];

/** The decline cooldown's ladder (casual queue design §6): a decline, a lapse, a no-show or a face-off leave costs the member's next
 *  rung, 1, 2, 4, 8, then 15 minutes, forgiven an hour after the last one (GH-2723). Here because both ends read it: the Worker
 *  steps it, and the app's Find an opponent screen holds a refused search for at most its top rung. */
export const QUEUE_COOLDOWN_LADDER_MS: readonly number[] = [60_000, 120_000, 240_000, 480_000, 900_000];

/** The most OTHER searchers the wire ever counts: at this number it reads "10 or more", so a full queue is not told of every join. */
export const QUEUE_COUNT_CAP = 10;

/** What a queue socket may be told it is closed for. `signin`, `switch`, `locked`, `cap`, `daily` and `unavailable` may be said by
 *  the Worker at the upgrade, with no object reached; the object says `locked`, `cap` and `daily` too. `unavailable` is a D1 read
 *  that failed or timed out: the join is refused, never admitted. `new` is no longer sent: a member may join whatever the account's
 *  age (GH-3241). It stays so that every page can read it. `missed` (GH-2250) is the day's first missed Accept: no wait, and no
 *  `until`. */
export type QueueClosedReason =
  | 'signin' | 'switch' | 'new' | 'unavailable'
  | 'cap' | 'full' | 'build' | 'cooldown' | 'missed' | 'daily' | 'busy' | 'locked' | 'idle'
  | 'replaced' | 'rate' | 'bad';

export type QueueClientMsg =
  /** `missed`: this page can read the reason `missed`. One opened before it existed does not say so, and is told `cooldown` with no time. */
  | { t: 'join'; build: string; sides: QueueSide[]; maps: CasualMap[]; requeue?: string; missed?: true }
  | { t: 'accept' }
  | { t: 'decline' }
  | { t: 'leave' };

export type QueueServerMsg =
  /** `requeue`: the WAITING token (GH-2234 6c), absent only when it could not be signed. */
  /** `others`: how many OTHER players are in the search, 0 to `QUEUE_COUNT_CAP` (that many or more). `position` is the coarse word a page
   *  opened before `others` still reads; today's screen does not. */
  | { t: 'queued'; position: 'few' | 'some' | 'many'; others?: number; requeue?: string }
  /** The count of other searchers changed. The server says it by itself, when a player comes or goes: the client never asks. */
  | { t: 'count'; others: number }
  | { t: 'band'; stage: 0 | 1 | 2 | 3 }
  | { t: 'found'; deadline: number }
  | { t: 'matched'; code: string; seat: 0 | 1; ticket: string; requeue: string }
  | { t: 'requeued' }
  /** `until` is the server's clock. `ms` (a cooldown only, GH-2723) is how long was LEFT when it was sent, so a client whose clock
   *  is off holds the rung itself rather than its clock's idea of `until`; a client that predates it rebuilds the message field by
   *  field and never sees it. */
  | { t: 'closed'; reason: QueueClosedReason; until?: number; ms?: number };
