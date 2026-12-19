/**
 * The brigade credits' one writer (GH-1680 C1, the approved design §1). Only this file contains `UPDATE brigade_state`,
 * `INSERT INTO brigade_state` or `INSERT INTO credit_journal` (test C-2, the twin of A2-27). It is guarded like the
 * coin `wallet` writer (`coin.ts`): D1 has no row-level compare-and-swap, so a write guards on the revision it read
 * through the schema's own CHECK. A stale write sets `balance = -1`, the CHECK fails, and D1 rolls the whole batch back.
 * The journal rows are built from the same read, so `brigade_state.balance = SUM(credit_journal.delta)` (test C-1).
 *
 * Its callers: the victory grant (C3, `credit-grant.ts`), the credit Buy (C4, `credit-spend.ts`), the coupon, reset,
 * new-campaign and branch moves (C5) and the one-time migrate (C6, `credit-migrate.ts`).
 *
 * THE BRANCH-OPEN SETTLE (GH-1680 C9, the approved design §1 and §4; nonce `'branches'`). A row written while `BRANCHES_OPEN`
 * was false holds a branched track's top tier with no pick and no marker (the closed table is empty). When branching opens,
 * that tier is settled ONCE, as the migrate settles a device's: pick 1 and a legacy marker (`settleAccountPicks`, the lead's
 * Q8). It is LAZY, on the first read after open, and it is in this file so no route can skip it:
 *   - `readBrigade` answers the SETTLED row (`settleRow`), at the revision it read, and marks it (`branchSettle`). Every route
 *     decides on that, so a coin Buy, a credit Buy, a Switch or a Return never sees an unsettled tier (hole 3);
 *   - the first batch that writes or guards the row persists it: `creditWrite` and `brigadeGuard`, given a marked row, write
 *     the settled picks and markers and add ONE journal row, kind `migrate`, delta 0, nonce `'branches'`, op id `'branches'`,
 *     `INSERT OR IGNORE`, so the journal's UNIQUE (member_id, nonce) makes any second settle a no-op on the journal (never a
 *     failed batch, never a second row), and `balance = SUM(delta)` holds (C-1);
 *   - the revision does not move for the settle itself: the settled row IS the row's state from the first read after open
 *     (`settleAccountPicks` is pure and idempotent), so two requests that read one revision decided on the same picks.
 * Lazy rather than a route because a route needs a client to call it first, and every decision taken before that call
 * (a coin Buy of the other branch, a Switch offered on no marker) would read an unsettled tier; and because it adds NO
 * read anywhere (the claim's 48-of-50 query pin, `claim-budget.test.ts`, does not move: a batch is one query). Closed
 * (`BRANCHES_OPEN` false), `settleRow` answers the row unchanged and nothing here writes a pick.
 *
 * BRANCHES_OPEN IS ONE-WAY (the lead's ruling, 22 Nov, from the PR 1729 review). Once it has been opened in production,
 * closing it is a ROLLBACK that needs its own design, never a flip back. What a close then a reopen does: while closed,
 * `settleEntitlement` strips the coin wallet's branch while the `brigade_state` row keeps its pick; on reopen the wallet
 * comes back as branch 1 with a marker while the row can still hold pick 2, which breaks hole 3 (the account pick equals
 * the wallet branch), and the marker offers a SECOND free Switch, whose settle is never journalled (the `'branches'`
 * nonce is spent once). It cannot mint credits (a Return refunds `fork.price` against a tier bought at that price).
 * The guard (`branchesOneWay`, zero reads): while `BRANCHES_OPEN` is false, a row that holds any pick or legacy marker can
 * only have been written while it was open (closed, the branched table is empty, so no route, migrate or settle writes
 * one), so every write and every guard of such a row through this file REFUSES, 503 `branches_closed`, with a
 * `console.error` naming the member: the members a close would misalign are exactly the ones it stops, and nothing
 * proceeds on their rows until the rollback is designed. Reads (`GET state`, the admin card) still answer.
 */
import { BRANCHES_OPEN } from '@lions/data/branches-open';
import { migratePaid, settleAccountPicks, shippedBranched, type BranchedTable, type CreditsView, type LegacyMap, type PicksMap } from '@lions/economy';
import type { D1Like, D1Stmt } from '../d1';
import { OpReject, StorageUnreadable } from './op';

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
  /** GH-1680 C9: present when the STORED picks and markers are not yet settled; `picks`/`legacy` above are the settled
   *  ones, `from` what is stored. The first write or guard of this row persists the settle (`creditWrite`, `brigadeGuard`). */
  branchSettle?: { from: { picks: PicksMap; legacy: LegacyMap } };
}

/** The never-swept nonce (and op id) of the one branch-open settle row a member ever has (GH-1680 C9). */
export const BRANCHES_NONCE = 'branches';

/** A JSON text with every object's keys sorted: the stored maps come back in any key order. */
function sorted(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x !== null && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x,
  );
}

/**
 * The row as the branch-open settle leaves it (GH-1680 C9): its picks and markers settled against its tiers by
 * `settleAccountPicks`, marked `branchSettle` when that changed what is stored. Closed (`open` false) it is the row itself:
 * the closed table is empty, and settling against it would strip what the row holds. Pure.
 */
export function settleRow(row: BrigadeRow, open: boolean = BRANCHES_OPEN, branched: BranchedTable = shippedBranched()): BrigadeRow {
  if (!open) return row;
  const s = settleAccountPicks(row.upgrades, row.picks, row.legacy, branched);
  if (sorted(s.picks) === sorted(row.picks) && sorted(s.legacy) === sorted(row.legacy)) return row;
  return { ...row, picks: s.picks, legacy: s.legacy, branchSettle: { from: { picks: row.picks, legacy: row.legacy } } };
}

/**
 * The one-way guard (above). THROWS `OpReject(503, branches_closed)` when `BRANCHES_OPEN` is false and the row read holds a
 * pick or a legacy marker, i.e. it was written while branching was open. No read: the row is the caller's. `open` is for tests.
 */
export function branchesOneWay(read: BrigadeRow, open: boolean = BRANCHES_OPEN): void {
  if (open) return;
  const holds = (m: Record<string, Record<string, unknown>>): boolean => Object.values(m).some((t) => Object.keys(t).length > 0);
  if (!holds(read.picks) && !holds(read.legacy)) return;
  console.error('BRANCHES_OPEN is false, but this credits row was written while it was open: closing it is a rollback that needs its own design (GH-1680)', read.memberId);
  throw new OpReject(503, { error: 'branches_closed' });
}

/** The settle's journal row: delta 0, so the balance invariant needs nothing; a second one is ignored by the UNIQUE. */
function settleInsert(db: D1Like, row: BrigadeRow, at: number): D1Stmt[] {
  if (row.branchSettle === undefined) return [];
  const detail = { settle: BRANCHES_NONCE, from: row.branchSettle.from, picks: row.picks, legacy: row.legacy };
  return [
    db
      .prepare(
        `INSERT OR IGNORE INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce)
         VALUES (?1, ?2, 'migrate', 0, ?3, ?4, ?4)`,
      )
      .bind(row.memberId, at, JSON.stringify(detail), BRANCHES_NONCE),
  ];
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

/** GH-2592: a `brigade_state` row whose column is not JSON, or not the container this Worker writes there (an object, or
 *  the unlocks' array). Read as empty, as it was, a lost `paid` would let a mission pay its credits again within the day's
 *  cap, and the next write would lay the default over the stored text. Now the GH-2482 contract: 500 `storage`, nothing
 *  written, and every route that reads the row answers it (a `StorageUnreadable`, op.ts). */
export class BrigadeUnreadable extends StorageUnreadable {}

function column<T>(memberId: string, name: string, text: string, empty: T): T {
  let v: unknown;
  let why = 'shape';
  try {
    v = JSON.parse(text) as unknown;
  } catch (err) {
    why = err instanceof Error ? err.name : typeof err;
  }
  if (v !== null && typeof v === 'object' && Array.isArray(v) === Array.isArray(empty)) return v as T;
  // The error's name and the column's length only: a JSON.parse message quotes the stored text, which is the member's data.
  console.error('brigade_state row does not read back', memberId, name, why, typeof text === 'string' ? text.length : typeof text);
  throw new BrigadeUnreadable();
}

/** The member's row, or null when the member has never been migrated (no row yet: §4's lazy seed creates it). Settled for
 *  branching (GH-1680 C9, `settleRow`): every caller decides on the settled picks, and its write persists them. */
export async function readBrigade(db: D1Like, memberId: string): Promise<BrigadeRow | null> {
  const r = await db
    .prepare('SELECT balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision FROM brigade_state WHERE member_id = ?1')
    .bind(memberId)
    .first<BrigadeSql>();
  return r === null ? null : rowOf(memberId, r);
}

/**
 * GH-1680 C10: the member's credits facts as SUB-SELECTS, for a route that folds them into a read it makes anyway (the claim:
 * a batch or a read is one of D1's 50 queries an invocation, a sub-select is none). Each is gated on `flags.credits` inside
 * the SQL, so a closed Worker's read returns NULL for both and reads no credit: `credits` is the flag's value, `brigade` the
 * row as one JSON object (`brigadeOfJson`), and `migrated` whether the journal holds the member's `migrate` row (as
 * `migratedBefore`). `?1` is the member id.
 */
export const CREDITS_FACTS_SQL = `(SELECT value FROM flags WHERE name = 'credits') AS credits,
  (SELECT json_object('balance', balance, 'earned_total', earned_total, 'paid', paid, 'campaign_paid', campaign_paid, 'unlocks', unlocks,
     'upgrades', upgrades, 'picks', picks, 'legacy', legacy, 'revision', revision)
   FROM brigade_state WHERE member_id = ?1 AND (SELECT value FROM flags WHERE name = 'credits') = 'open') AS brigade,
  (SELECT 1 FROM credit_journal WHERE member_id = ?1 AND nonce = 'migrate' AND (SELECT value FROM flags WHERE name = 'credits') = 'open') AS migrated`;

/** The facts `CREDITS_FACTS_SQL` read, as the route uses them (closed: `open` false and nothing else). */
export interface CreditsFacts {
  open: boolean;
  /** The member's row, settled as `readBrigade` answers it; null for none (or closed). */
  row: BrigadeRow | null;
  /** The member was migrated before (`migratedBefore`); false closed. */
  migrated: boolean;
}

export function creditsFactsOf(memberId: string, r: { credits: string | null; brigade: string | null; migrated: number | null } | null): CreditsFacts {
  const open = r !== null && r.credits === 'open';
  if (!open) return { open: false, row: null, migrated: false };
  let row: BrigadeRow | null = null;
  if (r.brigade !== null) {
    const j = JSON.parse(r.brigade) as BrigadeSql;
    row = rowOf(memberId, j);
  }
  return { open, row, migrated: r.migrated !== null };
}

function rowOf(memberId: string, r: BrigadeSql): BrigadeRow {
  return settleRow({
    memberId,
    balance: r.balance,
    earned_total: r.earned_total,
    // GH-2580 (3): through the account's own migration, as the device's copy is: a non-integer or an inherited-member key
    // is dropped. A row this Worker wrote holds neither, so it reads exactly as before.
    paid: migratePaid(column<unknown>(memberId, 'paid', r.paid, {})),
    campaign_paid: migratePaid(column<unknown>(memberId, 'campaign_paid', r.campaign_paid, {})),
    unlocks: column<string[]>(memberId, 'unlocks', r.unlocks, []),
    upgrades: column<Record<string, Record<string, number>>>(memberId, 'upgrades', r.upgrades, {}),
    picks: column<PicksMap>(memberId, 'picks', r.picks, {}),
    legacy: column<LegacyMap>(memberId, 'legacy', r.legacy, {}),
    revision: r.revision,
  });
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
  if (!('row' in before)) branchesOneWay(before);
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
  // GH-1680 C9: a row read unsettled is persisted settled by this write (`after` was built from the settled read), with its
  // one `branches` row first, so the journal reads settle-then-move.
  return [write, ...('row' in before ? [] : settleInsert(db, before, now)), ...inserts];
}

/**
 * The statements that fail the batch when the member's `brigade_state` moved since `read` (GH-1680 C4): the coin `spend`
 * prices against the row it read (its tiers, picks and unlocks), so a credit Buy landing first must send it round again.
 * On a match the balance and the revision are left alone, as `spend.ts`'s campaign guard does. With no row read (`null`),
 * any row that exists now trips it: a seed raced in.
 *
 * GH-1680 C9: a row read unsettled (`branchSettle`) is persisted settled by the same guarded statement (the picks and
 * markers it was decided on; the revision still does not move), plus the settle's one `branches` journal row. `at` is
 * that row's clock, REQUIRED (the PR 1729 review: a default of 0 would journal a settle at the epoch if a caller forgot it).
 * An unmarked row is the one guard statement, exactly as before.
 */
export function brigadeGuard(db: D1Like, memberId: string, read: BrigadeRow | null, at: number): D1Stmt[] {
  if (read === null || read.branchSettle === undefined) return [revisionGuard(db, memberId, read)];
  return [
    db
      .prepare('UPDATE brigade_state SET balance = CASE WHEN revision = ?2 THEN balance ELSE -1 END, picks = ?3, legacy = ?4 WHERE member_id = ?1')
      .bind(memberId, read.revision, JSON.stringify(read.picks), JSON.stringify(read.legacy)),
    ...settleInsert(db, read, at),
  ];
}

/**
 * The guard alone: fails the batch when the member's `brigade_state` moved since `read` (or, `read` null, when a row now
 * exists), and writes nothing else, so a row read UNSETTLED stays as stored (GH-1680 C10: the claim, which leaves the settle to
 * the next credits write). `brigadeGuard` is this for a settled row.
 */
export function revisionGuard(db: D1Like, memberId: string, read: BrigadeRow | null): D1Stmt {
  if (read !== null) branchesOneWay(read);
  if (read === null) return db.prepare('UPDATE brigade_state SET balance = -1 WHERE member_id = ?1').bind(memberId);
  return db.prepare('UPDATE brigade_state SET balance = CASE WHEN revision = ?2 THEN balance ELSE -1 END WHERE member_id = ?1').bind(memberId, read.revision);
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

/**
 * GH-2515 F2: a claim batch refused because this device already has its `device_claim` row: another request for the same
 * device stored its result first. The claim names it as a lost race (`OpSpec.lostRace`), so the re-read answers that result.
 */
export const isDeviceClaimTaken = (err: unknown): boolean =>
  /UNIQUE constraint failed: device_claim\.member_id, device_claim\.device_id/i.test(err instanceof Error ? err.message : String(err));

/** The never-swept nonce of the one `migrate` row a member ever has (GH-1680 C6, the approved design §1 and §4). */
export const MIGRATE_NONCE = 'migrate';

/** True when the member's journal already holds its `migrate` row: a second migrate is refused (409 `migrated`), even for a
 *  member whose `brigade_state` row has gone. */
export async function migratedBefore(db: D1Like, memberId: string): Promise<boolean> {
  const r = await db.prepare('SELECT 1 AS n FROM credit_journal WHERE member_id = ?1 AND nonce = ?2').bind(memberId, MIGRATE_NONCE).first<{ n: number }>();
  return r !== null;
}
