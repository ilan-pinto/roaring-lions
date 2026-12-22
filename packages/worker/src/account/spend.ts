/**
 * `POST spend`, `POST coupon` and `POST reset-free` (GH-1075 A2, §0.14, §0.18, §0.29). The three moves of the free
 * half that are not a victory. No request field is an amount or a price: a spend names an item, a coupon names a code,
 * a reset names nothing. Each runs through `budgetedOp`; its batch is wallet, campaign, other rows, then the op insert
 * (R2). The wallet and the campaign are written only through `coin.ts` and `campaign.ts`, which guard on the revision
 * they read, so a stale read fails the batch and `budgetedOp` re-reads and re-prices.
 *
 * GH-1680 C4: while `flags.credits` is open, a coin `spend` prices against the earned half of `brigade_state` (tiers,
 * picks, unlocks) rather than the campaign's brigade, and guards that row's revision (`brigadeGuard`), so a credit Buy
 * (`credit-spend.ts`) and a coin Buy priced off one read cannot both land. Closed, it is as before C4.
 *
 * GH-1680 C5: while `flags.credits` is open and the member has a `brigade_state` row, a coupon's credits are a `grant`
 * row (`detail.source: 'coupon'`, one per coupon id, nonce `coupon:<id>`) and a `reset-free` is a `reset` row that
 * takes the balance to 0, both through `creditWrite` (the one writer), and the campaign's brigade is written as the
 * row's projection in the same batch (the rollback mirror). Closed, both are today's routes.
 *
 * GH-1680 C6: open, a member with no row is SEEDED in the same batch first (`readOrSeed`, from the stored campaign's
 * brigade). The coupons whose credits the seed migrated count as used here, so redeeming one again pays nothing twice.
 */
import {
  buyWithCoins,
  canonicalCampaign,
  coinCost,
  couponGrant,
  emptyAccount,
  grantCouponCoins,
  redeemCoupon,
  resetFree,
  sha256Hex,
  spendable,
  storeInputFor,
  storeItems,
  toCoinAsk,
  type BrigadeAccount,
  type CampaignBody,
  type CampaignView,
  type CoinAskWire,
  type RoarWallet,
  type WalletView,
} from '@lions/economy';
import { coupons } from '@lions/data';
import { BRANCHES_OPEN } from '@lions/data/branches-open';
import type { D1Like, D1Stmt } from '../d1';
import { budgetedOp } from './budget';
import { campaignViewOf, campaignWrite, mirrorBrigade, readCampaign, seedWrite, storedBrigade, storedLedger, type CampaignRead } from './campaign';
import { asRoar, readWallet, receiptsOf, walletWrite, type JournalEntry, type WalletRow } from './coin';
import { brigadeGuard, creditWrite, creditsViewOf, readBrigade, type BrigadeState, type CreditEntry } from './credit';
import { readOrSeed } from './credit-migrate';
import { CREDIT_BALANCE_MAX } from './credit-grant';
import { accountOfRow } from './credit-spend';
import { accountJson, readAccountBody } from './http';
import { creditsOpen } from './member';
import { OpReject } from './op';
import type { AccountCtx } from './routes';
import { requireSession, sessionJson } from './session';

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const CODE_MAX = 256;

/** The wire view of `roar` as it stands after a write that bumped the revision `bumped` times. */
export function viewOf(w: WalletRow, roar: RoarWallet, bumped: boolean): WalletView {
  return { free: roar.coins.free, paid: 0, entitlements: roar.entitlements, earn: roar.earn, receipts: roar.receipts, revision: w.revision + (bumped ? 1 : 0) };
}

/** A campaign body written at `revision`, as the wire shows it. */
export async function viewAt(body: CampaignBody, revision: number): Promise<CampaignView> {
  const read: CampaignRead = { revision, body, text: canonicalCampaign(body) };
  return campaignViewOf(read);
}

async function open(ctx: AccountCtx, max?: number) {
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  if (ctx.env.ACCOUNTS === undefined) return accountJson(503, { error: 'accounts are not configured' });
  const raw = await readAccountBody<unknown>(ctx.req, max);
  return { db: ctx.env.ACCOUNTS, memberId: got.session.memberId, setCookie: got.setCookie, raw };
}

/**
 * The wire ask, or null for anything that is not exactly one of the two shapes. GH-1384: `branch` is read only while
 * branching is open, and then must be exactly 1 or 2 when present (a closed Worker ignores it, as it ignored any unknown
 * field before). A branched tier with no `branch` is the store's to refuse (`buyWithCoins`).
 */
function parseAsk(v: Record<string, unknown>): CoinAskWire | null {
  if (typeof v.unitId !== 'string' || v.unitId === '') return null;
  if (v.item === 'unit') return { item: 'unit', unitId: v.unitId };
  if (v.item === 'tier' && typeof v.track === 'string' && v.track !== '' && typeof v.tier === 'number' && Number.isInteger(v.tier) && v.tier >= 1) {
    if (BRANCHES_OPEN && v.branch !== undefined) {
      if (v.branch !== 1 && v.branch !== 2) return null;
      return { item: 'tier', unitId: v.unitId, track: v.track, tier: v.tier, branch: v.branch };
    }
    return { item: 'tier', unitId: v.unitId, track: v.track, tier: v.tier };
  }
  return null;
}

export async function spend(ctx: AccountCtx): Promise<Response> {
  const o = await open(ctx);
  if (o instanceof Response) return o;
  const { db, memberId, setCookie, raw } = o;
  if (raw === 'too_large') return sessionJson(413, { error: 'too_large' }, setCookie);
  const ask = isRec(raw) ? parseAsk(raw) : null;
  if (!isRec(raw) || ask === null) return sessionJson(400, { error: 'body' }, setCookie);
  const coinAsk = toCoinAsk(ask);
  // GH-1680 C4: read once per request. Closed, the coins price against the campaign's brigade, exactly as before.
  const credits = await creditsOpen(db);

  const out = await budgetedOp(ctx, { memberId, opId: raw.op_id, kind: 'spend' }, async () => {
    const wallet = await readWallet(db, memberId);
    const camp = await readCampaign(db, memberId);
    const receipts = await receiptsOf(db, memberId);
    const roar = asRoar(wallet, receipts);
    // Open (hole 3): the earned half (tiers, picks, unlocks) is the server's `brigade_state`, and the batch guards the
    // revision it read, so a credit Buy landing first sends this Buy round again. A member with no row keeps the
    // campaign's brigade, and the guard trips if a row appears before the batch.
    const row = credits ? await readBrigade(db, memberId) : null;
    // GH-2573: the canonical form (`storedBrigade`), never the raw column: a row stored before GH-2557 may name an inherited member.
    const held = storedBrigade(camp);
    const brigade: BrigadeAccount = row === null ? held : { ...held, ...accountOfRow(row), version: held.version, grants: held.grants, coupons: held.coupons };
    const input = storeInputFor({ ledger: storedLedger(camp), brigade, roar });
    const bought = buyWithCoins(input, roar, coinAsk, ctx.now);
    if (!bought.ok) {
      // The item is on sale but the wallet is short: `coins`. Anything else (earned, owned, unpriced, unknown): `closed`.
      const items = storeItems(input);
      const item =
        coinAsk.kind === 'unit'
          ? items.units.find((u) => u.id === coinAsk.unitId)
          : items.tiers.find((t) => t.unitId === coinAsk.unitId && t.track === coinAsk.track && t.next?.tier === coinAsk.tier);
      const cost = item === undefined ? null : coinCost(item);
      const reason = cost !== null && cost > 0 && spendable(roar) < cost ? 'coins' : 'closed';
      throw new OpReject(409, { error: 'refused', reason, wallet: viewOf(wallet, roar, false) });
    }
    const after = bought.account;
    const receipt = after.receipts[after.receipts.length - 1] ?? null;
    const entry: JournalEntry = {
      kind: coinAsk.kind,
      delta: after.coins.free - wallet.free,
      receipt,
      detail: coinAsk.kind === 'unit' ? { unitId: coinAsk.unitId } : { unitId: coinAsk.unitId, track: coinAsk.track, tier: coinAsk.tier, ...(coinAsk.branch !== undefined ? { branch: coinAsk.branch } : {}) },
      opId: raw.op_id as string,
      at: ctx.now,
    };
    // The price came from the campaign read above: if another device wrote the campaign since, this guard trips
    // `campaign_state`'s bytes CHECK and `budgetedOp` re-reads and re-prices. With no row read it matches nothing.
    // `bytes = bytes` on a match leaves the revision alone, so other writers are not disturbed.
    const campaignGuard =
      camp === null
        ? db.prepare('UPDATE campaign_state SET bytes = 262145 WHERE member_id = ?1').bind(memberId)
        : db.prepare('UPDATE campaign_state SET bytes = CASE WHEN revision = ?2 THEN bytes ELSE 262145 END WHERE member_id = ?1').bind(memberId, camp.revision);
    return {
      statements: [...walletWrite(db, wallet, { roar: after, earnLifetime: wallet.earnLifetime }, [entry]), campaignGuard, ...(credits ? brigadeGuard(db, memberId, row, ctx.now) : [])],
      status: 200,
      response: { wallet: viewOf(wallet, after, true) },
    };
  });
  return sessionJson(out.status, out.body, setCookie);
}

/** What the member's claim and backfill journal rows already credited, by coupon id (`detail.coupons[].credited`). ONE query
 *  for every coupon, not one a coupon (GH-2289): several entries may share one code, and the route runs this on every attempt
 *  of its CAS loop, so a per-entry read made its D1 cost grow with the entries (8 under one code passed the 50). */
async function claimedByCoupon(db: D1Like, memberId: string): Promise<Map<string, number>> {
  const r = await db
    .prepare(
      `SELECT json_extract(c.value, '$.id') AS id, COALESCE(SUM(json_extract(c.value, '$.credited')), 0) AS n
       FROM coin_journal j, json_each(j.detail, '$.coupons') c
       WHERE j.member_id = ?1 AND j.kind IN ('claim', 'backfill')
       GROUP BY json_extract(c.value, '$.id')`,
    )
    .bind(memberId)
    .all<{ id: unknown; n: number }>();
  const out = new Map<string, number>();
  for (const row of r.results) if (typeof row.id === 'string') out.set(row.id, row.n);
  return out;
}

export async function coupon(ctx: AccountCtx): Promise<Response> {
  const o = await open(ctx);
  if (o instanceof Response) return o;
  const { db, memberId, setCookie, raw } = o;
  if (raw === 'too_large') return sessionJson(413, { error: 'too_large' }, setCookie);
  if (!isRec(raw)) return sessionJson(400, { error: 'op_id' }, setCookie);
  if (typeof raw.code !== 'string' || raw.code.length > CODE_MAX) return sessionJson(400, { error: 'body' }, setCookie);
  const code = raw.code;
  const table = ctx.deps.coupons ?? coupons;
  const credits = await creditsOpen(db);

  const out = await budgetedOp(ctx, { memberId, opId: raw.op_id, kind: 'coupon' }, async () => {
    const wallet = await readWallet(db, memberId);
    const camp = await readCampaign(db, memberId);
    const receipts = await receiptsOf(db, memberId);
    const roar = asRoar(wallet, receipts);
    // GH-1680 C6: the member's row, seeded here when there is none (its statements lead the batch, after the wallet's).
    const held = credits ? await readOrSeed(db, memberId, camp === null ? null : storedBrigade(camp), { opId: raw.op_id as string, now: ctx.now, coupons: table, via: 'lazy', wallet }) : null;
    const seeded = held?.seed ?? null;
    const used = [
      ...(await db.prepare('SELECT coupon_id FROM coupon_use WHERE member_id = ?1').bind(memberId).all<{ coupon_id: string }>()).results.map((r) => r.coupon_id),
      ...(seeded?.couponIds ?? []),
    ];
    // `coupon_use`, never the brigade's own list, says what is used: a reset empties the brigade (A2-11).
    const brigade: BrigadeAccount = { ...(seeded?.base ?? storedBrigade(camp)), coupons: used };
    const red = redeemCoupon(brigade, code, table, sha256Hex, ctx.now);
    if (!red.ok) {
      return {
        statements: held === null || seeded === null ? [] : seedWrite(db, memberId, camp, held.row, seeded, ctx.now),
        status: 200,
        response: {
          result: red.reason,
          ids: [],
          coins: 0,
          credits: 0,
          wallet: viewOf(wallet, roar, false),
          campaign: camp === null ? null : await campaignViewOf(camp),
          ...(seeded !== null && held !== null ? { creditsRow: creditsViewOf(held.row, held.row.revision) } : {}),
        },
      };
    }
    let coins = 0;
    const claimed = await claimedByCoupon(db, memberId);
    for (const id of red.ids) {
      const entry = table.find((c) => c.id === id);
      const grant = entry === undefined ? 0 : couponGrant(entry);
      coins += Math.max(0, grant - (claimed.get(id) ?? 0));
    }
    const statements: D1Stmt[] = [];
    const paid = grantCouponCoins(roar, coins, red.ids, ctx.now);
    const added = paid.coins.free - roar.coins.free;
    if (added > 0) {
      const entry: JournalEntry = { kind: 'coupon', delta: added, receipt: paid.receipts[paid.receipts.length - 1] ?? null, detail: { couponIds: red.ids }, opId: raw.op_id as string, at: ctx.now };
      statements.push(...walletWrite(db, wallet, { roar: paid, earnLifetime: wallet.earnLifetime }, [entry]));
    }
    // GH-1680 C5: while the server holds the credits, they land on the row as `grant` rows and the campaign's brigade is
    // the row's projection (the coupon ids and grant entries `redeemCoupon` appended are kept: they are not credit fields).
    const row = held?.row ?? null;
    if (seeded !== null) statements.push(...seeded.statements);
    let written = red.account;
    let creditsRow: ReturnType<typeof creditsViewOf> | undefined;
    if (row !== null) {
      const entries: CreditEntry[] = [];
      let balance = row.balance;
      for (const id of red.ids) {
        const want = table.find((c) => c.id === id)?.credits ?? 0;
        const delta = Math.max(0, Math.min(want, CREDIT_BALANCE_MAX - balance));
        if (delta <= 0) continue;
        balance += delta;
        entries.push({ kind: 'grant', delta, detail: { source: 'coupon', couponId: id }, opId: raw.op_id as string, nonce: `coupon:${id}`, at: ctx.now });
      }
      const after: BrigadeState = { ...row, balance };
      statements.push(...(entries.length > 0 ? creditWrite(db, row, after, entries, ctx.now) : seeded !== null ? [] : brigadeGuard(db, memberId, row, ctx.now)));
      written = mirrorBrigade(red.account, after);
      creditsRow = creditsViewOf(after, row.revision + (entries.length > 0 ? 1 : 0));
    }
    const body: CampaignBody = { ledger: storedLedger(camp), brigade: written, tutorialDone: camp?.body.tutorialDone ?? false };
    statements.push(...(await campaignWrite(db, memberId, camp === null ? null : camp.revision, body, ctx.now)));
    for (const id of red.ids) {
      statements.push(db.prepare('INSERT INTO coupon_use (member_id, coupon_id, at) VALUES (?1, ?2, ?3)').bind(memberId, id, ctx.now));
    }
    return {
      statements,
      status: 200,
      response: {
        result: 'ok',
        ids: red.ids,
        coins: added,
        credits: red.credits,
        wallet: viewOf(wallet, paid, added > 0),
        campaign: await viewAt(body, (camp?.revision ?? 0) + 1),
        ...(creditsRow !== undefined ? { creditsRow } : {}),
      },
    };
  });
  return sessionJson(out.status, out.body, setCookie);
}

export async function resetFreeRoute(ctx: AccountCtx): Promise<Response> {
  const o = await open(ctx);
  if (o instanceof Response) return o;
  const { db, memberId, setCookie, raw } = o;
  if (raw === 'too_large') return sessionJson(413, { error: 'too_large' }, setCookie);
  if (!isRec(raw)) return sessionJson(400, { error: 'op_id' }, setCookie);
  const credits = await creditsOpen(db);

  const out = await budgetedOp(ctx, { memberId, opId: raw.op_id, kind: 'reset' }, async () => {
    const wallet = await readWallet(db, memberId);
    const camp = await readCampaign(db, memberId);
    const receipts = await receiptsOf(db, memberId);
    const roar = asRoar(wallet, receipts);
    const after = resetFree(roar);
    // `earn` is emptied and `earn_lifetime` is not: the claim record outlives the reset (R15).
    // The coin journal records coins that move: a reset of a wallet already at 0 empties the record and the free items with no row.
    const delta = after.coins.free - wallet.free;
    const entries: JournalEntry[] = delta === 0 ? [] : [{ kind: 'reset', delta, receipt: null, detail: { free: wallet.free }, opId: raw.op_id as string, at: ctx.now }];
    const statements: D1Stmt[] = [...walletWrite(db, wallet, { roar: after, earnLifetime: wallet.earnLifetime }, entries)];
    // GH-1680 C5: while the server holds the credits, the reset empties the row too, as one `reset` row that takes the
    // balance to 0 (so balance = SUM(delta) still holds), written even at a zero balance: the journal says it happened.
    // GH-1680 C6: a member with no row is seeded first, in this batch, so the reset row follows a `migrate` row.
    const held = credits ? await readOrSeed(db, memberId, camp === null ? null : storedBrigade(camp), { opId: raw.op_id as string, now: ctx.now, coupons: ctx.deps.coupons, via: 'lazy', wallet }) : null;
    const row = held?.row ?? null;
    if (held?.seed != null) statements.push(...held.seed.statements);
    let creditsRow: ReturnType<typeof creditsViewOf> | undefined;
    if (row !== null) {
      const empty = emptyAccount();
      const cleared: BrigadeState = { balance: 0, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, picks: empty.picks ?? {}, legacy: empty.legacy ?? {} };
      const reset: CreditEntry = { kind: 'reset', delta: -row.balance, detail: { balance: row.balance }, opId: raw.op_id as string, nonce: null, at: ctx.now };
      statements.push(...creditWrite(db, row, cleared, [reset], ctx.now));
      creditsRow = creditsViewOf(cleared, row.revision + 1);
    }
    let campaign: CampaignView | null = null;
    if (camp !== null) {
      const body: CampaignBody = { ...(JSON.parse(camp.text) as CampaignBody), brigade: emptyAccount() };
      statements.push(...(await campaignWrite(db, memberId, camp.revision, body, ctx.now)));
      campaign = await viewAt(body, camp.revision + 1);
    } else {
      // No campaign row was read. If another device's first PUT lands before this batch, the brigade would go un-reset
      // while the wallet is: this guard trips `campaign_state`'s bytes CHECK when a row exists now, so `budgetedOp`
      // sees a moved revision and re-reads (both-or-neither). With no row it matches nothing.
      statements.push(db.prepare('UPDATE campaign_state SET bytes = 262145 WHERE member_id = ?1').bind(memberId));
    }
    // The journal keeps its receipts, so the answer matches what `GET state` reads back next.
    return { statements, status: 200, response: { wallet: viewOf(wallet, { ...after, receipts }, true), campaign, ...(creditsRow !== undefined ? { creditsRow } : {}) } };
  });
  return sessionJson(out.status, out.body, setCookie);
}
