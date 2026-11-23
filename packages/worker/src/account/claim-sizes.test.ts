import { canonicalCampaign, emptyAccount, SAVE_VERSION } from '@lions/economy';
import type { CampaignBody } from '@lions/economy';
import { describe, expect, it } from 'vitest';
import { accountHarness, seedWalletMember } from './test-kit';

// GH-1385 batch 7: the size a claim stores a campaign or a slot under: exactly 262,144 bytes goes in, one more is refused
// `size`. The limit is a literal; the padding that reaches it is found by measuring.

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const MAX = 262_144;
const utf8 = new TextEncoder();
const op = (n: number): string => `${String(n).padStart(8, '0')}-8888-4888-8888-888888888888`;
const dev = (n: number): string => `dddddddd-${String(n).padStart(4, '0')}-4ddd-8ddd-dddddddddddd`;

async function claimWith(over: { campaign?: unknown; slots?: unknown[] }) {
  const h = accountHarness({ now: T0 });
  const { cookie } = await seedWalletMember(h.db, 'm1', T0);
  const r = await h.call('POST', '/api/account/claim', { cookie, body: { op_id: op(1), device_id: dev(1), campaign: null, slots: [], wallet: {}, coupons: [], ...over } });
  expect(r.status).toBe(200);
  return { h, body: (await r.json()) as { campaign: { status: string; reason?: string } | null; slots: { deviceId: string; status: string; reason?: string }[] } };
}

describe('the campaign a claim sends', () => {
  const campaignOfBytes = (total: number): CampaignBody => {
    const make = (pad: number): CampaignBody => ({ ledger: { pad: 'x'.repeat(pad) }, brigade: emptyAccount(), tutorialDone: false });
    const body = make(total - utf8.encode(canonicalCampaign(make(0))).length);
    expect(utf8.encode(canonicalCampaign(body)).length).toBe(total);
    return body;
  };

  it('is stored at exactly 262,144 canonical bytes and refused `size` at one more', async () => {
    expect((await claimWith({ campaign: campaignOfBytes(MAX) })).body.campaign).toMatchObject({ status: 'stored' });
    expect((await claimWith({ campaign: campaignOfBytes(MAX + 1) })).body.campaign).toEqual({ deviceId: 'campaign', status: 'rejected', reason: 'size' });
  });
});

describe('a slot a claim sends', () => {
  const slotWith = (pad: number) => ({
    version: SAVE_VERSION,
    id: 's1',
    name: 'Save',
    savedAt: 5,
    build: 'b',
    ledger: { pad: 'x'.repeat(pad) },
    account: emptyAccount(),
    tutorialDone: false,
  });

  it('is stored at exactly 262,144 bytes (as the server writes it, with its own id) and refused `size` at one more', async () => {
    const probe = await claimWith({ slots: [{ id: 's1', slot: slotWith(1000) }] });
    expect(probe.body.slots[0]).toMatchObject({ status: 'stored' });
    const bytes = (await probe.h.db.prepare('SELECT bytes FROM save_slot').first<{ bytes: number }>())?.bytes ?? 0;
    const need = 1000 + (MAX - bytes);
    const fits = await claimWith({ slots: [{ id: 's1', slot: slotWith(need) }] });
    expect((await fits.h.db.prepare('SELECT bytes FROM save_slot').first<{ bytes: number }>())?.bytes).toBe(MAX);
    expect(fits.body.slots[0]).toMatchObject({ status: 'stored' });
    const over = await claimWith({ slots: [{ id: 's1', slot: slotWith(need + 1) }] });
    expect(over.body.slots[0]).toEqual({ deviceId: 's1', status: 'rejected', reason: 'size' });
  });
});
