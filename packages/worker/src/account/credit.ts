/**
 * The brigade credits' one writer (GH-1680 C1, the approved design §1). Only this file contains `UPDATE brigade_state`,
 * `INSERT INTO brigade_state` or `INSERT INTO credit_journal` (test C-2, the twin of A2-27). It is guarded like the
 * coin `wallet` writer (`coin.ts`): D1 has no row-level compare-and-swap, so a write guards on the revision it read
 * through the schema's own CHECK. A stale write sets `balance = -1`, the CHECK fails, and D1 rolls the whole batch back.
 * The journal rows are built from the same read, so `brigade_state.balance = SUM(credit_journal.delta)` (test C-1).
 *
 * Its callers: the victory grant (C3, `credit-grant.ts`), the credit Buy (C4, `credit-spend.ts`), the coupon, reset,
 * new-campaign and branch moves (C5) and the one-time migrate (C6, `credit-migrate.ts`).
 */
import type { CreditsView, LegacyMap, PicksMap } from '@lions/economy';
import type { D1Like, D1Stmt } from '../d1';

/** The kinds `credit_journal`'s CHECK allows (`reset`: the lead's ruling on Q1). */
export type CreditKind = 'grant' | 'spend' | 'refund' | 'migrate' | 'admin' | 'reset';

/** The fields of a `brigade_state` row a write sets. Field names are the BrigadeAccount's, so a projection is a copy. */
export interface BrigadeState {
  balance: number;
  earned_total: number;
  paid: Record<string, number>;
  campaign_paid: Record<string, number>;
  unlocks: string[];
  upgrades: Record<string, Record<string, number>>;
  picks: PicksMap;
  legacy: LegacyMap;
}

/** A read row: the state plus the member and the revision a write guards on. */
export interface BrigadeRow extends BrigadeState {
  memberId: string;
  revision: number;
}

export interface CreditEntry {
  kind: CreditKind;
  delta: number;
  detail: Record<string, unknown>;
  opId: string;
  /** The never-swept second key (§1): a grant's mission/start id, `'migrate'`, `'branches'`; NULL for a spend or admin. */
  nonce: string | null;
  at: number;
}

interface BrigadeSql {
  balance: number;
  earned_total: number;
  paid: string;
  campaign_paid: string;
  unlocks: string;
  upgrades: string;
  picks: string;
  legacy: string;
  revision: number;
}

function parseObject<T>(text: string, empty: T): T {
  try {
    const v = JSON.parse(text) as unknown;
    if (v !== null && typeof v === 'object' && Array.isArray(v) === Array.isArray(empty)) return v as T;
  } catch {
    // fall through
  }
  return empty;
}

/** The member's row, or null when the member has never been migrated (no row yet: §4's lazy seed creates it). */
export async function readBrigade(db: D1Like, memberId: string): Promise<BrigadeRow | null> {
  const r = await db
    .prepare('SELECT balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision FROM brigade_state WHERE member_id = ?1')
    .bind(memberId)
    .first<BrigadeSql>();
  if (r === null) return null;
  return {
    memberId,
    balance: r.balance,
    earned_total: r.earned_total,
    paid: parseObject<Record<string, number>>(r.paid, {}),
    campaign_paid: parseObject<Record<string, number>>(r.campaign_paid, {}),
    unlocks: parseObject<string[]>(r.unlocks, []),
    upgrades: parseObject<Record<string, Record<string, number>>>(r.upgrades, {}),
    picks: parseObject<PicksMap>(r.picks, {}),
    legacy: parseObject<LegacyMap>(r.legacy, {}),
    revision: r.revision,
  };
}

/**
 * The guarded write of `brigade_state` and one `credit_journal` insert per entry. `before` is what the caller read
 * (`readBrigade`), or `{ memberId, row: null }` for a member with no row yet: the row is then INSERTED, and a racing
 * insert that landed first trips the same CHECK through the upsert (so a lost seed race reads as a lost race, never a
 * second row). THROWS (a programming error, never a 409) when the entries' deltas do not sum to the balance's change,
 * an empty list for a balance that moved included, or when a balance or a delta is not an integer.
 *
 * A balance outside 0..10,000,000 is left to the schema's CHECK on purpose, as `walletWrite` leaves the coins' range.
 * A second entry for one (member, nonce) is left to the UNIQUE: the batch fails whole (`isNonceReplay`).
 */
export function creditWrite(
  db: D1Like,
  before: BrigadeRow | { memberId: string; row: null },
  after: BrigadeState,
  entries: CreditEntry[],
  /** The request's clock: the row's `updated_at` (GH-1680 C3; C1 stamped 0 on a fresh write with no entries). */
  now: number,
): D1Stmt[] {
  const fresh = 'row' in before;
  const from = fresh ? 0 : before.balance;
  const balance = after.balance;
  if (!Number.isInteger(balance)) throw new Error('creditWrite: balance is not an integer');
  if (!Number.isInteger(after.earned_total)) throw new Error('creditWrite: earned_total is not an integer');
  for (const e of entries) if (!Number.isInteger(e.delta)) throw new Error('creditWrite: a delta is not an integer');
  const moved = balance - from;
  const sum = entries.reduce((n, e) => n + e.delta, 0);
  if (sum !== moved) throw new Error(`creditWrite: journal sums to ${sum}, the balance moved ${moved}`);
  const json = [after.paid, after.campaign_paid, after.unlocks, after.upgrades, after.picks, after.legacy].map((v) => JSON.stringify(v));
  const memberId = before.memberId;
  const write = fresh
    ? db
        .prepare(
          `INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, ?10)
           ON CONFLICT (member_id) DO UPDATE SET balance = -1`,
        )
        .bind(memberId, balance, after.earned_total, ...json, now)
    : db
        .prepare(
          `UPDATE brigade_state SET
             balance = CASE WHEN revision = ?2 THEN ?3 ELSE -1 END,
             earned_total = ?4, paid = ?5, campaign_paid = ?6, unlocks = ?7, upgrades = ?8, picks = ?9, legacy = ?10,
             updated_at = ?11, revision = revision + 1
           WHERE member_id = ?1`,
        )
        .bind(memberId, before.revision, balance, after.earned_total, ...json, now);
  const inserts = entries.map((e) =>
    db
      .prepare(
        `INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(memberId, e.at, e.kind, e.delta, JSON.stringify(e.detail), e.opId, e.nonce),
  );
  return [write, ...inserts];
}

/**
 * A statement that writes nothing and fails the batch when the member's `brigade_state` moved since `read` (GH-1680 C4):
 * the coin `spend` prices against the row it read (its tiers, picks and unlocks), so a credit Buy landing first must
 * send it round again. `revision = revision` on a match leaves the row and its revision alone, as `spend.ts`'s campaign
 * guard does. With no row read (`null`), any row that exists now trips it: a seed raced in.
 */
export function brigadeGuard(db: D1Like, memberId: string, read: BrigadeRow | null): D1Stmt {
  return read === null
    ? db.prepare('UPDATE brigade_state SET balance = -1 WHERE member_id = ?1').bind(memberId)
    : db.prepare('UPDATE brigade_state SET balance = CASE WHEN revision = ?2 THEN balance ELSE -1 END WHERE member_id = ?1').bind(memberId, read.revision);
}

/** The wire view of a row's state (GH-1680 C4) at `revision` (a row read: its own; after a `creditWrite`: one more). */
export function creditsViewOf(s: BrigadeState, revision: number): CreditsView {
  return {
    balance: s.balance,
    earned_total: s.earned_total,
    paid: s.paid,
    campaign_paid: s.campaign_paid,
    unlocks: s.unlocks,
    upgrades: s.upgrades,
    picks: s.picks,
    legacy: s.legacy,
    revision,
  };
}

/** A batch refused because its (member, nonce) is already in the journal: a replayed grant or a second migrate. */
export const isNonceReplay = (err: unknown): boolean =>
  /UNIQUE constraint failed: credit_journal\.member_id, credit_journal\.nonce/i.test(err instanceof Error ? err.message : String(err));

/** The never-swept nonce of the one `migrate` row a member ever has (GH-1680 C6, the approved design §1 and §4). */
export const MIGRATE_NONCE = 'migrate';

/** True when the member's journal already holds its `migrate` row: a second migrate is refused (409 `migrated`), even for a
 *  member whose `brigade_state` row has gone. */
export async function migratedBefore(db: D1Like, memberId: string): Promise<boolean> {
  const r = await db.prepare('SELECT 1 AS n FROM credit_journal WHERE member_id = ?1 AND nonce = ?2').bind(memberId, MIGRATE_NONCE).first<{ n: number }>();
  return r !== null;
}
