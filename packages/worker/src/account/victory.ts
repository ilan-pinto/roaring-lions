/**
 * `POST mission/start` and `POST victory` (GH-1075 A2, §0.5, §0.20, §0.25 item 709).
 *
 * A start is a `withOp` write of kind `mission.start` whose response `{ start, missionId, at, scope }` IS the nonce: `start`
 * is the start's own op id. A victory names it. It pays coins only when the nonce is plausible (a start row, for this
 * mission, no older than `START_MAX_AGE_MS`, no younger than the mission's win floor) and rewrites the row's kind to
 * `mission.start.used` in the same batch, so a second victory with the same nonce pays nothing. A victory that is
 * not plausible still records its campaign. Its coin half is a fact, so a stale `base` still pays and stores the
 * body as a `conflict` slot (§0.20). Batch order (R2): wallet, campaign or conflict slot, the start row, the cap guard.
 *
 * GH-1395 (lead ruling D1): the body may carry `challenge: true`, a client-reported fact at the same trust as `stars`
 * (the Worker cannot see the amendments or the posture). It pays 10 coins only on a plausible nonce, only for a
 * mission in `@lions/data`'s challenge index (`roarEarn` checks it), and only ONCE PER ACCOUNT: refused when the
 * LIFETIME record (`earn_lifetime`) already holds the flag, so neither a reset of the free half nor a new campaign
 * reopens it. A replay of the same op answers its stored result; a second victory on the same nonce is not plausible.
 *
 * GH-1680 C0: the body may carry `credit: {carrying, fielded, lost, roe}`, the facts the client gave `creditsFor`. A
 * malformed one is treated as absent (never a 400: a refused victory op is filed away with its coins), as is an older
 * client's missing one.
 *
 * GH-1680 C3: while `flags.credits` reads 'open' (closed otherwise, and closed means this route is byte-identical to
 * before C3: no read of the credits, no row, no answer field), a plausible victory also pays brigade credits from those
 * facts, as a `grant` row through the one writer (credit.ts), in the same batch (`credit-grant.ts` holds the rule and its five
 * conditions). The start's stored `scope` (C2) picks the record the improvement is measured on; the start's id is the
 * grant's never-swept nonce. The answer then carries `credits: {granted, balance}`, which an older client ignores.
 *
 * GH-1680 C5 (hole 1, the rollback mirror): while the flag is open and the member has a `brigade_state` row, the body's
 * `campaign.brigade` is IGNORED. The campaign half writes the body's ledger and tutorial flag with the row's projection as
 * the brigade, so the answer's `campaign.brigade` (which an older client reads) is the server's; a grant that rides no
 * campaign write still rewrites `campaign_state.brigade` (`mirrorWrite`). `credits.row` carries the row after the grant.
 *
 * GH-1680 C6: while the flag is open, a member with no row is SEEDED in this batch from the stored campaign's brigade
 * (`readOrSeed`, the lazy seed), before the grant, so the grant pays on the migrated row and the campaign half projects it.
 */
import {
  canonicalCampaign,
  emptyAccount,
  maxRecord,
  missionOpen,
  parseWorld,
  roarEarn,
  worldMissionIds,
  MAX_COINS,
  type CampaignBody,
  type CreditFacts,
  type EarnAward,
  type PayScope,
  type RoarReceipt,
  type WalletView,
} from '@lions/economy';
import { payChallenge } from '@lions/economy/challenge-earn';
import { minWinSeconds, world } from '@lions/data';
import type { D1Stmt } from '../d1';
import { budgetedOp } from './budget';
import { asRoar, readWallet, receiptsOf, walletWrite, type JournalEntry } from './coin';
import { planCreditGrant, type CreditAnswer, type CreditGrantPlan } from './credit-grant';
import { brigadeBody, campaignViewOf, campaignWrite, conflictSlot, digestOf, mirrorBrigade, mirrorWrite, readCampaign, storedBrigade, storedLedger } from './campaign';
import { brigadeGuard } from './credit';
import { readOrSeedOrNone, type Seed } from './credit-migrate';
import { CAMPAIGN_BODY_MAX, START_MAX_AGE_MS } from './config';
import { accountJson, readAccountBody } from './http';
import { creditsOpen } from './member';
import { validOpId } from './op';
import type { AccountCtx } from './routes';
import { requireSession, sessionJson } from './session';

const parsedWorld = parseWorld(world);
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export async function missionStart(ctx: AccountCtx): Promise<Response> {
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return accountJson(503, { error: 'accounts are not configured' });
  const { session, setCookie } = got;
  const body = await readAccountBody<{ op_id?: unknown; missionId?: unknown }>(ctx.req);
  if (body === 'too_large') return sessionJson(413, { error: 'too_large' }, setCookie);
  if (!isRec(body) || !validOpId(body.op_id)) return sessionJson(400, { error: 'op_id' }, setCookie);
  const missionId = body.missionId;
  if (typeof missionId !== 'string' || !worldMissionIds(parsedWorld).includes(missionId)) return sessionJson(400, { error: 'mission' }, setCookie);
  const opId = body.op_id;
  const out = await budgetedOp(ctx, { memberId: session.memberId, opId, kind: 'mission.start' }, async () => {
    // GH-1680 C2 (design section 2): the record a later credit grant is measured against, decided NOW, from the member's
    // stored ledger, by the app's own rule (`missionOpen`, in economy): 'campaign' for a mission open in that campaign,
    // else 'lifetime'. Stored in the nonce (this response), so a replay answers the scope the start was given. Nothing
    // reads it yet (C3 pays by it); `startAt` ignores fields it does not know.
    const camp = await readCampaign(db, session.memberId);
    const scope: PayScope = missionOpen(parsedWorld, missionId, camp === null ? undefined : storedLedger(camp)) ? 'campaign' : 'lifetime';
    return { statements: [], status: 200, response: { start: opId, missionId, at: ctx.now, scope } };
  });
  return sessionJson(out.status, out.body, setCookie);
}

interface VictoryBody {
  op_id: string;
  missionId: string;
  stars: number;
  start: string | null;
  base: number;
  campaign: CampaignBody | null;
  /** GH-1395: absent (an older client) is false. */
  challenge: boolean;
  /** GH-1680 C0: the client's credit facts, which C3 pays from while `flags.credits` is open. Absent (an older client) OR
   *  MALFORMED is null, so no credit is granted: a victory is never refused over it, because a 400 here files the whole
   *  victory op away (sync.ts) and the player would lose that win's coins and campaign upload. */
  credit: CreditFacts | null;
}

/** C0's shape check: four non-negative integers, Conduct at most 100. A bound on each fact against its mission is C3's. */
const creditOk = (v: unknown): boolean =>
  isRec(v) &&
  (['carrying', 'fielded', 'lost', 'roe'] as const).every((k) => Number.isSafeInteger(v[k]) && (v[k] as number) >= 0) &&
  (v.roe as number) <= 100;

function parseVictory(v: unknown): VictoryBody | 'op_id' | 'body' {
  if (!isRec(v)) return 'op_id';
  if (!validOpId(v.op_id)) return 'op_id';
  const c = v.campaign;
  const campaignOk = c === null || (isRec(c) && isRec(c.ledger) && isRec(c.brigade) && typeof c.tutorialDone === 'boolean');
  if (
    typeof v.missionId !== 'string' ||
    typeof v.stars !== 'number' ||
    !(typeof v.start === 'string' || v.start === null) ||
    !Number.isInteger(v.base) ||
    (v.base as number) < 0 ||
    !campaignOk ||
    !(v.challenge === undefined || typeof v.challenge === 'boolean')
  ) {
    return 'body';
  }
  return {
    op_id: v.op_id,
    missionId: v.missionId,
    stars: v.stars,
    start: v.start,
    base: v.base as number,
    campaign: c as CampaignBody | null,
    challenge: v.challenge === true,
    credit: creditOk(v.credit) ? (v.credit as CreditFacts) : null,
  };
}

/** The start row's stored `at` and `scope`, when the row is a live start for `missionId`; else null. A start stored
 *  before C2 deployed carries no scope: `scope` is then null, and such a start pays its coins and NO credits (the safe
 *  direction; the steward's review of C2). Any other stored value reads as 'lifetime'. */
function startOf(row: { kind: string; response: string } | null, missionId: string): { at: number; scope: PayScope | null } | null {
  if (row === null || row.kind !== 'mission.start') return null;
  try {
    const v = JSON.parse(row.response) as unknown;
    const b = isRec(v) ? v.b : null;
    if (!isRec(b) || b.missionId !== missionId || typeof b.at !== 'number') return null;
    return { at: b.at, scope: b.scope === undefined ? null : b.scope === 'campaign' ? 'campaign' : 'lifetime' };
  } catch {
    return null;
  }
}

export async function victory(ctx: AccountCtx): Promise<Response> {
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return accountJson(503, { error: 'accounts are not configured' });
  const { session, setCookie } = got;
  const raw = await readAccountBody<unknown>(ctx.req, CAMPAIGN_BODY_MAX);
  if (raw === 'too_large') return sessionJson(413, { error: 'too_large' }, setCookie);
  const body = parseVictory(raw);
  if (typeof body === 'string') return sessionJson(400, { error: body }, setCookie);
  let sent: CampaignBody | null = null;
  let sentText = '';
  if (body.campaign !== null) {
    try {
      sentText = canonicalCampaign(body.campaign);
      sent = JSON.parse(sentText) as CampaignBody;
    } catch {
      return sessionJson(400, { error: 'body' }, setCookie);
    }
  }
  const memberId = session.memberId;
  const floors = ctx.deps.minWinSeconds ?? minWinSeconds;
  // GH-1680 C3: read once per request. Closed, nothing below reads or writes a credit.
  const credits = await creditsOpen(db);

  const out = await budgetedOp(ctx, { memberId, opId: body.op_id, kind: 'victory' }, async () => {
    const wallet = await readWallet(db, memberId);
    const camp = await readCampaign(db, memberId);
    const receipts = await receiptsOf(db, memberId);
    const row =
      body.start === null
        ? null
        : await db
            .prepare('SELECT kind, response FROM account_op WHERE member_id = ?1 AND op_id = ?2')
            .bind(memberId, body.start)
            .first<{ kind: string; response: string }>();
    const started = startOf(row, body.missionId);
    const at = started?.at ?? null;
    const floor = floors[body.missionId];
    const plausible = at !== null && typeof floor === 'number' && ctx.now - at <= START_MAX_AGE_MS && ctx.now - at >= floor * 1000;

    const statements: D1Stmt[] = [];
    let awards: EarnAward[] = [];
    let walletOut: WalletView = { free: wallet.free, paid: 0, entitlements: wallet.entitlements, earn: wallet.earn, receipts, revision: wallet.revision };
    if (plausible) {
      const ledger = sent?.ledger ?? storedLedger(camp);
      // GH-1395 D1: once per account. `payChallenge` refuses a second payment on `earn`; the lifetime record is
      // what a reset of the free half leaves standing, so the challenge is also refused when IT holds the flag.
      const challenge = body.challenge && wallet.earnLifetime.missions[body.missionId]?.challenge !== true;
      let paid = roarEarn(asRoar(wallet, receipts), { missionId: body.missionId, stars: body.stars, ledger }, parsedWorld, ctx.now);
      if (challenge) {
        // After the win's own awards, so its receipt is the tail's last, aligned with its journal row below.
        const c = payChallenge(paid.wallet, body.missionId, ctx.now);
        if (c.award !== null) paid = { wallet: c.wallet, awards: [...paid.awards, c.award], total: paid.total + c.award.coins };
      }
      awards = paid.awards;
      if (paid.awards.length > 0) {
        // One journal row per award that moved coins, aligned with the receipts roarEarn appended (the tail).
        const entries: JournalEntry[] = [];
        let free = wallet.free;
        for (const a of paid.awards) {
          const added = Math.min(free + a.coins, MAX_COINS) - free;
          if (added <= 0) continue;
          free += added;
          entries.push({ kind: 'earn', delta: added, receipt: null, detail: { source: a.source, ...(a.missionId !== undefined ? { missionId: a.missionId } : {}) }, opId: body.op_id, at: ctx.now });
        }
        const tail: RoarReceipt[] = entries.length === 0 ? [] : paid.wallet.receipts.slice(-entries.length);
        entries.forEach((e, i) => { e.receipt = tail[i] ?? null; });
        const earnLifetime = maxRecord(wallet.earnLifetime, paid.wallet.earn);
        statements.push(...walletWrite(db, wallet, { roar: paid.wallet, earnLifetime }, entries));
        walletOut = { free: paid.wallet.coins.free, paid: 0, entitlements: paid.wallet.entitlements, earn: paid.wallet.earn, receipts: paid.wallet.receipts, revision: wallet.revision + 1 };
      }
    }

    // GH-1680 C3: the credit grant, after the wallet and before the campaign half (the cap guard stays last).
    let creditOut: CreditAnswer | undefined;
    let held: CreditGrantPlan | null = null;
    let seed: Seed | null = null;
    // A member migrated before whose row is gone (`got` null) is paid its coins and no credits: the victory is never refused.
    const got = credits ? await readOrSeedOrNone(db, memberId, camp === null ? null : storedBrigade(camp), { opId: body.op_id, now: ctx.now, coupons: ctx.deps.coupons, via: 'lazy', wallet }) : null;
    if (credits && got === null) creditOut = { granted: 0, balance: null };
    if (got !== null) {
      seed = got.seed;
      if (seed !== null) statements.push(...seed.statements);
      const plan = await planCreditGrant(db, {
        memberId,
        missionId: body.missionId,
        stars: body.stars,
        facts: body.credit,
        plausible: plausible && body.start !== null,
        scope: started?.scope ?? null,
        nonce: body.start ?? '',
        opId: body.op_id,
        now: ctx.now,
      }, got.row);
      statements.push(...plan.statements);
      creditOut = plan.answer;
      held = plan;
    }
    // GH-1680 C5: while the server holds the credits (`held`), the body's brigade is ignored (hole 1) and the campaign's
    // brigade is the row's projection, the grant's own earned entry appended. A grant writes the row through the one writer,
    // which guards it; with no grant the projection was made from a read, so it is guarded here instead.
    // A seed's own insert guards the row it seeded (a racing seed trips the CHECK), so only a READ row needs the guard.
    const heldState = held === null || held.state === null ? null : { state: held.state, added: held.added, base: seed?.base };
    const projected = (): D1Stmt[] => (held !== null && held.read !== null && held.added.length === 0 && seed === null ? brigadeGuard(db, memberId, held.read, ctx.now) : []);
    let mirrored = false;

    // The campaign half (§0.20): a write at the current revision, a conflict slot when stale, nothing for null.
    let campaignOut = camp === null ? null : await campaignViewOf(camp);
    let conflict: { slot: unknown } | { held: true } | undefined;
    let guard: D1Stmt[] = [];
    if (sent !== null) {
      const expected = camp?.revision ?? 0;
      if (body.base === expected) {
        // GH-1384 §4.4: the stored picks stand over a body that carries none (an older build's strip). GH-1680 C5: while the
        // server holds the credits, the brigade written is the row's, whatever the body carried (`brigadeBody`).
        const kept = brigadeBody(camp, body.campaign as CampaignBody, sentText, heldState);
        statements.push(...(await campaignWrite(db, memberId, camp === null ? null : camp.revision, kept.body, ctx.now)), ...projected());
        campaignOut = { ...kept.body, revision: expected + 1, digest: await digestOf(kept.text) };
        mirrored = true;
      } else {
        const c = await conflictSlot(db, memberId, sent, ctx.now, 'conflict');
        conflict = c.answer;
        statements.push(...c.insert);
        guard = c.guard;
      }
    }
    // GH-1680 C5, the rollback mirror: a grant that did not ride a campaign write (no body, or a stale one) still moves
    // `campaign_state.brigade` in this batch, so closing the flag reads what the row holds. The answer's campaign is the
    // projection either way.
    // GH-1680 C6: a seed moves it too (the migrate's clamp and trusted grants), with or without a grant.
    if (!mirrored && heldState !== null && held !== null && (held.added.length > 0 || seed !== null)) {
      const brigade = mirrorBrigade(seed?.base ?? storedBrigade(camp), heldState.state, heldState.added);
      statements.push(...mirrorWrite(db, memberId, camp, brigade, ctx.now));
      if (camp === null) {
        // mirrorWrite created the row when the mirror holds credits (the C5 review): the answer shows what it wrote.
        const blank: CampaignBody = { ledger: {}, brigade, tutorialDone: false };
        const text = canonicalCampaign(blank);
        if (text !== canonicalCampaign({ ...blank, brigade: emptyAccount() })) campaignOut = await campaignViewOf({ revision: 1, body: JSON.parse(text) as CampaignBody, text });
      } else campaignOut = await campaignViewOf({ revision: camp.revision, body: { ...camp.body, brigade }, text: canonicalCampaign({ ...(JSON.parse(camp.text) as CampaignBody), brigade }) });
    }
    if (plausible) {
      statements.push(
        db
          .prepare("UPDATE account_op SET kind = 'mission.start.used' WHERE member_id = ?1 AND op_id = ?2 AND kind = 'mission.start'")
          .bind(memberId, body.start),
      );
    }
    statements.push(...guard);
    return {
      statements,
      status: 200,
      response: {
        coins: awards.reduce((n, a) => n + a.coins, 0),
        awards,
        wallet: walletOut,
        campaign: campaignOut,
        ...(conflict !== undefined ? { conflict } : {}),
        ...(creditOut !== undefined ? { credits: creditOut } : {}),
      },
    };
  });
  return sessionJson(out.status, out.body, setCookie);
}
