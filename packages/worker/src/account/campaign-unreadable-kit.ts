/** GH-2482: a member whose `campaign_state` row does not read back, called through the Worker's own `fetch`. */
import { emptyAccount } from '@lions/economy';
import worker from '../index';
import { accountHarness, seedWalletMember } from './test-kit';

export const op = (n: number): string => `${String(n).padStart(8, '0')}-5555-4555-8555-555555555555`;

/** The member's data: every table a route under test writes. */
const DATA = ['campaign_state', 'wallet', 'coin_journal', 'account_op', 'save_slot', 'brigade_state', 'credit_journal', 'device_claim', 'coupon_use'];

export type Field = 'ledger' | 'brigade';
export type H = ReturnType<typeof accountHarness>;

export async function snapshot(h: H): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of DATA) out[t] = (await h.db.prepare(`SELECT * FROM ${t}`).all()).results.map((r) => JSON.stringify(r)).sort(); // some are WITHOUT ROWID
  return out;
}

export async function corrupted(field: Field, opts: { credits?: boolean; claimed?: string; bad?: string } = {}) {
  const h = accountHarness({ handler: (req, e) => worker.fetch(req, e) });
  const now = Date.now();
  const { cookie } = await seedWalletMember(h.db, 'm1', now, { free: 500 });
  const good = { ledger: '{}', brigade: JSON.stringify(emptyAccount()) };
  await h.db
    .prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', ?1, ?2, 10, 3, ?3)")
    .bind(field === 'ledger' ? (opts.bad ?? '{') : good.ledger, field === 'brigade' ? (opts.bad ?? '{') : good.brigade, now)
    .run();
  // The session was last seen yesterday, so this request slides it and its answer must carry the refreshed cookie.
  await h.db.prepare("UPDATE session SET last_seen_day = last_seen_day - 1 WHERE member_id = 'm1'").run();
  if (opts.credits === true) await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  if (opts.claimed !== undefined) await h.db.prepare("INSERT INTO device_claim VALUES ('m1', ?1, ?2, '{}')").bind(opts.claimed, now).run();
  return { h, cookie };
}

