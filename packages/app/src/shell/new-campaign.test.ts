// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryLedgerStore, newCampaign, type MemoryLedgerStore } from '../ledger-store';
import { freshLanding, menuNewCampaign, purgeCampaign } from './new-campaign';

// Literal keys (oracles take literals).
const CLAIMING = 'lions.account.claiming';
const LEDGER = 'lions.campaign.ledger';
const TUTORIAL_DONE = 'lions.tutorial.done';
const ACCOUNT = 'lions.brigade.account';

/** A campaign in progress: a ledger, the tutorial done, and an account; the claim marker seeded when `claiming`. */
function inProgress(claiming: boolean): MemoryLedgerStore {
  const store = memoryLedgerStore({
    [LEDGER]: JSON.stringify({ 'campaign.completed_missions': ['a'] }),
    [TUTORIAL_DONE]: '1',
    // A per-campaign pay record the grants log explains (`migrateAccount` bounds it), as ledger-store.test.ts seeds it.
    [ACCOUNT]: JSON.stringify({ version: 2, balance: 310, earned_total: 310, paid: { a: 310 }, campaign_paid: { a: 310 },
      unlocks: [], upgrades: {}, grants: [{ source: 'earned', amount: 310, missionId: 'a', at: 1 }] }),
  });
  if (claiming) store.map.set(CLAIMING, '1');
  return store;
}

afterEach(() => vi.restoreAllMocks());

describe('New campaign and the ?fresh landing survive a refused storage write (GH-2446)', () => {
  it('precondition: under the claim marker newCampaign throws', () => {
    expect(() => newCampaign(inProgress(true))).toThrow();
  });

  it('refused at the first write: purgeCampaign logs and does not throw, and nothing is removed', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(true);
    const before = new Map(store.map);
    expect(() => purgeCampaign(store)).not.toThrow();
    expect(new Map(store.map)).toEqual(before);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('refused at the last write (a quota in startCampaign): the ledger and the flag are already gone, and it does not throw', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(false);
    const account = store.raw(ACCOUNT);
    const quota = {
      ...store,
      startCampaign: (): void => {
        throw new DOMException('the quota has been exceeded', 'QuotaExceededError');
      },
    };
    expect(() => purgeCampaign(quota)).not.toThrow();
    expect(store.raw(LEDGER)).toBeNull();
    expect(store.raw(TUTORIAL_DONE)).toBeNull();
    expect(store.raw(ACCOUNT)).toBe(account);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('unrefused, it removes the ledger key and the tutorial flag exactly as today, and logs nothing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(false);
    expect(store.readAccount().campaign_paid).toEqual({ a: 310 });
    purgeCampaign(store);
    expect(store.raw(LEDGER)).toBeNull();
    expect(store.raw(TUTORIAL_DONE)).toBeNull();
    expect(store.readAccount().campaign_paid).toEqual({});
    expect(error).not.toHaveBeenCalled();
  });
});

describe("the shell's two ways into a new campaign, as main.ts wires them (GH-2566, GH-2699 item 5)", () => {
  /** The menu's New campaign with the menu redraw recorded, and the store as the redraw found it. */
  function menu(store: MemoryLedgerStore, frozen: boolean): { ledgerAtRedraw: (string | null)[] } {
    const ledgerAtRedraw: (string | null)[] = [];
    menuNewCampaign(store, () => frozen, () => void ledgerAtRedraw.push(store.raw(LEDGER)));
    return { ledgerAtRedraw };
  }

  it('New campaign purges, then redraws the menu once, on the purged store', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(false);
    expect(menu(store, false).ledgerAtRedraw).toEqual([null]);
    expect(store.raw(TUTORIAL_DONE)).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it('refused, New campaign still redraws the menu, logs once, and removes nothing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(true);
    const before = new Map(store.map);
    let redraws: (string | null)[] = [];
    expect(() => (redraws = menu(store, false).ledgerAtRedraw)).not.toThrow();
    expect(redraws).toHaveLength(1);
    expect(new Map(store.map)).toEqual(before);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('while a spend holds the campaign, New campaign does nothing: no purge, no redraw', () => {
    const store = inProgress(false);
    const before = new Map(store.map);
    expect(menu(store, true).ledgerAtRedraw).toEqual([]);
    expect(new Map(store.map)).toEqual(before);
  });

  it('?fresh off a mission purges; on the way into a mission, or without fresh, it does not', () => {
    const fresh = inProgress(false);
    expect(freshLanding('?fresh=1', false, fresh)).toBe(true);
    expect(fresh.raw(LEDGER)).toBeNull();
    for (const [search, isMission] of [['?fresh=1', true], ['', false], ['?sandbox=qarn_hadid', false]] as const) {
      const store = inProgress(false);
      const before = new Map(store.map);
      expect(freshLanding(search, isMission, store)).toBe(false);
      expect(new Map(store.map)).toEqual(before);
    }
  });

  it('main.ts reaches both through this module, and purges nowhere else (source pin)', () => {
    const main = readFileSync(resolve(__dirname, '../main.ts'), 'utf8');
    expect(main).toContain('freshLanding(landingSearch, landingIsMission, ledgerStore);');
    expect(main).toMatch(/newCampaign: \(\) =>\s+menuNewCampaign\(\s+ledgerStore,\s+\(\) => spendFlowRef\?\.gate\.campaignFrozen\(\) === true,/);
    expect(main).not.toMatch(/purgeCampaign|newCampaign\(ledgerStore\)/);
  });

  it('refused, the ?fresh landing logs and does not throw out of boot', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(true);
    expect(() => freshLanding('?fresh', false, store)).not.toThrow();
    expect(store.raw(LEDGER)).not.toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
