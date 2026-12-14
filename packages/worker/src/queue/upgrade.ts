/**
 * `GET /api/queue/ws` (GH-687 slice 1, casual queue design sections 3.1, 3.3 and 6): the game Worker's half of a join.
 *
 * The order is the design's, and each step refuses before the next costs anything:
 *   1. the Origin rule (`originAllowed`, as `handleMatch`), then 503 when `QUEUE`, `ACCOUNTS` or `TICKET_SECRET` is unbound;
 *   2. `QUEUE_LIMIT` per address, BEFORE any D1 statement (unbound: no limit, as `limited()` in match/routes.ts);
 *   3. the member, from the session cookie ONLY (a guest is `closed{signin}`);
 *   4. the switch `flags.casual` (cached 60 s in the isolate), then eligibility: ONE statement (`eligibility.ts`);
 *   5. the entry goes to the object in a request built from FRESH headers.
 *
 * A refusal the client must read cannot be an HTTP status (a browser cannot read a failed upgrade's body), so the Worker accepts a
 * `WebSocketPair` itself, sends `{t:'closed', reason}` and closes it. No object is reached. FAIL CLOSED: a D1 read that throws or
 * outlasts `D1_TIMEOUT_MS` is `closed{unavailable}`; the join is never admitted on an error. At most 5 statements here (the session
 * 1, plus 2 for its sliding refresh when due; the flag 1; eligibility 1), against the 7 the design allows.
 */
import type { Env } from '../d1';
import { originAllowed } from '../origin';
import { resolveSession } from '../account/session';
import { ACCOUNT_MIN_AGE_MS, readEligibility } from './eligibility';
import { readCasualMode } from './casual-mode';
import { CASUAL_QUEUE_NAME } from './contract';
import { encodeHead, HEAD_HEADER, type QueueHead } from './entry';
import { netKeyOf } from './keys';
import type { ClosedReason, ServerMsg } from './protocol';
import type { UpgradeInit } from '../do-types';

export const QUEUE_PATH = '/api/queue/ws';
/** The D1 phase of an upgrade gives up here and refuses. */
export const D1_TIMEOUT_MS = 2500;

/** How a refusal reaches the client. The default accepts a pair; a test swaps it (node has no `WebSocketPair` and no 101). */
export interface QueueIo {
  refuse(reason: ClosedReason, setCookie: string | null): Response;
}

export const workerdIo: QueueIo = {
  refuse(reason, setCookie) {
    const pair = new WebSocketPair();
    const ws = pair[1] as WebSocket & { accept(): void };
    ws.accept();
    const msg: ServerMsg = { t: 'closed', reason };
    ws.send(JSON.stringify(msg));
    ws.close(1000, reason);
    return new Response(null, { status: 101, webSocket: pair[0], ...(setCookie === null ? {} : { headers: { 'set-cookie': setCookie } }) } as UpgradeInit);
  },
};

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('d1 timeout')), ms); });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function limited(req: Request, env: Env): Promise<boolean> {
  if (!env.QUEUE_LIMIT) return false;
  const { success } = await env.QUEUE_LIMIT.limit({ key: req.headers.get('cf-connecting-ip') ?? 'unknown' });
  return !success;
}

export async function handleQueue(req: Request, env: Env, now: number, io: QueueIo = workerdIo): Promise<Response> {
  if (!originAllowed(req, env)) return new Response('origin', { status: 403 });
  const { QUEUE, ACCOUNTS, TICKET_SECRET } = env;
  if (!QUEUE || !ACCOUNTS || !TICKET_SECRET) return new Response('the queue is not configured', { status: 503 });
  if (new URL(req.url).pathname !== QUEUE_PATH) return new Response('not found', { status: 404 });
  if (req.method !== 'GET') return new Response('method', { status: 405 });
  if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('expected websocket', { status: 426 });
  if (await limited(req, env)) return new Response('slow down', { status: 429 });

  const slid: { cookie: string | null } = { cookie: null };
  let head: QueueHead;
  try {
    const verdict = await withTimeout((async (): Promise<ClosedReason | QueueHead> => {
      const got = await resolveSession(req, ACCOUNTS, now);
      if (got === null) return 'signin';
      slid.cookie = got.setCookie;
      const mode = await readCasualMode(ACCOUNTS, env, now);
      if (mode === 'closed') return 'switch';
      const who = await readEligibility(ACCOUNTS, got.session.memberId);
      if (who === null) return 'signin';
      // A non-tester under `testers` gets the closed queue's own answer, whatever the account's age: the reply says no list exists.
      if (!who.tester) return 'switch';
      if (now - who.createdAt < ACCOUNT_MIN_AGE_MS) return 'new';
      return {
        memberId: who.member.memberId, netKey: await netKeyOf(TICKET_SECRET, req.headers.get('cf-connecting-ip'), now),
        band: who.band, newcomer: who.newcomer, member: who.member,
      };
    })(), D1_TIMEOUT_MS);
    if (typeof verdict === 'string') return io.refuse(verdict, slid.cookie);
    head = verdict;
  } catch (e) {
    console.error('queue: the upgrade could not read the accounts database, join refused', e instanceof Error ? e.message : String(e));
    return io.refuse('unavailable', slid.cookie);
  }

  // FRESH headers: the only two the object reads. Nothing the client sent (a forged member, band or address header included) is copied.
  const fresh = new Headers({ upgrade: 'websocket', [HEAD_HEADER]: encodeHead(head) });
  try {
    const res = await QUEUE.get(QUEUE.idFromName(CASUAL_QUEUE_NAME)).fetch(new Request('https://mm/ws', { headers: fresh }));
    if (slid.cookie === null) return res;
    const out = new Response(res.body, res);
    out.headers.append('set-cookie', slid.cookie);
    return out;
  } catch (e) {
    console.error('queue: the object did not answer, join refused', e instanceof Error ? e.message : String(e));
    return io.refuse('unavailable', slid.cookie);
  }
}
