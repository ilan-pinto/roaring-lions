/**
 * POST /stats/api/members/:publicId/credits (GH-695 S6, built as GH-1680 C7 on the server-held credits). The twin of
 * the coin route (`coins.ts`): the client sends a mode (grant, deduct, set), an amount, a reason, the `brigade_state`
 * revision its card showed (0 for a member not yet migrated) and an op id; the server computes the delta.
 *
 * Behind BOTH switches: `flags.admin` (the gate, 503 `closed`) and `flags.credits` (503 `credits_closed`; while it is
 * closed the card keeps today's read-only line and nothing here writes). No activity guard (the spec's D8.6): a credit
 * write no longer moves the campaign's revision, so a playing device gets no 409 `stale` from it.
 *
 * A member with no row and no stored campaign has nothing to migrate: 409 `no_campaign`, and nothing is seeded.
 *
 * A write is ONE batch: a member with no `brigade_state` row is lazily seeded first (`readOrSeed`, its `migrate` row),
 * then the balance through `creditWrite` (the one writer) with ONE `credit_journal` row of kind `admin` (nonce NULL), the
 * rollback mirror (`campaign_state.brigade`, `mirrorWrite`: a grant appends a `granted` Grant so the mirror's own bound
 * explains it, D8.2), the `admin_action` audit row, the day counter and the `account_op` row. So
 * `brigade_state.balance = SUM(credit_journal.delta)` holds by construction.
 *
 * The floor (D9.4): a result below 0, or above `brigade_state`'s CHECK, is REFUSED with 409 `range` before any write,
 * exactly as the coin route refuses (it never clamps).
 */
import type { Grant } from '@lions/economy';
import type { Env, D1Stmt } from '../d1';
import { isCapFailure, isCasFailure } from '../account/coin';
import { mirrorBrigade, mirrorWrite, readCampaign, storedBrigade } from '../account/campaign';
import { creditWrite, isNonceReplay, type BrigadeState, type CreditEntry } from '../account/credit';
import { readOrSeed } from '../account/credit-migrate';
import { CAS_TRIES } from '../account/config';
import { creditsOpen } from '../account/member';
import { OpReject, validOpId, withOp } from '../account/op';
import { sessionJson } from '../account/session';
import { countToday } from '../rate-day';
import { adminActionInsert } from './admin-write';
import { cleanReason, dayAdd, dayGuard, isInt } from './coins';
import { ADMIN_CREDITS_PER_ACTION, ADMIN_WRITES_PER_DAY, CREDITS_BALANCE_MAX, REASON_MAX, REASON_MIN } from './config';
import { adminWriteGate, readAdminBody } from './gate';

type Mode = 'grant' | 'deduct' | 'set';
const MODES: readonly string[] = ['grant', 'deduct', 'set'];

export async function creditsRoute(req: Request, env: Env, publicId: string, now: number): Promise<Response> {
  const w = await adminWriteGate(req, env, now, { requireOpen: true, countsToDay: false });
  if (w instanceof Response) return w;
  const { db, adminId, setCookie } = w;
  if (!(await creditsOpen(db))) return sessionJson(503, { error: 'credits_closed' }, setCookie);
  const body = await readAdminBody(req, setCookie);
  if (body instanceof Response) return body;
  const bad = (error: string) => sessionJson(400, { error }, setCookie);

  const { op_id: opId, mode, amount, reason: rawReason, revision } = body;
  if (!validOpId(opId)) return bad('op_id');
  if (typeof mode !== 'string' || !MODES.includes(mode)) return bad('mode');
  if (!isInt(amount) || amount < 0) return bad('amount'); // a `set` past the CHECK is a 409 range, below
  if (mode !== 'set' && (amount < 1 || amount > ADMIN_CREDITS_PER_ACTION)) return bad('amount');
  if (!isInt(revision) || revision < 0) return bad('revision');
  if (typeof rawReason !== 'string') return bad('reason');
  const reason = cleanReason(rawReason);
  const chars = [...reason].length;
  if (chars < REASON_MIN || chars > REASON_MAX) return bad('reason');

  const m = await db.prepare('SELECT id FROM member WHERE public_id = ?1').bind(publicId).first<{ id: string }>();
  if (m === null) return sessionJson(404, { error: 'not_found' }, setCookie);

  const build = async () => {
    const camp = await readCampaign(db, m.id);
    // A member with no row is seeded in THIS batch (the lazy seed, C6); its card showed revision 0 and the seed's balance.
    const held = await readOrSeed(db, m.id, camp === null ? null : storedBrigade(camp), { opId, now, via: 'lazy' });
    // No row AND no stored campaign: nothing to migrate, so nothing is seeded (the C6 review's finding: a seed from nothing
    // would spend the member's one migrate on an empty account) and nothing is corrected (D8.1's 409 `no_campaign`).
    if (held === null) throw new OpReject(409, { error: 'no_campaign' });
    const { row, seed } = held;
    const seen = seed === null ? row.revision : 0;
    // D9.2: the admin's expected revision is judged first, so a retry never applies a change on a balance the admin did not see.
    if (seen !== revision) throw new OpReject(409, { error: 'moved', credits: { balance: row.balance, revision: seen } });
    const m0 = mode as Mode;
    const after = m0 === 'grant' ? row.balance + amount : m0 === 'deduct' ? row.balance - amount : amount;
    // The floor: refused, never clamped (as the coins' D7.2). A CHECK trip is reserved for the revision guard.
    if (after < 0 || after > CREDITS_BALANCE_MAX) throw new OpReject(409, { error: 'range' });
    const delta = after - row.balance;
    if (delta === 0) throw new OpReject(400, { error: 'no_change' });
    if (Math.abs(delta) > ADMIN_CREDITS_PER_ACTION) throw new OpReject(400, { error: 'amount' });
    if ((await countToday(db, 'admin-writes', '', now)) >= ADMIN_WRITES_PER_DAY) throw new OpReject(429, { error: 'limit' });
    // `by` is the word "admin", never the admin's public id: a member's export copies `detail` verbatim. The reason
    // stays in `admin_action`, as the coins' does since GH-1370 C2.
    const entry: CreditEntry = { kind: 'admin', delta, detail: { mode: m0, before: row.balance, after, by: 'admin' }, opId, nonce: null, at: now };
    const state: BrigadeState = { ...row, balance: after };
    // D8.2: a grant is explained in the mirror by a `granted` entry, or the mirror's own bound would cut it on a read.
    const added: Grant[] = delta > 0 ? [{ source: 'granted', amount: delta, at: now }] : [];
    const statements: D1Stmt[] = [
      ...(seed?.statements ?? []),
      ...creditWrite(db, row, state, [entry], now),
      ...mirrorWrite(db, m.id, camp, mirrorBrigade(seed?.base ?? storedBrigade(camp), state, added), now),
      adminActionInsert(db, { at: now, adminId, memberId: m.id, action: 'credits', mode: m0, delta, before: row.balance, after, reason, opId }),
      dayAdd(db, 'admin-writes', now, 1),
      dayGuard(db, m.id, now, [['admin-writes', ADMIN_WRITES_PER_DAY]]),
    ];
    return { statements, status: 200, response: { credits: { balance: after, revision: row.revision + 1, updatedAt: now }, before: row.balance, after, delta } };
  };

  for (let attempt = 0; attempt < CAS_TRIES; attempt++) {
    try {
      const out = await withOp(db, m.id, opId, 'admin.credits', now, build);
      return sessionJson(out.status, out.body, setCookie);
    } catch (err) {
      if (err instanceof OpReject) return sessionJson(err.status, err.body, setCookie);
      if (isCapFailure(err)) return sessionJson(429, { error: 'limit' }, setCookie);
      // A lost race (the row, or the mirror's campaign, moved; or a seed raced in): the next attempt re-reads, and the
      // revision check answers 'moved' (or the seed's 409 'migrated') if it did.
      if (!isCasFailure(err) && !isNonceReplay(err)) throw err;
    }
  }
  return sessionJson(409, { error: 'busy' }, setCookie);
}
