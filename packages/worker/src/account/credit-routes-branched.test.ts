/**
 * GH-1680 C5 with the branch switch FLIPPED OPEN (`vi.mock` of the one module that holds it, as branch-move.test.ts does):
 * the slice's hole-1 test, and Switch and Return on `brigade_state`. `BRANCHES_OPEN` stays false in the shipped build, so the
 * branch routes are unregistered there (branch-move-closed.test.ts); their code paths are what is tested here.
 * Literals: the Lavi's firepower forks at tier 3 and its branched tier costs 950 credits.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { BRANCHES_OPEN } = await import('@lions/data/branches-open');
const { accountHarness, seedWalletMember } = await import('./test-kit');
const { handleAccount } = await import('./routes');

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-b5b5-4b5b-8b5b-b5b5b5b5b5b5`;

interface Seed {
  balance: number;
  tier: number;
  picks: Record<string, Record<string, number>>;
  legacy: Record<string, Record<string, true>>;
}
async function setup(o: Seed) {
  const h = accountHarness({ now: T0, handler: (req, env, at) => handleAccount(req, env, at, { fetch: async () => new Response('no', { status: 500 }) }) });
  const { cookie } = await seedWalletMember(h.db, 'm1', T0, { free: 200 });
  const upgrades = { mbt_lavi: { firepower: o.tier } };
  await h.db
    .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', ?1, 2000, '{}', '{}', '[]', ?2, ?3, ?4, 1, 1)")
    .bind(o.balance, JSON.stringify(upgrades), JSON.stringify(o.picks), JSON.stringify(o.legacy))
    .run();
  if (o.balance > 0) await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', ?1, '{}', 'seed', 'migrate')").bind(o.balance).run();
  const brigade = { version: 3, balance: o.balance, earned_total: 2000, paid: {}, campaign_paid: {}, unlocks: [], upgrades, picks: o.picks, legacy: o.legacy, grants: [{ source: 'earned', amount: 2000, missionId: 'beit_sahwan_1_outskirts', at: 1 }], coupons: [] };
  await h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 1, 1)").bind(JSON.stringify(brigade)).run();
  await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  return { h, cookie };
}
type H = Awaited<ReturnType<typeof setup>>['h'];

const KEYS = ['balance', 'upgrades', 'picks', 'legacy'] as const;
const pick = (o: Record<string, unknown>) => Object.fromEntries(KEYS.map((k) => [k, o[k]]));
async function row(h: H) {
  const r = (await h.db.prepare("SELECT balance, upgrades, picks, legacy, revision FROM brigade_state WHERE member_id = 'm1'").first<Record<string, unknown>>()) as Record<string, unknown>;
  return { balance: r.balance, upgrades: JSON.parse(String(r.upgrades)) as unknown, picks: JSON.parse(String(r.picks)) as unknown, legacy: JSON.parse(String(r.legacy)) as unknown, revision: r.revision };
}
const mirror = async (h: H) => JSON.parse(((await h.db.prepare("SELECT brigade FROM campaign_state WHERE member_id = 'm1'").first<{ brigade: string }>()) as { brigade: string }).brigade) as Record<string, unknown>;
const campRev = async (h: H) => ((await h.db.prepare("SELECT revision FROM campaign_state WHERE member_id = 'm1'").first<{ revision: number }>()) as { revision: number }).revision;
const sum = async (h: H) => ((await h.db.prepare("SELECT COALESCE(SUM(delta), 0) AS n FROM credit_journal WHERE member_id = 'm1'").first<{ n: number }>()) as { n: number }).n;
const put = async (h: H, cookie: string, tier: number) => {
  // An older build's body: the tier, and no picks or markers at all (the strip GH-1384 §4.4 guarded against).
  const brigade = { version: 2, balance: 0, earned_total: 2000, paid: {}, campaign_paid: {}, unlocks: [], upgrades: { mbt_lavi: { firepower: tier } }, grants: [{ source: 'earned', amount: 2000, missionId: 'beit_sahwan_1_outskirts', at: 1 }], coupons: [] };
  const r = await h.call('PUT', '/api/account/campaign', { cookie, body: { op_id: op(), base: await campRev(h), ledger: {}, brigade, tutorialDone: false } });
  expect(r.status).toBe(200);
  return ((await r.json()) as { campaign: { brigade: Record<string, unknown> } }).campaign.brigade;
};

describe('hole 1, branched (the slice falsification of GH-1680 C5)', () => {
  it('the flip reached the Worker', () => {
    expect(BRANCHES_OPEN).toBe(true);
  });

  const cases: { name: string; picks: Seed['picks']; legacy: Seed['legacy'] }[] = [
    { name: 'a fresh branch (pick 2, no marker)', picks: { mbt_lavi: { firepower: 2 } }, legacy: {} },
    { name: 'a legacy tier (pick 1 and its marker)', picks: { mbt_lavi: { firepower: 1 } }, legacy: { mbt_lavi: { firepower: true } } },
  ];
  for (const c of cases) {
    it(`PUT drops the tier, then PUT re-adds it: ${c.name} is unchanged in the row, the mirror and the answer`, async () => {
      const { h, cookie } = await setup({ balance: 0, tier: 3, picks: c.picks, legacy: c.legacy });
      const before = await row(h);
      const want = { balance: 0, upgrades: { mbt_lavi: { firepower: 3 } }, picks: c.picks, legacy: c.legacy };
      expect(pick(await put(h, cookie, 2))).toEqual(want);
      expect(pick(await put(h, cookie, 3))).toEqual(want);
      expect(await row(h)).toEqual(before);
      expect(pick(await mirror(h))).toEqual(want);
    });
  }
});

describe('Switch and Return write brigade_state through the one writer (GH-1680 C5)', () => {
  it('Return refunds 950 credits as one refund row; the row drops to tier 2 with no pick or marker; the mirror follows', async () => {
    const { h, cookie } = await setup({ balance: 0, tier: 3, picks: { mbt_lavi: { firepower: 1 } }, legacy: { mbt_lavi: { firepower: true } } });
    const r = await h.call('POST', '/api/account/branch/return', { cookie, body: { op_id: op(), unitId: 'mbt_lavi', track: 'firepower' } });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { creditsRow: unknown }).creditsRow).toMatchObject({ balance: 950, upgrades: { mbt_lavi: { firepower: 2 } }, revision: 2 });
    const after = await row(h);
    expect(after).toEqual({ balance: 950, upgrades: { mbt_lavi: { firepower: 2 } }, picks: {}, legacy: {}, revision: 2 });
    const rows = (await h.db.prepare("SELECT kind, delta, detail FROM credit_journal WHERE op_id != 'seed'").all<{ kind: string; delta: number; detail: string }>()).results;
    expect(rows.map((x) => ({ ...x, detail: JSON.parse(x.detail) as unknown }))).toEqual([{ kind: 'refund', delta: 950, detail: { unitId: 'mbt_lavi', track: 'firepower', tier: 3 } }]);
    expect(await sum(h)).toBe(950);
    expect(pick(await mirror(h))).toEqual(pick(after));
  });

  it('Switch moves the pick and clears the marker, with no journal row; the mirror follows', async () => {
    const { h, cookie } = await setup({ balance: 100, tier: 3, picks: { mbt_lavi: { firepower: 1 } }, legacy: { mbt_lavi: { firepower: true } } });
    const r = await h.call('POST', '/api/account/branch/switch', { cookie, body: { op_id: op(), unitId: 'mbt_lavi', track: 'firepower' } });
    expect(r.status).toBe(200);
    const after = await row(h);
    expect(after).toEqual({ balance: 100, upgrades: { mbt_lavi: { firepower: 3 } }, picks: { mbt_lavi: { firepower: 2 } }, legacy: {}, revision: 2 });
    expect((await h.db.prepare("SELECT COUNT(*) AS n FROM credit_journal WHERE op_id != 'seed'").first<{ n: number }>())?.n).toBe(0);
    expect(pick(await mirror(h))).toEqual(pick(after));
  });
});
