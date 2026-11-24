/**
 * GH-1680 C10 with the branch switch FLIPPED OPEN (`vi.mock`, as `branch-settle.test.ts` does): hole 3 across a claim the
 * split no longer seeds. A member with NO row and a stored campaign whose Lavi firepower is at its branched tier on pick 1:
 * a device whose coin wallet holds that tier on branch 2 (and whose own brigade stops at tier 2) claims. The claim prices the device's coin entitlements against what
 * the seed WILL hold (`seedPreview`: pick 1), so the branch-2 tier is not carried, and the settle seeds pick 1, agreeing with
 * the wallet. Priced against the device's brigade instead (the mutation), the claim carries it and the settle's alignment
 * would hand the credit tier a free Switch to branch 2.
 * Literals: the Lavi's firepower forks at tier 3.
 */
import { worldMissionIds, parseWorld } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { BRANCHES_OPEN } = await import('@lions/data/branches-open');
const { accountHarness, seedWalletMember, setWalletEntitlements } = await import('./test-kit');
const { handleAccount } = await import('./routes');

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-cacb-4cac-8cac-cacacacacaca`;
const U = 'mbt_lavi';
const T = 'firepower';
const ids = worldMissionIds(parseWorld(world));
const ledger = {
  'campaign.completed_missions': ids,
  'campaign.mission_results': Object.fromEntries(ids.map((id) => [id, { stars: 3, roe: 0, ticks: 0, lost: 0 }])),
};
const brigadeOf = (picks: object, legacy: object, tier = 3) => ({
  version: 3, balance: 0, earned_total: 2000, paid: {}, campaign_paid: {}, unlocks: [U], upgrades: { [U]: { [T]: tier } }, picks, legacy,
  grants: [{ source: 'earned', amount: 2000, missionId: 'beit_sahwan_1_outskirts', at: 1 }], coupons: [],
});

async function setup() {
  const h = accountHarness({ now: T0, handler: (req, env, at) => handleAccount(req, env, at, { fetch: async () => new Response('no', { status: 500 }) }) });
  const { cookie } = await seedWalletMember(h.db, 'm1', T0);
  await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  await h.db
    .prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', ?1, ?2, 10, 1, 1)")
    .bind(JSON.stringify(ledger), JSON.stringify(brigadeOf({ [U]: { [T]: 1 } }, { [U]: { [T]: true } })))
    .run();
  await setWalletEntitlements(h.db, 'm1', { units: { [U]: { free: true } }, upgrades: { [U]: { [T]: { tier: 2, paidTiers: 0 } } } });
  return { h, cookie };
}
type H = Awaited<ReturnType<typeof setup>>['h'];
const walletTier = async (h: H) => (JSON.parse(((await h.db.prepare('SELECT entitlements FROM wallet').first<{ entitlements: string }>()) as { entitlements: string }).entitlements) as { upgrades: Record<string, Record<string, { tier: number; branch?: number }>> }).upgrades[U]?.[T];
const picks = async (h: H) => JSON.parse(((await h.db.prepare("SELECT picks FROM brigade_state WHERE member_id = 'm1'").first<{ picks: string }>()) as { picks: string }).picks) as unknown;

describe('hole 3 across a claim that seeds nothing (GH-1680 C10)', () => {
  it('the flip reached the Worker', () => {
    expect(BRANCHES_OPEN).toBe(true);
  });

  it("a device's branch-2 coin tier is not carried against a stored pick 1, and the settle seeds pick 1", async () => {
    const { h, cookie } = await setup();
    const device = { coins: { free: 1_000_000, paid: 0 }, entitlements: { units: { [U]: { free: true } }, upgrades: { [U]: { [T]: { tier: 3, paidTiers: 0, branch: 2 } } } } };
    const r = await h.call('POST', '/api/account/claim', {
      cookie,
      body: { op_id: op(), device_id: op(), campaign: { ledger, brigade: brigadeOf({}, {}, 2), tutorialDone: true }, slots: [], wallet: device, coupons: [] },
    });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { carried: { tier?: number; branch?: number }[]; notCarried: { ask: { tier?: number; branch?: number }; reason: string }[]; earned: number };
    // Not vacuous: the claim had coins to spend (the ledger proves every mission), and it was asked for the branch-2 tier.
    expect(body.earned).toBeGreaterThan(0);
    expect(body.notCarried).toContainEqual({ ask: { item: 'tier', unitId: U, track: T, tier: 3, branch: 2 }, reason: 'closed' });
    expect(body.carried.filter((a) => a.tier === 3)).toEqual([]);
    expect(await walletTier(h)).toEqual({ tier: 2, paidTiers: 0 });
    const s = await h.call('POST', '/api/account/credits/settle', { cookie, body: { op_id: op() } });
    expect(s.status).toBe(200);
    expect(await picks(h)).toEqual({ [U]: { [T]: 1 } });
    // The settle's own answer is its row.
    expect(((await s.json()) as { credits: { picks: unknown } }).credits.picks).toEqual({ [U]: { [T]: 1 } });
  });
});
