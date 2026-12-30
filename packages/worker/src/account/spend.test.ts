import { emptyAccount, parseWorld, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it } from 'vitest';
import type { D1Like, D1Stmt } from '../d1';
import { handleAccount } from './routes';
import { accountHarness, racingD1, seedClaimCoupons, seedWalletMember, testCouponTable, TEST_COUPON_COIN_ID, TEST_COUPON_CREDIT_ID } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const [M1 = ''] = worldMissionIds(parseWorld(world));
const op = (n: number): string => `${String(n).padStart(8, '0')}-5555-4555-8555-555555555555`;
const CODE = 'TEST-CODE';
const TABLE = testCouponTable(CODE);
const COIN_ID = TEST_COUPON_COIN_ID;
const CREDIT_ID = TEST_COUPON_CREDIT_ID;

function setup(opts: { race?: number; beforeFirstBatch?: (db: D1Like) => Promise<void> } = {}) {
  let racing: ReturnType<typeof racingD1> | undefined;
  const h = accountHarness({
    now: T0,
    handler: (req, env) => {
      if (opts.race !== undefined) racing ??= racingD1(env.ACCOUNTS, opts.race, { arrivals: true });
      let db: D1Like = racing ?? env.ACCOUNTS;
      const hook = opts.beforeFirstBatch;
      if (hook !== undefined) {
        const inner = db;
        let fired = false;
        db = { ...inner, prepare: (q: string) => inner.prepare(q), batch: async (ss: D1Stmt[]) => { if (!fired) { fired = true; await hook(inner); } return inner.batch(ss); } };
      }
      return handleAccount(req, { ...env, ACCOUNTS: db }, T0, {
        fetch: async () => new Response('no', { status: 500 }),
        coupons: TABLE,
      });
    },
  });
  return { h, racing: () => racing };
}
type S = ReturnType<typeof setup>;

const post = (s: S, cookie: string, route: string, body: unknown) => s.h.call('POST', `/api/account/${route}`, { cookie, body });
const buy = (s: S, cookie: string, n: number, unitId: string, extra: object = {}) => post(s, cookie, 'spend', { op_id: op(n), item: 'unit', unitId, ...extra });
const redeem = (s: S, cookie: string, n: number, code = CODE) => post(s, cookie, 'coupon', { op_id: op(n), code });
const reset = (s: S, cookie: string, n: number) => post(s, cookie, 'reset-free', { op_id: op(n) });

const one = async <R>(s: S, sql: string): Promise<R> => (await s.h.db.prepare(sql).first<R>()) as R;
const freeOf = async (s: S) => (await one<{ free: number }>(s, 'SELECT free FROM wallet')).free;
const sumOf = async (s: S) => (await one<{ s: number }>(s, 'SELECT COALESCE(SUM(free_delta), 0) AS s FROM coin_journal')).s;
const journal = async (s: S) => (await s.h.db.prepare('SELECT kind, free_delta AS d, detail FROM coin_journal ORDER BY id').all<{ kind: string; d: number; detail: string }>()).results;
const brigadeOf = async (s: S) => JSON.parse((await one<{ brigade: string }>(s, 'SELECT brigade FROM campaign_state')).brigade) as { balance: number; coupons: string[] };
const seedCampaign = (s: S, brigade: object = emptyAccount(), ledger: object = {}) =>
  s.h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, updated_at) VALUES ('m1', ?1, ?2, 10, ?3)").bind(JSON.stringify(ledger), JSON.stringify(brigade), T0).run();

describe('POST spend', () => {
  it('the_server_prices_a_spend (A2-7)', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 1000 });
    // dozer_d9's unlock.price is 560 credits: coinPrice(560) = 60. The body claims coins 1 and price 1.
    const r = await buy(s, cookie, 1, 'dozer_d9', { coins: 1, price: 1, amount: 1 });
    expect(r.status).toBe(200);
    expect(await freeOf(s)).toBe(940);
    expect(((await r.json()) as { wallet: { free: number } }).wallet.free).toBe(940);
    expect((await journal(s)).slice(1)).toEqual([expect.objectContaining({ kind: 'unit', d: -60 })]);
    expect(await sumOf(s)).toBe(940);
    // A tier: dozer_d9 armour tier 1 costs 235 credits = 25 coins, kind 'tier'.
    const t = await post(s, cookie, 'spend', { op_id: op(2), item: 'tier', unitId: 'dozer_d9', track: 'armour', tier: 1 });
    expect(t.status).toBe(200);
    expect(await freeOf(s)).toBe(915);
    expect((await journal(s)).at(-1)).toEqual(expect.objectContaining({ kind: 'tier', d: -25 }));
    expect(await sumOf(s)).toBe(915);
  });

  it('no_double_spend (A2-24)', async () => {
    const s = setup({ race: 2 });
    // demo_squad (360 credits) and sniper_team (380) both cost 40 coins; the member holds exactly 40.
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 40 });
    const [a, b] = await Promise.all([buy(s, cookie, 1, 'demo_squad'), buy(s, cookie, 2, 'sniper_team')]);
    expect(s.racing()?.opened()).toBe(true);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = (a.status === 409 ? a : b);
    expect(['refused', 'busy']).toContain(((await loser.json()) as { error: string }).error);
    expect(await freeOf(s)).toBe(0);
    expect(await sumOf(s)).toBe(0);
    expect((await journal(s)).filter((j) => j.kind === 'unit')).toHaveLength(1);
  });

  it('refused_spend_writes_nothing', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 10 });
    const before = await journal(s);
    // inf_squad is the starting roster: nothing to sell. dozer_d9 is for sale, but 60 coins is more than 10.
    const closed = await buy(s, cookie, 1, 'inf_squad');
    expect([closed.status, await closed.json()]).toEqual([409, expect.objectContaining({ error: 'refused', reason: 'closed' })]);
    const nope = await buy(s, cookie, 2, 'no_such_unit');
    expect([nope.status, ((await nope.json()) as { reason: string }).reason]).toEqual([409, 'closed']);
    const short = await buy(s, cookie, 3, 'dozer_d9');
    expect([short.status, await short.json()]).toEqual([409, expect.objectContaining({ error: 'refused', reason: 'coins', wallet: expect.objectContaining({ free: 10 }) })]);
    expect(await journal(s)).toEqual(before);
    expect(await freeOf(s)).toBe(10);
    expect((await one<{ n: number }>(s, 'SELECT COUNT(*) AS n FROM account_op')).n).toBe(0);
  });

  // GH-1385 F3: the refusal reason of a TIER ask was never read. `coins` (the item is on sale, the wallet is short)
  // against `closed` (anything else) is decided by the lookup of the asked tier among the store's tier items.
  it('a short tier ask is refused `coins`; a tier that is not the next, or not an item at all, is `closed`', async () => {
    const s = setup();
    // 70 coins: the unit (60) is bought first, since a tier of a unit the member does not hold is not for sale at all.
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 70 });
    expect((await buy(s, cookie, 9, 'dozer_d9')).status).toBe(200);
    const tier = (n: number, ask: object) => post(s, cookie, 'spend', { op_id: op(n), item: 'tier', ...ask });
    const reason = async (r: Response) => [r.status, ((await r.json()) as { reason: string }).reason];
    // dozer_d9 armour tier 1 costs 25 coins (A2-7 above); the member holds 10 now.
    expect(await reason(await tier(1, { unitId: 'dozer_d9', track: 'armour', tier: 1 }))).toEqual([409, 'coins']);
    // Tier 2 is not the next rung, the track is not one the unit has, the unit does not exist: each is `closed`, not `coins`.
    expect(await reason(await tier(2, { unitId: 'dozer_d9', track: 'armour', tier: 2 }))).toEqual([409, 'closed']);
    expect(await reason(await tier(3, { unitId: 'dozer_d9', track: 'no_such_track', tier: 1 }))).toEqual([409, 'closed']);
    expect(await reason(await tier(4, { unitId: 'no_such_unit', track: 'armour', tier: 1 }))).toEqual([409, 'closed']);
    expect(await freeOf(s)).toBe(10);
    expect(await sumOf(s)).toBe(10);
  });

  it('a spend for a unit already bought is closed, and a malformed ask is a 400', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 1000 });
    expect((await buy(s, cookie, 1, 'dozer_d9')).status).toBe(200);
    const again = await buy(s, cookie, 2, 'dozer_d9');
    expect([again.status, ((await again.json()) as { reason: string }).reason]).toEqual([409, 'closed']);
    expect((await post(s, cookie, 'spend', { op_id: op(3), item: 'tier', unitId: 'dozer_d9', track: 'armour' })).status).toBe(400);
    expect((await post(s, cookie, 'spend', { op_id: op(4), item: 'gift', unitId: 'dozer_d9' })).status).toBe(400);
    expect(await sumOf(s)).toBe(940);
  });

  it('a spend racing another device\'s campaign write re-reads and re-prices against it (campaign guard)', async () => {
    // Another device's PUT lands between the spend's reads and its batch, and the new brigade already owns dozer_d9.
    const owned = JSON.stringify({ ...emptyAccount(), unlocks: ['dozer_d9'] });
    const s = setup({
      beforeFirstBatch: async (db) => {
        await db.prepare('UPDATE campaign_state SET brigade = ?1, revision = revision + 1').bind(owned).run();
      },
    });
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 1000 });
    await seedCampaign(s);
    const r = await buy(s, cookie, 1, 'dozer_d9');
    expect([r.status, ((await r.json()) as { reason: string }).reason]).toEqual([409, 'closed']);
    expect(await freeOf(s)).toBe(1000);
    expect((await journal(s)).filter((j) => j.kind === 'unit')).toHaveLength(0);
  });

  it('a retried spend answers the first answer and charges once', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 1000 });
    const a = await buy(s, cookie, 1, 'dozer_d9');
    const b = await buy(s, cookie, 1, 'dozer_d9');
    expect([b.status, await b.json()]).toEqual([200, await a.json()]);
    expect(await freeOf(s)).toBe(940);
  });
});

describe('POST coupon', () => {
  it('pays coins and credits in one batch, once, with the use rows', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 5 });
    const r = await post(s, cookie, 'coupon', { op_id: op(1), code: `  ${CODE} `, coins: 7, credits: 7 });
    const body = (await r.json()) as { result: string; ids: string[]; coins: number; credits: number; wallet: { free: number }; campaign: { brigade: { balance: number; coupons: string[] }; revision: number } };
    expect([r.status, body.result, body.coins, body.credits, body.wallet.free]).toEqual([200, 'ok', 100_000, 10_000, 100_005]);
    expect([...body.ids].sort()).toEqual([COIN_ID, CREDIT_ID].sort());
    expect(body.campaign.brigade.balance).toBe(10_000);
    expect([...body.campaign.brigade.coupons].sort()).toEqual([COIN_ID, CREDIT_ID].sort());
    expect(body.campaign.revision).toBe(1);
    expect(await freeOf(s)).toBe(100_005);
    expect(await sumOf(s)).toBe(100_005);
    expect((await journal(s)).at(-1)).toEqual(expect.objectContaining({ kind: 'coupon', d: 100_000 }));
    expect((await s.h.db.prepare('SELECT coupon_id FROM coupon_use ORDER BY coupon_id').all<{ coupon_id: string }>()).results.map((x) => x.coupon_id)).toEqual([COIN_ID, CREDIT_ID].sort());
  });

  it('an unknown code and a wrong-case code write no coins, no use rows and no campaign', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 5 });
    for (const [n, code] of [[1, 'nope'], [2, CODE.toLowerCase()]] as const) {
      const r = await redeem(s, cookie, n, code);
      expect([r.status, await r.json()]).toEqual([200, expect.objectContaining({ result: 'unknown', ids: [], coins: 0, credits: 0, campaign: null })]);
    }
    expect((await post(s, cookie, 'coupon', { op_id: op(3), code: 5 })).status).toBe(400);
    expect(await freeOf(s)).toBe(5);
    expect((await one<{ n: number }>(s, 'SELECT COUNT(*) AS n FROM coupon_use')).n).toBe(0);
    expect((await one<{ n: number }>(s, 'SELECT COUNT(*) AS n FROM campaign_state')).n).toBe(0);
  });

  it('a_coupon_is_once_per_member (A2-11)', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0);
    expect(((await (await redeem(s, cookie, 1)).json()) as { result: string }).result).toBe('ok');
    expect((await brigadeOf(s)).balance).toBe(10_000);
    const r = await reset(s, cookie, 2);
    expect(r.status).toBe(200);
    expect(await freeOf(s)).toBe(0);
    expect((await brigadeOf(s)).balance).toBe(0);
    const again = await redeem(s, cookie, 3);
    expect([again.status, await again.json()]).toEqual([200, expect.objectContaining({ result: 'used', coins: 0, credits: 0 })]);
    expect(await freeOf(s)).toBe(0);
    expect((await brigadeOf(s)).balance).toBe(0);
    expect(await sumOf(s)).toBe(0);
  });

  it('a claim that credited 800 leaves a top-up of 99,200 (A2-22)', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0);
    await seedClaimCoupons(s.h.db, 'm1', T0, [{ id: COIN_ID, credited: 800, capped: true }]);
    const r = await redeem(s, cookie, 1);
    const body = (await r.json()) as { result: string; coins: number; wallet: { free: number } };
    expect([body.result, body.coins, body.wallet.free]).toEqual(['ok', 99_200, 100_000]);
    expect(await freeOf(s)).toBe(100_000);
    expect(await sumOf(s)).toBe(100_000);
  });

  it('what a claim credited is counted per coupon: another coupon\'s claim does not lower this one\'s top-up (GH-2289, one read for all)', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0);
    await seedClaimCoupons(s.h.db, 'm1', T0, [{ id: 'another_code', credited: 70_000, capped: false }, { id: COIN_ID, credited: 800, capped: true }]);
    const r = await redeem(s, cookie, 1);
    const body = (await r.json()) as { result: string; coins: number };
    expect([body.result, body.coins]).toEqual(['ok', 99_200]);
  });

  it('a claim row has no effect once the real code paid (A2-23, used half)', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0);
    expect(((await (await redeem(s, cookie, 1)).json()) as { coins: number }).coins).toBe(100_000);
    await seedClaimCoupons(s.h.db, 'm1', T0 + 1, [{ id: COIN_ID, credited: 800, capped: true }], 'backfill');
    const again = await redeem(s, cookie, 2);
    expect(((await again.json()) as { result: string }).result).toBe('used');
    expect(await freeOf(s)).toBe(100_800);
    expect(await sumOf(s)).toBe(100_800);
  });

  it('claimed coins never go below zero: a claim that credited more than the grant tops up nothing', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0);
    await seedClaimCoupons(s.h.db, 'm1', T0, [{ id: COIN_ID, credited: 100_000, capped: false }]);
    await seedClaimCoupons(s.h.db, 'm1', T0 + 1, [{ id: COIN_ID, credited: 50, capped: false }], 'backfill');
    const r = await redeem(s, cookie, 1);
    const body = (await r.json()) as { result: string; coins: number; credits: number };
    expect([body.result, body.coins, body.credits]).toEqual(['ok', 0, 10_000]);
    expect(await freeOf(s)).toBe(100_050);
    expect(await sumOf(s)).toBe(100_050);
  });

  it('keeps an existing campaign and its ledger, and caps coins at MAX_COINS', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 950_000 });
    await seedCampaign(s, emptyAccount(), { 'campaign.flag': 1 });
    await s.h.db.prepare("UPDATE campaign_state SET revision = 4").run();
    const r = await redeem(s, cookie, 1);
    const body = (await r.json()) as { coins: number; wallet: { free: number }; campaign: { revision: number; ledger: object; brigade: { balance: number } } };
    expect([body.coins, body.wallet.free, body.campaign.revision, body.campaign.brigade.balance]).toEqual([50_000, 1_000_000, 5, 10_000]);
    expect(body.campaign.ledger).toEqual({ 'campaign.flag': 1 });
    expect(await sumOf(s)).toBe(1_000_000);
  });
});

describe('POST reset-free', () => {
  it('reset_keeps_the_lifetime_record', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 50 });
    const earn = JSON.stringify({ welcomed: true, campaignDone: false, backfilled: false, missions: { [M1]: { won: true, stars: 2 } } });
    await s.h.db.prepare("UPDATE wallet SET earn = ?1, earn_lifetime = ?1 WHERE member_id = 'm1'").bind(earn).run();
    await seedCampaign(s, { ...emptyAccount(), balance: 300 }, { 'campaign.flag': 1 });
    const r = await reset(s, cookie, 1);
    const body = (await r.json()) as { wallet: { free: number; earn: { missions: object; welcomed: boolean } }; campaign: { brigade: { balance: number }; ledger: object } };
    expect([r.status, body.wallet.free, body.wallet.earn.missions, body.wallet.earn.welcomed]).toEqual([200, 0, {}, false]);
    expect(body.campaign.brigade.balance).toBe(0);
    expect(body.campaign.ledger).toEqual({ 'campaign.flag': 1 });
    const row = await one<{ earn: string; earn_lifetime: string; free: number }>(s, 'SELECT earn, earn_lifetime, free FROM wallet');
    expect(JSON.parse(row.earn)).toEqual({ welcomed: false, campaignDone: false, backfilled: true, missions: {} });
    expect(row.earn_lifetime).toBe(earn);
    expect((await journal(s)).at(-1)).toEqual(expect.objectContaining({ kind: 'reset', d: -50 }));
    expect(await sumOf(s)).toBe(0);
    expect(await brigadeOf(s)).toEqual(emptyAccount());
  });

  it('a reset that moves no coins writes no journal row, and is still a whole reset', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0);
    const earn = JSON.stringify({ welcomed: true, campaignDone: false, backfilled: false, missions: { [M1]: { won: true, stars: 2 } } });
    await s.h.db.prepare("UPDATE wallet SET earn = ?1, earn_lifetime = ?1 WHERE member_id = 'm1'").bind(earn).run();
    await seedCampaign(s, { ...emptyAccount(), balance: 300 }, { 'campaign.flag': 1 });
    const r = await reset(s, cookie, 1);
    const body = (await r.json()) as { wallet: { free: number; revision: number }; campaign: { brigade: { balance: number } } };
    expect([r.status, body.wallet.free, body.wallet.revision, body.campaign.brigade.balance]).toEqual([200, 0, 1, 0]);
    expect(await journal(s)).toEqual([]);
    const row = await one<{ earn: string; earn_lifetime: string; revision: number }>(s, 'SELECT earn, earn_lifetime, revision FROM wallet');
    expect([JSON.parse(row.earn), row.earn_lifetime, row.revision]).toEqual([{ welcomed: false, campaignDone: false, backfilled: true, missions: {} }, earn, 1]);
    expect(await sumOf(s)).toBe(0);
  });

  it('with no campaign row it creates none and answers campaign null; coupon_use is untouched', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 9 });
    await s.h.db.prepare("INSERT INTO coupon_use VALUES ('m1','c1',?1)").bind(T0).run();
    const r = await reset(s, cookie, 1);
    expect([r.status, ((await r.json()) as { campaign: unknown }).campaign]).toEqual([200, null]);
    expect((await one<{ n: number }>(s, 'SELECT COUNT(*) AS n FROM campaign_state')).n).toBe(0);
    expect((await one<{ n: number }>(s, 'SELECT COUNT(*) AS n FROM coupon_use')).n).toBe(1);
    expect(await freeOf(s)).toBe(0);
    expect(await sumOf(s)).toBe(0);
  });

  it('a reset racing a campaign first creation re-reads and resets the brigade too (both-or-neither)', async () => {
    const racer = JSON.stringify({ ...emptyAccount(), balance: 300 });
    // Another device's first PUT lands between the reset's read (no campaign row) and its batch.
    const s = setup({
      beforeFirstBatch: async (db) => {
        await db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, updated_at) VALUES ('m1', '{}', ?1, 10, ?2)").bind(racer, T0).run();
      },
    });
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 50 });
    const r = await reset(s, cookie, 1);
    const body = (await r.json()) as { campaign: { brigade: { balance: number } } | null };
    expect([r.status, body.campaign?.brigade.balance]).toEqual([200, 0]);
    expect(await brigadeOf(s)).toEqual(emptyAccount());
    expect(await freeOf(s)).toBe(0);
    expect((await journal(s)).filter((j) => j.kind === 'reset')).toHaveLength(1);
  });
});

// GH-1385: the journal and the answers checked against what the database holds. Before this block the spend tests read a
// journal row's kind and delta only, and no test compared an answer's revision with the row's, so a journal row with no
// receipt, a unit row carrying a tier's detail, and an answer one revision off the wallet (the next guarded write's
// expected revision) all passed.
describe('what a spend, a coupon and a reset write and answer (GH-1385)', () => {
  const walletRev = async (s: S) => (await one<{ revision: number }>(s, 'SELECT revision FROM wallet')).revision;
  const campRev = async (s: S) => (await one<{ revision: number }>(s, 'SELECT revision FROM campaign_state')).revision;
  const details = async (s: S, kind: string) => (await journal(s)).filter((j) => j.kind === kind).map((j) => JSON.parse(j.detail) as Record<string, unknown>);

  it('a unit and a tier spend journal their own detail and receipt, and answer the wallet row\'s revision', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 1000 });
    const u = (await (await buy(s, cookie, 1, 'dozer_d9')).json()) as { wallet: { revision: number } };
    expect(u.wallet.revision).toBe(await walletRev(s));
    expect(await details(s, 'unit')).toEqual([
      { unitId: 'dozer_d9', receipt: expect.objectContaining({ kind: 'unit', unitId: 'dozer_d9', coins: { free: 60, paid: 0 }, credits: 560 }) },
    ]);
    const t = (await (await post(s, cookie, 'spend', { op_id: op(2), item: 'tier', unitId: 'dozer_d9', track: 'armour', tier: 1 })).json()) as { wallet: { revision: number } };
    expect(t.wallet.revision).toBe(await walletRev(s));
    expect(await details(s, 'tier')).toEqual([
      { unitId: 'dozer_d9', track: 'armour', tier: 1, receipt: expect.objectContaining({ kind: 'tier', unitId: 'dozer_d9', track: 'armour', tier: 1, coins: { free: 25, paid: 0 } }) },
    ]);
  });

  it('a refused spend answers the unchanged wallet row\'s revision', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 10 });
    const r = (await (await buy(s, cookie, 1, 'dozer_d9')).json()) as { reason: string; wallet: { revision: number } };
    expect(r.reason).toBe('coins');
    expect(r.wallet.revision).toBe(await walletRev(s));
  });

  it('a coupon journals its coupon receipt, answers both rows\' revisions, and a first campaign has the tutorial still to do', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 5 });
    const r = (await (await redeem(s, cookie, 1)).json()) as { wallet: { revision: number }; campaign: { revision: number } };
    expect(r.wallet.revision).toBe(await walletRev(s));
    expect(r.campaign.revision).toBe(await campRev(s));
    const [d] = await details(s, 'coupon');
    expect(d).toEqual({ couponIds: expect.arrayContaining([COIN_ID]), receipt: expect.objectContaining({ kind: 'coupon', coins: { free: 100_000, paid: 0 } }) });
    expect((await one<{ t: number }>(s, 'SELECT tutorial_done AS t FROM campaign_state')).t).toBe(0);
  });

  it('a coupon whose coins a claim already paid writes no coupon row and leaves the wallet revision', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0);
    await seedClaimCoupons(s.h.db, 'm1', T0, [{ id: COIN_ID, credited: 100_000, capped: false }]);
    const before = await walletRev(s);
    const r = (await (await redeem(s, cookie, 1)).json()) as { coins: number; wallet: { revision: number } };
    expect(r.coins).toBe(0);
    expect(await details(s, 'coupon')).toEqual([]);
    expect(await walletRev(s)).toBe(before);
    expect(r.wallet.revision).toBe(before);
  });

  it('a reset answers both rows\' revisions', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0, { free: 50 });
    await seedCampaign(s, { ...emptyAccount(), balance: 300 });
    await s.h.db.prepare('UPDATE campaign_state SET revision = 4').run();
    const r = (await (await reset(s, cookie, 1)).json()) as { wallet: { revision: number }; campaign: { revision: number } };
    expect(r.wallet.revision).toBe(await walletRev(s));
    expect(r.campaign.revision).toBe(5);
    expect(await campRev(s)).toBe(5);
  });
});
