/**
 * The sync loop (GH-1075 A2): the background flusher that sends this tab's outbox to the Worker one op at a time,
 * oldest first, and keeps what the server said in the cache. A mistake here loses a player's campaign or counts
 * coins twice, so its rules are few and each is tested:
 *
 *  - one op in the air, and the queue is read again before each send (an op appended in flight is sent next, on the
 *    revision the previous answer returned: `base` is filled at SEND time, never at queue time);
 *  - a 200 removes exactly the op it answers, by id, and replaces `confirmed` with a NEW object (the view memo keys
 *    on its identity); an answer that is reduced (a replay) or older than `confirmed` never replaces it, and a
 *    `GET state` follows instead (§0.33);
 *  - a 409 `stale` never re-bases what is queued behind it (§0.25, 705): the device's campaign is first kept (a
 *    `held` entry in `lions.account.local`, written BEFORE the server's campaign is adopted, or the conflict slot the
 *    server made), the queued campaign ops are dropped, and the newest snapshot replaces that body;
 *  - transient failures back off (2 s doubling to 60 s) and keep the order; an op that gets 5 permanent-looking
 *    answers (R16 below) is filed as `refused` and dropped, so one bad op cannot wedge the queue (§0.35);
 *  - one flusher at a time across tabs, under `lions.account.flush`; this tab's heartbeat is written before any
 *    orphaned outbox is looked for (§0.38);
 *  - R12, the SEND BASE: a queued campaign snapshot is only safe on the revision it was built on, so this tab's send base (kept in its own outbox value, never the shared cache)
 *    is pinned at QUEUE time (R17: the revision the snapshot was built on) and moves ONLY through this queue's own acks. `GET state` (a replay's refresh, a conflict, boot) refreshes `confirmed`
 *    and the view but never raises it while campaign-carrying ops are queued: those ops go out on their old base,
 *    answer 409, and resolve as conflicts. With no campaign op queued the base simply follows `confirmed`. An orphan's
 *    campaign snapshot is adopted like a 409's: kept as a conflict slot (or held), never PUT; an adopted victory goes
 *    coins-only;
 *  - R13: an orphaned outbox is adopted only by a tab of the member who wrote it (the stored value carries the
 *    `publicId`); sign-out and a deleted account file and clear every outbox and heartbeat key of that member;
 *  - R14/R16: the 5-strike wedge counts every answer that is not a network failure, 401, 429, 502/503/504 or a handled
 *    409 (stale, conflict, claim_cap, and `cap` on a slot.put; a `cap` on a campaign or victory op is transient: the
 *    retry reads `held`): 500, 403, `busy`, an unknown 409, other 4xx, and a malformed 200. A 404 on
 *    `slot.delete` is success. Network failures, 429 and 502/503/504 back off and never file. A filed op keeps the WHOLE op as its held text.
 *
 * A rejected `signOut` (the unsent work could not be kept, or the logout failed) removes the `refused` copies it just
 * filed and resumes this loop (NB3): nothing is cleared, the work is still queued and keeps syncing.
 *
 * GH-1680 C10, the claim split: a claim no longer seeds the member's server-held credits; its answer's `state.credits: null`
 * (the flag open, no row yet) is the marker. A state this loop reads that says so, beside a campaign to migrate from, queues ONE
 * `credits.settle` op per loop (`queueSettle`), and its answer's row lands in the cache like any credit answer. The settle
 * carries nothing and is idempotent; a 404 (the flag closed since) drops it and re-reads the state. Guests never run this loop.
 */
import { canonicalCampaign, canonicalSlot, SAVE_VERSION } from '@lions/economy';
import type { CampaignBody, CampaignView, CoinAskWire, ConflictAnswer, CreditAskWire, CreditSpendAnswer, CreditsView, SaveSlot, ServerState, SlotMetaView, WalletView } from '@lions/economy';
import type { StorageLike } from '../brigade-account';
import type { AccountLedgerStore } from './account-store';
import { clearBinding, clearDeviceId, readBinding, writeBinding } from './binding';
import { ACCOUNT_CACHE_KEY, writeCache } from './cache';
import { isDayLimit, type AccountClient, type AccountError, type CallResult, type CampaignOp, type CouponAnswer, type CreditSettleOp, type ResetFreeAnswer, type SlotPutOp, type VictoryAnswer, type VictoryOp } from './client';
import type { ConnectionEvents } from './connection';
import { addHeld, dropHeld, readHeld, removeHeld, type HeldItem } from './local-held';
import { carriesCampaign, clearTab, heartbeatKey, holdOf, orphanedOutboxes, outboxOwner, outboxTabs, readOutbox, type OutboxOp } from './outbox';
import { resolveSignedIn, sha256Hex } from './signed-in';

/** Campaign and slot ops wait this long to coalesce; a victory goes at once. */
export const FLUSH_DEBOUNCE_MS = 2000;
export const BACKOFF_START_MS = 2000;
export const BACKOFF_MAX_MS = 60_000;
export const HEARTBEAT_MS = 10_000;
/**
 * A write the server refused for the day (a 429 that says when to come back, which only a day's count does): the queue sends
 * nothing until then, where it used to ask again every minute. The longest rest is a day, whatever the answer says.
 */
export const REST_MAX_MS = 86_400_000;
/** While it rests the queue looks at the clock at least this often and sends nothing: one timer set for hours fires late on a machine that slept. */
export const REST_LOOK_MS = 300_000;
/** Each loop adds its own part of this to a rest, so that the tabs told "tomorrow" do not all come back in the same second. */
export const REST_SPREAD_MS = 300_000;
/**
 * GH-3131, the hold. A win whose start the server took late carries `holdMs`, and is sent no sooner than that long, plus
 * this margin, after its start was answered. The server pays a win only when its own clock has moved a mission's least time
 * since it took the start, and a win that arrives sooner is settled unpaid for good: the same win sent again gets the stored
 * answer. So the hold may run long and never short. Its beginning is kept in memory only: a reload begins it again.
 */
export const HOLD_MARGIN_MS = 2000;
/** The longest hold. Every mission's least time fits under it (`sync-start.test.ts` reads the table). */
export const HOLD_MAX_MS = 300_000;
/** Consecutive counted answers (R16: 500, 403, `busy`, an unknown 409, other 4xx, a malformed 200) to one op before it is filed as `refused` and dropped. */
export const WEDGE_AFTER = 5;
export const SIGN_OUT_LIMIT_MS = 5000;
export const FLUSH_LOCK = 'lions.account.flush';
/** The server's cap on `claim` and `conflict` slots together (the Worker's `SYSTEM_SLOTS`). */
const SYSTEM_SLOTS = 4;
/** Answers that say "try later", not "this op is bad" (R16): a network failure (status 0), 429, 502, 503, 504. Everything else unhandled counts toward the wedge. */
const TRANSIENT: ReadonlySet<number> = new Set([0, 429, 502, 503, 504]);
/** The id of the held entry (and conflict slot) a snapshot behind `opId` becomes: stable, so a retry replaces rather than duplicates. */
const heldId = (opId: string): string => `h-${opId}`;

export type SyncMode = 'unverified' | 'active' | 'signedOut' | 'foreign' | 'deleted' | 'stopped';

export type BarrierOutcome<T> =
  | { kind: 'ok'; body: T }
  | { kind: 'refused'; reason: string }
  | { kind: 'offline' }
  | { kind: 'syncing' }
  | { kind: 'error'; status: number };

export interface SyncOptions {
  store: AccountLedgerStore;
  client: AccountClient;
  storage: StorageLike | null;
  locks?: LockManager;
  now: () => number;
  /** GH-3131: a clock that only runs forward, in ms, for the hold: setting the device's clock cannot shorten it. Defaults to `performance.now()`. */
  mono?: () => number;
  /** Run `fn` after `ms`; the returned function cancels it. */
  schedule: (ms: number, fn: () => void) => () => void;
  /** A signed-in member other than the cache's: keep-or-remove is offered, no op is sent (A1-21). */
  onForeignMember?: () => void;
  /** The view changed (a response landed): the screens re-read. Not the store's `onChange`, which means "an op was queued". */
  onChange?: () => void;
  /** A victory op was answered (its coins are the server's, Review Focus 4): the debrief corrects its provisional line from `answer`. */
  onVictory?: (opId: string, answer: VictoryAnswer) => void;
  /** Connection state; defaults to `navigator.onLine`. */
  online?: () => boolean;
  /** GH-3385: where the browser says the connection came back (`window`). Absent, a queued write waits for its own retry. */
  events?: ConnectionEvents | null;
  newId?: () => string;
  /** This loop's place in `REST_SPREAD_MS`, 0 to 1, read once; defaults to a random one. */
  spread?: () => number;
}

/** What `release` did: `ok: false` when the refresh did not complete (offline, a server error, a 401, a stale answer, stopped; `limited` when the member is at the day limit, GH-3004), else the queued ids (empty = no system slot was free). */
export type ReleaseOutcome = { readonly ok: false; readonly limited?: true } | { readonly ok: true; readonly queued: readonly string[] };

export interface SyncHandle {
  flush(): Promise<void>;
  /** `GET state`, then the slot bodies whose change token differs from the cache's, then any held campaign that now fits. */
  refresh(): Promise<void>;
  /** `refresh`, and says what it did for the held list: `{ ok: true, queued }`: the ids of the held campaigns now waiting in the outbox for a system slot (queued by this call or earlier), empty when none could be queued; `{ ok: false }` when the refresh itself did not complete. */
  release(): Promise<ReleaseOutcome>;
  /** Whether `release` could ever upload this held item: a `held` campaign of the cached member, with a digest. */
  canRelease(item: HeldItem): boolean;
  /** The held ids whose upload is still waiting in the outbox (a conflict-origin `slot.put` under a held item's id). */
  queuedHeldIds(): readonly string[];
  barrier<T>(fn: () => Promise<T>): Promise<T | 'offline' | 'syncing'>;
  spend(ask: CoinAskWire): Promise<BarrierOutcome<{ wallet: WalletView }>>;
  /** GH-1680 C4: a credit Buy through the same barrier, under the same pending key as a coin Buy of that item. */
  creditSpend(ask: CreditAskWire): Promise<BarrierOutcome<CreditSpendAnswer>>;
  /**
   * GH-1680 C5: "New campaign"'s credit half (`credits/new-campaign`). A barrier call, so it is sent only once the outbox is
   * empty: it flushes first (the "New campaign" that calls it has just queued its ledger ops) and tries again while a flush
   * leaves work queued, a few times. A 404 (the flag closed since the last state) re-reads the state, as a credit Buy's does.
   */
  creditNewCampaign(): Promise<BarrierOutcome<CreditSpendAnswer>>;
  coupon(code: string): Promise<BarrierOutcome<CouponAnswer>>;
  resetFree(): Promise<BarrierOutcome<ResetFreeAnswer>>;
  /** The store's `onChange` calls this: schedule a flush (at once when a victory is queued, else after the debounce). */
  kick(): void;
  /** Resolves when the flush now running (if any) has finished. */
  idle(): Promise<void>;
  status(): SyncMode;
  stop(): void;
  /** Undo a `stop()` that was followed by a failed sign-out: the loop verifies again and goes on with what is still queued. Not after a deleted account. */
  resume(): void;
  /** GH-3131: from now on no win is held. Signing out calls it: the queue is about to go, and what is behind a held win must not go with it. */
  letGo(): void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFullCampaign = (c: unknown): c is CampaignView =>
  isRecord(c) && isRecord(c.ledger) && isRecord(c.brigade) && typeof c.revision === 'number' && typeof c.digest === 'string';
const isWallet = (w: unknown): w is WalletView => isRecord(w) && typeof w.revision === 'number' && typeof w.free === 'number';
const isCredits = (c: unknown): c is CreditsView =>
  isRecord(c) && typeof c.revision === 'number' && typeof c.balance === 'number' && Array.isArray(c.unlocks) && isRecord(c.upgrades);
/** GH-1680 C4: a state with its `credits` kept only when the server sent it, so a closed flag drops it from the cache. */
const stateFields = (s: ServerState): ServerState => ({
  campaign: s.campaign,
  wallet: s.wallet,
  slots: s.slots,
  ...(s.credits !== undefined ? { credits: s.credits } : {}),
});
const errorOf = (body: unknown): string | null => (isRecord(body) && typeof body.error === 'string' ? body.error : null);
const defaultOnline = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;

/** A campaign body as a slot, for the conflict slot's body and for a held campaign's upload. */
export function slotFromCampaign(body: CampaignBody, id: string, name: string, savedAt: number): SaveSlot {
  const canon = JSON.parse(canonicalCampaign(body)) as CampaignBody;
  return { version: SAVE_VERSION, id, name, savedAt, build: 'device', ledger: canon.ledger, account: canon.brigade, tutorialDone: canon.tutorialDone };
}

const campaignOf = (op: OutboxOp): CampaignBody | null => (op.kind === 'campaign' || op.kind === 'victory' ? op.campaign : null);

/** What an op that cannot be sent leaves behind: the WHOLE op, verbatim (R14). A delete has no content to keep. */
export function heldFromOp(op: OutboxOp, publicId: string, at: number): HeldItem | null {
  switch (op.kind) {
    case 'campaign':
    case 'victory':
      return { id: op.opId, kind: 'campaign', reason: 'refused', text: JSON.stringify(op), at, publicId };
    case 'slot.put':
      return { id: op.opId, kind: 'slot', reason: 'refused', text: JSON.stringify(op), at, publicId };
    case 'slot.delete':
    case 'credits.settle':
    case 'mission.start':
      return null;
  }
}

/** GH-1680 C5: how many flush-then-barrier laps "New campaign"'s credit call takes before it reports `syncing`. */
const NEW_CAMPAIGN_LAPS = 3;

export function startSync(o: SyncOptions): SyncHandle {
  const { store, client, storage } = o;
  const api = store.sync;
  const cache = api.cache;
  const online = o.online ?? defaultOnline;
  const newId = o.newId ?? ((): string => crypto.randomUUID());
  // I1: the loop starts UNVERIFIED. The device's cache and outbox may belong to a member who is not the one signed in now (a Steam
  // redirect as someone else), so nothing is applied or sent until one `GET me` has named this cache's member.
  let mode: SyncMode = 'unverified';
  let stopped = false;
  let running: Promise<void> | null = null;
  let backoff = BACKOFF_START_MS;
  let cancelRetry: (() => void) | null = null;
  let cancelDebounce: (() => void) | null = null;
  let cancelBeat: (() => void) | null = null;
  const failures = new Map<string, number>();
  /** GH-3131: when each held win's hold began, by the win's id: the first time this loop met it at the head of the queue. */
  const holdFrom = new Map<string, number>();
  let holdFor = 0;
  /** The last drain stopped at a held win (`holdFor` is what was left). */
  let holding = false;
  /** Cleared by `letGo`: a signing-out device waits for no hold. */
  let holds = true;
  const mono = o.mono ?? ((): number => performance.now());
  /** When the day's rest ends, on this device's clock (null: none). In memory only: a reload asks once and is told again. */
  let restUntil: number | null = null;
  const restSpread = Math.floor(Math.min(1, Math.max(0, o.spread?.() ?? Math.random())) * REST_SPREAD_MS);
  /** What is left of the rest. A clock set far back ends it: an end further off than any rest could be is no rest. */
  const restLeft = (): number => {
    if (restUntil === null) return 0;
    const left = restUntil - o.now();
    return left > 0 && left <= REST_MAX_MS + REST_SPREAD_MS ? left : 0;
  };
  /** Only a queued write's answer starts a rest, and none is sent during one: a rest is never started inside another. */
  const rest = (seconds: number): void => {
    restUntil = o.now() + Math.min(seconds * 1000, REST_MAX_MS) + restSpread;
  };
  /** GH-3385. The last request got no answer at all, as offline: only a wait that follows one of these may be cut short. */
  let noAnswer = false;
  let mayHurry = false;
  /** The connection came back while a request was still in the air. */
  let cameBack = false;
  /** When the retry now waiting is due, and until when no other is brought forward (the due time of the last one that was). Both on
   *  `mono`: the device's clock can be set while a retry waits. */
  let retryAt = 0;
  let spentUntil = 0;
  /** GH-1680 C10: this loop has queued (or found queued) its one `credits.settle`. */
  let settleQueued = false;

  // ---- the cache -------------------------------------------------------------------------------------------------
  const persist = (): void => void writeCache(storage, cache); // a refused write leaves the memory copy
  const changed = (): void => o.onChange?.();
  /** REPLACE `confirmed` (the view memo keys on its identity), then store it. */
  const commit = (patch: Partial<ServerState>): void => {
    if (patch.campaign !== undefined) pinBase();
    cache.confirmed = { ...cache.confirmed, ...patch };
    persist();
    changed();
  };
  const currentRevision = (): number => cache.confirmed.campaign?.revision ?? 0;
  // ---- the send base (R12) ---------------------------------------------------------------------------------------
  const hasCampaignOps = (): boolean => api.ops().some(carriesCampaign);
  const setSendBase = (n: number | undefined): void => {
    api.setBase(n);
  };
  /** With no campaign op queued the base follows `confirmed`. */
  const settleBase = (): void => {
    if (api.base() !== undefined && !hasCampaignOps()) setSendBase(undefined);
  };
  /** Before `confirmed` moves by anything but this queue's own ack: a queued campaign op was built on the revision it holds now. */
  const pinBase = (): void => {
    if (api.base() === undefined && hasCampaignOps()) api.setBase(currentRevision());
  };
  /** This queue's own ack of a campaign-carrying op: the next one is sent on the revision the server just answered. */
  const ackBase = (answer: unknown): void => {
    if (isRecord(answer) && typeof answer.revision === 'number') setSendBase(hasCampaignOps() ? answer.revision : undefined);
    else settleBase();
  };
  const sendBase = (): number => api.base() ?? currentRevision();
  const removeOp = (opId: string): void => {
    const gone = api.ops().find((x) => x.opId === opId);
    if (gone?.kind === 'victory') holdFrom.delete(gone.opId);
    api.setOps(api.ops().filter((x) => x.opId !== opId));
    settleBase();
  };
  /** The campaign an answer carries, when it may replace `confirmed`'s: full, and not older. `refresh` is set when it may not. */
  const campaignPatch = (c: unknown): { campaign?: CampaignView; refresh: boolean } => {
    if (c === null || c === undefined) return { refresh: false };
    if (isFullCampaign(c) && c.revision >= currentRevision()) return { campaign: c, refresh: false };
    return { refresh: true };
  };
  const walletPatch = (w: unknown): { wallet?: WalletView; refresh: boolean } => {
    if (w === null || w === undefined) return { refresh: false };
    if (isWallet(w) && w.revision >= cache.confirmed.wallet.revision) return { wallet: w, refresh: false };
    return { refresh: true };
  };
  /** GH-1680 C4: the credits an answer carries, when they may replace `confirmed`'s (a row, and not older). C5: a coupon,
   *  a reset or a branch move carries its row as `creditsRow`, a victory as `credits.row`; the callers pass whichever. */
  const creditsPatch = (c: unknown): { credits?: CreditsView } => {
    if (!isCredits(c)) return {};
    const have = cache.confirmed.credits;
    return have === undefined || have === null || c.revision >= have.revision ? { credits: c } : {};
  };
  const withMeta = (slots: SlotMetaView[], meta: SlotMetaView): SlotMetaView[] => {
    const plain: SlotMetaView = { id: meta.id, name: meta.name, savedAt: meta.savedAt, build: meta.build, origin: meta.origin, bytes: meta.bytes };
    return [...slots.filter((x) => x.id !== meta.id), plain];
  };

  // ---- the heartbeat ---------------------------------------------------------------------------------------------
  const beat = (): void => {
    try {
      storage?.setItem(heartbeatKey(api.tabId), String(o.now()));
    } catch {
      /* a refusing storage: a sibling may then adopt this tab's queue, which is safe (ops are idempotent by id) */
    }
    if (!stopped) cancelBeat = o.schedule(HEARTBEAT_MS, beat);
  };
  beat();
  settleBase(); // a base left over from a queue that is gone

  // ---- 401 -------------------------------------------------------------------------------------------------------
  /** The account is gone: file this member's queued work (own and siblings'), then clear every key of theirs. */
  const wipe = (): void => wipeMember({ store, storage, now: o.now });
  /** Ask who is signed in. True when it is this cache's member, so the loop may send. */
  async function recheck(): Promise<boolean> {
    const before = readBinding(storage);
    const res = await resolveSignedIn(client, storage);
    if (stopped) return false;
    noAnswer = res.kind === 'signedOut' && res.off === true && res.answered !== true;
    if (res.kind === 'deleted') {
      wipe();
      mode = 'deleted';
      return false;
    }
    if (res.kind === 'guest' || res.kind === 'signedOut') {
      // No answer at all (offline) is not a 401: an unverified loop stays so, and the next write or refresh asks again.
      mode = res.kind === 'signedOut' && res.off === true && mode === 'unverified' ? 'unverified' : 'signedOut';
      return false;
    }
    if (res.me.kind === 'signedIn' && res.me.publicId === cache.publicId) {
      mode = 'active';
      return true;
    }
    // Another member: the old binding stays until the player chooses (keep or remove), and nothing is sent.
    if (before !== null) writeBinding(storage, before);
    else clearBinding(storage);
    if (mode !== 'foreign') {
      mode = 'foreign';
      o.onForeignMember?.();
    }
    return false;
  }

  // ---- filing ----------------------------------------------------------------------------------------------------
  const file = (op: OutboxOp): boolean => {
    const item = heldFromOp(op, cache.publicId, o.now());
    return item === null ? true : addHeld(storage, item);
  };
  const heldItem = (id: string): HeldItem | undefined => readHeld(storage).find((h) => h.id === id);
  const digestOfCampaign = async (c: CampaignBody, id: string, at: number): Promise<string | undefined> => {
    try {
      return await sha256Hex(canonicalSlot(slotFromCampaign(c, id, 'conflict', at)));
    } catch {
      return undefined;
    }
  };

  // ---- refresh ---------------------------------------------------------------------------------------------------
  const releasable = (item: HeldItem): boolean =>
    item.kind === 'campaign' && item.reason === 'held' && item.publicId === cache.publicId && item.digest !== undefined;

  async function releaseHeld(): Promise<string[]> {
    const queued = api.ops();
    const queuedPuts = new Set(queued.filter((x): x is SlotPutOp => x.kind === 'slot.put' && x.origin === 'conflict').map((x) => x.slotId));
    let free = SYSTEM_SLOTS - cache.confirmed.slots.filter((s) => s.origin !== 'player').length - queuedPuts.size;
    const add: OutboxOp[] = [];
    const waiting: string[] = readHeld(storage).filter((i) => releasable(i) && queuedPuts.has(i.id)).map((i) => i.id);
    for (const item of readHeld(storage)) {
      if (free <= 0) break;
      if (!releasable(item) || queuedPuts.has(item.id)) continue;
      let campaign: CampaignBody;
      try {
        campaign = JSON.parse(item.text) as CampaignBody;
        const slot = slotFromCampaign(campaign, item.id, 'conflict', item.at);
        add.push({ kind: 'slot.put', opId: newId(), slotId: item.id, slot, origin: 'conflict' });
        waiting.push(item.id);
        free--;
      } catch {
        /* an unreadable held entry stays where it is */
      }
    }
    if (add.length > 0) {
      api.setOps([...api.ops(), ...add]);
      kick();
    }
    return waiting;
  }

  const NOT_DONE: ReleaseOutcome = { ok: false };
  async function doRefresh(): Promise<ReleaseOutcome> {
    if (mode === 'unverified' && !(await recheck())) {
      retryIfUnverified();
      return NOT_DONE;
    }
    let r: Awaited<ReturnType<typeof client.state>>;
    try {
      r = await client.state();
    } catch {
      return NOT_DONE;
    }
    if (stopped) return NOT_DONE;
    if (r.status === 401) {
      await recheck();
      return NOT_DONE;
    }
    if (!r.ok) return isDayLimit(r) ? { ok: false, limited: true } : NOT_DONE; // keep what the device has
    const next = r.body;
    const prev = cache.confirmed;
    // Never move backwards: a state older than the cache's campaign is a slow answer, not the server's present.
    if (next.campaign !== null && prev.campaign !== null && next.campaign.revision < prev.campaign.revision) return NOT_DONE;
    pinBase(); // a refresh never raises the base of what is queued (R12)
    cache.confirmed = stateFields(next);
    persist();
    changed();
    const bodies: Record<string, SaveSlot> = {};
    for (const meta of next.slots) {
      const old = prev.slots.find((s) => s.id === meta.id);
      const have = cache.bodies[meta.id];
      if (have !== undefined && old !== undefined && old.savedAt === meta.savedAt && old.bytes === meta.bytes) {
        bodies[meta.id] = have;
        continue;
      }
      const got = await client.slot(meta.id);
      if (stopped) return NOT_DONE;
      if (got.ok) bodies[meta.id] = got.body.body;
      else if (have !== undefined) bodies[meta.id] = have; // keep what we hold when the fetch failed
    }
    cache.bodies = bodies;
    persist();
    changed();
    queueSettle();
    return { ok: true, queued: await releaseHeld() };
  }

  /** GH-1680 C10: the server holds no credits row for the member yet (`credits: null`, only while the flag is open) and has a
   *  campaign to seed one from: the claim's follow-up, once per loop. A closed flag (`credits` absent) queues nothing. */
  function queueSettle(): void {
    if (settleQueued || cache.confirmed.credits !== null || cache.confirmed.campaign === null) return;
    settleQueued = true;
    if (api.ops().some((x) => x.kind === 'credits.settle')) return;
    api.setOps([...api.ops(), { kind: 'credits.settle', opId: newId() }]);
    kick();
  }

  // ---- one op ----------------------------------------------------------------------------------------------------
  type Next = 'next' | 'wait' | 'halt' | 'hold';

  /**
   * The 409 stale, or a victory's `conflict`: keep the device's campaign FIRST, then take the server's. The queue is
   * read again after every await and the drop set is derived from it by op id (I2): an op appended in the meantime is
   * itself behind the 409, so it is dropped and its snapshot replaces the held entry.
   */
  async function resolveConflict(op: OutboxOp, mine: CampaignBody | null, conflict: ConflictAnswer, server: unknown, wallet?: unknown): Promise<Next> {
    const scan = (): { ahead: OutboxOp[]; behind: OutboxOp[] } => {
      const cur = api.ops();
      const at = cur.findIndex((x) => x.opId === op.opId);
      return at >= 0 ? { ahead: cur.slice(0, at), behind: cur.slice(at + 1) } : { ahead: [...cur], behind: [] };
    };
    // The newest snapshot the device holds: the last queued campaign (or victory's campaign), else the op's own.
    const newestBehind = (): CampaignBody | null => {
      let newest: CampaignBody | null = null;
      for (const q of scan().behind) newest = campaignOf(q) ?? newest;
      return newest;
    };
    let put: SlotPutOp | null = null;
    if ('held' in conflict) {
      const id = heldId(op.opId);
      const when = o.now();
      let kept: string | null = null;
      for (let lap = 0; ; lap++) {
        const latest = newestBehind() ?? mine;
        if (latest === null) break;
        const text = JSON.stringify(latest);
        if (text === kept) break; // what is held is the newest, and nothing has awaited since the look
        if (lap >= 8) return 'wait'; // writes keep landing: nothing is dropped, the next try starts clean
        const digest = await digestOfCampaign(latest, id, when);
        if (stopped) return 'halt';
        if (!addHeld(storage, { id, kind: 'campaign', reason: 'held', text, at: when, publicId: cache.publicId, digest })) return 'wait'; // not kept: nothing is adopted, nothing is dropped
        kept = text;
      }
    } else {
      const newest = newestBehind();
      if (newest !== null) put = { kind: 'slot.put', opId: newId(), slotId: conflict.slot.id, slot: slotFromCampaign(newest, conflict.slot.id, conflict.slot.name, o.now()), origin: 'conflict' };
    }
    if (stopped) return 'halt';
    // Only now is the queue cut and the server's campaign adopted. Nothing below awaits before the cut.
    const cp = campaignPatch(server);
    const wp = walletPatch(wallet);
    const patch: Partial<ServerState> = {};
    if (cp.campaign !== undefined) patch.campaign = cp.campaign;
    if (wp.wallet !== undefined) patch.wallet = wp.wallet;
    if ('slot' in conflict) patch.slots = withMeta(cache.confirmed.slots, conflict.slot);
    const { ahead, behind } = scan();
    const kept = behind.filter((q) => q.kind !== 'campaign').map((q): OutboxOp => (q.kind === 'victory' && q.campaign !== null ? { ...q, campaign: null } : q));
    api.setOps([...(put === null ? [] : [put]), ...ahead, ...kept]);
    settleBase();
    commit(patch);
    failures.delete(op.opId);
    if (cp.refresh || wp.refresh) await doRefresh();
    return 'next';
  }

  /** A 200 whose body this build cannot read (R14): it counts toward the wedge like a 500. */
  const malformed = (op: OutboxOp, body: unknown): boolean => {
    switch (op.kind) {
      case 'campaign':
        return !isRecord(body) || !isRecord(body.campaign);
      case 'victory':
        return !isRecord(body) || !isWallet(body.wallet);
      case 'slot.put':
        return !isRecord(body) || !isRecord(body.slot);
      case 'slot.delete':
        return false;
      case 'credits.settle':
        return !isRecord(body) || !('credits' in body);
      case 'mission.start':
        return !isRecord(body) || body.start !== op.opId;
    }
  };

  async function onOk(op: OutboxOp, body: unknown): Promise<Next> {
    if (malformed(op, body)) return failOp(op, true);
    backoff = BACKOFF_START_MS;
    spentUntil = 0;
    failures.delete(op.opId);
    switch (op.kind) {
      case 'campaign': {
        const answer = (body as { campaign: unknown }).campaign;
        const cp = campaignPatch(answer);
        removeOp(op.opId);
        ackBase(answer);
        // GH-1680 C6: while the flag is open the answer carries the member's row (`credits`), seeded by this PUT when they had
        // none, so the cache learns here that the server holds the credits, not on the next state read.
        const credited = creditsPatch((body as { credits?: unknown }).credits);
        if (cp.campaign !== undefined) commit({ campaign: cp.campaign, ...credited });
        else if (credited.credits !== undefined) commit(credited);
        else changed();
        if (cp.refresh || cp.campaign === undefined) await doRefresh();
        return 'next';
      }
      case 'victory': {
        const b = body as VictoryAnswer;
        o.onVictory?.(op.opId, b);
        if (b.conflict !== undefined) {
          const out = await resolveConflict(op, op.campaign, b.conflict, b.campaign, b.wallet);
          if (out === 'next') removeOp(op.opId);
          return out;
        }
        const wp = walletPatch(b.wallet);
        const cp = campaignPatch(b.campaign);
        removeOp(op.opId);
        if (op.campaign !== null) ackBase(b.campaign); // a coins-only win's answer is the server's present, not this queue's ack
        // GH-1680 C5: the row after the grant, so the Garage reads the server's balance without waiting for a refresh.
        const patch: Partial<ServerState> = { ...creditsPatch(b.credits?.row) };
        if (wp.wallet !== undefined) patch.wallet = wp.wallet;
        if (cp.campaign !== undefined) patch.campaign = cp.campaign;
        commit(patch);
        if (wp.refresh || cp.refresh) await doRefresh();
        return 'next';
      }
      case 'slot.put': {
        const meta = (body as { slot: unknown }).slot as unknown as SlotMetaView;
        removeOp(op.opId);
        const { digest, ...plain } = meta;
        cache.bodies = { ...cache.bodies, [op.slotId]: op.slot };
        commit({ slots: [...cache.confirmed.slots.filter((s) => s.id !== op.slotId), plain] });
        const held = heldItem(op.slotId);
        if (op.origin === 'conflict' && held !== undefined) {
          // The held campaign leaves the list only when the server's digest is the one it was stored with.
          const own = await digestOfCampaign(JSON.parse(held.text) as CampaignBody, held.id, held.at);
          if (own !== undefined && digest === own && removeHeld(storage, held.id, own)) return 'next';
          addHeld(storage, { ...held, reason: 'refused' });
        }
        return 'next';
      }
      case 'slot.delete': {
        removeOp(op.opId);
        const rest = { ...cache.bodies };
        delete rest[op.slotId];
        cache.bodies = rest;
        commit({ slots: cache.confirmed.slots.filter((s) => s.id !== op.slotId) });
        return 'next';
      }
      case 'credits.settle': {
        removeOp(op.opId);
        const credited = creditsPatch((body as { credits: unknown }).credits);
        if (credited.credits !== undefined) commit(credited);
        else changed();
        return 'next';
      }
      case 'mission.start':
        // The server has the start, as of its own clock at some moment up to now. The win behind it is at the head next,
        // and its hold begins there (`holdLeft`).
        removeOp(op.opId);
        return 'next';
    }
  }

  /**
   * GH-3131: how long the win `op`, at the head of the queue, must still wait, in ms. The hold runs from the first time this
   * loop met the win there. The queue is sent head first and the win's start is queued ahead of it, so that moment is never
   * before the start's answer; after a reload, in an adopted queue, or behind a start answered during the mission, it is
   * later than the answer, which only lengthens the wait. It is measured on `mono`, never on the device's clock, which can
   * be set forward.
   */
  function holdLeft(op: OutboxOp): number {
    const hold = holdOf(op, HOLD_MAX_MS);
    if (hold === 0 || !holds) return 0;
    const now = mono();
    const from = holdFrom.get(op.opId) ?? now;
    holdFrom.set(op.opId, from);
    return Math.max(0, from + hold + HOLD_MARGIN_MS - now);
  }

  function failOp(op: OutboxOp, counted: boolean): Next {
    if (!counted) return 'wait';
    const n = (failures.get(op.opId) ?? 0) + 1;
    failures.set(op.opId, n);
    if (n < WEDGE_AFTER) return 'wait';
    // A held campaign's release put that wedged re-files the ORIGINAL item as refused (one entry, same id), never a second one.
    const held = op.kind === 'slot.put' && op.origin === 'conflict' ? heldItem(op.slotId) : undefined;
    if (held !== undefined) {
      if (!addHeld(storage, { ...held, reason: 'refused' })) return 'wait';
    } else if (!file(op)) return 'wait'; // not filed: not dropped
    failures.delete(op.opId);
    removeOp(op.opId);
    return 'next';
  }

  async function onFail(op: OutboxOp, r: Extract<CallResult<unknown>, { ok: false }>): Promise<Next> {
    const err = errorOf(r.body);
    noAnswer = r.status === 0;
    if (r.status === 401) {
      // The same member still signed in (a cookie that lagged): back off, never retry at once.
      return (await recheck()) ? 'wait' : 'halt';
    }
    if (r.status === 400 || r.status === 413) {
      const held = op.kind === 'slot.put' && op.origin === 'conflict' ? heldItem(op.slotId) : undefined;
      if (held !== undefined) addHeld(storage, { ...held, reason: 'refused' });
      else if (!file(op)) return 'wait';
      failures.delete(op.opId);
      removeOp(op.opId);
      return 'next';
    }
    if (r.status === 409) {
      if (err === 'stale' && op.kind === 'campaign' && isRecord(r.body) && isRecord(r.body.conflict)) {
        return resolveConflict(op, op.campaign, r.body.conflict as ConflictAnswer, r.body.campaign);
      }
      if (err === 'cap' && op.kind === 'slot.put') {
        // A held campaign's upload that lost the race for the slot stays held and is tried again at the next refresh.
        if (!(op.origin === 'conflict' && heldItem(op.slotId) !== undefined) && !addHeld(storage, { ...(heldFromOp(op, cache.publicId, o.now()) as HeldItem), reason: 'cap' })) return 'wait';
        removeOp(op.opId);
        return 'next';
      }
      if (err === 'cap') return failOp(op, false); // a campaign or victory op that lost the race for the cap: retry, no strike
      return failOp(op, true); // busy and an unknown 409 count toward the wedge (R16)
    }
    if (r.status === 404 && op.kind === 'slot.delete') return onOk(op, { ok: true }); // already gone: success (R16)
    if (r.status === 404 && op.kind === 'credits.settle') {
      // GH-1680 C10: the flag closed since the state that queued it: nothing to settle, and the state is read again.
      removeOp(op.opId);
      failures.delete(op.opId);
      await doRefresh();
      return 'next';
    }
    if (isDayLimit(r) && r.retryAfter !== undefined) {
      // Refused for the day: no strike, and no asking again until the server says the count starts over.
      rest(r.retryAfter);
      return 'wait';
    }
    return failOp(op, !TRANSIENT.has(r.status)); // only a network failure, 429 and 502/503/504 back off without counting (R16)
  }

  async function sendOne(op: OutboxOp): Promise<Next> {
    holdFor = holdLeft(op);
    if (holdFor > 0) return 'hold'; // not marked sent: nothing has gone
    // A late start and a win that waited go out long after the last look at who is signed in, and a request names no member:
    // sent under another member's session they would be that member's. So the session is read again first.
    if (op.kind === 'mission.start' || holdOf(op, HOLD_MAX_MS) > 0) {
      mode = 'unverified'; // no answer leaves it so, and the retry timer asks again
      if (!(await recheck())) return (mode as SyncMode) === 'unverified' ? 'wait' : 'halt';
    }
    api.markSent(op.opId);
    settleBase();
    const base = sendBase(); // at SEND time, from this queue's own acks (R12)
    let r: CallResult<unknown>;
    switch (op.kind) {
      case 'campaign':
        r = await client.putCampaign(op as CampaignOp, base);
        break;
      case 'victory':
        r = await client.victory(op as VictoryOp, base);
        break;
      case 'slot.put':
        r = await client.putSlot(op);
        break;
      case 'slot.delete':
        r = await client.deleteSlot(op);
        break;
      case 'credits.settle':
        r = await client.creditSettle(op as CreditSettleOp);
        break;
      case 'mission.start':
        r = await client.missionStart(op.missionId, op.opId);
        break;
    }
    if (stopped) return 'halt'; // a result that lands after sign-out or stop touches nothing
    return r.ok ? onOk(op, r.body) : onFail(op, r);
  }

  // ---- orphans ---------------------------------------------------------------------------------------------------
  /**
   * An orphan's campaign snapshot was built on a revision this tab never saw, so it is handled like a 409's (R12): a
   * conflict slot when one is free, else the held list (uploaded later by `releaseHeld`). Null when storage refused.
   */
  async function keepAdopted(latest: CampaignBody, opId: string): Promise<OutboxOp | 'held' | null> {
    const queued = api.ops().filter((x): x is SlotPutOp => x.kind === 'slot.put' && x.origin === 'conflict').length;
    const id = heldId(opId);
    const when = o.now();
    if (SYSTEM_SLOTS - cache.confirmed.slots.filter((s) => s.origin !== 'player').length - queued > 0) {
      return { kind: 'slot.put', opId: newId(), slotId: id, slot: slotFromCampaign(latest, id, 'conflict', when), origin: 'conflict' };
    }
    const digest = await digestOfCampaign(latest, id, when);
    return addHeld(storage, { id, kind: 'campaign', reason: 'held', text: JSON.stringify(latest), at: when, publicId: cache.publicId, digest }) ? 'held' : null;
  }

  async function adoptOrphans(): Promise<void> {
    for (const tab of orphanedOutboxes(storage, o.now())) {
      if (tab === api.tabId) continue;
      if (outboxOwner(storage, tab) !== cache.publicId) continue; // another member's, or from before owners were stored (R13)
      const adopted = readOutbox(storage, tab);
      let newest: CampaignBody | null = null;
      let newestOp = '';
      const plain: OutboxOp[] = [];
      for (const x of adopted) {
        const c = campaignOf(x);
        if (c !== null) {
          newest = c;
          newestOp = x.opId;
        }
        if (x.kind !== 'campaign') plain.push(x.kind === 'victory' && x.campaign !== null ? { ...x, campaign: null } : x);
      }
      const extra: OutboxOp[] = [];
      if (newest !== null) {
        const kept = await keepAdopted(newest, newestOp);
        if (stopped) return;
        if (kept === null) continue; // not kept: the orphan stays where it is
        if (kept !== 'held') extra.push(kept);
      }
      // Append to this tab's key first, then remove the orphan's: a crash between the two duplicates ops, which are idempotent by id.
      if (plain.length + extra.length > 0 && !api.setOps([...api.ops(), ...plain, ...extra])) continue;
      clearTab(storage, tab);
    }
  }

  // ---- the loop --------------------------------------------------------------------------------------------------
  function scheduleRetry(): void {
    if (cancelRetry !== null || stopped) return;
    // A rest is waited out in looks of at most `REST_LOOK_MS`, and the backoff is left where it was for afterwards.
    const left = restLeft();
    // GH-3385: a retry that went early and failed used up its own turn, so the next wait begins where that turn was due.
    const ms = left > 0 ? Math.min(left, REST_LOOK_MS) : backoff + Math.max(0, spentUntil - mono());
    if (left <= 0) backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
    mayHurry = left <= 0 && noAnswer;
    retryAt = mono() + ms;
    setRetry(ms);
    if (cameBack) onOnline();
  }
  function setRetry(ms: number): void {
    cancelRetry = o.schedule(ms, () => {
      cancelRetry = null;
      void flush();
    });
  }

  /**
   * GH-3385: the connection came back. A retry that waits because nothing answered goes `BACKOFF_START_MS` from now, not at
   * the end of a backoff that may have grown to a minute. It is that retry sent early, not one more: when it fails too, the
   * next is due when it would have been, and until its own turn has passed no other is brought forward, however often the
   * connection comes and goes. A server that said "later" (429, 503), a day's rest and a held win are left to their own timers.
   */
  function onOnline(): void {
    cameBack = cancelRetry === null && running !== null;
    if (cancelRetry === null || !mayHurry || mono() < spentUntil) return;
    const due = retryAt;
    if (due - mono() <= BACKOFF_START_MS) return;
    cancelRetry();
    cancelRetry = o.schedule(BACKOFF_START_MS, () => {
      cancelRetry = null;
      if (!online()) {
        setRetry(Math.max(0, due - mono())); // gone again before anything was sent: the retry keeps its turn
        return;
      }
      spentUntil = due;
      void flush();
    });
  }
  o.events?.addEventListener('online', onOnline);

  /** NB1: an unanswered `GET me` leaves the loop unverified; ask again on the backoff (2 s doubling to 60 s), never at once (`kick` stays out while the timer is set). */
  function retryIfUnverified(): void {
    if ((mode as SyncMode) === 'unverified') scheduleRetry();
  }

  async function drain(): Promise<void> {
    holding = false; // before any return: whoever waits a hold out must not wait on one that is over
    noAnswer = cameBack = false;
    if (stopped || mode === 'deleted') return;
    if (mode !== 'active' && !(await recheck())) {
      retryIfUnverified();
      return;
    }
    // This tab's heartbeat is written now, BEFORE the orphan scan: a live sibling with no beat yet would be adopted.
    try {
      storage?.setItem(heartbeatKey(api.tabId), String(o.now()));
    } catch {
      /* as above */
    }
    cancelRetry?.();
    cancelRetry = null;
    mayHurry = false;
    if (restLeft() > 0) {
      scheduleRetry(); // refused for the day: nothing is sent, whoever asked for this flush
      return;
    }
    await adoptOrphans();
    while (!stopped && mode === 'active') {
      const op = api.ops()[0]; // read again before every send
      if (op === undefined) break;
      let out: Next;
      try {
        out = await sendOne(op);
      } catch (e) {
        console.error('account sync', e);
        out = 'wait';
      }
      if (out === 'next') continue;
      if (out === 'wait') scheduleRetry();
      // A held win: one timer for what is left of the hold, and `kick` stays out while it is set, as in a backoff.
      if (out === 'hold' && cancelRetry === null && !stopped) {
        holding = true;
        cancelRetry = o.schedule(holdFor, () => {
          cancelRetry = null;
          void flush();
        });
      }
      break;
    }
  }

  function flush(): Promise<void> {
    if (running !== null) return running;
    const p = (async (): Promise<void> => {
      if (o.locks) await o.locks.request(FLUSH_LOCK, () => drain());
      else await drain();
    })().finally(() => {
      running = null;
      kick(); // something may have been queued after the last look
    });
    running = p;
    return p;
  }

  function kick(): void {
    if (stopped || (mode !== 'active' && mode !== 'unverified') || cancelRetry !== null) return; // in backoff the retry timer is the only way back
    const queue = api.ops();
    if (queue.length === 0) return;
    if (queue.some((x) => x.kind === 'victory')) {
      void flush();
      return;
    }
    if (cancelDebounce !== null) return;
    cancelDebounce = o.schedule(FLUSH_DEBOUNCE_MS, () => {
      cancelDebounce = null;
      void flush();
    });
  }

  const locked = <T>(fn: () => Promise<T>): Promise<T> => (o.locks ? (o.locks.request(FLUSH_LOCK, fn) as Promise<T>) : fn());

  async function barrier<T>(fn: () => Promise<T>): Promise<T | 'offline' | 'syncing'> {
    if (!online()) return 'offline';
    if (api.ops().length > 0) return 'syncing';
    return locked(async () => (api.ops().length > 0 || (!o.locks && running !== null) ? 'syncing' : fn()));
  }

  /** A barrier op: sent only with the outbox empty and the lock held; its key is in `pendingSpends` while it is in the air. */
  async function viaBarrier<T extends object>(call: () => Promise<CallResult<T>>, key?: string): Promise<BarrierOutcome<T>> {
    if (stopped) return { kind: 'offline' }; // a stopped loop (a rejected sign-out) sends nothing
    const out = await barrier(async (): Promise<BarrierOutcome<T>> => {
      if (mode === 'unverified' && !(await recheck())) {
        retryIfUnverified();
        return { kind: 'error', status: 0 };
      }
      if (key !== undefined) api.markPending(key);
      try {
        const r = await call();
        if (stopped) return { kind: 'error', status: 0 };
        if (r.ok) {
          // A coupon's `credits` is the number it granted, never a view: `creditsPatch` takes only a row (GH-1680 C4).
          const answer = r.body as { wallet?: unknown; credits?: unknown; creditsRow?: unknown };
          const patch: Partial<ServerState> = {};
          const wp = walletPatch(answer.wallet);
          if (wp.wallet !== undefined) patch.wallet = wp.wallet;
          const campaign = (r.body as { campaign?: unknown }).campaign;
          const cp = campaignPatch(campaign);
          if (cp.campaign !== undefined) patch.campaign = cp.campaign;
          Object.assign(patch, creditsPatch(answer.creditsRow ?? answer.credits));
          commit(patch);
          if (cp.refresh && campaign !== undefined) await doRefresh();
          return { kind: 'ok', body: r.body };
        }
        if (r.status === 401) {
          await recheck();
          return { kind: 'error', status: 401 };
        }
        if (r.status === 409 && errorOf(r.body) === 'refused' && isRecord(r.body)) {
          const wp = walletPatch(r.body.wallet);
          const patch: Partial<ServerState> = { ...creditsPatch(r.body.credits) };
          if (wp.wallet !== undefined) patch.wallet = wp.wallet;
          if (Object.keys(patch).length > 0) commit(patch);
          return { kind: 'refused', reason: typeof r.body.reason === 'string' ? r.body.reason : 'refused' };
        }
        return { kind: 'error', status: r.status };
      } finally {
        if (key !== undefined) api.clearPending(key);
      }
    });
    if (out === 'offline') return { kind: 'offline' };
    if (out === 'syncing') return { kind: 'syncing' };
    return out;
  }

  const spendKey = (ask: CoinAskWire | CreditAskWire): string => (ask.item === 'unit' ? `unit:${ask.unitId}` : `${ask.unitId}.${ask.track}`);

  async function creditNewCampaign(): Promise<BarrierOutcome<CreditSpendAnswer>> {
    let out: BarrierOutcome<CreditSpendAnswer> = { kind: 'syncing' };
    for (let lap = 0; lap < NEW_CAMPAIGN_LAPS && !stopped; lap++) {
      await flush().catch(() => {
        holding = false; // the drain never ran, so what it last said does not count
      });
      out = await viaBarrier(() => client.creditNewCampaign());
      if (out.kind !== 'syncing') break;
      // GH-3131: a held win keeps the queue for a known, short time: wait it out, or the record would never be cleared.
      if (holding) {
        await new Promise<void>((done) => void o.schedule(holdFor, done));
        lap--;
      }
    }
    if (out.kind === 'error' && out.status === 404 && !stopped) await locked(doRefresh).catch(() => undefined);
    return out;
  }
  api.bindNewCampaign(creditNewCampaign);

  return {
    flush,
    refresh: async () => {
      await locked(doRefresh);
    },
    release: () => locked(doRefresh),
    canRelease: releasable,
    queuedHeldIds: () => {
      const ids = new Set(readHeld(storage).map((i) => i.id));
      return api.ops().filter((x): x is SlotPutOp => x.kind === 'slot.put' && x.origin === 'conflict' && ids.has(x.slotId)).map((x) => x.slotId);
    },
    barrier,
    spend: (ask) => viaBarrier(() => client.spend(ask), spendKey(ask)),
    creditSpend: async (ask) => {
      const out = await viaBarrier(() => client.creditSpend(ask), spendKey(ask));
      // The C4 review: a 404 is `flags.credits` closed since the last state (the route answers the dispatcher's own 404
      // then). The cached `credits` would keep `serverCredits()` true until the next boot and every credit Buy failing
      // silently, so the state is read again: a closed flag drops the field and the Buys go back to the local path.
      if (out.kind === 'error' && out.status === 404 && !stopped) await locked(doRefresh).catch(() => undefined);
      return out;
    },
    creditNewCampaign,
    coupon: (code) => viaBarrier(() => client.coupon(code)),
    resetFree: () => viaBarrier(() => client.resetFree()),
    kick,
    idle: () => running ?? Promise.resolve(),
    status: () => mode,
    stop() {
      stopped = true;
      mode = mode === 'deleted' ? mode : 'stopped';
      for (const c of [cancelRetry, cancelDebounce, cancelBeat]) c?.();
      cancelRetry = cancelDebounce = cancelBeat = null;
      o.events?.removeEventListener('online', onOnline);
    },
    letGo() {
      holds = false;
    },
    resume() {
      holds = true;
      if (!stopped || mode === 'deleted') return;
      stopped = false;
      mode = 'unverified';
      backoff = BACKOFF_START_MS;
      spentUntil = 0;
      o.events?.addEventListener('online', onOnline);
      beat();
      kick();
    },
  };
}

/**
 * The account is gone (a 401 that says deleted, or the player deleted it here): file this member's queued work (own and
 * siblings', best effort, the account is deleted either way), then clear the cache and every outbox and tab key of theirs.
 */
export function wipeMember(o: { store: AccountLedgerStore; storage: StorageLike | null; now: () => number }): void {
  const api = o.store.sync;
  const mine = api.cache.publicId;
  const siblings = outboxTabs(o.storage, mine).filter((t) => t !== api.tabId);
  const queued = [...api.ops(), ...siblings.flatMap((t) => readOutbox(o.storage, t))];
  for (const x of queued) {
    const item = heldFromOp(x, mine, o.now());
    if (item !== null) addHeld(o.storage, item);
  }
  try {
    o.storage?.removeItem(ACCOUNT_CACHE_KEY);
  } catch {
    /* as above */
  }
  api.setOps([]);
  for (const t of [...siblings, api.tabId]) clearTab(o.storage, t);
}

export interface SignOutOptions {
  sync: Pick<SyncHandle, 'flush' | 'stop'> & Partial<Pick<SyncHandle, 'resume' | 'letGo'>>;
  store: AccountLedgerStore;
  client: AccountClient;
  /** The logout to send: "Sign out everywhere" passes `client.logoutAll`; the default is `client.logout`. A failure rejects, and nothing is cleared. */
  logout?: () => Promise<'ok' | AccountError>;
  storage: StorageLike | null;
  now: () => number;
  schedule: (ms: number, fn: () => void) => () => void;
  limitMs?: number;
}

/**
 * Explicit sign-out (§0.46): flush for at most 5 s, file whatever is still queued as `refused`, log out, then clear the
 * cache, this tab's outbox, `claimedAt` and `deviceId`. If the filing is refused by storage nothing is cleared and no
 * logout is sent: the work is still queued, and the promise rejects.
 */
export async function signOut(o: SignOutOptions): Promise<void> {
  let cancel: (() => void) | null = null;
  const limit = new Promise<void>((resolve) => {
    cancel = o.schedule(o.limitMs ?? SIGN_OUT_LIMIT_MS, resolve);
  });
  o.sync.letGo?.();
  await Promise.race([o.sync.flush().catch(() => undefined), limit]);
  (cancel as (() => void) | null)?.();
  o.sync.stop();
  const cache = o.store.sync.cache;
  // This member's other tabs' queues are filed too (R13): their keys are cleared with ours, and nothing is lost silently.
  const siblings = outboxTabs(o.storage, cache.publicId).filter((t) => t !== o.store.sync.tabId);
  // NB3: what was held before this call, so a rejection can put the held list back exactly as it was.
  const before = readHeld(o.storage);
  const filed: string[] = [];
  const undo = (): void => {
    dropHeld(o.storage, filed);
    for (const h of before) if (filed.includes(h.id)) addHeld(o.storage, h);
    o.sync.resume?.(); // the work is still queued: the loop must keep syncing it
  };
  for (const op of [...o.store.sync.ops(), ...siblings.flatMap((t) => readOutbox(o.storage, t))]) {
    const item = heldFromOp(op, cache.publicId, o.now());
    if (item === null) continue;
    if (!addHeld(o.storage, item)) {
      filed.push(item.id);
      undo();
      throw new Error('sign-out: the unsent work could not be kept on this device');
    }
    filed.push(item.id);
  }
  let out: 'ok' | AccountError;
  try {
    out = await (o.logout ?? ((): Promise<'ok' | AccountError> => o.client.logout()))();
  } catch {
    out = { error: 'network', status: 0 };
  }
  if (out !== 'ok') {
    undo();
    throw new Error('sign-out: the server did not log this device out');
  }
  try {
    o.storage?.removeItem(ACCOUNT_CACHE_KEY);
  } catch {
    /* as above */
  }
  o.store.sync.setOps([]);
  for (const t of [...siblings, o.store.sync.tabId]) clearTab(o.storage, t);
  clearDeviceId(o.storage);
}
