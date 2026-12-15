// What a signed-in player's server-backed controls look at before they draw (GH-1075 A2, §0.18, §0.39, GH-1142).
//
// Coin Buys, coupons and the brigade reset are server calls that wait for the sync loop's barrier (an empty outbox and a
// connection). The screens only READ this gate when they draw; they own no state about the server. A guest's screens
// never get one, so a guest's controls draw and answer exactly as before.
import { t } from '../i18n/t';

/** `ok`: the barrier would open. `offline`: no connection. `syncing`: the outbox still holds an op. */
export type NetState = 'ok' | 'offline' | 'syncing';

/**
 * Why a credit Buy cannot be pressed although the player could afford it:
 *  - `pendingCoin`: a coin Buy of the same track (or, for a unit unlock, the same unit) is in flight (GH-1142). The
 *    credit Buy would be priced against a tier the server may be about to move;
 *  - `pending`: a coupon or a reset is in flight. Both write the campaign, and a credit Buy now would be overwritten by
 *    (or overwrite) the server's answer (§0.39). Also a credit Buy of the same item already in flight (GH-1680 C4);
 *  - `offline` / `syncing` (GH-1680 C4, ruling Q6): the server holds the credits, so a credit Buy is a server call and
 *    waits for the connection and an empty outbox exactly as a coin Buy does. Never while the credits are local.
 */
export type CreditBlock = 'pendingCoin' | 'pending' | 'offline' | 'syncing';

export interface SpendGate {
  /** Keys `unitId.track` and `unit:<id>` of coin Buys in flight. */
  pendingTracks: () => ReadonlySet<string>;
  /** A campaign-writing barrier (coupon, reset-free) is in flight. */
  campaignFrozen: () => boolean;
  net: () => NetState;
  /**
   * GH-1680 C4: the connection as a CREDIT Buy reads it: `net()` while the server holds the member's credits, null while
   * they are local (a guest's store never has a gate; a member's credits are local while `flags.credits` is closed), so a
   * credit Buy is then never held for the network. Absent reads as null.
   */
  creditNet?: () => NetState | null;
  /** GH-1680 C4: keys (as `pendingTracks`) of the CREDIT Buys among them, so their own track reads `pending`, not `pendingCoin`. */
  pendingCredits?: () => ReadonlySet<string>;
  /** Told when any of the above may have changed; returns the unsubscribe. */
  subscribe?: (cb: () => void) => () => void;
}

/** The pending-key a credit Buy of `track` (or of the unit, when `track` is null) must wait for, or null. */
export function creditBlock(
  unitId: string,
  track: string | null,
  pending: ReadonlySet<string> | undefined,
  frozen: boolean,
  /** GH-1680 C4: `SpendGate.creditNet()`; null or absent (local credits) never blocks. */
  net?: NetState | null,
  /** GH-1680 C4: `SpendGate.pendingCredits()`. */
  credits?: ReadonlySet<string>
): CreditBlock | null {
  if (frozen) return 'pending';
  const key = track !== null ? `${unitId}.${track}` : `unit:${unitId}`;
  if (credits?.has(key) === true) return 'pending';
  if (pending?.has(key) === true) return 'pendingCoin';
  if (net === 'offline' || net === 'syncing') return net;
  return null;
}

/** The player-facing reason for a block. */
export function blockText(b: CreditBlock): string {
  return t(b === 'pendingCoin' ? 'stores.pendingCoin' : b === 'offline' ? 'stores.offlineCredits' : b === 'syncing' ? 'stores.syncing' : 'stores.pending');
}

/** The reason a server control is off for the connection or the outbox, or null when it is not. */
export function netText(n: NetState): string | null {
  return n === 'offline' ? t('stores.offlineNow') : n === 'syncing' ? t('stores.syncing') : null;
}
