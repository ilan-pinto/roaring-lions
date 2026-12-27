/** GET coins: the signed-in member's own coin history (GH-1370 C1). The member is the cookie's, never a parameter.
 *  The SELECT names an allow-list of fields and never `detail` itself, so no audit text (`reason`, `before`, `by`,
 *  `receipt`, coupon ids) can reach the answer; it never touches `admin_action` or `member`.
 *
 *  GH-3004, server limits: a request takes one of the member's `ACCOUNT_READS_PER_DAY`, and the claim times are read once
 *  for the page. `moved` marks a purchase the guest-to-account move carried over: the claim writes its journal rows
 *  and its `device_claim` row in one batch with one `at` (claim.ts), so
 *  a unit or tier row whose `at` is one of the member's claim times came with it, on whichever page it lands. */
import type { CoinRowView, CoinWhat, CoinsView } from '@lions/economy';
import { COINS_NOTE_MAX, COINS_PAGE_DEFAULT, COINS_PAGE_MAX } from './config';
import { accountJson } from './http';
import { overDayLimit } from './limits';
import type { AccountCtx } from './routes';
import { requireSession, sessionJson } from './session';

interface Row {
  id: number;
  at: number;
  kind: string;
  free_delta: number;
  source: unknown;
  mission_id: unknown;
  unit_id: unknown;
  track: unknown;
  tier: unknown;
  note: unknown;
  refund: number;
  /** Every `device_claim.at` of the member, a JSON array: one read for the statement, the same value on every row. */
  claimed_at: string;
}

const BEFORE = /^\d{1,15}$/;
const LIMIT = /^\d{1,2}$/;
const ID_MAX = 64;
const TRACK_MAX = 32;

/** Catalogue ids are slugs: one byte a character, no control characters, so a row's size is bounded in BYTES (a
 *  control character would escape to six). Anything else is dropped and the row words generically. */
const SLUG = /^[A-Za-z0-9_.-]+$/;
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.length > 0 && v.length <= max && SLUG.test(v) ? v : undefined);
/** An admin's note: text within COINS_NOTE_MAX code points. An over-long one is dropped, not cut. */
const note = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 && [...v].length <= COINS_NOTE_MAX ? v : undefined);

function whatOf(r: Row, claimedAt: ReadonlySet<number>): CoinWhat {
  const moved = claimedAt.has(r.at);
  switch (r.kind) {
    case 'earn': {
      const missionId = str(r.mission_id, ID_MAX);
      return { kind: 'earn', source: str(r.source, ID_MAX) ?? '', ...(missionId === undefined ? {} : { missionId }) };
    }
    case 'backfill':
    case 'claim':
      return { kind: 'move' };
    case 'unit':
      return { kind: 'unit', unitId: str(r.unit_id, ID_MAX) ?? '', moved };
    case 'tier': {
      const tier = typeof r.tier === 'number' && Number.isInteger(r.tier) && r.tier >= 0 && r.tier <= 99 ? r.tier : 0;
      return { kind: 'tier', unitId: str(r.unit_id, ID_MAX) ?? '', track: str(r.track, TRACK_MAX) ?? '', tier, moved, ...(r.refund === 1 ? { refund: true as const } : {}) };
    }
    case 'coupon':
      return { kind: 'coupon' };
    case 'reset':
      return { kind: 'reset' };
    case 'admin': {
      const n = note(r.note);
      return { kind: 'team', ...(n === undefined ? {} : { note: n }) };
    }
    default:
      return { kind: 'other' };
  }
}

export async function coins(ctx: AccountCtx): Promise<Response> {
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return accountJson(503, { error: 'accounts are not configured' });
  const { session, setCookie } = got;
  const over = await overDayLimit(db, 'acct-reads', session.memberId, ctx.now, setCookie);
  if (over !== null) return over;
  const q = new URL(ctx.req.url).searchParams;
  const beforeRaw = q.get('before');
  const limitRaw = q.get('limit');
  if (beforeRaw !== null && !BEFORE.test(beforeRaw)) return sessionJson(400, { error: 'query' }, setCookie);
  if (limitRaw !== null && !LIMIT.test(limitRaw)) return sessionJson(400, { error: 'query' }, setCookie);
  const limit = limitRaw === null ? COINS_PAGE_DEFAULT : Number(limitRaw);
  if (limit < 1 || limit > COINS_PAGE_MAX) return sessionJson(400, { error: 'query' }, setCookie);
  const before = beforeRaw === null ? Number.MAX_SAFE_INTEGER : Number(beforeRaw);
  const found = await db
    .prepare(
      `SELECT j.id AS id, j.at AS at, j.kind AS kind, j.free_delta AS free_delta,
         CASE WHEN json_valid(j.detail) AND json_type(j.detail, '$.source') = 'text' THEN json_extract(j.detail, '$.source')    END AS source,
         CASE WHEN json_valid(j.detail) AND json_type(j.detail, '$.missionId') = 'text' THEN json_extract(j.detail, '$.missionId') END AS mission_id,
         CASE WHEN json_valid(j.detail) AND json_type(j.detail, '$.unitId') = 'text' THEN json_extract(j.detail, '$.unitId')    END AS unit_id,
         CASE WHEN json_valid(j.detail) AND json_type(j.detail, '$.track') = 'text' THEN json_extract(j.detail, '$.track')     END AS track,
         CASE WHEN json_valid(j.detail) AND json_type(j.detail, '$.tier') = 'integer' THEN json_extract(j.detail, '$.tier')      END AS tier,
         CASE WHEN json_valid(j.detail) AND j.kind = 'admin' AND json_type(j.detail, '$.note') = 'text' THEN json_extract(j.detail, '$.note') END AS note,
         CASE WHEN json_valid(j.detail) AND j.kind = 'tier' AND json_type(j.detail, '$.refund') = 'true' THEN 1 ELSE 0 END AS refund,
         (SELECT json_group_array(d.at) FROM device_claim d WHERE d.member_id = ?1) AS claimed_at
       FROM coin_journal j
       WHERE j.member_id = ?1 AND j.id < ?2
         AND (j.free_delta != 0 OR j.kind IN ('claim', 'backfill'))
       ORDER BY j.id DESC
       LIMIT ?3`,
    )
    .bind(session.memberId, before, limit + 1)
    .all<Row>();
  const page = found.results.slice(0, limit);
  const last = page[page.length - 1];
  const claimedAt = new Set(last === undefined ? [] : (JSON.parse(last.claimed_at) as number[]));
  const rows: CoinRowView[] = page.map((r) => ({ at: r.at, delta: r.free_delta, what: whatOf(r, claimedAt) }));
  const body: CoinsView = { rows, next: found.results.length > limit && last !== undefined ? String(last.id) : null };
  return sessionJson(200, body, setCookie);
}
