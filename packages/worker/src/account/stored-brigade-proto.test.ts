// GH-2573 (follow-up to GH-2557): a campaign row stored before GH-2557 can hold a brigade whose `upgrades` names an
// inherited member (`constructor`) as an own key. The spend, coupon and claim routes read that row; none may write onto
// the Object function, or any built-in, while doing so. The probe name is unique to this file and removed after each test.
import { afterEach, describe, expect, it } from 'vitest';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const PROBE = 'rl_probe_stored';
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-2573-4573-8573-257325732573`;
const dev = (n: number): string => `dddddddd-${String(n).padStart(4, '0')}-4ddd-8ddd-dddddddddddd`;

/** What the Object function, the prototype and a fresh object read for the probe: all must be undefined. */
const leaked = (): unknown[] => [Reflect.get(Object, PROBE), Reflect.get(Object.prototype, PROBE), Reflect.get({}, PROBE)];

/** The row as GH-2557's dev stored it: `migrateUpgrades` kept `constructor` as an own `upgrades` key. */
const POISONED = JSON.stringify({
  version: 2, balance: 0, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [],
  upgrades: { constructor: { [PROBE]: 2 }, mbt_lavi: { armour: 1 } }, grants: [], coupons: [],
});

async function member() {
  const h = accountHarness({ now: T0, handler: (req, env, at) => handleAccount(req, env, at, { fetch: async () => new Response('no', { status: 500 }) }) });
  const { cookie } = await seedWalletMember(h.db, 'm1', T0, { free: 5000 });
  await h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 1, 1)").bind(POISONED).run();
  return { h, cookie };
}

afterEach(() => {
  Reflect.deleteProperty(Object, PROBE);
  Reflect.deleteProperty(Object.prototype, PROBE);
});

describe('a stored brigade naming an inherited member writes onto no built-in (GH-2573)', () => {
  it('precondition: the row is stored with `constructor` as an own upgrades key', async () => {
    const { h } = await member();
    const row = await h.db.prepare("SELECT brigade FROM campaign_state WHERE member_id = 'm1'").first<{ brigade: string }>();
    expect(Object.hasOwn((JSON.parse(row?.brigade ?? '{}') as { upgrades: object }).upgrades, 'constructor')).toBe(true);
  });

  it('a coin spend reads the row and leaves the Object function alone', async () => {
    const { h, cookie } = await member();
    const r = await h.call('POST', '/api/account/spend', { cookie, body: { op_id: op(), item: 'unit', unitId: 'dozer_d9' } });
    expect(r.status).toBeLessThan(500);
    expect(leaked()).toEqual([undefined, undefined, undefined]);
  });

  it('a coupon redeem reads the row and leaves the Object function alone', async () => {
    const { h, cookie } = await member();
    const r = await h.call('POST', '/api/account/coupon', { cookie, body: { op_id: op(), code: 'NOT-A-CODE' } });
    expect(r.status).toBeLessThan(500);
    expect(leaked()).toEqual([undefined, undefined, undefined]);
  });

  it('a claim with no campaign of its own prices against the stored row and leaves the Object function alone', async () => {
    const { h, cookie } = await member();
    const wallet = { coins: { free: 1_000_000, paid: 0 }, entitlements: { units: { dozer_d9: { free: true } }, upgrades: {} } };
    const r = await h.call('POST', '/api/account/claim', { cookie, body: { op_id: op(), device_id: dev(1), campaign: null, slots: [], wallet, coupons: [] } });
    expect(r.status).toBeLessThan(500);
    expect(leaked()).toEqual([undefined, undefined, undefined]);
  });
});
