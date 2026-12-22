/**
 * GH-2592 (from the R5 read of PR 2587, GH-2580 (2)): the routes read the stored ledger through `storedLedger`, its canonical
 * form, and these tests pin that WIRING route by route. `stored-ledger.test.ts` pins the helper; until now a route swapped back
 * to the raw column (`camp.body.ledger`) stayed green, because every row the Worker writes is already canonical.
 *
 * The world: a stored row this Worker would never write, whose `campaign.mission_results` holds `{ stars: 999 }` with none of
 * the fields a result needs (`roe`, `ticks`, `lost`). The canonical ledger drops that entry, so the member has 0 stars and
 * `breach_team` (gated at 12 stars, `data/units/kdf/breach_team.json`) is on sale. Read raw, the entry counts 999 stars and
 * the unit is EARNED, so it is not for sale: the same row then answers what the well-formed row (the control) answers.
 *
 * Pinned: the coin spend, the credit spend and the claim. The victory route's two reads, the coupon's and the reset's are
 * not: each meets only the completed-missions list, by membership, or is re-canonicalised before it is written or answered,
 * so no stored row makes the raw read answer differently (the PR's mutation table says which survive). The victory claim
 * rests on `data/campaign/world.json` gating regions and towns by `after_mission` alone: a `roe_rating_min` gate there would
 * read `roe.mission_ratings` (`conductAtLeast`), which the canonical ledger cleans, and the victory reads would then be
 * pinnable through it.
 */
import { units } from '@lions/data';
import { emptyAccount } from '@lions/economy';
import { describe, expect, it } from 'vitest';
import worker from '../index';
import { op } from './campaign-unreadable-kit';
import { accountHarness, seedWalletMember } from './test-kit';

/** Canonical: the entry is dropped (0 stars). Raw: 999 stars. */
const NON_CANONICAL = { 'campaign.mission_results': { x: { stars: 999 } } };
/** The control: the same 999 stars in a well-formed result, which the canonical ledger keeps. */
const WELL_FORMED = { 'campaign.mission_results': { x: { stars: 999, roe: 50, ticks: 1, lost: 0 } } };
type Ledger = typeof NON_CANONICAL | typeof WELL_FORMED;

let seq = 1;
async function world(ledger: Ledger, opts: { free?: number; credits?: boolean } = {}) {
  const h = accountHarness({ handler: (req, e) => worker.fetch(req, e) });
  const now = Date.now();
  const { cookie } = await seedWalletMember(h.db, 'm1', now, { free: opts.free ?? 0 });
  await h.db
    .prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', ?1, ?2, 10, 3, ?3)")
    .bind(JSON.stringify(ledger), JSON.stringify(emptyAccount()), now)
    .run();
  if (opts.credits === true) {
    await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
    await h.db
      .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 5000, 5000, '{}', '{}', '[]', '{}', '{}', '{}', 1, 1)")
      .run();
    await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 5000, '{}', 'seed', 'migrate')").run();
  }
  const post = (path: string, body: object) => h.call('POST', `/api/account/${path}`, { cookie, body: { op_id: op(seq++), ...body } });
  return { h, post };
}

describe('the routes read a non-canonical stored ledger through storedLedger (GH-2592, the PR 2587 read)', () => {
  it('the precondition: breach_team is gated at 12 stars and priced 850 credits (a drift fails here, by name)', () => {
    expect((units as Record<string, { unlock?: unknown }>).breach_team?.unlock).toEqual({ stars_min: 12, price: 850 });
  });

  it('the coin spend: breach_team is on sale and bought; read raw it is earned and refused closed', async () => {
    const control = await (await world(WELL_FORMED, { free: 100_000 })).post('spend', { item: 'unit', unitId: 'breach_team' });
    expect(control.status).toBe(409);
    expect(await control.json()).toMatchObject({ error: 'refused', reason: 'closed' });

    const { post } = await world(NON_CANONICAL, { free: 100_000 });
    const r = await post('spend', { item: 'unit', unitId: 'breach_team' });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { wallet: { entitlements: { units: object } } }).wallet.entitlements.units).toEqual({ breach_team: { free: true } });
  });

  it('the credit spend: breach_team is bought for its credits; read raw it is earned and refused closed', async () => {
    const control = await (await world(WELL_FORMED, { credits: true })).post('credits/spend', { item: 'unit', unitId: 'breach_team' });
    expect(control.status).toBe(409);
    expect(await control.json()).toMatchObject({ error: 'refused', reason: 'closed' });

    const { post } = await world(NON_CANONICAL, { credits: true });
    const r = await post('credits/spend', { item: 'unit', unitId: 'breach_team' });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ credits: { balance: 4150, unlocks: ['breach_team'] } }); // 850 credits
  });

  it('the claim (no campaign sent, so the stored one decides): breach_team is not carried for want of coins, not as closed', async () => {
    const wallet = { coins: { free: 0, paid: 0 }, entitlements: { units: { breach_team: { free: true } }, upgrades: {} } };
    const body = { device_id: 'dddddddd-0001-4ddd-8ddd-dddddddddddd', campaign: null, slots: [], wallet, coupons: [] };
    const notCarried = async (ledger: Ledger): Promise<unknown> => {
      const r = await (await world(ledger)).post('claim', body);
      expect(r.status).toBe(200);
      return ((await r.json()) as { notCarried: unknown }).notCarried;
    };
    expect(await notCarried(WELL_FORMED)).toEqual([{ ask: { item: 'unit', unitId: 'breach_team' }, reason: 'closed' }]);
    expect(await notCarried(NON_CANONICAL)).toEqual([{ ask: { item: 'unit', unitId: 'breach_team' }, reason: 'coins' }]);
  });
});
