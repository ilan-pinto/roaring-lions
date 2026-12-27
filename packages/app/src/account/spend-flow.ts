/**
 * The signed-in half of the Garage's purchases (GH-1075 A2 Task 2.12, GH-1142): coin Buys, coupons and the brigade reset
 * as server calls through the sync loop's barrier (§0.18), the gate the screens read to draw them pending, and the
 * debrief's coin line that starts provisional and is corrected in place.
 *
 * Nothing here decides a price or an amount. A coin Buy sends WHICH item; a coupon sends the code; the server answers with
 * the wallet and, for a coupon or a reset, the campaign, and `sync.ts` has already written that answer into the view by
 * the time a promise below resolves. A guest never builds one of these.
 */
import type { BranchPick } from '@lions/data';
import type { CoinAsk, CoinAskWire, CreditAskWire } from '@lions/economy';
import { legacyOffers } from '../garage-legacy';
import type { CoinLineState, CreditLineState, DebriefCoins, DebriefCredits } from '../ui/debrief';
import type { LegacyFault } from '../ui/garage-fork';
import type { NetState, SpendGate } from '../ui/spend-gate';
import type { AccountLedgerStore } from './account-store';
import type { BranchAction, VictoryAnswer } from './client';
import type { BarrierOutcome, SyncHandle } from './sync';

/** What a Garage handler learns from a server call that is not an answer: say so, and change nothing. */
export type ServerOutcome = 'ok' | 'refused' | 'offline' | 'syncing' | 'error';

export interface RedeemResult {
  result: 'ok' | 'unknown' | 'used' | 'failed';
  credits: number;
  coins: number;
}

export interface SpendFlow {
  gate: SpendGate;
  /** A coin Buy: resolves once the server has answered (or the barrier refused it). The view has moved by then. */
  buy(ask: CoinAsk): Promise<ServerOutcome>;
  /**
   * GH-1680 C4: a credit Buy while the server holds the member's credits (`store.serverCredits()`): a `credits/spend`
   * barrier call, like a coin Buy. It names the item and the run's last tier, never a price, and never writes the
   * local account: the server's answer moves the view. Its key is pending (both `pendingSpends` and the gate's
   * `pendingCredits`) from the click until it is answered.
   */
  buyCredits(ask: CreditAskWire): Promise<ServerOutcome>;
  /**
   * GH-1384: a member's one-time Switch or Return of (unit, track). Resolves to what the card must say, null when it happened.
   * The view moves only on the server's answer. A second ask while one is in the air, or while one is `unconfirmed`, is not sent.
   */
  moveBranch(action: BranchAction, unitId: string, track: string, pick?: BranchPick): Promise<LegacyFault | null>;
  /** GH-1384: keys `unitId.track` of moves whose outcome is not known: no answer, and the account could not be read. */
  unconfirmed(): ReadonlySet<string>;
  /** GH-1384: reads the account afresh when a move is unconfirmed; on an answer, nothing is unconfirmed any more. */
  confirmBranches(): Promise<void>;
  redeem(code: string): Promise<RedeemResult>;
  /** The brigade reset (reset-free). */
  reset(): Promise<ServerOutcome>;
  /** A response landed or an op was queued: the screens re-read. */
  notify(): void;
  /** The sync loop's own start: set after `startSync` returns (the store's `onChange` is built before it). */
  attach(sync: SyncHandle): void;
  /** `SyncOptions.onVictory`: remembers each victory answer by op id and hands it to whoever watches that op. */
  onVictory(opId: string, answer: VictoryAnswer): void;
  /**
   * The debrief's coin line for one queued victory (Review Focus 4): opens on `initial` (the provisional award), becomes
   * `saved` with the SERVER's figures when the op is answered, and says `willSync` when the win is still queued after a
   * flush. A retried op is answered with the first answer's figures, so the line counts once.
   */
  coinLine(opId: string, initial: CoinLineState): DebriefCoins;
  /**
   * GH-1680 C5: the debrief's credit line for one queued victory, while the server holds the credits: opens on `initial`
   * (the local estimate), becomes `saved` with what the server GRANTED and the balance it answered, and says `willSync`
   * when the win is still queued after a flush. An answer with no `credits` (the flag closed meanwhile) granted nothing.
   */
  creditLine(opId: string, initial: CreditLineState): DebriefCredits;
}

/** The provisional line a victory opens on, or null: with no `mission/start` nonce the server pays no coins, so none are promised. */
export function provisionalLine(start: string | null, awarded: number, balance: number): CoinLineState | null {
  return start === null ? null : { coins: awarded, balance, phase: 'provisional' };
}

export interface SpendFlowOptions {
  store: AccountLedgerStore;
  online?: () => boolean;
}

const wireOf = (ask: CoinAsk): CoinAskWire =>
  ask.kind === 'unit'
    ? { item: 'unit', unitId: ask.unitId }
    : { item: 'tier', unitId: ask.unitId, track: ask.track, tier: ask.tier, ...(ask.branch !== undefined ? { branch: ask.branch } : {}) };

const defaultOnline = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;

function outcomeOf(o: BarrierOutcome<unknown>): ServerOutcome {
  return o.kind === 'ok' ? 'ok' : o.kind;
}

/**
 * GH-2493: how many victory answers a flow remembers, newest first by insertion. In shipped play the memory is not what
 * delivers an answer: the debrief opens its lines in the same moment the victory queues its op (main.ts), before any
 * answer can land, and each line's watcher (set up when the line is made) catches the answer. The memory serves only a
 * line made or re-subscribed AFTER its op was answered, which no shipped screen does today; it is kept so such a line
 * still opens on the server's figures. Sixteen is a small fixed handful for a tab signed in all day: nothing needs more,
 * and nothing caps the outbox, so no figure is derived from it. A line for an op evicted past it opens on its initial
 * value, exactly like one never answered.
 */
export const ANSWERS_KEPT = 16;

/** GH-2493, test-only: the sizes of a flow's victory-answer and watcher maps, which no screen reads. */
const mapSizes = new WeakMap<SpendFlow, () => { answers: number; watchers: number }>();
export function spendFlowSizes(flow: SpendFlow): { answers: number; watchers: number } {
  const read = mapSizes.get(flow);
  if (read === undefined) throw new Error('spendFlowSizes: not a flow built by spendFlow()');
  return read();
}

export function spendFlow(o: SpendFlowOptions): SpendFlow {
  const { store } = o;
  const online = o.online ?? defaultOnline;
  const listeners = new Set<() => void>();
  let sync: SyncHandle | null = null;
  const creditKeys = new Set<string>();
  // A coupon or a reset is a campaign-writing barrier (§0.39): while any is in flight the campaign-writing controls are frozen.
  let freezes = 0;
  const answers = new Map<string, VictoryAnswer>();
  const watchers = new Map<string, Set<(a: VictoryAnswer) => void>>();
  const notify = (): void => {
    for (const cb of [...listeners]) cb();
  };
  /** GH-2493: a line's watcher on one op, kept only while it waits for that op's answer AND someone reads the line. */
  const watch = (opId: string, cb: (a: VictoryAnswer) => void): void => {
    const set = watchers.get(opId) ?? new Set<(a: VictoryAnswer) => void>();
    set.add(cb);
    watchers.set(opId, set);
  };
  const unwatch = (opId: string, cb: (a: VictoryAnswer) => void): void => {
    const set = watchers.get(opId);
    if (set === undefined) return;
    set.delete(cb);
    if (set.size === 0) watchers.delete(opId);
  };
  const net = (): NetState => (!online() ? 'offline' : store.outboxSize() > 0 ? 'syncing' : 'ok');
  const need = (): SyncHandle => {
    if (sync === null) throw new Error('spendFlow: attach(sync) before the first server call');
    return sync;
  };
  async function frozen<T>(run: (s: SyncHandle) => Promise<T>): Promise<T> {
    const s = need();
    freezes++;
    notify();
    try {
      return await run(s);
    } finally {
      freezes--;
      notify();
    }
  }
  /** One live debrief line for a queued victory (the coin line, and since GH-1680 C5 the credit line): it opens on
   *  `initial`, becomes `saved(answer)` when the op is answered, and `willSync` when a flush leaves the win queued. */
  function liveLine<L extends { phase: 'provisional' | 'saved' | 'willSync' }>(
    opId: string,
    initial: L,
    savedOf: (a: VictoryAnswer) => L
  ): { initial: L; subscribe: (cb: (s: L) => void) => () => void } {
    const subs = new Set<(s: L) => void>();
    let last = initial;
    const push = (st: L): void => {
      last = st;
      for (const cb of [...subs]) cb(st);
    };
    // Watching from the start, so an answer that lands before the debrief subscribes is not missed; dropped once the answer
    // is delivered, and when the line's last subscriber leaves (taken up again if one comes back still waiting).
    let answered = false;
    const saved = (a: VictoryAnswer): void => {
      answered = true;
      unwatch(opId, saved);
      push(savedOf(a));
    };
    watch(opId, saved);
    const known = answers.get(opId);
    if (known !== undefined) saved(known);
    else
      void need()
        .flush()
        .catch(() => undefined)
        .then(() => {
          // Still queued after the flush ended: it is on this device and goes up when the connection does.
          if (last.phase === 'provisional' && store.sync.ops().some((op) => op.opId === opId)) push({ ...last, phase: 'willSync' });
        });
    return {
      initial,
      subscribe: (cb) => {
        if (!answered && subs.size === 0) {
          watch(opId, saved);
          const now = answers.get(opId);
          if (now !== undefined) saved(now);
        }
        subs.add(cb);
        if (last !== initial) cb(last);
        return () => {
          if (!subs.delete(cb)) return;
          if (subs.size === 0) unwatch(opId, saved);
        };
      },
    };
  }
  /** GH-1384: moves whose outcome is not known (`moveBranch`). Kept by the flow, so a Garage opened again still sees them. */
  const unsure = new Set<string>();
  const flow: SpendFlow = {
    gate: {
      pendingTracks: () => store.pendingSpends,
      campaignFrozen: () => freezes > 0,
      net,
      // GH-1680 C4 (ruling Q6): a credit Buy waits for the network only while the server holds the credits.
      creditNet: () => (store.serverCredits() ? net() : null),
      pendingCredits: () => creditKeys,
      subscribe: (cb) => {
        listeners.add(cb);
        return () => void listeners.delete(cb);
      },
    },
    notify,
    attach: (s) => {
      sync = s;
    },
    async buy(ask) {
      const s = need();
      // The key is pending from the CLICK, not from the moment the barrier's lock is granted: a credit Buy of the same track
      // must already be held when the screens redraw (GH-1142). The sync loop marks and clears the same key; a Set holds it once.
      const key = ask.kind === 'unit' ? `unit:${ask.unitId}` : `${ask.unitId}.${ask.track}`;
      store.sync.markPending(key);
      notify();
      try {
        return outcomeOf(await s.spend(wireOf(ask)));
      } finally {
        store.sync.clearPending(key);
        notify();
      }
    },
    async moveBranch(action, unitId, track, pick) {
      const s = need();
      const key = `${unitId}.${track}`;
      if (unsure.has(key)) return 'unknown';
      if (creditKeys.has(key)) return 'syncing';
      store.sync.markPending(key);
      creditKeys.add(key);
      notify();
      try {
        // The route writes the campaign as well as the wallet, so it is frozen like a coupon or a reset.
        const out = await frozen(() => s.branchMove(action, pick === undefined ? { unitId, track } : { unitId, track, pick }));
        switch (out.kind) {
          case 'ok':
            return null;
          case 'offline':
          case 'syncing':
            return out.kind;
          case 'refused':
          case 'error': {
            const unanswered = out.kind === 'error' && (out.status === 0 || out.status >= 500);
            if (unanswered && out.reread !== true) {
              unsure.add(key);
              return 'unknown';
            }
            // Read again and the offer is gone (it landed, or was taken elsewhere): the card shows what there is; nothing to say.
            return legacyOffers(store.readAccount(), store.readRoar())[unitId]?.[track] === undefined ? null : 'failed';
          }
        }
      } finally {
        creditKeys.delete(key);
        store.sync.clearPending(key);
        notify();
      }
    },
    unconfirmed: () => unsure,
    async confirmBranches() {
      if (unsure.size === 0) return;
      if (!(await need().branchReread())) return;
      unsure.clear();
      notify();
    },
    async buyCredits(ask) {
      const s = need();
      const key = ask.item === 'unit' ? `unit:${ask.unitId}` : `${ask.unitId}.${ask.track}`;
      store.sync.markPending(key);
      creditKeys.add(key);
      notify();
      try {
        return outcomeOf(await s.creditSpend(ask));
      } finally {
        creditKeys.delete(key);
        store.sync.clearPending(key);
        notify();
      }
    },
    onVictory(opId, answer) {
      answers.delete(opId); // a retried op moves to the newest end
      answers.set(opId, answer);
      for (const oldest of answers.keys()) {
        if (answers.size <= ANSWERS_KEPT) break;
        answers.delete(oldest);
      }
      for (const cb of [...(watchers.get(opId) ?? [])]) cb(answer);
    },
    coinLine(opId, initial) {
      return liveLine(opId, initial, (a) => ({ coins: a.coins, balance: a.wallet.free, phase: 'saved' }));
    },
    creditLine(opId, initial) {
      const before = Math.max(0, initial.balance - initial.paid);
      return liveLine(opId, initial, (a) => ({ paid: a.credits?.granted ?? 0, balance: a.credits?.balance ?? before, phase: 'saved' }));
    },
    async redeem(code) {
      const out = await frozen((s) => s.coupon(code));
      if (out.kind === 'ok') return { result: out.body.result, credits: out.body.credits, coins: out.body.coins };
      // A 400 is the Worker's terminal "this is not a code" (a non-string, or over 256 characters): never a retry.
      if (out.kind === 'error' && out.status === 400) return { result: 'unknown', credits: 0, coins: 0 };
      return { result: 'failed', credits: 0, coins: 0 };
    },
    async reset() {
      return outcomeOf(await frozen((s) => s.resetFree()));
    },
  };
  mapSizes.set(flow, () => ({ answers: answers.size, watchers: watchers.size }));
  return flow;
}

