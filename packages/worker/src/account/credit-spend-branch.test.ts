/**
 * GH-1680 C4 with the branch switch FLIPPED OPEN (`vi.mock` of the one module that holds it, as `branch-coin.test.ts`
 * does): `credits/spend` reads `pick` only here, and a run onto the Lavi's branched firepower 3 (950 credits, its last
 * tier) buys exactly the branch named. `credit-spend.test.ts` holds the switch as shipped: the pick is never read.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { BRANCHES_OPEN } = await import('@lions/data/branches-open');
const { handleAccount } = await import('./routes');
const { accountHarness, seedWalletMember, setWalletEntitlements } = await import('./test-kit');

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-6666-4666-8666-666666666666`;

async function setup(picks: object = {}) {
  const h = accountHarness({ now: T0, handler: (req, env) => handleAccount(req, env, T0, { fetch: async () => new Response('no', { status: 500 }) }) });
  const { cookie } = await seedWalletMember(h.db, 'm1', T0, { free: 5000 });
  await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  await h.db
    .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 2000, 2000, '{}', '{}', '[\"mbt_lavi\"]', ?1, ?2, '{}', 1, 1)")
    .bind(JSON.stringify({ mbt_lavi: { firepower: 2 } }), JSON.stringify(picks))
    .run();
  await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 2000, '{}', 'seed', 'migrate')").run();
  const buy = (body: object) => h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(), item: 'tier', unitId: 'mbt_lavi', track: 'firepower', to: 3, ...body } });
  const coin = (body: object) => h.call('POST', '/api/account/spend', { cookie, body: { op_id: op(), item: 'tier', unitId: 'mbt_lavi', track: 'firepower', tier: 3, ...body } });
  const row = async () => h.db.prepare('SELECT balance, upgrades, picks FROM brigade_state').first<{ balance: number; upgrades: string; picks: string }>();
  return { h, buy, coin, row };
}

describe('credits/spend onto a branched tier (the switch flipped open)', () => {
  it("the flip reached this Worker's read of the switch", () => {
    expect(BRANCHES_OPEN).toBe(true);
  });

  it('buys the branch named, writes its pick, and journals it; with no pick, or a pick not 1 or 2, it sells nothing', async () => {
    const s = await setup();
    expect((await s.buy({})).status).toBe(409);
    expect((await s.buy({ pick: 3 })).status).toBe(400);
    const r = await s.buy({ pick: 2 });
    expect(r.status).toBe(200);
    expect(await s.row()).toEqual({ balance: 1050, upgrades: '{"mbt_lavi":{"firepower":3}}', picks: '{"mbt_lavi":{"firepower":2}}' });
    const j = await s.h.db.prepare("SELECT detail FROM credit_journal WHERE kind = 'spend'").first<{ detail: string }>();
    expect(JSON.parse(String(j?.detail))).toEqual({ item: 'tier', unitId: 'mbt_lavi', track: 'firepower', from: 3, to: 3, price: 950, pick: 2 });
  });

  it('a credit branch held on the server refuses the coin Buy of the OTHER branch: the coin spend reads its tiers and picks from brigade_state', async () => {
    // brigade_state holds the Lavi's firepower 3 on branch 1; the campaign row (none here) says nothing. The coin wallet
    // holds the Lavi at firepower 2, so the coins' own next tier is 3. Reading the campaign brigade, the coin Buy of
    // branch 2 would land and the two stores would hold different branches (hole 3).
    const s = await setup({ mbt_lavi: { firepower: 1 } });
    await s.h.db.prepare("UPDATE brigade_state SET upgrades = '{\"mbt_lavi\":{\"firepower\":3}}'").run();
    await setWalletEntitlements(s.h.db, 'm1', { units: { mbt_lavi: { free: true } }, upgrades: { mbt_lavi: { firepower: { tier: 2, paidTiers: 0 } } } });
    const r = await s.coin({ branch: 2 });
    expect(r.status).toBe(409);
    const free = await s.h.db.prepare('SELECT free FROM wallet').first<{ free: number }>();
    expect(free?.free).toBe(5000);
  });
});
