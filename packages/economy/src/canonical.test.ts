import { describe, expect, it } from 'vitest';
import type { LedgerData } from '@lions/sim';
import type { CampaignBody } from './account-wire';
import { emptyAccount, migrateAccount } from './brigade';
import { canonicalCampaign, canonicalSlot } from './canonical';
import { SAVE_VERSION, type SaveSlot } from './slot';

const ledgerOf = (done: string[], extra: Record<string, unknown> = {}): LedgerData => ({ 'campaign.completed_missions': done, ...extra }) as LedgerData;
const body = (ledger: LedgerData): CampaignBody => ({ ledger, brigade: emptyAccount(), tutorialDone: true });
const slot = (id: string, name: string): SaveSlot => ({
  version: SAVE_VERSION,
  id,
  name,
  savedAt: 5,
  build: 'b1',
  ledger: ledgerOf(['m1'], { 'roster.lost': {} }),
  account: emptyAccount(),
  tutorialDone: false,
});

describe('canonical forms', () => {
  it('a cleaned ledger has one canonical form', () => {
    const dirty = body(ledgerOf(['m1'], { 'roster.lost': {} }));
    const clean = body(ledgerOf(['m1']));
    expect(canonicalCampaign(dirty)).toBe(canonicalCampaign(clean));
    expect(canonicalCampaign(body(ledgerOf(['m2'])))).not.toBe(canonicalCampaign(clean));
  });

  it('canonical forms are idempotent', () => {
    const c = body(ledgerOf(['m1'], { 'roster.lost': {} }));
    const first = canonicalCampaign(c);
    expect(canonicalCampaign(JSON.parse(first) as CampaignBody)).toBe(first);
    // The campaign form is { ledger, brigade, tutorialDone }: the same keys the body has.
    const s = slot('a', 'A');
    const sf = canonicalSlot(s);
    const parsed = JSON.parse(sf) as Omit<SaveSlot, 'version' | 'id' | 'name'>;
    expect(canonicalSlot({ ...parsed, version: SAVE_VERSION, id: 'x', name: 'y' })).toBe(sf);
    expect(canonicalSlot(slot('other', 'Other name'))).toBe(sf);
  });
});

// GH-2580 (1): a brigade saved with no `grants` field keeps its balance (an older or partial write is trusted), and the
// migration writes it back with `grants: []`. Read again, that empty log must not "explain" the balance down to 0: a
// stored 50 showed as 0 in the campaign view after one re-save. Migration and the canonical form are idempotent on it.
describe('a brigade saved with no grants log keeps its balance through a re-save', () => {
  const legacy = (): Record<string, unknown> => {
    const a: Record<string, unknown> = { ...emptyAccount(), balance: 50, earned_total: 80 };
    delete a.grants;
    return a;
  };
  it('migrateAccount twice reads the same balance and earned_total as once', () => {
    const once = migrateAccount(legacy());
    expect(once.balance).toBe(50);
    expect(once.earned_total).toBe(80);
    const twice = migrateAccount(JSON.parse(JSON.stringify(once)));
    expect(twice.balance).toBe(50);
    expect(twice.earned_total).toBe(80);
    expect(twice).toEqual(once);
  });
  it('the canonical campaign form of it is idempotent', () => {
    const first = canonicalCampaign({ ledger: ledgerOf(['m1']), brigade: legacy() as never, tutorialDone: true });
    expect((JSON.parse(first) as CampaignBody).brigade.balance).toBe(50);
    expect(canonicalCampaign(JSON.parse(first) as CampaignBody)).toBe(first);
  });
  it('a log that is present and non-empty still bounds the balance, as before', () => {
    // An empty array and an absent field explain the same nothing; a log with entries in it explains only what they sum to.
    expect(migrateAccount({ ...emptyAccount(), balance: 50, grants: [{ source: 'earned', amount: 10, missionId: 'm1', at: 1 }] }).balance).toBe(10);
    expect(migrateAccount({ ...emptyAccount(), balance: 50, grants: [{ source: 'earned', amount: 10, missionId: 'm1', at: 'x' }] }).balance).toBe(0);
    expect(migrateAccount({ ...emptyAccount(), balance: 50, grants: 'not a log' }).balance).toBe(0);
  });
});
