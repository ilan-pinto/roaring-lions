import { emptyAccount, canonicalCampaign } from '@lions/economy';
import type { CampaignBody } from '@lions/economy';
import { describe, expect, it, vi } from 'vitest';
import { budgetedOp } from './budget';
import { campaignWrite, conflictSlot, digestOf } from './campaign';
import { OpReject } from './op';
import { accountHarness, ctxFor, seedWalletMember } from './test-kit';

// GH-1385 batch 6: the Worker's budgeted-op error mapping, the campaign digest, the byte boundary of a campaign write, and the
// shapes the campaign and claim routes refuse. Every expected value is a literal.

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const op = (n: number): string => `${String(n).padStart(8, '0')}-7777-4777-8777-777777777777`;
const CAMPAIGN_MAX = 262_144;
const utf8 = new TextEncoder();

describe('digestOf', () => {
  it('is the lowercase hex SHA-256 of the text', async () => {
    expect(await digestOf('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await digestOf('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('budgetedOp: what each failure of a build answers', () => {
  const run = async (thrown: unknown, spec: object = {}) => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    let calls = 0;
    const out = await budgetedOp(ctxFor(h.env, T0), { memberId: 'm1', opId: op(1), kind: 'spend', ...spec }, async () => {
      calls++;
      throw thrown;
    });
    return { out, calls };
  };

  it('a tripped device guard answers 409 cap, or the route\'s own word', async () => {
    const e = new Error('NOT NULL constraint failed: member.created_at');
    expect((await run(e)).out).toEqual({ status: 409, body: { error: 'cap' } });
    expect((await run(e, { deviceCapError: 'claim_cap' })).out).toEqual({ status: 409, body: { error: 'claim_cap' } });
  });

  it('a tripped slot guard answers 409 cap once, and with retryOnCap re-runs the build 3 times then answers busy', async () => {
    const e = new Error('NOT NULL constraint failed: member.last_seen_day');
    const once = await run(e);
    expect([once.out, once.calls]).toEqual([{ status: 409, body: { error: 'cap' } }, 1]);
    expect((await run(e, { capError: 'slots_full' })).out).toEqual({ status: 409, body: { error: 'slots_full' } });
    const again = await run(e, { retryOnCap: true });
    expect([again.out, again.calls]).toEqual([{ status: 409, body: { error: 'busy' } }, 3]);
  });

  it('a CHECK failure with no revision moved is a server error, not a lost race', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const r = await run(new Error('CHECK constraint failed: bytes'));
      expect([r.out, r.calls]).toEqual([{ status: 500, body: { error: 'server' } }, 1]);
    } finally {
      spy.mockRestore();
    }
  });

  it('an OpReject answers its own status; an unrelated error is rethrown; no database is 503', async () => {
    expect((await run(new OpReject(418, { error: 'teapot' }))).out).toEqual({ status: 418, body: { error: 'teapot' } });
    await expect(run(new Error('boom'))).rejects.toThrow('boom');
    const h = accountHarness({ now: T0 });
    const out = await budgetedOp(ctxFor({ ...h.env, ACCOUNTS: undefined }, T0), { memberId: 'm1', opId: op(1), kind: 'spend' }, async () => ({ statements: [], status: 200, response: {} }));
    expect(out).toEqual({ status: 503, body: { error: 'accounts are not configured' } });
  });
});

describe('the campaign byte boundary', () => {
  /** A campaign whose canonical text is exactly `total` bytes, found by padding the ledger. */
  const campaignOfBytes = (total: number): CampaignBody => {
    const make = (pad: number): CampaignBody => ({ ledger: { pad: 'x'.repeat(pad) }, brigade: emptyAccount(), tutorialDone: false });
    const base = utf8.encode(canonicalCampaign(make(0))).length;
    const body = make(total - base);
    expect(utf8.encode(canonicalCampaign(body)).length).toBe(total);
    return body;
  };

  it('campaignWrite takes exactly 262,144 bytes and refuses one more with 413', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    expect((await campaignWrite(h.db, 'm1', null, campaignOfBytes(CAMPAIGN_MAX), T0)).length).toBe(1);
    await expect(campaignWrite(h.db, 'm1', null, campaignOfBytes(CAMPAIGN_MAX + 1), T0)).rejects.toMatchObject({ status: 413, body: { error: 'too_large' } });
  });

  it('a conflict slot is kept when the wrapped slot is exactly 262,144 bytes, and held when it is one more', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    const pad = (n: number): CampaignBody => ({ ledger: { pad: 'x'.repeat(n) }, brigade: emptyAccount(), tutorialDone: false });
    const probe = await conflictSlot(h.db, 'm1', pad(1000), T0, 'conflict');
    const bytes = (probe.answer as { slot: { bytes: number } }).slot.bytes;
    const need = 1000 + (CAMPAIGN_MAX - bytes);
    const fits = await conflictSlot(h.db, 'm1', pad(need), T0, 'conflict');
    expect((fits.answer as { slot: { bytes: number } }).slot.bytes).toBe(CAMPAIGN_MAX);
    const over = await conflictSlot(h.db, 'm1', pad(need + 1), T0, 'conflict');
    expect(over.answer).toEqual({ held: true });
  });
});

describe('PUT campaign: what it refuses', () => {
  const put = (h: ReturnType<typeof accountHarness>, cookie: string, body: unknown, raw?: string) =>
    h.call('PUT', '/api/account/campaign', { cookie, ...(raw === undefined ? { body } : { rawBody: raw }) } as never);
  const good = { op_id: op(1), base: 0, ledger: {}, brigade: emptyAccount(), tutorialDone: false };
  const answer = async (r: Response) => [r.status, await r.json()] as const;

  it('413 for a body over the campaign cap, 400 op_id for no record or a bad op id, 400 body for a malformed campaign', async () => {
    const h = accountHarness({ now: T0 });
    const { cookie } = await seedWalletMember(h.db, 'm1', T0);
    expect(await answer(await put(h, cookie, null, JSON.stringify({ ...good, pad: 'x'.repeat(270_336 + 10) })))).toEqual([413, { error: 'too_large' }]);
    expect(await answer(await put(h, cookie, null, 'not json'))).toEqual([400, { error: 'op_id' }]);
    expect(await answer(await put(h, cookie, { ...good, op_id: 'nope' }))).toEqual([400, { error: 'op_id' }]);
    const bad: object[] = [{ base: 1.5 }, { base: -1 }, { base: '0' }, { ledger: 5 }, { brigade: 5 }, { tutorialDone: 'no' }];
    for (const over of bad) expect(await answer(await put(h, cookie, { ...good, ...over })), JSON.stringify(over)).toEqual([400, { error: 'body' }]);
    expect((await put(h, cookie, good)).status).toBe(200);
  });
});

describe('POST claim: what it refuses before it reads anything', () => {
  const claim = (h: ReturnType<typeof accountHarness>, cookie: string, over: object, raw?: string) =>
    h.call('POST', '/api/account/claim', {
      cookie,
      ...(raw === undefined ? { body: { op_id: op(1), device_id: 'dddddddd-0001-4ddd-8ddd-dddddddddddd', campaign: null, slots: [], wallet: {}, coupons: [], ...over } } : { rawBody: raw }),
    } as never);
  const answer = async (r: Response) => [r.status, await r.json()] as const;

  it('400 op_id for a body that is not a record or has a bad op id; 400 body for a bad device id', async () => {
    const h = accountHarness({ now: T0 });
    const { cookie } = await seedWalletMember(h.db, 'm1', T0);
    expect(await answer(await claim(h, cookie, {}, 'null'))).toEqual([400, { error: 'op_id' }]);
    expect(await answer(await claim(h, cookie, { op_id: 'nope' }))).toEqual([400, { error: 'op_id' }]);
    expect(await answer(await claim(h, cookie, { device_id: 'nope' }))).toEqual([400, { error: 'body' }]);
  });

  it('413 for a body over one mebibyte', async () => {
    const h = accountHarness({ now: T0 });
    const { cookie } = await seedWalletMember(h.db, 'm1', T0);
    const huge = JSON.stringify({ op_id: op(1), pad: 'x'.repeat(1_048_576 + 10) });
    expect(await answer(await claim(h, cookie, {}, huge))).toEqual([413, { error: 'too_large' }]);
  });

  it('a coupon id of 128 characters passes the shape check and 129 does not; the same for a slot id', async () => {
    const h = accountHarness({ now: T0 });
    const { cookie } = await seedWalletMember(h.db, 'm1', T0);
    const ok = await claim(h, cookie, { coupons: ['c'.repeat(128)] });
    expect(ok.status).toBe(200);
    expect(await answer(await claim(h, cookie, { op_id: op(2), device_id: 'dddddddd-0002-4ddd-8ddd-dddddddddddd', coupons: ['c'.repeat(129)] }))).toEqual([400, { error: 'body' }]);
    expect(await answer(await claim(h, cookie, { op_id: op(3), device_id: 'dddddddd-0003-4ddd-8ddd-dddddddddddd', slots: [{ id: 's'.repeat(129), slot: {} }] }))).toEqual([400, { error: 'body' }]);
    expect(await answer(await claim(h, cookie, { op_id: op(4), device_id: 'dddddddd-0004-4ddd-8ddd-dddddddddddd', slots: [{ id: '', slot: {} }] }))).toEqual([400, { error: 'body' }]);
  });
});
