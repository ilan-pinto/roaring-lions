/**
 * "New campaign" as the shell runs it: the menu's New campaign button (`menuNewCampaign`) and the `?fresh` landing
 * (`freshLanding`, which asks first on a player's host), both through `purgeCampaign`. Moved out of `ledger-store.ts` and `main.ts` (GH-2566, GH-2699 item
 * 5): the store keeps `newCampaign`, the three writes; what the shell does around them, and when, lives here, where it
 * can be run by a test rather than only read.
 */
import { t } from '../i18n/t';
import { newCampaign, type LedgerStore } from '../ledger-store';
import { confirmDialog } from '../ui/confirm';
import { playerHost, type HostEnv } from './player-host';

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

/** What the `?fresh` landing did: whether it ran the purge (or tried to), and whether it put the question first. */
export interface FreshOutcome {
  purged: boolean;
  asked: boolean;
}

/** Whether a stored account's text is JSON at all. The account loader reads text that is not as an empty account. */
function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the store holds any of the three things a new campaign removes: the ledger key, the tutorial flag, or a
 * per-campaign pay record in the brigade account. The two keys are read AS STORED (`snapshotCampaign`), so a ledger
 * this build would drop as malformed still counts; so does an account whose text is not JSON. A store that will not
 * be read counts as holding something.
 */
function campaignStored(store: LedgerStore): boolean {
  try {
    const snap = store.snapshotCampaign();
    if (snap.ledger !== null || snap.tutorial !== null) return true;
    if (snap.account === null) return false;
    return !isJson(snap.account) || Object.keys(store.readAccount().campaign_paid).length > 0;
  } catch {
    return true;
  }
}

/**
 * The question boot puts: the menu's own New campaign dialog (`ui/menu.ts`), key for key, on `host`. `true` on
 * "Start over"; Cancel, Escape and a dialog taken down from outside are all a no.
 */
export function askNewCampaign(host: HTMLElement): Promise<boolean> {
  return confirmDialog(host, {
    title: t('menu.newCampaign.confirm.title'),
    body: t('menu.newCampaign.confirm.body'),
    confirm: t('menu.newCampaign.confirm.action'),
    danger: true,
  }).answer;
}

/**
 * The `?fresh` landing, run once at boot, before the router exists.
 *
 * Off a player's host (`playerHost`: `pnpm dev`, tests, CI, every harness, `vite preview`) it is the silent form:
 * the purge when the landing URL carries `fresh`, but never on the way INTO a mission (`isMission`, the path the
 * router is about to mount), where the flag only means "run this one against an empty ledger".
 *
 * On a player's host the flag changes nothing unasked. With a campaign stored (`campaignStored`) it puts `ask`
 * (`askNewCampaign`) and purges only on a yes; that holds on the way into a mission too. A no, or a question that
 * fails, removes nothing, and the caller then loads the page again without the flag (`freshDeclined`,
 * `withoutFresh`), so it boots as if the flag had never been there. With nothing stored there is nothing to ask
 * about and nothing is written. Either way the flag does not stay on a player's address (`freshStays`).
 */
export async function freshLanding(
  search: string,
  isMission: boolean,
  store: LedgerStore,
  host: HostEnv,
  ask: () => Promise<boolean>
): Promise<FreshOutcome> {
  if (!new URLSearchParams(search).has('fresh')) return { purged: false, asked: false };
  if (playerHost(host) && campaignStored(store)) {
    let yes = false;
    try {
      yes = await ask();
    } catch (err) {
      console.error('the new-campaign question failed, so nothing was removed:', err);
    }
    if (yes) purgeCampaign(store);
    return { purged: yes, asked: true };
  }
  // Nothing to ask about on a player's host: nothing a new campaign removes is stored, so the purge is left out too
  // and no stored byte changes (`startCampaign` writes a stored account back as this build reads it).
  if (isMission || playerHost(host)) return { purged: false, asked: false };
  purgeCampaign(store);
  return { purged: true, asked: false };
}

/** The player was asked and said no: the one outcome after which boot stops and the page loads again without `fresh`. */
export function freshDeclined(outcome: FreshOutcome): boolean {
  return outcome.asked && !outcome.purged;
}

/**
 * Whether `fresh` stays on the address the router mounts: only on the way into a mission off a player's host, where
 * `bootBattlefield` reads it back as "run this one against an empty ledger". On a player's host it never stays: the
 * question has been answered by then, and every mission there runs on the store.
 */
export function freshStays(isMission: boolean, host: HostEnv): boolean {
  return isMission && !playerHost(host);
}

/** `href` without its `fresh` parameter, however that is spelled: what `URLSearchParams` reads as `fresh` is what goes. */
export function withoutFresh(href: string): string {
  const url = new URL(href);
  const kept = url.search
    .replace(/^\?/, '')
    .split('&')
    .filter((part) => part !== '' && !new URLSearchParams(part).has('fresh'));
  url.search = kept.length > 0 ? `?${kept.join('&')}` : '';
  return url.toString();
}
