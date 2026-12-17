/**
 * The campaign's one writer and the state read (GH-1075 A2). Like the wallet (`coin.ts`), the campaign row is
 * guarded by the revision a write read, through `campaign_state`'s own CHECK (§0.6, §0.34): a stale write sets
 * `bytes = 262145`, the CHECK fails, and D1 rolls the batch back. In a batch the order is wallet, campaign, slots,
 * the cap guards, then the op insert (`withOp` appends it).
 */
import {
  canonicalCampaign,
  emptyAccount,
  projectCredits,
  SAVE_VERSION,
  stickyPicks,
  type BrigadeAccount,
  type CampaignBody,
  type CampaignView,
  type ConflictAnswer,
  type CreditsView,
  type Grant,
  type SaveSlot,
  type ServerState,
  type SlotMetaView,
} from '@lions/economy';
import type { D1Like, D1Stmt } from '../d1';
import { budgetedOp } from './budget';
import { CAMPAIGN_BODY_MAX, CAMPAIGN_MAX_BYTES, SYSTEM_SLOTS } from './config';
import { capGuard, walletView } from './coin';
import { brigadeGuard, creditsViewOf, readBrigade, type BrigadeState } from './credit';
import { readOrSeed, type Seed } from './credit-migrate';
import { creditsOpen } from './member';
import { accountJson, readAccountBody } from './http';
import { OpReject, validOpId } from './op';
import type { AccountCtx } from './routes';
import { requireSession, sessionJson } from './session';
import { slotCounts, slotMetas } from './slots';

const utf8 = new TextEncoder();

/** Lowercase hex SHA-256 of the text's UTF-8, through Web Crypto (never the economy's pure-JS `sha256Hex`, §0.13). */
export async function digestOf(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface CampaignSql {
  ledger: string;
  brigade: string;
  tutorial_done: number;
  revision: number;
}

export interface CampaignRead {
  revision: number;
  body: CampaignBody;
  /** `canonicalCampaign(body)`: the string the digest covers. */
  text: string;
}

/** GH-2482: the answer to a stored row that does not read back: a JSON 500 with a generic body. Not a 503: the app's sync
 *  loop backs off from a 503 and retries for ever, each retry charging the member's day op budget; a 500 is a strike, so the
 *  op is filed as `refused` after five and the queue moves on (the lead's contract, via the manager, GH-2482 review). */
export const STORAGE_STATUS = 500;
export const STORAGE_BODY = { error: 'storage' } as const;

/**
 * GH-2482: a stored campaign row that does not read back (its ledger or brigade is not JSON, or not a shape `canonicalCampaign`
 * takes). It is REPORTED, never replaced with a default: a route that read it as empty would write that default over the
 * stored text. Inside `budgetedOp` it answers `STORAGE_STATUS` `storage` and writes nothing (an `OpReject`, never stored as the
 * op's answer, so a retry after the row is repaired runs); the two reads outside it (`getState`, the claim's answer) answer the
 * same with the session cookie, and `handleAccount` is the backstop.
 */
export class CampaignUnreadable extends OpReject {
  constructor() {
    super(STORAGE_STATUS, STORAGE_BODY);
  }
}

export async function readCampaign(db: D1Like, memberId: string): Promise<CampaignRead | null> {
  const r = await db
    .prepare('SELECT ledger, brigade, tutorial_done, revision FROM campaign_state WHERE member_id = ?1')
    .bind(memberId)
    .first<CampaignSql>();
  if (r === null) return null;
  try {
    const body = { ledger: JSON.parse(r.ledger), brigade: JSON.parse(r.brigade), tutorialDone: r.tutorial_done === 1 } as CampaignBody;
    return { revision: r.revision, body, text: canonicalCampaign(body) };
  } catch (err) {
    // The error's name and the columns' lengths only: a JSON.parse message quotes the stored text, which is the member's data.
    console.error('campaign_state row does not read back', memberId, err instanceof Error ? err.name : typeof err, r.ledger.length, r.brigade.length);
    throw new CampaignUnreadable();
  }
}

/**
 * GH-1384 §4.4: the body to WRITE for a campaign the device sent, with the stored picks kept, and never switched: a member's Switch
 * moves both stores in one write, so it is the `branch/switch` route's alone (Q11, `stickyPicks`). `sent` is the raw body (a build from
 * before branching strips the picks, and the canonical form would read that as a fresh tier 3); `sentText` is its canonical text,
 * which is returned unchanged when nothing moves (always, while branching is closed). Used where the write lands at the current
 * revision, and nowhere else: a stale body goes to a conflict slot as it came.
 *
 * GH-1680 C5: reached only while the server does NOT hold the member's credits (`flags.credits` closed, or open with no
 * `brigade_state` row yet). While it does, no body's brigade is written at all (`brigadeBody`), so the Q11 rule this
 * enforces is structural there and this is never called. It is retired once every member has a row and the flag is open.
 */
export function keepStoredPicks(camp: CampaignRead | null, sent: CampaignBody, sentText: string): { body: CampaignBody; text: string } {
  if (camp !== null) {
    const stored = (JSON.parse(camp.text) as CampaignBody).brigade;
    const brigade = stickyPicks(stored, sent.brigade);
    if (brigade !== sent.brigade) {
      const text = canonicalCampaign({ ...sent, brigade });
      return { body: JSON.parse(text) as CampaignBody, text };
    }
  }
  return { body: JSON.parse(sentText) as CampaignBody, text: sentText };
}

/** GH-2580 (2): the stored campaign's ledger in its canonical form (`sanitiseLedger`, through `camp.text`), or the empty
 *  ledger for a member with no campaign row. A route reads the stored ledger through this, never `camp.body.ledger` raw,
 *  as it reads the brigade through `storedBrigade`. */
export function storedLedger(camp: CampaignRead | null): CampaignBody['ledger'] {
  return camp === null ? {} : (JSON.parse(camp.text) as CampaignBody).ledger;
}

/** The stored campaign's brigade in its canonical form, or the empty account for a member with no campaign row. */
export function storedBrigade(camp: CampaignRead | null): BrigadeAccount {
  return camp === null ? emptyAccount() : (JSON.parse(camp.text) as CampaignBody).brigade;
}

/**
 * GH-1680 C5: the brigade `campaign_state` holds while the server holds the member's credits: the stored brigade's own
 * fields (version, coupons) with the row's credit fields laid over it (`projectCredits`, the app's rule), and the
 * `grants` a route just paid appended (`added`), exactly as the client's `payMission` / `redeemCoupon` would have
 * appended them. The grants matter: `canonicalCampaign` bounds a brigade's balance and `earned_total` by its grants
 * (`migrateAccount`, R6), so a mirror whose grants did not explain the row would read back clamped.
 */
export function mirrorBrigade(base: BrigadeAccount, s: BrigadeState, added: readonly Grant[] = []): BrigadeAccount {
  const p = projectCredits(base, s);
  return added.length === 0 ? p : { ...p, grants: [...base.grants, ...added] };
}

/**
 * GH-1680 C5, the rollback mirror (the approved design §4): the statement that rewrites `campaign_state.brigade` in a
 * credit write's own batch, for a route that does not otherwise write the campaign. It does NOT bump the campaign's
 * revision (a credit Buy must not make every queued campaign op stale); it is guarded on the revision `camp` was read
 * at through the bytes CHECK instead, so a campaign write landing in between fails the batch and `budgetedOp` re-reads.
 *
 * No campaign row (GH-1680 C6, the C5 review): a mirror with nothing in it (the empty account's credits) writes nothing, as
 * before. One with credits in it CREATES the row (an empty ledger, the mirror as its brigade), so a member never holds a
 * `brigade_state` row with credits and no mirror: a first `PUT campaign` would then project over an empty account with no
 * grants, and `canonicalCampaign`'s bound would read the balance as 0. A lost race (a row now exists) fails the CHECK.
 * The created row's ledger is EMPTY and its `tutorialDone` is false: no route that calls this holds a ledger or a tutorial
 * flag to write. That is acceptable for the mirror's one job, rollback (closing `flags.credits` reads the credits back from
 * `campaign_state.brigade`): the device's next campaign write carries its own ledger and flag at revision 1, and a closed
 * Worker's PUT writes the body whole. Since the C6 review no route reaches it with credits on a member with no campaign (a
 * seed needs a source), so it is a backstop.
 */
export function mirrorWrite(db: D1Like, memberId: string, camp: CampaignRead | null, brigade: BrigadeAccount, now: number): D1Stmt[] {
  const blank: CampaignBody = { ledger: {}, brigade: emptyAccount(), tutorialDone: false };
  const text = canonicalCampaign({ ...(camp === null ? blank : (JSON.parse(camp.text) as CampaignBody)), brigade });
  if (camp === null && text === canonicalCampaign(blank)) return [];
  const bytes = utf8.encode(text).length;
  if (bytes > CAMPAIGN_MAX_BYTES) throw new OpReject(413, { error: 'too_large' });
  const c = JSON.parse(text) as CampaignBody;
  if (camp === null) {
    return [
      db
        .prepare(
          `INSERT INTO campaign_state (member_id, ledger, brigade, tutorial_done, bytes, revision, updated_at)
           VALUES (?1, ?2, ?3, 0, ?4, 1, ?5)
           ON CONFLICT (member_id) DO UPDATE SET bytes = 262145`,
        )
        .bind(memberId, JSON.stringify(c.ledger), JSON.stringify(c.brigade), bytes, now),
    ];
  }
  return [
    db
      .prepare(
        `UPDATE campaign_state SET brigade = ?3, bytes = CASE WHEN revision = ?2 THEN ?4 ELSE 262145 END, updated_at = ?5
         WHERE member_id = ?1`,
      )
      .bind(memberId, camp.revision, JSON.stringify(c.brigade), bytes, now),
  ];
}

/**
 * GH-1680 C6: a seed's statements and the mirror of the seeded row, for a route that writes neither the row nor the campaign
 * after it (a refused Buy, an empty new-campaign, a victory with no grant and no campaign write). The seed changed what the
 * stored brigade held (the migrate's clamp, the trusted grants), so the mirror moves with it.
 */
export function seedWrite(db: D1Like, memberId: string, camp: CampaignRead | null, row: BrigadeState, seed: Seed, now: number): D1Stmt[] {
  return [...seed.statements, ...mirrorWrite(db, memberId, camp, mirrorBrigade(seed.base, row), now)];
}

/**
 * GH-1680 C5, hole 1 (the approved design §3): the body a campaign-carrying route (`PUT campaign`, a victory) writes
 * while the server holds the member's credits (`row` non-null). The SENT body's brigade is ignored whole: the ledger
 * and the tutorial flag are the device's, the brigade is the stored one under the row (`mirrorBrigade`). No body can
 * then drop or re-add a tier, a pick or a marker. With no row (the flag closed, or a member not yet migrated) it is
 * today's write, `keepStoredPicks` included.
 *
 * GH-1680 C6: `row.base` is the account to project over when the row was seeded in this batch (`credit-migrate.ts`: the
 * seed's source with its trusted grants); otherwise the stored brigade.
 */
export function brigadeBody(
  camp: CampaignRead | null,
  sent: CampaignBody,
  sentText: string,
  row: { state: BrigadeState; added?: readonly Grant[]; base?: BrigadeAccount } | null,
): { body: CampaignBody; text: string } {
  if (row === null) return keepStoredPicks(camp, sent, sentText);
  const text = canonicalCampaign({ ledger: sent.ledger, tutorialDone: sent.tutorialDone, brigade: mirrorBrigade(row.base ?? storedBrigade(camp), row.state, row.added) });
  return { body: JSON.parse(text) as CampaignBody, text };
}

/** The wire view of a campaign read: its canonical body, revision and digest. */
export async function campaignViewOf(c: CampaignRead): Promise<CampaignView> {
  const body = JSON.parse(c.text) as CampaignBody;
  return { ...body, revision: c.revision, digest: await digestOf(c.text) };
}

/**
 * The statement that writes `body`. `readRevision` null means no row was read: the insert writes revision 1, and a
 * lost race (a row now exists) fails the CHECK through `ON CONFLICT ... SET bytes = 262145` instead of a UNIQUE
 * (§0.34). Otherwise it is the guarded UPDATE. Refuses a canonical text over 262,144 bytes with 413.
 */
export async function campaignWrite(db: D1Like, memberId: string, readRevision: number | null, body: CampaignBody, now: number): Promise<D1Stmt[]> {
  const text = canonicalCampaign(body);
  const bytes = utf8.encode(text).length;
  if (bytes > CAMPAIGN_MAX_BYTES) throw new OpReject(413, { error: 'too_large' });
  const c = JSON.parse(text) as CampaignBody;
  const ledger = JSON.stringify(c.ledger);
  const brigade = JSON.stringify(c.brigade);
  const tutorial = c.tutorialDone ? 1 : 0;
  if (readRevision === null) {
    return [
      db
        .prepare(
          `INSERT INTO campaign_state (member_id, ledger, brigade, tutorial_done, bytes, revision, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6)
           ON CONFLICT (member_id) DO UPDATE SET bytes = 262145`,
        )
        .bind(memberId, ledger, brigade, tutorial, bytes, now),
    ];
  }
  return [
    db
      .prepare(
        `UPDATE campaign_state SET ledger = ?3, brigade = ?4, tutorial_done = ?5,
           bytes = CASE WHEN revision = ?2 THEN ?6 ELSE 262145 END, updated_at = ?7, revision = revision + 1
         WHERE member_id = ?1`,
      )
      .bind(memberId, readRevision, ledger, brigade, tutorial, bytes, now),
  ];
}

/**
 * A campaign the server cannot take (a stale write, a claim's older campaign) is kept as a system slot, unless
 * `SYSTEM_SLOTS` of them exist already: then `{ held: true }` and no statement, and the device keeps the body.
 * The slot insert comes with the cap guard (R3), so a caller cannot forget it: two parallel requests that both
 * read 3 system slots cannot both add the fourth and fifth.
 */
export async function conflictSlot(
  db: D1Like,
  memberId: string,
  body: CampaignBody,
  now: number,
  label: 'conflict' | 'claim',
  /** The member's slot counts, when the caller read them in this same build (the claim): one query fewer. */
  counts?: { system: number },
): Promise<{ insert: D1Stmt[]; guard: D1Stmt[]; answer: ConflictAnswer }> {
  if ((counts ?? (await slotCounts(db, memberId))).system >= SYSTEM_SLOTS) return { insert: [], guard: [], answer: { held: true } };
  const id = crypto.randomUUID();
  const canon = JSON.parse(canonicalCampaign(body)) as CampaignBody;
  const slot: SaveSlot = {
    version: SAVE_VERSION,
    id,
    name: label,
    savedAt: now,
    build: 'server',
    ledger: canon.ledger,
    account: canon.brigade,
    tutorialDone: canon.tutorialDone,
  };
  const text = JSON.stringify(slot);
  const bytes = utf8.encode(text).length;
  // The slot wraps the campaign in a few more bytes than its canonical text: at the very cap it will not fit.
  if (bytes > CAMPAIGN_MAX_BYTES) return { insert: [], guard: [], answer: { held: true } };
  const meta: SlotMetaView = { id, name: label, savedAt: now, build: slot.build, origin: label, bytes };
  return {
    insert: [
      db
        .prepare('INSERT INTO save_slot (member_id, slot_id, name, saved_at, build, origin, body, bytes) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
        .bind(memberId, id, label, now, slot.build, label, text, bytes),
    ],
    guard: [capGuard(db, memberId, "SELECT COUNT(*) FROM save_slot WHERE member_id = ?1 AND origin <> 'player'", SYSTEM_SLOTS)],
    answer: { slot: meta },
  };
}

/** GH-1680 C4: `credits` is present only while `flags.credits` is open (the member's row, or null for none), so a closed
 *  Worker's state is byte-identical to before C4. It is how the app learns the flag: it is cached with the rest. */
/** `open` is `flags.credits` when the caller read it in this request (the claim): one query fewer. `credits` is the member's
 *  row as the caller read and guarded it (the claim, GH-1680 C10: null for none): one more fewer; undefined reads it. */
export async function stateOf(db: D1Like, memberId: string, open?: boolean, credits?: CreditsView | null): Promise<ServerState> {
  const c = await readCampaign(db, memberId);
  const state: ServerState = {
    campaign: c === null ? null : await campaignViewOf(c),
    wallet: await walletView(db, memberId),
    slots: await slotMetas(db, memberId),
  };
  if (open ?? (await creditsOpen(db))) {
    if (credits !== undefined) state.credits = credits;
    else {
      const row = await readBrigade(db, memberId);
      state.credits = row === null ? null : creditsViewOf(row, row.revision);
    }
  }
  return state;
}

export async function getState(ctx: AccountCtx): Promise<Response> {
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return accountJson(503, { error: 'accounts are not configured' });
  try {
    return sessionJson(200, await stateOf(db, got.session.memberId), got.setCookie);
  } catch (err) {
    if (err instanceof CampaignUnreadable) return sessionJson(err.status, err.body, got.setCookie);
    throw err;
  }
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * `PUT campaign` (§0.34, §0.33). A `base` equal to the revision read writes (`base: 0` is "no row yet"). A stale one
 * answers 409 `stale` with the server's campaign and `conflictSlot`'s answer; the conflict slot rides in the SAME
 * batch as the op, so a retry of the op id replays the stored 409 and never stores a second slot. Batch order:
 * campaign, slot, cap guard, op (the guard is `conflictSlot`'s last statement).
 *
 * GH-1680 C5 (hole 1): while `flags.credits` is open and the member has a `brigade_state` row, the body's `brigade` is
 * IGNORED: the written brigade, and the answer's `campaign.brigade` (which an older client still reads), are the row's
 * projection over the stored brigade (`brigadeBody`). Closed, it is today's route, byte for byte.
 *
 * GH-1680 C6: open, a member with no row is SEEDED from the stored campaign's brigade in this batch (`readOrSeed`, the lazy
 * seed; the body's brigade is never a source), and the PUT then writes the projection of the seeded row. The answer carries
 * the row as `credits` (open only), so the app's cache learns the server holds its credits on this answer, not the next
 * state read. With no row and NO stored campaign there is nothing to migrate: nothing is seeded and the body is written as
 * today (the unmigrated path), so the next credits route seeds from it. The seed never reads THIS body: a PUT that carries
 * an offline credit Buy queued before the member was seeded (a tier bought locally, its price taken off the local balance)
 * loses the tier and gets the price back, because the seed reads the stored campaign, which holds neither. That is by
 * design (§3, hole 1: no body writes a credit field), and the device then reads the row's projection.
 */
export async function putCampaign(ctx: AccountCtx): Promise<Response> {
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return accountJson(503, { error: 'accounts are not configured' });
  const { session, setCookie } = got;
  const raw = await readAccountBody<unknown>(ctx.req, CAMPAIGN_BODY_MAX);
  if (raw === 'too_large') return sessionJson(413, { error: 'too_large' }, setCookie);
  if (!isRec(raw) || !validOpId(raw.op_id)) return sessionJson(400, { error: 'op_id' }, setCookie);
  const base = raw.base;
  if (typeof base !== 'number' || !Number.isInteger(base) || base < 0 || !isRec(raw.ledger) || !isRec(raw.brigade) || typeof raw.tutorialDone !== 'boolean') {
    return sessionJson(400, { error: 'body' }, setCookie);
  }
  const sent: CampaignBody = { ledger: raw.ledger as CampaignBody['ledger'], brigade: raw.brigade as unknown as CampaignBody['brigade'], tutorialDone: raw.tutorialDone };
  let sentText: string;
  try {
    sentText = canonicalCampaign(sent);
  } catch {
    return sessionJson(400, { error: 'body' }, setCookie);
  }
  const memberId = session.memberId;
  // GH-1680 C5: read once per request. Closed, nothing below reads a credit and the route is as before.
  const credits = await creditsOpen(db);
  const out = await budgetedOp(ctx, { memberId, opId: raw.op_id, kind: 'campaign.put' }, async () => {
    const camp = await readCampaign(db, memberId);
    const expected = camp?.revision ?? 0;
    if (base === expected) {
      // Hole 1: while the server holds the credits the body's brigade is ignored, and the written brigade is the row's
      // projection. The guard sends the PUT round again if a credit write moved the row it projected from; a seed's own
      // insert is its guard (a racing seed trips the CHECK).
      const held = credits ? await readOrSeed(db, memberId, camp === null ? null : storedBrigade(camp), { opId: raw.op_id as string, now: ctx.now, coupons: ctx.deps.coupons, via: 'lazy' }) : null;
      const kept = brigadeBody(camp, sent, sentText, held === null ? null : { state: held.row, base: held.seed?.base });
      const statements = [
        ...(held?.seed?.statements ?? []),
        ...(await campaignWrite(db, memberId, camp === null ? null : camp.revision, kept.body, ctx.now)),
        ...(held === null || held.seed !== null ? [] : brigadeGuard(db, memberId, held.row, ctx.now)),
      ];
      const view: CampaignView = { ...kept.body, revision: expected + 1, digest: await digestOf(kept.text) };
      return { statements, status: 200, response: { campaign: view, ...(held === null ? {} : { credits: creditsViewOf(held.row, held.row.revision) }) } };
    }
    const c = await conflictSlot(db, memberId, sent, ctx.now, 'conflict');
    return {
      statements: [...c.insert, ...c.guard],
      status: 409,
      response: { error: 'stale', campaign: camp === null ? null : await campaignViewOf(camp), conflict: c.answer },
    };
  });
  return sessionJson(out.status, out.body, setCookie);
}
