/**
 * GH-687 slice 1: what the queue socket says. The client (slice 3) reads `ServerMsg` and sends `ClientMsg`; nothing else
 * crosses it. A client message is rebuilt field by field (`parseClientMsg`): nothing the client sends is kept as it came.
 * No id travels from the client: the member is the session cookie's, read by the Worker at the upgrade.
 */
import { CASUAL_MAPS, type CasualMap } from './contract';

export type Side = 'kdf' | 'sarim';
export const SIDES: readonly Side[] = ['kdf', 'sarim'];

/** The limits the design states (section 6). One table, so a test pins each by its literal. */
export const QUEUE_LIMITS = {
  /** Entries waiting at once; the 501st gets `closed{full}`. */
  queueSize: 500,
  /** A burst of messages, then `refillMs` for each one more. */
  burst: 8,
  refillMs: 1000,
  maxMessageBytes: 4096,
  /** Messages over an entry's whole life (the protocol needs about 4). */
  maxMessages: 40,
  /** A search that lasts this long ends `closed{idle}`. */
  searchMs: 10 * 60_000,
  /** The accept window of a `found`. */
  acceptMs: 15_000,
  /** The newcomer pool restricts a newcomer for its first 30 s and ranks it for 30 s more (the design's section 2.2). */
  newcomerReleaseMs: 30_000,
  /** After this wait the newcomer pool and a rematch hold are ignored. */
  anyoneMs: 60_000,
  /** The band preference ends here. */
  bandMs: 30_000,
  /** The requeue token's life, and a spent nonce's. */
  tokenMs: 10 * 60_000,
  /** `busy` outlives the 25-minute cap by margin, so a lost room callback cannot strand a member. */
  busyMs: 35 * 60_000,
  /** Slice 1's one cooldown rung; slice 2 adds the ladder 1, 2, 4, 8, 15 minutes. */
  cooldownMs: 60_000,
  /** Matches that STARTED before a member leaves the newcomer pool, and agreed wins that also end it. */
  newcomerStarted: 5,
  newcomerWins: 3,
  /** Mints in one wake. */
  mintsPerWake: 8,
  /** `/state` polls in one wake. Each is a Durable Object call, and DO calls count against Free's 50 internal subrequests: with
   *  8 mints (one `create-public` call each, up to 5 on retries) a wake makes 16 such calls normally and at most 8 x 5 + 8 = 48. */
  pollsPerWake: 8,
} as const;

/** What a queue socket may be told it is closed for. `signin`, `switch`, `new` and `unavailable` are said by the Worker at the
 *  upgrade, with no object reached. `unavailable` is a D1 read that failed or timed out: the join is refused, never admitted. */
export type ClosedReason =
  | 'signin' | 'switch' | 'new' | 'unavailable'
  | 'cap' | 'full' | 'build' | 'cooldown' | 'daily' | 'busy' | 'locked' | 'idle'
  | 'replaced' | 'rate' | 'bad';

export type ClientMsg =
  | { t: 'join'; build: string; sides: Side[]; maps: CasualMap[]; requeue?: string }
  | { t: 'accept' }
  | { t: 'decline' }
  | { t: 'leave' };

export type ServerMsg =
  /** `requeue`: the WAITING token (GH-2234 6c), absent only when it could not be signed. */
  | { t: 'queued'; position: 'few' | 'some' | 'many'; requeue?: string }
  | { t: 'band'; stage: 0 | 1 | 2 | 3 }
  | { t: 'found'; deadline: number }
  | { t: 'matched'; code: string; seat: 0 | 1; ticket: string; requeue: string }
  | { t: 'requeued' }
  | { t: 'closed'; reason: ClosedReason; until?: number };

const BUILD_MAX = 64;
const TOKEN_MAX = 256;

/** A non-empty, de-duplicated subset of `allowed`, in `allowed`'s order; null for anything else (a non-array, an unknown member, an empty set). */
function subsetOf<T extends string>(v: unknown, allowed: readonly T[]): T[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > allowed.length) return null;
  if (!v.every((x) => typeof x === 'string' && (allowed as readonly string[]).includes(x))) return null;
  const out = allowed.filter((a) => v.includes(a));
  return out.length === 0 ? null : out;
}

/** Parses one client text. Null is a refusal (the object closes the socket); no field of the result is the client's own object. */
export function parseClientMsg(text: string): ClientMsg | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (o.t === 'accept' || o.t === 'decline' || o.t === 'leave') return { t: o.t };
  if (o.t !== 'join') return null;
  if (typeof o.build !== 'string' || o.build === '' || o.build.length > BUILD_MAX) return null;
  const sides = subsetOf(o.sides, SIDES);
  const maps = subsetOf(o.maps, CASUAL_MAPS);
  if (sides === null || maps === null) return null;
  if (o.requeue !== undefined && (typeof o.requeue !== 'string' || o.requeue.length > TOKEN_MAX)) return null;
  return { t: 'join', build: o.build, sides, maps, ...(o.requeue === undefined ? {} : { requeue: o.requeue }) };
}
