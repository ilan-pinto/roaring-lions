/** The idempotency log (GH-1075 A1): a write carries an `op_id`, and a retry gets the first answer back. */
import type { D1Like, D1Stmt } from '../d1';
import { errorSummary } from '../match/error-summary';

const OP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validOpId(v: unknown): v is string {
  return typeof v === 'string' && OP_ID.test(v);
}

/** Thrown by `withOp` for a malformed op id (the route answers 400). */
export class OpIdError extends Error {}

/** Thrown from a `build` callback to refuse with a status and body. Nothing is written and nothing is logged. */
export class OpReject extends Error {
  constructor(readonly status: number, readonly body: unknown) {
    super(`rejected ${status}`);
  }
}

/** GH-2482: the answer to a stored row that does not read back: a JSON 500 with a generic body. Not a 503: the app's sync
 *  loop backs off from a 503 and retries for ever, each retry charging the member's day op budget; a 500 is a strike, so the
 *  op is filed as `refused` after five and the queue moves on (the lead's contract, via the manager, GH-2482 review). */
export const STORAGE_STATUS = 500;
export const STORAGE_BODY = { error: 'storage' } as const;

/** GH-2482, GH-2592: a stored account row that does not read back (`campaign_state`, `brigade_state`). It is REPORTED, never
 *  replaced with a default: a route that read it as empty would write that default over the stored text. Inside a build it
 *  answers `STORAGE_STATUS` `storage` and writes nothing (an `OpReject`, never stored as the op's answer, so a retry after the
 *  row is repaired runs); the two reads outside one (`getState`, the claim's answer) answer the same with the session cookie. */
export class StorageUnreadable extends OpReject {
  constructor() {
    super(STORAGE_STATUS, STORAGE_BODY);
  }
}

/** What `account_op.response` holds: `{"s": status, "b": body}` (§0.33). An A1 row has no `s` and reads as 200. */
export interface OpAnswer {
  status: number;
  body: unknown;
  /** Whole seconds for the answer's `retry-after` header: set by `budgetedOp` on a refusal by a day's count, and never stored. */
  retryAfter?: number;
}

/**
 * GH-2483: a stored answer that does not read back answers a JSON 500 `storage` (a 500, not a 503: the app's sync loop counts a
 * 500 as a strike and files the op as refused after five, where a 503 is retried for ever; the manager's contract, GH-2482
 * review); it is never read as a missing one. The row is
 * inserted in the same batch as the op's own writes, so its presence proves the op was applied: re-running `build` could
 * only fail on the row's primary key, or, were the row ever missing from that batch, apply the op a second time.
 */
function answerOf(text: string, memberId: string, opId: string): OpAnswer {
  let v: unknown;
  try {
    v = JSON.parse(text) as unknown;
  } catch (err) {
    console.error('account_op answer does not read back', memberId, opId, errorSummary(err));
    return { status: 500, body: { error: 'storage' } };
  }
  if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
    const { s, b } = v as { s?: unknown; b?: unknown };
    if (typeof s === 'number' && 'b' in v) return { status: s, body: b };
  }
  return { status: 200, body: v };
}

/** The stored answer of `(memberId, opId)`, or null. Ignores `kind`, so a replay of a mission start still answers. */
export async function storedAnswer(db: D1Like, memberId: string, opId: string): Promise<OpAnswer | null> {
  const row = await db
    .prepare('SELECT response FROM account_op WHERE member_id = ?1 AND op_id = ?2')
    .bind(memberId, opId)
    .first<{ response: string }>();
  return row === null ? null : answerOf(row.response, memberId, opId);
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A stored body never holds a whole campaign (§0.33): any `CampaignView` in it becomes `{ revision, digest }`. */
export function reduceCampaigns(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reduceCampaigns);
  if (!isRec(v)) return v;
  if (typeof v.revision === 'number' && typeof v.digest === 'string' && 'ledger' in v && 'brigade' in v) {
    return { revision: v.revision, digest: v.digest };
  }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = reduceCampaigns(x);
  return out;
}

/**
 * Runs a write once per `(memberId, opId)`. A stored answer is returned as it is. Otherwise `build` makes the
 * statements, which run with the `account_op` insert in ONE batch; the insert stores `{"s": status, "b": body}`
 * with campaigns reduced. A `build` that returns a non-200 status with no statements still logs it, so a retry of a
 * stale write answers the same 409.
 *
 * Two requests with one op id can both miss the lookup. The second batch fails on `account_op`'s primary key and D1
 * rolls it back whole, so `withOp` re-reads the committed answer and returns that. Any other error (a CHECK that a
 * compare-and-swap guard tripped included), or a re-read that finds nothing, is rethrown for `budgetedOp` to judge.
 * Never use this on a route whose response carries a secret or a `Set-Cookie` (§0.23): the response is stored.
 */
export async function withOp(
  db: D1Like,
  memberId: string,
  opId: string,
  kind: string,
  now: number,
  build: () => Promise<{ statements: D1Stmt[]; status: number; response: unknown }>,
): Promise<OpAnswer> {
  if (!validOpId(opId)) throw new OpIdError('bad op id');
  const hit = await storedAnswer(db, memberId, opId);
  if (hit !== null) return hit;
  const { statements, status, response } = await build();
  const insert = db
    .prepare('INSERT INTO account_op (member_id, op_id, kind, at, response) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(memberId, opId, kind, now, JSON.stringify({ s: status, b: reduceCampaigns(response) }));
  try {
    await db.batch([...statements, insert]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/constraint|unique|primary key/i.test(msg)) throw err;
    const won = await storedAnswer(db, memberId, opId);
    if (won === null) throw err;
    return won;
  }
  return { status, body: response };
}
