import type { Env } from './d1';
import { handleIngest } from './ingest';
import { withSecurityHeaders } from './security-headers';
import { handleStats } from './stats';
import { handleFeedback } from './feedback-ingest';
import { handleCrash } from './crash-ingest';
import { handleArenaResults, isArenaPath } from './arena-results';
import { handlePrivacy } from './privacy-page';
import { handlePrivacyRequest, PRIVACY_REQUEST_PATH } from './privacy-request';
import { handleSecurityTxt } from './security-txt';
import { accountDepsFor, handleAccount, type WaitUntilCtx } from './account/routes';
import { handleMatch } from './match/routes';
import { handleQueue, QUEUE_PATH } from './queue/upgrade';
import { passOf, runCronPass } from './cron';

/** N0: the one Durable Object class; wrangler.jsonc's `net-v1` migration names it. */
export { MatchRoom } from './match/match-room';
/** GH-687 slice 1: the casual queue's Durable Object (migration tag `mm-v1`, binding `QUEUE`: the lead's production steps). */
export { Matchmaker } from './queue/matchmaker';

export default {
  /** `ctx` is the Workers `ExecutionContext`; optional so a test may call `fetch(req, env)`. */
  async fetch(req: Request, env: Env, ctx?: WaitUntilCtx): Promise<Response> {
    const { pathname } = new URL(req.url);
    // #559 L-5: every response the Worker writes carries the security headers.
    if (pathname === '/api/events') return withSecurityHeaders(await handleIngest(req, env, Date.now()));
    if (pathname === '/api/feedback') return withSecurityHeaders(await handleFeedback(req, env, Date.now()));
    // GH-1414: the desktop build's crash reports. Closed until the lead opens flags.crash.
    if (pathname === '/api/crash') return withSecurityHeaders(await handleCrash(req, env, Date.now()));
    if (pathname.startsWith('/api/account/')) return withSecurityHeaders(await handleAccount(req, env, Date.now(), accountDepsFor(ctx)));
    if (pathname === '/api/match' || pathname.startsWith('/api/match/')) return withSecurityHeaders(await handleMatch(req, env, Date.now()));
    // GH-687 slice 1: the casual queue's socket. Closed (every join answers closed{switch}) until the lead opens flags.casual.
    if (pathname === QUEUE_PATH) return withSecurityHeaders(await handleQueue(req, env, Date.now()));
    // GH-1075 A1: the privacy page. No D1, no cookie; closed (503) until the lead supplies the contact and age.
    if (pathname === '/privacy') return withSecurityHeaders(handlePrivacy(req));
    // GH-1417 C1/C2: the private request form; it posts to /api/feedback. C5: security.txt. No D1, no cookie.
    if (pathname === PRIVACY_REQUEST_PATH) return withSecurityHeaders(handlePrivacyRequest(req));
    if (pathname === '/.well-known/security.txt') return withSecurityHeaders(handleSecurityTxt(req));
    // GH-954 P3: public, bundled data, no D1 and no cookie. Not under /stats.
    if (isArenaPath(pathname)) return withSecurityHeaders(handleArenaResults(req, env));
    if (pathname === '/stats' || pathname.startsWith('/stats/')) return withSecurityHeaders(await handleStats(req, env, Date.now()));
    // The game's files: `assets/_headers` gives them theirs.
    return env.ASSETS.fetch(req);
  },
  /** The daily Cron Trigger (wrangler.jsonc `triggers.crons`): GH-464's
   *  180-day purge of feedback pictures, replays and contacts, N1b's of
   *  desync evidence (M-6) and of snapshot mismatch rows (snapshot S3), #559 M-3's of raw events, and the day counters, and GH-695's 180-day sweep of admin `view` rows,
   *  the account sweeps and tombstone reconcile (GH-1075), and the 180-day trim of private privacy requests (GH-1417). The work is split
   *  into two passes on alternate UTC days to stay under the Free plan's 50 D1 queries an invocation (`cron.ts`): an odd day runs the
   *  retention pass, an even day the main one. Within a pass each sweep runs whatever the other does -- a missing table on one side
   *  must not keep the other's data -- and a failure still fails the run. */
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const now = Date.now();
    await runCronPass(env, now, passOf(now));
  },
};
