// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryLedgerStore, newCampaign, purgeCampaign, type MemoryLedgerStore } from './ledger-store';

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
