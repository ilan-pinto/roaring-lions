/**
 * "New campaign" as the shell runs it: the menu's New campaign button (`menuNewCampaign`) and the `?fresh` landing
 * (`freshLanding`), both through `purgeCampaign`. Moved out of `ledger-store.ts` and `main.ts` (GH-2566, GH-2699 item
 * 5): the store keeps `newCampaign`, the three writes; what the shell does around them, and when, lives here, where it
 * can be run by a test rather than only read.
 */
import { newCampaign, type LedgerStore } from '../ledger-store';

/**
 * `newCampaign` as the menu's New campaign and the `?fresh` landing run it. Through the store, never the browser's
 * storage global: that can throw on the PROPERTY ACCESS itself in a private window or with site data blocked, and the
 * `?fresh` landing runs this at boot.
 *
 * A refused write is logged, never thrown (GH-2446): the menu's New campaign still navigates to the menu, and the
 * `?fresh` landing still reaches it instead of throwing out of `main()` at boot. What a refusal leaves is not undone:
 * refused at `clearLedger` (the claim marker refuses every write, so this is where it stops), nothing is removed;
 * refused at `setTutorialDone(false)`, the ledger is gone and the flag and the per-campaign pay record stay; refused
 * at `startCampaign` (a quota on the account write), the ledger and the flag are gone and the pay record stays.
 */
export function purgeCampaign(store: LedgerStore): void {
  try {
    newCampaign(store);
  } catch (err) {
    console.error('the new-campaign purge was refused:', err);
  }
}

/**
 * The menu's New campaign: nothing while a spend holds the campaign (`frozen`, the spend gate's `campaignFrozen`);
 * otherwise the purge, then `toMenu` (the router's forced redraw of the menu), whether or not the purge was refused.
 */
export function menuNewCampaign(store: LedgerStore, frozen: () => boolean, toMenu: () => void): void {
  if (frozen()) return;
  purgeCampaign(store);
  toMenu();
}

/**
 * The `?fresh` landing, run once at boot: the purge when the landing URL carries `fresh`, but never on the way INTO
 * a mission (`isMission`, the path the router is about to mount). `true` when it purged (or tried to).
 */
export function freshLanding(search: string, isMission: boolean, store: LedgerStore): boolean {
  if (isMission || !new URLSearchParams(search).has('fresh')) return false;
  purgeCampaign(store);
  return true;
}
