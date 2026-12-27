/**
 * `POST claim` (GH-1075 A2, spec §3.2): a device's guest progress (campaign, slots, coins as evidence, coupons, coin
 * entitlements) moves into the member's account once per device, and pays only the earn difference against the
 * LIFETIME record (`earn_lifetime`, A2-20): never the device id, never the device's balance. This is the main forgery
 * surface, so every figure the device sends is evidence, a ceiling or an ask, never an amount:
 *   - the earn table, with the 0 to 3 star clamp and world missions only, bounds what it can prove (1,400 in all: 100 + 10 a mission + 5 a star + 100 over the 48 missions at 3 stars), plus
 *     10 for each mission in the challenge index: 1,460 for the GH-1395 pilot of six (`invariants.test.ts`'s `CEILING_PILOT` pins it);
 *   - the device's `coins.free` is only a CEILING on the net credit; `paid` is ignored;
 *   - coupon coins are capped per member (`CLAIM_COUPON_COINS_CAP`) and an id already in `coupon_use` credits 0;
 *   - carried entitlements are charged against the coins THIS claim credited, never the member's balance (§0.26).
 * Batch order (R2, R3): wallet, campaign or conflict slot, player slots, `device_claim`, `coupon_use`, the cap guards,
 * then the op insert. The wallet statement is always present, so its revision guard serialises two claims of one
 * member; the guards are the second line (`claim_cap` is the device guard, `cap` a slot guard).
 *
 * GH-1680 C10 (the claim split; C6, the approved design §4 and the lead's Q5, before it): while `flags.credits` is open the
 * claim WRITES NOTHING OF THE CREDITS but one guard statement, and READS them in no query of its own: the flag, the member's
 * `brigade_state` row and the `migrate` mark are sub-selects of the claim's first read (`CREDITS_FACTS_SQL`). That is the D1
 * budget: a read or a batch is one of the 50 queries an invocation, and C6's seed inside the claim cost 8 of them, leaving 1
 * spare on a session's first request of the day (`claim-budget.test.ts`). What the claim did for the credits, and where it is:
 *   - the SEED (the one `migrate` row, the mirror, `alignPicks`) runs in the follow-up `POST credits/settle` (`credit-settle.ts`),
 *     its own invocation, from the stored campaign this claim leaves: the claim's own when the server held none (stored as
 *     today, the device's brigade verbatim), else the member's, so a second device's credits are not added and stay in its
 *     `claim` slot (Q5). The app's sync loop sends it on the marker this answer carries, `state.credits: null` (open, no
 *     row); any other credits route seeds the same way lazily, so a settle that never arrives loses nothing;
 *   - the coin Stores the claim prices entitlements against read the row's tiers, unlocks and picks, or, with no row, what
 *     the seed WILL hold (`seedPreview`, pure, aligned with the wallet read here), so hole 3 holds across a claim; the row read
 *     is guarded in the batch by its revision (`revisionGuard`), and with no row a raced-in seed fails the batch the same way;
 *   - the branch-open settle of a row read unsettled (GH-1680 C9) is not persisted here: the next credits write persists it;
 *   - a row that exists keeps hole 1: the campaign the claim writes as active carries the row's PROJECTION, never the device's
 *     raw brigade (the C5 review).
 * Closed, the sub-selects return NULL, nothing else is read or written, and the route is today's, byte for byte.
 *
 * The C6 review's blocking finding: a claim never answers `stored` while dropping the device's credits. A row seeded from
 * nothing would do that (no route seeds one: `readOrSeed` makes no row without a source). The backstop, for a row that
 * predates the claim with no stored campaign beside it: when the device's brigade holds credits, unlocks or tiers the row
 * lacks (`holdsBeyond`), its campaign goes to a `claim` slot, exactly as Q5 says, instead of becoming the active campaign
 * under the row's projection.
 *
 * The answer's `digest` for a stored campaign is of the SENT canonical text (`sentText`), which is what the app's
 * `finishClaim` checks it against, while the text stored as the active campaign is the row's projection: the two differ
 * whenever the server holds the credits, on purpose. A slot stores the sent body verbatim, so there they agree.
 */
import {
  buyWithCoins,
  canonicalCampaign,
  canonicalSlot,
  claimEvidence,
  coinCost,
  couponGrant,
  earnDifference,
  maxRecord,
  migrateRoar,
  parseSlot,
  parseWorld,
  projectCredits,
  raiseBy,
  shippedBranched,
  spendable,
  storeInputFor,
  storeItems,
  toCoinAsk,
  MAX_COINS,
  type BranchedTable,
  type BrigadeAccount,
  type CampaignBody,
  type CoinAskWire,
  type InventoryItem,
  type RoarWallet,
  type SaveSlot,
  type SlotMetaView,
} from '@lions/economy';
import { challengeDifference, withChallengeFlags } from '@lions/economy/challenge-earn';
import { coupons, world } from '@lions/data';
import type { D1Like, D1Stmt } from '../d1';
import { budgetedOp } from './budget';
import { brigadeBody, campaignWrite, conflictSlot, digestOf, readCampaign, stateOf, storedBrigade, storedLedger, STORAGE_BODY, STORAGE_STATUS } from './campaign';
import { creditsFactsOf, creditsViewOf, isDeviceClaimTaken, revisionGuard, CREDITS_FACTS_SQL, type BrigadeState, type CreditsFacts } from './credit';
import { seedPreview } from './credit-migrate';
import { asRoar, capGuard, readWallet, receiptsOf, walletWrite, type JournalEntry } from './coin';
import { CAMPAIGN_MAX_BYTES, CLAIMS_PER_DAY, CLAIM_BODY_MAX, CLAIM_COUPON_COINS_CAP, DEVICE_CLAIMS_MAX, PLAYER_SLOTS, SLOT_NAME_MAX } from './config';
import { accountJson, readAccountBody } from './http';
import { OpReject, StorageUnreadable, validOpId } from './op';
import type { AccountCtx } from './routes';
import { requireSession, sessionJson } from './session';
import { slotCounts, validSlotName } from './slots';
import { bump, countToday } from '../rate-day';

type LedgerData = CampaignBody['ledger'];
const parsedWorld = parseWorld(world);
const utf8 = new TextEncoder();
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const MAX_SLOTS = 32;
const MAX_COUPONS = 16;
const ID_MAX = 128;

interface ClaimIn {
  opId: string;
  deviceId: string;
  campaign: unknown;
  slots: { id: string; slot: unknown }[];
  wallet: unknown;
  coupons: string[];
}

/** Checked before anything is read (§0.42). */
function parseClaim(raw: unknown): ClaimIn | 'op_id' | 'body' {
  if (!isRec(raw) || !validOpId(raw.op_id)) return 'op_id';
  if (!validOpId(raw.device_id)) return 'body';
  if (!Array.isArray(raw.slots) || raw.slots.length > MAX_SLOTS) return 'body';
  if (!Array.isArray(raw.coupons) || raw.coupons.length > MAX_COUPONS) return 'body';
  const slots: ClaimIn['slots'] = [];
  for (const s of raw.slots as unknown[]) {
    if (!isRec(s) || typeof s.id !== 'string' || s.id === '' || s.id.length > ID_MAX) return 'body';
    slots.push({ id: s.id, slot: s.slot });
  }
  const ids: string[] = [];
  for (const c of raw.coupons as unknown[]) {
    if (typeof c !== 'string' || c.length > ID_MAX) return 'body';
    ids.push(c);
  }
  return { opId: raw.op_id, deviceId: raw.device_id, campaign: raw.campaign ?? null, slots, wallet: raw.wallet, coupons: ids };
}

/**
 * GH-2515: a device's stored claim result, as it was answered: a JSON object, as the claim always stores one. One that does
 * not read back (not JSON, or JSON that is not an object: null, 42, "x", []) is reported, never replaced: a JSON 500
 * `storage`, thrown as an `OpReject`, so `budgetedOp` writes nothing and stores no answer, and the route sends it with the
 * session cookie. The claim is not in the app's sync loop: the app reads a 500 as `retry` (`runClaim`), which the profile
 * panel shows as its Retry button. The status and body are GH-2482's own constants (`STORAGE_STATUS`, `STORAGE_BODY`,
 * campaign.ts), the one answer for a stored row that does not read back.
 */
function storedClaimResult(text: string, memberId: string, deviceId: string): Record<string, unknown> {
  let parsed: unknown;
  let why: string | null = null;
  try {
    parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) why = parsed === null ? 'null' : Array.isArray(parsed) ? 'array' : typeof parsed;
  } catch (err) {
    why = err instanceof Error ? err.name : typeof err;
  }
  if (why !== null) {
    // What went wrong and the row's length only: a JSON.parse message quotes the stored text, which is the member's data.
    console.error('device_claim result does not read back', memberId, deviceId, why, text.length);
    throw new OpReject(STORAGE_STATUS, STORAGE_BODY);
  }
  return parsed as Record<string, unknown>;
}

/** A name the slot route would accept: control and format characters dropped, cut to `SLOT_NAME_MAX` code points. */
function cleanName(name: string): string {
  const kept = [...name.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '')].slice(0, SLOT_NAME_MAX).join('');
  return validSlotName(kept) ? kept : 'Save';
}

interface Mark {
  deviceId: string;
  /** The row to insert, or null when the slot is not stored. */
  item: InventoryItem;
  savedAt: number;
  insert: { id: string; name: string; build: string; text: string; bytes: number } | null;
}

/** The asks a device wallet carries, in its receipt order, then what no receipt names (units by id, then tracks). */
function askOrder(device: RoarWallet, knownUnits: ReadonlySet<string>, trackLen: ReadonlyMap<string, number>, branched: BranchedTable = shippedBranched()): CoinAskWire[] {
  const out: CoinAskWire[] = [];
  const seen = new Set<string>();
  const push = (a: CoinAskWire): void => {
    const key = a.item === 'unit' ? `u:${a.unitId}` : `t:${a.unitId}:${a.track}:${a.tier}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(a);
    }
  };
  const unit = (id: string): void => {
    if (knownUnits.has(id) && device.entitlements.units[id] !== undefined) push({ item: 'unit', unitId: id });
  };
  const track = (unitId: string, name: string, upTo: number): void => {
    const held = device.entitlements.upgrades[unitId]?.[name]?.tier ?? 0;
    const len = trackLen.get(`${unitId}\u0000${name}`);
    if (len === undefined) return;
    // GH-1384: the branched tier of a track is carried as a fresh buy of the device's pick, whatever marker its wallet
    // holds (the server's own `migrateRoar` already settled `branch`); every other tier carries no `branch`. `branched`
    // is empty while branching is closed, so a closed claim is dev's.
    const forkTier = branched[unitId]?.[name]?.tier;
    const pick = device.entitlements.upgrades[unitId]?.[name]?.branch;
    for (let t = 1; t <= Math.min(held, upTo, len); t++) {
      push(t === forkTier && pick !== undefined ? { item: 'tier', unitId, track: name, tier: t, branch: pick } : { item: 'tier', unitId, track: name, tier: t });
    }
  };
  for (const r of device.receipts) {
    if (r.kind === 'unit') unit(r.unitId);
    else if (r.kind === 'tier') track(r.unitId, r.track, r.tier);
  }
  for (const id of Object.keys(device.entitlements.units).sort()) unit(id);
  for (const id of Object.keys(device.entitlements.upgrades).sort()) {
    for (const name of Object.keys(device.entitlements.upgrades[id] ?? {}).sort()) track(id, name, Infinity);
  }
  return out;
}

/** True when the device's brigade holds credits, an unlock or a tier that the member's row does not: what a projection
 *  over the row would drop. */
export function holdsBeyond(device: BrigadeAccount, row: BrigadeState): boolean {
  if (device.balance > row.balance) return true;
  if (device.unlocks.some((u) => !row.unlocks.includes(u))) return true;
  return Object.entries(device.upgrades).some(([unit, tracks]) => Object.entries(tracks).some(([track, tier]) => tier > (row.upgrades[unit]?.[track] ?? 0)));
}

const owns = (w: RoarWallet, a: CoinAskWire): boolean =>
  a.item === 'unit' ? w.entitlements.units[a.unitId] !== undefined : (w.entitlements.upgrades[a.unitId]?.[a.track]?.tier ?? 0) >= a.tier;

export async function claim(ctx: AccountCtx): Promise<Response> {
  const got = await requireSession(ctx);
  if (got instanceof Response) return got;
  const db = ctx.env.ACCOUNTS;
  if (db === undefined) return accountJson(503, { error: 'accounts are not configured' });
  const { session, setCookie } = got;
  const raw = await readAccountBody<unknown>(ctx.req, CLAIM_BODY_MAX);
  if (raw === 'too_large') return sessionJson(413, { error: 'too_large' }, setCookie);
  const body = parseClaim(raw);
  if (typeof body === 'string') return sessionJson(400, { error: body }, setCookie);
  const memberId = session.memberId;
  const table = ctx.deps.coupons ?? coupons;
  // GH-1680 C10: the credits facts the last build read (the flag, the row, the migrate mark), folded into its first read, so the
  // claim spends no query on them; the state answer reuses them. Null when no build ran (a replayed op id).
  let known: CreditsFacts | null = null;
  // The claim's one first read (the query budget, `claim-budget.test.ts`): the device's stored result, the count, and
  // (GH-1680 C10) the credits facts, each gated on `flags.credits` inside the SQL, so a closed Worker reads no credit.
  const readClaim = (d: D1Like) =>
    d
      .prepare(`SELECT (SELECT result FROM device_claim WHERE member_id = ?1 AND device_id = ?2) AS result, (SELECT COUNT(*) FROM device_claim WHERE member_id = ?1) AS n, ${CREDITS_FACTS_SQL}`)
      .bind(memberId, body.deviceId)
      .first<{ result: string | null; n: number; credits: string | null; brigade: string | null; migrated: number | null }>();
  // GH-2515: that read runs BEFORE the claim and op budgets are charged (`before`), so a stored result that does not read back
  // answers its 500 having spent none of the day's budgets. The first build uses it; a re-run after a lost race reads afresh.
  let first: { row: Awaited<ReturnType<typeof readClaim>> } | null = null;

  const out = await budgetedOp(
    ctx,
    {
      memberId,
      opId: body.opId,
      kind: 'claim',
      deviceCapError: 'claim_cap',
      // §0.48: the claim budget is read first and bumped only after the member's day budget passes.
      extra: {
        check: async (d: D1Like) => (await countToday(d, 'acct-claim', memberId, ctx.now)) < CLAIMS_PER_DAY,
        bump: (d: D1Like) => bump(d, 'acct-claim', memberId, ctx.now, CLAIMS_PER_DAY),
      },
      // R24: a racing slot guard re-reads (the overflow becomes `rejected: cap`) and answers 200, never 409 `cap`.
      retryOnCap: true,
      // F2: another request for the same device stored its result first (its row took the key): re-run, and the re-read
      // answers that stored result.
      lostRace: isDeviceClaimTaken,
      before: async (d: D1Like) => {
        const row = await readClaim(d);
        if (row !== null && row.result !== null) storedClaimResult(row.result, memberId, body.deviceId);
        first = { row };
      },
    },
    async () => {
      // 1. This device claimed before: its stored result, nothing else.
      const dc = first !== null ? first.row : await readClaim(db);
      first = null;
      const facts = creditsFactsOf(memberId, dc);
      known = facts;
      if (dc !== null && dc.result !== null) return { statements: [], status: 200, response: storedClaimResult(dc.result, memberId, body.deviceId) };
      const devices = dc?.n ?? 0;
      if (devices >= DEVICE_CLAIMS_MAX) return { statements: [], status: 409, response: { error: 'claim_cap' } };

      const wallet = await readWallet(db, memberId);
      const serverCamp = await readCampaign(db, memberId);
      const receipts = await receiptsOf(db, memberId);
      const device = migrateRoar(body.wallet);

      // The device's campaign, canonical; a malformed or oversized one is rejected and never stored.
      let sentBody: CampaignBody | null = null;
      let sentText = '';
      let campaignItem: InventoryItem | null = null;
      if (body.campaign !== null) {
        const c = body.campaign;
        if (!isRec(c) || !isRec(c.ledger) || !isRec(c.brigade) || typeof c.tutorialDone !== 'boolean') {
          campaignItem = { deviceId: 'campaign', status: 'rejected', reason: 'invalid' };
        } else {
          try {
            sentText = canonicalCampaign({ ledger: c.ledger as LedgerData, brigade: c.brigade as unknown as CampaignBody['brigade'], tutorialDone: c.tutorialDone });
            sentBody = JSON.parse(sentText) as CampaignBody;
          } catch {
            campaignItem = { deviceId: 'campaign', status: 'rejected', reason: 'invalid' };
          }
        }
      }

      // GH-1680 C10: the credits the coin Stores below price against. The member's row when there is one; with none (and no
      // earlier migrate), what the seed `credits/settle` makes next WILL hold (`seedPreview`, pure, written nowhere), from the
      // campaign that is the member's after this claim: the stored one, else the claim's own when it will be stored (it fits).
      // The claim seeds nothing itself; with nothing to migrate from, nothing is previewed.
      const row = facts.row;
      let priced: BrigadeState | null = row;
      if (facts.open && row === null && !facts.migrated) {
        const storable = sentBody !== null && utf8.encode(sentText).length <= CAMPAIGN_MAX_BYTES;
        const source = serverCamp !== null ? storedBrigade(serverCamp) : storable && sentBody !== null ? sentBody.brigade : null;
        if (source !== null) priced = seedPreview(source, table, wallet);
      }

      // The device's slots: parsed, canonical, stored under new ids by the server (§0.43).
      const marks: Mark[] = [];
      const ledgers: LedgerData[] = sentBody === null ? [] : [sentBody.ledger];
      for (const s of body.slots) {
        let slot: SaveSlot;
        try {
          slot = parseSlot(JSON.stringify(s.slot));
        } catch {
          marks.push({ deviceId: s.id, item: { deviceId: s.id, status: 'rejected', reason: 'invalid' }, savedAt: 0, insert: null });
          continue;
        }
        ledgers.push(slot.ledger);
        const id = crypto.randomUUID();
        const name = cleanName(slot.name);
        const stored: SaveSlot = { ...slot, id, name };
        const text = JSON.stringify(stored);
        const bytes = utf8.encode(text).length;
        if (bytes > CAMPAIGN_MAX_BYTES) {
          marks.push({ deviceId: s.id, item: { deviceId: s.id, status: 'rejected', reason: 'size' }, savedAt: slot.savedAt, insert: null });
          continue;
        }
        marks.push({
          deviceId: s.id,
          item: { deviceId: s.id, status: 'stored', serverId: id, digest: await digestOf(canonicalSlot(stored)) },
          savedAt: slot.savedAt,
          insert: { id, name, build: slot.build, text, bytes },
        });
      }
      // Newest first take the room; the rest are `rejected: cap`. Nothing already on the server is evicted.
      // Read once a try, and handed to the campaign's `conflictSlot` below (the query budget): nothing writes in between.
      const counts = await slotCounts(db, memberId);
      const room = Math.max(0, PLAYER_SLOTS - counts.player);
      const storable = marks.filter((m) => m.insert !== null).map((m, i) => ({ m, i })).sort((a, b) => b.m.savedAt - a.m.savedAt || a.i - b.i);
      storable.slice(room).forEach(({ m }) => {
        m.item = { deviceId: m.deviceId, status: 'rejected', reason: 'cap' };
        m.insert = null;
      });

      // 2. The earn difference, against the lifetime record.
      const evidence = claimEvidence({ wallet: device, ledgers, world: parsedWorld });
      const d = earnDifference(wallet.earnLifetime, evidence, parsedWorld);
      // GH-1395: the challenge coins the DEVICE WALLET proves (a ledger or slot proves none) beyond the lifetime record,
      // once each and for an indexed mission only; the flags join both records, so no later claim or victory pays again.
      const ch = challengeDifference(maxRecord(d.record, wallet.earnLifetime), device);
      const earned = d.coins + ch.coins;
      const earnLifetime = ch.record;
      const earn = withChallengeFlags(raiseBy(wallet.earn, d.raised), ch.ids);

      // 3. Coupons, de-duplicated; an id off the table is ignored and not echoed.
      // One read for both (the query budget): the coupons used, and the coupon coins earlier claims credited.
      const cu = await db
        .prepare(
          `SELECT (SELECT json_group_array(coupon_id) FROM coupon_use WHERE member_id = ?1) AS used,
             (SELECT COALESCE(SUM(json_extract(detail, '$.couponCoins')), 0) FROM coin_journal WHERE member_id = ?1 AND kind IN ('claim', 'backfill')) AS n`,
        )
        .bind(memberId)
        .first<{ used: string; n: number }>();
      const used = new Set(JSON.parse(cu?.used ?? '[]') as string[]);
      let capUsed = cu?.n ?? 0;
      const couponRows: { id: string; credited: number; capped: boolean }[] = [];
      const creditOnly: string[] = [];
      let couponCoins = 0;
      for (const id of [...new Set(body.coupons)]) {
        const entry = table.find((c) => c.id === id);
        if (entry === undefined) continue;
        if (used.has(id)) {
          couponRows.push({ id, credited: 0, capped: false });
          continue;
        }
        const grant = couponGrant(entry);
        if (grant === 0) {
          // Credits only: they arrived inside the trusted brigade, so the real code must not pay them again.
          couponRows.push({ id, credited: 0, capped: false });
          creditOnly.push(id);
          continue;
        }
        const credited = Math.max(0, Math.min(grant, CLAIM_COUPON_COINS_CAP - capUsed));
        capUsed += credited;
        couponCoins += credited;
        couponRows.push({ id, credited, capped: credited < grant });
      }

      // 4. Entitlements, charged against this claim's own coins on a scratch wallet.
      const credits = earned + couponCoins;
      const ledger = sentBody?.ledger ?? storedLedger(serverCamp);
      // GH-2573: the stored campaign in its canonical form (`storedBrigade`), as `sentBody` already is.
      const sentBrigade = sentBody?.brigade ?? storedBrigade(serverCamp);
      const brigade = priced === null ? sentBrigade : projectCredits(sentBrigade, priced);
      let scratch: RoarWallet = { ...asRoar(wallet, []), coins: { free: credits, paid: 0 }, };
      // The Stores' items are rebuilt only after a purchase (a refusal leaves the scratch wallet unchanged).
      const itemsOf = (w: RoarWallet) => {
        const it = storeItems(storeInputFor({ ledger, brigade, roar: w }));
        return {
          units: new Map(it.units.map((u) => [u.id, u] as const)),
          tiers: new Map(it.tiers.map((t) => [`${t.unitId}\u0000${t.track}\u0000${t.next?.tier ?? 0}`, t] as const)),
        };
      };
      const input0 = storeInputFor({ ledger, brigade, roar: scratch });
      const trackLen = new Map(storeItems(input0).tiers.map((t) => [`${t.unitId}\u0000${t.track}`, t.length] as const));
      const asks = askOrder(device, new Set(input0.units.map((u) => u.id)), trackLen);
      let items = itemsOf(scratch);
      const carried: CoinAskWire[] = [];
      const notCarried: { ask: CoinAskWire; reason: 'coins' | 'closed' | 'owned' }[] = [];
      const entries: JournalEntry[] = [];
      let charged = 0;
      for (const ask of asks) {
        if (owns(scratch, ask)) {
          notCarried.push({ ask, reason: 'owned' });
          continue;
        }
        const coinAsk = toCoinAsk(ask);
        const item = coinAsk.kind === 'unit' ? items.units.get(coinAsk.unitId) : items.tiers.get(`${coinAsk.unitId}\u0000${coinAsk.track}\u0000${coinAsk.tier}`);
        const cost = item === undefined ? null : coinCost(item);
        // Short of the price: refused without pricing it through the Stores again.
        if (cost !== null && cost > 0 && spendable(scratch) < cost) {
          notCarried.push({ ask, reason: 'coins' });
          continue;
        }
        // GH-1384: a kept owner's branched tier has no branch, and the claim carries it as it is (the last argument).
        const bought = buyWithCoins(storeInputFor({ ledger, brigade, roar: scratch }), scratch, coinAsk, ctx.now, shippedBranched(), true);
        if (!bought.ok) {
          notCarried.push({ ask, reason: 'closed' });
          continue;
        }
        const price = scratch.coins.free - bought.account.coins.free;
        charged += price;
        scratch = bought.account;
        items = itemsOf(scratch);
        carried.push(ask);
        entries.push({
          kind: coinAsk.kind,
          delta: -price,
          receipt: scratch.receipts[scratch.receipts.length - 1] ?? null,
          detail: coinAsk.kind === 'unit' ? { unitId: coinAsk.unitId } : { unitId: coinAsk.unitId, track: coinAsk.track, tier: coinAsk.tier, ...(coinAsk.branch !== undefined ? { branch: coinAsk.branch } : {}) },
          opId: body.opId,
          at: ctx.now,
        });
      }

      // 5. The net credit: the device's own balance is a CEILING, never an amount; the wallet range is another.
      const net = Math.max(0, Math.min(device.coins.free, credits - charged, MAX_COINS - wallet.free));
      const claimEntry: JournalEntry = {
        kind: devices === 0 ? 'backfill' : 'claim',
        delta: net + charged,
        // R23 (§0.4): the claim's own coins appear on the Receipts shelf. The id cannot collide with the scratch
        // receipts' `<at>-<n>` ids.
        receipt:
          net + charged > 0
            ? { kind: 'earn', id: `${ctx.now}-claim`, at: ctx.now, coins: { free: net + charged, paid: 0 }, source: 'backfill' }
            : null,
        detail: { earned, couponCoins, coupons: couponRows, ceilingCut: credits - charged - net },
        opId: body.opId,
        at: ctx.now,
      };
      const after: RoarWallet = { ...asRoar(wallet, receipts), coins: { free: wallet.free + net, paid: 0 }, entitlements: scratch.entitlements, earn };
      const statements: D1Stmt[] = [...walletWrite(db, wallet, { roar: after, earnLifetime }, [claimEntry, ...entries])];
      const guards: D1Stmt[] = [];
      // GH-1680 C10: open, the row the Stores above priced against is guarded after the wallet (its revision only: the branch-open
      // settle is persisted by the next credits write, `credits/settle` first), and with no row, the guard fails the batch if a
      // seed raced in, so the retry prices against the row. A batch statement is no query.
      if (facts.open) statements.push(revisionGuard(db, memberId, row));

      // 6. The campaign: active when the member has none, else a `claim` system slot, else held. GH-1680 C6 (Q5): a row that
      // predates this claim, beside no stored campaign, would make the active campaign its projection and drop what the
      // device holds beyond it; the device's campaign then goes to the slot too, so its credits are kept there.
      const keepsCredits = row !== null && sentBody !== null && holdsBeyond(sentBody.brigade, row);
      if (sentBody !== null) {
        const bytes = utf8.encode(sentText).length;
        if (bytes > CAMPAIGN_MAX_BYTES) campaignItem = { deviceId: 'campaign', status: 'rejected', reason: 'size' };
        else if (serverCamp === null && !keepsCredits) {
          // Once the server holds the credits, the active campaign's brigade is the row's projection (the C5 review, hole 1). The
          // digest answered is the SENT text's (the app checks it against what it sent), not the stored projection's. With no row
          // the server does not hold them yet: the sent body is stored as today, and `credits/settle` seeds from it.
          const written = row === null ? sentBody : brigadeBody(null, sentBody, sentText, { state: row }).body;
          statements.push(...(await campaignWrite(db, memberId, null, written, ctx.now)));
          campaignItem = { deviceId: 'campaign', status: 'stored', serverId: 'campaign', digest: await digestOf(sentText) };
        } else {
          const c = await conflictSlot(db, memberId, sentBody, ctx.now, 'claim', counts);
          if ('slot' in c.answer) {
            statements.push(...c.insert);
            guards.push(...c.guard);
            const slot: SlotMetaView = c.answer.slot;
            campaignItem = { deviceId: 'campaign', status: 'stored', serverId: slot.id, digest: await digestOf(sentText) };
          } else campaignItem = { deviceId: 'campaign', status: 'rejected', reason: 'cap' };
        }
      }

      // Slots, in the device's order of arrival (the room was decided newest first above).
      let stored = 0;
      for (const m of marks) {
        if (m.insert === null) continue;
        stored++;
        statements.push(
          db
            .prepare("INSERT INTO save_slot (member_id, slot_id, name, saved_at, build, origin, body, bytes) VALUES (?1, ?2, ?3, ?4, ?5, 'player', ?6, ?7)")
            .bind(memberId, m.insert.id, m.insert.name, ctx.now, m.insert.build, m.insert.text, m.insert.bytes),
        );
      }
      if (stored > 0) guards.push(capGuard(db, memberId, "SELECT COUNT(*) FROM save_slot WHERE member_id = ?1 AND origin = 'player'", PLAYER_SLOTS));

      const result = {
        coins: net,
        earned,
        coupons: couponRows,
        carried,
        notCarried,
        campaign: campaignItem,
        slots: marks.map((m) => m.item),
      };
      statements.push(db.prepare('INSERT INTO device_claim (member_id, device_id, at, result) VALUES (?1, ?2, ?3, ?4)').bind(memberId, body.deviceId, ctx.now, JSON.stringify(result)));
      for (const id of creditOnly) statements.push(db.prepare('INSERT OR IGNORE INTO coupon_use (member_id, coupon_id, at) VALUES (?1, ?2, ?3)').bind(memberId, id, ctx.now));
      statements.push(...guards);
      // The device guard trips a different column from the slot guards, so `claim_cap` means the device cap alone.
      statements.push(capGuard(db, memberId, 'SELECT COUNT(*) FROM device_claim WHERE member_id = ?1', DEVICE_CLAIMS_MAX, 'created_at'));
      return { statements, status: 200, response: result };
    },
  );
  // `state` is read fresh after the batch, also for a repeated device or a replayed op id (the stored answer has none).
  // GH-1680 C10: the credits in it are the row the build read (the batch guarded its revision, so it is the row now), never a
  // second read; `credits: null` (open, no row yet) is the marker the app's sync loop answers with `credits/settle`.
  if (out.status === 200 && isRec(out.body)) {
    const k = known as CreditsFacts | null; // assigned inside the build closure, which the compiler cannot see
    const credits = k === null || !k.open ? undefined : k.row === null ? null : creditsViewOf(k.row, k.row.revision);
    try {
      return sessionJson(200, { ...out.body, state: await stateOf(db, memberId, k?.open, credits) }, setCookie);
    } catch (err) {
      // GH-2482: a stored campaign that does not read back; the session cookie still goes out. GH-2592: the credits row too,
      // which this read is the first to parse when the claim is a replay (no build ran, so `known` is null).
      if (err instanceof StorageUnreadable) return sessionJson(err.status, err.body, setCookie);
      throw err;
    }
  }
  return sessionJson(out.status, out.body, setCookie);
}
