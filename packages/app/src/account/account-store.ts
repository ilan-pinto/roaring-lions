/**
 * `accountLedgerStore` (GH-1075 A2): the app's synchronous `LedgerStore` over the device's copy of the server's
 * answer. Reads come from `viewOf(confirmed, outbox)`, so a write is visible at once; a write appends to this tab's
 * outbox and tells the sync loop (`onChange`). Coins are the server's (§0.9): the wallet is read here and never
 * written. It is chosen only for a claimed, signed-in binding with accounts on (`select-store.ts`); a guest never
 * reaches it.
 */
import { canonicalSlot, emptyAccount, parseSlot, projectCredits } from '@lions/economy';
import type { BrigadeAccount, CampaignBody, CreditsView, ParsedWorld, RoarWallet, SaveSlot, ServerState } from '@lions/economy';
import { startCampaign as clearCampaignPay, type StorageLike } from '../brigade-account';
import type { CampaignLedger, CampaignSnapshot, LedgerStore, VictoryRecord, VictoryWrite } from '../ledger-store';
import type { AccountCache } from './cache';
import { carriesCampaign, coalesce, outboxOwner, readBase, readOutbox, writeOutbox, type OutboxOp } from './outbox';
import { viewOf, walletOf } from './replay';

/** Thrown by every coin write while signed in: a path left on `writeRoar` goes red here, not silently local. */
export class ServerCoinsError extends Error {
  constructor(what: string) {
    super(`${what}: coins are the server's while signed in`);
    this.name = 'ServerCoinsError';
  }
}

/** GH-1680 C5, the twin of `ServerCoinsError`: thrown by every account write while the server holds the member's credits
 *  (`serverCredits()`), so a path left on `writeAccount` or `resetAccount` goes red here instead of queueing a brigade the
 *  server now ignores. With the credits local (the flag closed, or no row yet) those writes are what they were. */
export class ServerCreditsError extends Error {
  constructor(what: string) {
    super(`${what}: credits are the server's while it holds them`);
    this.name = 'ServerCreditsError';
  }
}

/** A write that reached the wrong store (`ServerCoinsError`, `ServerCreditsError`) is a bug to go red, never a refused
 *  write: every catch that answers a refusal calls this first, so neither class is logged and swallowed (GH-2566). */
export function rethrowMisrouted(err: unknown): void {
  if (err instanceof ServerCoinsError || err instanceof ServerCreditsError) throw err;
}

export interface AccountStoreOptions {
  storage: StorageLike | null;
  cache: AccountCache;
  world: ParsedWorld;
  onChange: () => void;
  newOpId: () => string;
  /** This tab's id (§0.38), required: the outbox key is `lions.account.outbox.<tabId>`. `tabIdOf` (tab-id.ts) mints it. */
  tabId: string;
}

/**
 * What the sync loop (`sync.ts`) may do to the store's own state. The store is the only writer of this tab's outbox
 * key, so the loop goes through it and the in-memory queue and the stored one never part. `cache.confirmed` is
 * REPLACED with a new object, never mutated (the view memo keys on its identity).
 */
export interface StoreSyncApi {
  readonly cache: AccountCache;
  readonly tabId: string;
  ops(): readonly OutboxOp[];
  /** Replace the whole queue (an ack, a drop, an adoption). Writes this tab's key and drops the view memo; no `onChange`. False when storage refused (the memory copy is then the truth). */
  setOps(next: readonly OutboxOp[]): boolean;
  /** The campaign revision the queued campaign ops are sent on (R12); undefined when none is pinned. Persisted in this tab's own outbox value. */
  base(): number | undefined;
  setBase(n: number | undefined): void;
  /** The op was handed to the network: a later append may no longer coalesce into it. */
  markSent(opId: string): void;
  /** GH-2525, a test-only read: how many op ids are marked sent. Never above the queue's length. */
  sentSize(): number;
  markPending(key: string): void;
  clearPending(key: string): void;
  /** GH-1680 C5: the loop's `credits/new-campaign` call, which "New campaign" (`startCampaign`) makes while the server holds
   *  the credits. Bound by `startSync`; unbound (no loop: a device running from its cache) the record cannot be cleared. */
  bindNewCampaign(fn: (() => Promise<unknown>) | null): void;
}

export type AccountLedgerStore = LedgerStore & {
  /** Keys of Buys in flight, coin or credit (`<unitId>.<track>`, `unit:<id>`); the sync loop fills it through `sync`. */
  pendingSpends: ReadonlySet<string>;
  outboxSize(): number;
  /** The slots the server lists whose body this device has not downloaded yet (§0.19): shown as "downloading", never loadable. */
  downloading(): readonly { id: string; name: string; savedAt: number }[];
  view(): ServerState;
  /**
   * GH-1680 C4: true while the server holds this member's credits (`flags.credits` open and a `brigade_state` row, as the
   * last state said): a credit Buy is then a `credits/spend` barrier call and `readAccount` reads the server's credits.
   * False (the flag closed, or no row yet), the credits are the campaign's brigade as before C4 and a credit Buy queues.
   */
  serverCredits(): boolean;
  sync: StoreSyncApi;
};

/** The account with the server's credit fields laid over it (GH-1680 C4): the projection of `brigade_state`. Since C5 it
 *  is economy's `projectCredits`, the one rule the Worker's answers and its rollback mirror use too. */
export function withServerCredits(a: BrigadeAccount, c: CreditsView): BrigadeAccount {
  return projectCredits(a, c);
}

const isCreditsRow = (c: CreditsView | null | undefined): c is CreditsView => c !== undefined && c !== null;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function accountLedgerStore(o: AccountStoreOptions): AccountLedgerStore {
  const tabId = o.tabId;
  const pendingSpends = new Set<string>();
  const sent = new Set<string>();
  // I1: this tab's key is adopted only when it is this member's (or the old unowned shape). Another member's queue is left on disk,
  // untouched, for them: it is neither shown in this member's view nor sent under this member's session.
  const owner = outboxOwner(o.storage, tabId);
  const mine = owner === null || owner === o.cache.publicId;
  let ops: OutboxOp[] = mine ? readOutbox(o.storage, tabId) : [];
  // The send base (R12) lives with THIS tab's queue, never in the shared cache: another tab cannot move it.
  let base: number | undefined = mine ? readBase(o.storage, tabId) : undefined;
  // The view is memoised on the identity of the confirmed state AND the ops. The sync loop (Task 2.10) refreshes by
  // REPLACING `cache.confirmed` with a new object (never mutating it in place); no explicit refresh call is needed.
  let cached: ServerState | null = null;
  let cachedFor: ServerState | null = null;

  const view = (): ServerState => {
    if (cached === null || cachedFor !== o.cache.confirmed) {
      cached = viewOf(o.cache.confirmed, ops, o.world);
      cachedFor = o.cache.confirmed;
    }
    return cached;
  };
  /** Queue `op`. `ahead` (GH-3131) goes in directly before it, in the same write: what must be answered before a win. */
  const push = (op: OutboxOp, ahead: readonly OutboxOp[] = []): void => {
    for (const x of [...ahead, op]) ops = coalesce(ops, x, sent);
    // R17: a campaign-carrying op pins this tab's send base at QUEUE time (the revision its snapshot was built on), so another
    // tab's ack, which advances the shared cache, cannot re-base it later. This queue's own acks still advance it.
    if (base === undefined && [...ahead, op].some(carriesCampaign)) base = o.cache.confirmed.campaign?.revision ?? 0;
    writeOutbox(o.storage, tabId, ops, o.cache.publicId, base); // a refused write keeps the memory copy
    cached = null;
    o.onChange();
  };
  const body = (): CampaignBody => {
    const c = view().campaign;
    return { ledger: c?.ledger ?? {}, brigade: c?.brigade ?? emptyAccount(), tutorialDone: c?.tutorialDone ?? false };
  };
  const putCampaign = (patch: Partial<CampaignBody>): void => push({ kind: 'campaign', opId: o.newOpId(), campaign: { ...body(), ...patch } });
  /** A slot's body: the newest queued put, else the cache; undefined while it has not been downloaded. */
  const bodyFor = (id: string): SaveSlot | undefined => {
    for (let i = ops.length - 1; i >= 0; i--) {
      const op = ops[i];
      if (op !== undefined && op.kind === 'slot.put' && op.slotId === id) return op.slot;
      if (op !== undefined && op.kind === 'slot.delete' && op.slotId === id) return undefined;
    }
    return o.cache.bodies[id];
  };
  const sameSlot = (a: SaveSlot, b: SaveSlot): boolean => {
    try {
      return a.name === b.name && canonicalSlot(a) === canonicalSlot(b);
    } catch {
      return false;
    }
  };
  const roar = (): RoarWallet => walletOf(view().wallet);
  const refuse = (what: string) => (): never => {
    throw new ServerCoinsError(what);
  };
  const serverCredits = (): boolean => isCreditsRow(view().credits);
  let newCampaignCall: (() => Promise<unknown>) | null = null;
  /** "New campaign"'s account half with the credits local: today's, the campaign brigade's record cleared. */
  const clearLocalPay = (): void => {
    const c = view().campaign;
    if (c === null) return; // nothing stored, nothing to clear
    putCampaign({ brigade: clearCampaignPay(c.brigade) });
  };

  const sync: StoreSyncApi = {
    cache: o.cache,
    tabId,
    ops: () => ops,
    setOps: (next) => {
      ops = [...next];
      // GH-2525: an op that left the queue (acknowledged, dropped, failed for good) leaves `sent` with it, so the set holds at
      // most this tab's outbox. An op id never comes back once cut (a new op gets a new id), and coalesce asks only about
      // ops still queued, so its answers are unchanged.
      if (sent.size > 0) {
        const live = new Set(ops.map((x) => x.opId));
        for (const id of sent) if (!live.has(id)) sent.delete(id);
      }
      cached = null;
      return writeOutbox(o.storage, tabId, ops, o.cache.publicId, base);
    },
    base: () => base,
    setBase: (n) => {
      if (base === n) return;
      base = n;
      writeOutbox(o.storage, tabId, ops, o.cache.publicId, base);
    },
    markSent: (opId) => void sent.add(opId),
    sentSize: () => sent.size,
    markPending: (key) => void pendingSpends.add(key),
    clearPending: (key) => void pendingSpends.delete(key),
    bindNewCampaign: (fn) => {
      newCampaignCall = fn;
    },
  };

  return {
    available: true,
    pendingSpends,
    sync,
    outboxSize: () => ops.length,
    downloading: () => view().slots.filter((m) => bodyFor(m.id) === undefined).map((m) => ({ id: m.id, name: m.name, savedAt: m.savedAt })),
    view,
    readLedger: (): CampaignLedger => structuredClone(body().ledger) as CampaignLedger,
    writeLedger: (l: CampaignLedger): void => putCampaign({ ledger: l }),
    clearLedger: (): void => putCampaign({ ledger: {} }),
    serverCredits,
    // GH-1680 C4: while the server holds the credits, its row is the account's credit half (never the queued campaign's).
    readAccount: (): BrigadeAccount => {
      const c = view().credits;
      return structuredClone(isCreditsRow(c) ? withServerCredits(body().brigade, c) : body().brigade);
    },
    // GH-1680 C5: the server ignores a body's brigade while it holds the credits, so a write here would be a lie.
    writeAccount: (a: BrigadeAccount): void => {
      if (serverCredits()) throw new ServerCreditsError('writeAccount');
      putCampaign({ brigade: a });
    },
    // GH-1680 C5: while the server holds the credits, the record is cleared by a `credits/new-campaign` barrier call (after
    // the ledger ops this "New campaign" queued have drained). If that answer finds the flag closed (its 404 re-read the
    // state), the credits are local again and the record is cleared here, as before.
    startCampaign: (): void => {
      if (!serverCredits()) return clearLocalPay();
      const call = newCampaignCall;
      if (call === null) {
        console.warn('new campaign: the per-campaign credit record is the server\'s and no sync loop is running; it is not cleared');
        return;
      }
      void call()
        .catch(() => undefined)
        .then(() => {
          if (!serverCredits()) clearLocalPay();
        });
    },
    tutorialDone: (): boolean => body().tutorialDone,
    setTutorialDone: (done: boolean): void => putCampaign({ tutorialDone: done }),
    resetAccount: (): never => {
      if (serverCredits()) throw new ServerCreditsError('resetAccount');
      throw new ServerCoinsError('resetAccount');
    },

    readSlotsRaw: (): string | null => {
      const out: Record<string, SaveSlot> = {};
      for (const m of view().slots) {
        const b = bodyFor(m.id);
        if (b !== undefined) out[m.id] = b;
      }
      return Object.keys(out).length === 0 ? null : JSON.stringify(out);
    },
    writeSlotsRaw: (json: string): void => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(json);
      } catch {
        return;
      }
      if (!isRecord(parsed)) return;
      for (const [id, raw] of Object.entries(parsed)) {
        let next: SaveSlot;
        try {
          next = parseSlot(JSON.stringify(raw));
        } catch {
          continue; // a damaged entry is never sent (§0.15)
        }
        const prior = bodyFor(id);
        if (prior === undefined || !sameSlot(prior, next)) push({ kind: 'slot.put', opId: o.newOpId(), slotId: id, slot: next, origin: 'player' });
      }
      // A slot whose body this device has not downloaded was never offered to the caller, so its absence is not a delete.
      for (const m of view().slots) {
        if (!(m.id in parsed) && bodyFor(m.id) !== undefined) push({ kind: 'slot.delete', opId: o.newOpId(), slotId: m.id });
      }
    },

    readRoar: roar,
    writeRoar: refuse('writeRoar'),
    snapshotRoar: (): string => JSON.stringify(roar()),
    restoreRoar: refuse('restoreRoar'),

    snapshotCampaign: (): CampaignSnapshot => {
      const c = view().campaign;
      if (c === null) return { ledger: null, account: null, tutorial: null };
      return { ledger: JSON.stringify(c.ledger), account: JSON.stringify(c.brigade), tutorial: c.tutorialDone ? '1' : null };
    },
    restoreCampaign: (snap: CampaignSnapshot): void => {
      if (snap.ledger === null && snap.account === null && snap.tutorial === null && view().campaign === null) return;
      let ledger: CampaignLedger = {};
      let brigade = emptyAccount();
      try {
        if (snap.ledger !== null) ledger = JSON.parse(snap.ledger) as CampaignLedger;
        if (snap.account !== null) brigade = JSON.parse(snap.account) as BrigadeAccount; // this store's own snapshot, so no migration
      } catch {
        /* an unreadable snapshot restores what parsed */
      }
      // GH-1680 C5, hole 4: while the server holds the credits a restore (a slot load's undo, a refused victory's) puts back
      // the ledger and the tutorial flag only, never a brigade: credits never roll back by loading a save.
      if (serverCredits()) putCampaign({ ledger, tutorialDone: snap.tutorial === '1' });
      else putCampaign({ ledger, brigade, tutorialDone: snap.tutorial === '1' });
    },

    recordVictory: (v: VictoryRecord): VictoryWrite => {
      // GH-1680 C5: while the server holds the credits the win's local pay is NOT written: the server grants from the
      // `credit` facts, and the queued campaign keeps the brigade the view holds (the server ignores it either way).
      const brigade = serverCredits() ? body().brigade : (v.account ?? body().brigade);
      const campaign: CampaignBody = { ledger: v.ledger, brigade, tutorialDone: body().tutorialDone };
      // A mission that pays nothing (the tutorial) is only a campaign write; the coins are the server's either way.
      if (v.win === null) push({ kind: 'campaign', opId: o.newOpId(), campaign });
      // GH-1680 C0: the credit facts ride the win; the server ignores them until C3.
      else {
        // GH-3131: a win that must wait behind its start. The start, when the server has not answered it, goes in first (never at
        // the head of the queue: an earlier win still queued may be what opens this mission, and the server decides what the
        // start pays by from the campaign it holds when it takes it). The win's campaign goes next as a write of its own, so what
        // the player won is on the server at once and only the pay waits. Then the win, which names no campaign: the server
        // reads the one it holds. A win that reached the server before its start would be unpaid for good.
        const pending: OutboxOp[] = v.startPending === true && v.start !== null ? [{ kind: 'mission.start', opId: v.start, missionId: v.win.missionId }] : [];
        const holdMs = v.holdMs !== undefined && Number.isFinite(v.holdMs) && v.holdMs > 0 ? Math.ceil(v.holdMs) : 0;
        const waits = pending.length > 0 || holdMs > 0;
        const win: OutboxOp = { kind: 'victory', opId: o.newOpId(), missionId: v.win.missionId, stars: v.win.stars, start: v.start, campaign: waits ? null : campaign, challenge: v.win.challenge, ...(v.credit !== undefined ? { credit: v.credit } : {}), ...(holdMs > 0 ? { holdMs } : {}) };
        push(win, waits ? [...pending, { kind: 'campaign', opId: o.newOpId(), campaign }] : []);
      }
      return 'saved';
    },
  };
}

/** True for the server-backed store (the only `LedgerStore` with a sync handle); a guest's or a blocked store is never one. */
export const isAccountStore = (s: LedgerStore): s is AccountLedgerStore => 'pendingSpends' in s && 'sync' in s;
