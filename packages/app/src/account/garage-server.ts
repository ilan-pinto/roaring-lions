/**
 * Which kind of Garage a device has, and the server-backed handlers for it (GH-1075 A2, Task 2.12 fix round 2). The mode comes
 * from the STORE, never from whether a spend flow happens to exist:
 *  - `guest`: a local store; the synchronous path, unchanged;
 *  - `flow`: an account store with a spend flow; coin Buys, coupons and the reset are server calls;
 *  - `offline`: an account store with NO flow (a signed-in device whose client module would not load, running from its cache).
 *    The server controls are drawn disabled with `stores.offlineNow` (R22) and NO handler may touch the wallet: `writeRoar`
 *    and `resetAccount` throw `ServerCoinsError` on an account store.
 *
 * Credit Buys (GH-1680 C4, ruling Q6). While the server holds the member's credits (`store.serverCredits()`: the flag open
 * and a row), a credit Buy is a `credits/spend` barrier call like a coin Buy (`creditControls`), and the offline gate no
 * longer exempts it: it is drawn disabled with `stores.offlineCredits`. While the credits are local (the flag closed, or
 * no row yet) a credit Buy is the campaign op that queues, exactly as before C4, online or off. A guest's are unchanged.
 */
import type { BranchPick } from '@lions/data';
import type { CoinAsk, CreditAskWire } from '@lions/economy';
import type { LedgerStore } from '../ledger-store';
import type { LegacyFault } from '../ui/garage-fork';
import type { RedeemAnswer } from '../ui/brigade';
import type { SpendGate } from '../ui/spend-gate';
import { isAccountStore } from './account-store';
import type { BranchAction } from './client';
import type { SpendFlow } from './spend-flow';

/** `serverCredits` (GH-1680 C4) is read at each click, never captured: a refresh can open or close the server's credits. */
export type GarageServerMode =
  | { mode: 'guest' }
  | { mode: 'flow'; flow: SpendFlow; serverCredits: () => boolean }
  | { mode: 'offline'; serverCredits: () => boolean };

export function garageServerMode(store: LedgerStore, flow: SpendFlow | null): GarageServerMode {
  const serverCredits = (): boolean => isAccountStore(store) && store.serverCredits();
  if (flow !== null) return { mode: 'flow', flow, serverCredits };
  return isAccountStore(store) ? { mode: 'offline', serverCredits } : { mode: 'guest' };
}

/**
 * A gate whose connection is permanently down: every server control reads `stores.offlineNow`. GH-1680 C4 (Q6): a credit
 * Buy is no longer exempt while the server holds the credits (`creditNet` reads `offline`); while they are local it is.
 */
export function offlineGate(serverCredits: () => boolean): SpendGate {
  return {
    pendingTracks: () => new Set<string>(),
    campaignFrozen: () => false,
    net: () => 'offline',
    creditNet: () => (serverCredits() ? 'offline' : null),
  };
}

type Maybe<T> = T | Promise<T>;
/** The three server-backed Garage handlers, over the garage state `S`. */
export interface ServerHandlers<S> {
  buy: (ask: CoinAsk) => Maybe<S>;
  reset: () => Maybe<S>;
  redeem: (code: string) => Maybe<RedeemAnswer>;
}

export interface ServerControls<S> {
  handlers: ServerHandlers<S>;
  /** Passed to the Garage and the Stores; absent for a guest, whose controls never wait on a server. */
  gate?: SpendGate;
}

/**
 * Picks the handlers for the device. `guest` and `flow` are built by the caller (they own the local buy and the flow calls);
 * `offline` is built here and touches nothing: it answers the account as it stands.
 */
export function serverControls<S extends RedeemAnswer['state']>(
  m: GarageServerMode,
  now: () => S,
  make: { guest: () => ServerHandlers<S>; flow: (flow: SpendFlow) => ServerHandlers<S> }
): ServerControls<S> {
  if (m.mode === 'guest') return { handlers: make.guest() };
  if (m.mode === 'flow') return { handlers: make.flow(m.flow), gate: m.flow.gate };
  return {
    handlers: { buy: () => now(), reset: () => now(), redeem: () => ({ state: now(), result: 'failed', credits: 0, coins: 0 }) },
    gate: offlineGate(m.serverCredits),
  };
}

/** GH-1384: what `showBrigade` takes for a legacy owner's Switch and Return, over the garage state `S`. */
export interface LegacyControls<S> {
  onLegacy: (unitId: string, track: string, action: BranchAction, pick?: BranchPick) => S | Promise<S>;
  /** Keys `unitId.track` whose last move has no known outcome. */
  legacyUnconfirmed?: () => ReadonlySet<string>;
  /** Asked as the Garage opens: with a move unconfirmed it reads the account and answers the fresh state. */
  confirmLegacy?: () => Promise<S> | undefined;
}

/**
 * A guest writes both local stores (`guest`). A member's Switch and Return are the server's routes whether or not it holds the
 * credits, and never write the local account: the state moves only on the server's answer. With no flow it is refused.
 */
export function legacyControls<S extends { landed?: boolean; fault?: LegacyFault }>(m: GarageServerMode, now: () => S, guest: LegacyControls<S>['onLegacy']): LegacyControls<S> {
  if (m.mode === 'guest') return { onLegacy: guest };
  if (m.mode === 'offline') return { onLegacy: () => ({ ...now(), landed: false, fault: 'offline' }) };
  const { flow } = m;
  return {
    onLegacy: (unitId, track, action, pick) =>
      flow.moveBranch(action, unitId, track, pick).then((fault) => ({ ...now(), landed: fault === null, ...(fault === null ? {} : { fault }) })),
    legacyUnconfirmed: () => flow.unconfirmed(),
    confirmLegacy: () => (flow.unconfirmed().size === 0 ? undefined : flow.confirmBranches().then(now)),
  };
}

/** The Garage's and the Stores' two credit Buys (`BrigadeOptions.onBuy`, `onBuyUpgrade`), over the garage state `S`. */
export interface CreditHandlers<S> {
  unit: (unitId: string, price: number) => S | Promise<S>;
  tier: (unitId: string, track: string, to: number, price: number, pick?: BranchPick) => S | Promise<S>;
}

/**
 * The credit Buys for the device (GH-1680 C4). A guest gets `local` itself, so its path is the one it always was. A member
 * whose credits are local (the flag closed, or no row yet) gets `local` too, at each click. A member whose credits the
 * server holds gets a `credits/spend` barrier call: the ask names the item and the run's last tier, never the drawn price,
 * and nothing writes the local account (the server's answer moves the view); `landed` is the server's own `ok`, and
 * `onLanded` hears only a Buy that landed. Offline (no flow), such a Buy is refused and writes nothing.
 */
export function creditControls<S extends { landed?: boolean }>(
  m: GarageServerMode,
  now: () => S,
  local: CreditHandlers<S>,
  onLanded?: (item: string, price: number) => void
): CreditHandlers<S> {
  if (m.mode === 'guest') return local;
  const refused = (): S => ({ ...now(), landed: false });
  const send = (ask: CreditAskWire, item: string, price: number): S | Promise<S> => {
    if (m.mode === 'offline') return refused();
    return m.flow.buyCredits(ask).then((out) => {
      if (out === 'ok') onLanded?.(item, price);
      return { ...now(), landed: out === 'ok' };
    });
  };
  return {
    unit: (unitId, price) => (m.serverCredits() ? send({ item: 'unit', unitId }, unitId, price) : local.unit(unitId, price)),
    tier: (unitId, track, to, price, pick) =>
      m.serverCredits()
        ? send({ item: 'tier', unitId, track, to, ...(pick !== undefined ? { pick } : {}) }, `${unitId}.${track}.${to}`, price)
        : pick === undefined
          ? local.tier(unitId, track, to, price)
          : local.tier(unitId, track, to, price, pick),
  };
}
