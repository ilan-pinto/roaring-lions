/** Rate limits and day budgets for the accounts routes (GH-1075 A1). The per-minute bindings bound a burst;
 *  the day budgets live in the ACCOUNTS database's `rate_day`. No IP is stored: only `ipKey`, which keys an IPv6
 *  address on its /64 (`ipBudgetAddress`, in `rate-day.ts` since GH-2901). */
import type { D1Like, Env, RateLimiter } from '../d1';
import { bump, countToday, ipBudgetAddress, ipKey, ipSecret } from '../rate-day';
import { NEW_ALL, NEW_PER_IP, OPS_ALL, OPS_PER_MEMBER, START_ALL, START_PER_IP } from './config';

/** True when the request is over the per-minute limit. No limiter bound means not limited here; `handleAccount`
 *  answers 503 before any route when ACCOUNTS is bound without both limiters, so that case never reaches this. */
export async function perMinute(req: Request, limiter: RateLimiter | undefined): Promise<boolean> {
  if (!limiter) return false;
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  const { success } = await limiter.limit({ key: ipBudgetAddress(ip) }); // the /64 of an IPv6 address (GH-2906)
  return !success;
}

/** True when a new account may be made today. The per-ip count is skipped without a secret. Read first (GH-2559, as
 *  `startBudget` does): at the day-wide cap a refused first sign-in writes nothing, so it does not spend one of its
 *  address's `NEW_PER_IP` for the day. */
export async function newAccountBudget(db: D1Like, env: Env, req: Request, now: number): Promise<boolean> {
  if ((await countToday(db, 'acct-new-all', '', now)) >= NEW_ALL) return false;
  const secret = ipSecret(env);
  if (secret !== null) {
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    if (!(await bump(db, 'acct-new-ip', await ipKey(secret, ip, now), now, NEW_PER_IP))) return false;
  }
  return bump(db, 'acct-new-all', '', now, NEW_ALL);
}

/** True when a sign-in may be started today (steam/start writes a challenge row). Per-ip first, so an over-ip
 *  request does not burn the overall count. The per-ip count is skipped without a secret. */
export async function startBudget(db: D1Like, env: Env, req: Request, now: number): Promise<boolean> {
  // Read first: once the overall cap is hit, a refused request must write nothing (no per-ip row for a fresh address).
  if ((await countToday(db, 'acct-start-all', '', now)) >= START_ALL) return false;
  const secret = ipSecret(env);
  if (secret !== null) {
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    if (!(await bump(db, 'acct-start-ip', await ipKey(secret, ip, now), now, START_PER_IP))) return false;
  }
  return bump(db, 'acct-start-all', '', now, START_ALL);
}

/** True when this member's write may proceed today. Read first (as `startBudget` does): once the overall cap is
 *  reached, a refused write bumps no member row. */
export async function opBudget(db: D1Like, memberId: string, now: number): Promise<boolean> {
  if ((await countToday(db, 'acct-all', '', now)) >= OPS_ALL) return false;
  if (!(await bump(db, 'acct-ops', memberId, now, OPS_PER_MEMBER))) return false;
  return bump(db, 'acct-all', '', now, OPS_ALL);
}
