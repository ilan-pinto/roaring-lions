// GH-2580 (2) and (3): the Worker reads what it stored through the account's own migration. `storedLedger` is the stored
// ledger in its canonical form, as `storedBrigade` is the brigade; a `brigade_state` row's `paid` and `campaign_paid` go
// through `migratePaid`, as the device's copy does.
import { describe, expect, it } from 'vitest';
import { storedLedger, type CampaignRead } from './campaign';
import { creditsFactsOf } from './credit';
import { canonicalCampaign, emptyAccount, type CampaignBody } from '@lions/economy';

/** A read as `readCampaign` builds one: `body` is the stored JSON as it came, `text` its canonical form. */
const readOf = (ledger: Record<string, unknown>): CampaignRead => {
  const body = { ledger, brigade: emptyAccount(), tutorialDone: false } as CampaignBody;
  return { revision: 1, body, text: canonicalCampaign(body) };
};

describe('storedLedger (GH-2580 (2))', () => {
  it('is the canonical ledger, not the stored one as it came', () => {
    const camp = readOf({ 'campaign.completed_missions': ['m1', 5, null], 'roe.cumulative_rating': 'high', 'other.key': 1 });
    expect(camp.body.ledger['campaign.completed_missions']).toEqual(['m1', 5, null]);
    expect(storedLedger(camp)).toEqual({ 'campaign.completed_missions': ['m1'], 'other.key': 1 });
  });
  it('is the empty ledger for a member with no campaign row', () => {
    expect(storedLedger(null)).toEqual({});
  });
});

describe('a brigade_state row\'s paid and campaign_paid (GH-2580 (3))', () => {
  const row = (paid: string, campaignPaid: string) => ({
    credits: 'open',
    migrated: 1,
    brigade: JSON.stringify({ balance: 0, earned_total: 0, paid, campaign_paid: campaignPaid, unlocks: '[]', upgrades: '{}', picks: '{}', legacy: '{}', revision: 1 }),
  });
  it('keeps a well-formed record exactly', () => {
    const f = creditsFactsOf('m1', row('{"m1":120,"m2":0}', '{"m1":120}'));
    expect(f.row?.paid).toEqual({ m1: 120, m2: 0 });
    expect(f.row?.campaign_paid).toEqual({ m1: 120 });
  });
  it('drops a non-integer and an inherited-member key from both columns', () => {
    const f = creditsFactsOf('m1', row('{"m1":120,"toString":3,"m2":-1,"m3":"9","__proto__":{"m9":1}}', '{"m1":1.5,"constructor":2,"m4":7}'));
    expect(f.row?.paid).toEqual({ m1: 120 });
    expect(Object.getPrototypeOf(f.row?.paid)).toBe(Object.prototype);
    expect(f.row?.campaign_paid).toEqual({ m4: 7 });
  });
});
