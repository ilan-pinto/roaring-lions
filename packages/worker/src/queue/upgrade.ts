/**
 * `GET /api/queue/ws` (GH-687 slice 1, casual queue design sections 3.1, 3.3 and 6): the game Worker's half of a join.
 *
 * The order is the design's, and each step refuses before the next costs anything:
 *   1. the Origin rule (`originAllowed`, as `handleMatch`), then 503 when `QUEUE`, `QUEUE_LIMIT`, `ACCOUNTS` or `TICKET_SECRET` is unbound;
 *   2. `QUEUE_LIMIT` per address (`ipBudgetAddress`, the /64 for IPv6), BEFORE any D1 statement; unbound it is 503, never "no limit";
 *   3. the member, from the session cookie ONLY (a guest is `closed{signin}`);
 *   4. the switch `flags.casual` (cached 60 s in the isolate), the lock keys (`lock-key.ts`), then eligibility: ONE statement (`eligibility.ts`);
 *   5. the entry goes to the object in a request built from FRESH headers.
 *
 * A refusal the client must read cannot be an HTTP status (a browser cannot read a failed upgrade's body), so the Worker accepts a
 * `WebSocketPair` itself, sends `{t:'closed', reason}` (and `until` for a cap, a daily limit or a new account) and closes it. No object is reached. FAIL CLOSED: a D1 read that throws or
 * outlasts `D1_TIMEOUT_MS` is `closed{unavailable}`; the join is never admitted on an error. At most 6 statements here (the session
 * 1, plus 2 for its sliding refresh when due; the flag 1; the member's identity rows 1 (GH-2877); eligibility 1), against the 7 the design allows.
 *
 * A member may join whatever the account's age (GH-3241, the lead's ruling). The reason `new` stays in the wire's list so that every
 * page still reads it; nothing here sends it.
 */
import { QUEUE_WS_PATH } from '@lions/net';
import type { Env } from '../d1';
import { originAllowed } from '../origin';
import { resolveSession } from '../account/session';
import { ipBudgetAddress } from '../rate-day';
import { readEligibility } from './eligibility';
import { readCasualMode } from './casual-mode';
import { lockKeysOf } from './lock-key';
import { CASUAL_QUEUE_NAME } from './contract';
import { encodeHead, HEAD_HEADER, type QueueHead } from './entry';
import { netKeysOf } from './keys';
import { QUEUE_LIMITS, type ClosedReason, type ServerMsg } from './protocol';
import { withTimeout } from './timeout';
import { publicCapReached } from './public-place';
import { DAY_MS, dayOf } from '../rate-day';
import type { UpgradeInit } from '../do-types';
import { errorSummary } from '../match/error-summary';

export const QUEUE_PATH = QUEUE_WS_PATH;
/** The D1 phase of an upgrade gives up here and refuses. */
export const D1_TIMEOUT_MS = 2500;

/** How a refusal reaches the client. The default accepts a pair; a test swaps it (node has no `WebSocketPair` and no 101). */
export interface QueueIo {
  refuse(reason: ClosedReason, setCookie: string | null, until?: number): Response;
}

export const workerdIo: QueueIo = {
  refuse(reason, setCookie, until) {
    const pair = new WebSocketPair();
    const ws = pair[1] as WebSocket & { accept(): void };
    ws.accept();
    const msg: ServerMsg = { t: 'closed', reason, ...(until === undefined ? {} : { until }) };
    ws.send(JSON.stringify(msg));
    ws.close(1000, reason);
    return new Response(null, { status: 101, webSocket: pair[0], ...(setCookie === null ? {} : { headers: { 'set-cookie': setCookie } }) } as UpgradeInit);
  },
};

async function limited(req: Request, limiter: NonNullable<Env['QUEUE_LIMIT']>): Promise<boolean> {
  // Keyed on the address's budget form, as every other per-address count here: one IPv6 subscriber holds a whole /64 (review F11).
  const { success } = await limiter.limit({ key: ipBudgetAddress(req.headers.get('cf-connecting-ip') ?? 'unknown') });
  return !success;
}

export async function handleQueue(req: Request, env: Env, now: number, io: QueueIo = workerdIo): Promise<Response> {
  if (!originAllowed(req, env)) return new Response('origin', { status: 403 });
  const { QUEUE, ACCOUNTS, TICKET_SECRET, QUEUE_LIMIT } = env;
  // A bound queue with NO limiter is unconfigured, not unlimited: the public socket is never open without its limit (review F11).
  if (!QUEUE || !ACCOUNTS || !TICKET_SECRET || !QUEUE_LIMIT) return new Response('the queue is not configured', { status: 503 });
  if (new URL(req.url).pathname !== QUEUE_PATH) return new Response('not found', { status: 404 });
  if (req.method !== 'GET') return new Response('method', { status: 405 });
  if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('expected websocket', { status: 426 });
  if (await limited(req, QUEUE_LIMIT)) return new Response('slow down', { status: 429 });

  const slid: { cookie: string | null } = { cookie: null };
  let head: QueueHead;
  try {
    const verdict = await withTimeout((async (): Promise<ClosedReason | { cap: number } | { daily: number } | { opens: number } | QueueHead> => {
      const got = await resolveSession(req, ACCOUNTS, now);
      if (got === null) return 'signin';
      slid.cookie = got.setCookie;
      const mode = await readCasualMode(ACCOUNTS, env, now);
      if (mode === 'closed') return 'switch';
      // GH-2877: the member's lock keys, one read of the identity rows and one HMAC each (none, and no read, without the pepper), then
      // the eligibility statement reads the lock with them: 2 statements for the lock, inside the design's seven.
      const lockKeys = await lockKeysOf(ACCOUNTS, env.QUEUE_LOCK_PEPPER, got.session.memberId);
      // GH-2910: the address's day keys first (two HMACs, no statement): the eligibility statement reads the address's public matches with them.
      const nets = await netKeysOf(TICKET_SECRET, req.headers.get('cf-connecting-ip'), now);
      const who = await readEligibility(ACCOUNTS, got.session.memberId, lockKeys, now, nets);
      if (who === null) return 'signin';
      // A non-tester under `testers` gets the closed queue's own answer: the reply says no list exists.
      // Under `open` the list gates no one (it is KEPT: set back to `testers` it gates again with no deploy).
      if (mode === 'testers' && !who.tester) return 'switch';
      if (who.locked) return 'locked';
      // GH-2892: the day's public places are spent, so the object is never reached. AFTER the switch and the tester clause (a non-tester
      // learns nothing of the queue's day) and read in the eligibility statement, so it costs no statement.
      if (publicCapReached(env, who.places)) return { cap: (dayOf(now) + 1) * DAY_MS };
      // GH-2910: this address has had its public matches today (read in the same statement).
      if (who.netN >= QUEUE_LIMITS.publicPerNetDay) return { daily: (dayOf(now) + 1) * DAY_MS };
      return {
        memberId: who.member.memberId, ...nets,
        band: who.band, newcomer: who.newcomer, member: who.member, ...(lockKeys.length === 0 ? {} : { lockKeys }),
      };
    })(), D1_TIMEOUT_MS);
    if (typeof verdict === 'string') return io.refuse(verdict, slid.cookie);
    if ('cap' in verdict) return io.refuse('cap', slid.cookie, verdict.cap);
    if ('daily' in verdict) return io.refuse('daily', slid.cookie, verdict.daily);
    if ('opens' in verdict) return io.refuse('new', slid.cookie, verdict.opens);
    head = verdict;
  } catch (e) {
    console.error('queue: the upgrade could not read the accounts database, join refused', errorSummary(e));
    return io.refuse('unavailable', slid.cookie);
  }

  // FRESH headers: the only two the object reads. Nothing the client sent (a forged member, band or address header included) is copied.
  const fresh = new Headers({ upgrade: 'websocket', [HEAD_HEADER]: encodeHead(head) });
  try {
    // Bounded and FAIL CLOSED (GH-2234 N5): an object that never answers is `unavailable`, not a hung upgrade.
    const res = await withTimeout(QUEUE.get(QUEUE.idFromName(CASUAL_QUEUE_NAME)).fetch(new Request('https://mm/ws', { headers: fresh })), D1_TIMEOUT_MS);
    if (slid.cookie === null) return res;
    const out = new Response(res.body, res);
    out.headers.append('set-cookie', slid.cookie);
    return out;
  } catch (e) {
    console.error('queue: the object did not answer, join refused', errorSummary(e));
    return io.refuse('unavailable', slid.cookie);
  }
}
