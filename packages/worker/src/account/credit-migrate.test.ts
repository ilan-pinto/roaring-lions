/**
 * GH-1680 C6: the one-time credits migrate on the Worker (the approved design §4; rulings Q3, Q4, Q5), behind
 * `flags.credits`. A member with no `brigade_state` row is seeded inside the first route that needs one (the lazy seed,
 * from `campaign_state.brigade`) or by a claim (from the campaign that becomes theirs), with exactly one `migrate` row.
 *
 * Every oracle is a literal read off the data, never the code under test: M1 `beit_sahwan_breach` ceiling 220 (full facts
 * price 220, 2 stars), M2 `beit_sahwan_1_recon` ceiling 310 (`credit_bounds.json`); `recon_drone` unlock 220,
 * `sniper_team` 380, `inf_squad` armour tiers 115, 175 (the unit JSON); the test coupon grants 10,000 credits
 * (`testCouponTable`).
 */
import { canonicalCampaign, parseWorld, worldMissionIds, type CampaignBody } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it } from 'vitest';
import type { D1Like, D1Stmt } from '../d1';
import { digestOf } from './campaign';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember, testCouponTable, TEST_COUPON_CREDIT_ID } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const MIN = 120_000;
const [M1 = '', M2 = ''] = worldMissionIds(parseWorld(world));
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-c6c6-4c6c-8c6c-c6c6c6c6c6c6`;
const dev = (n: number): string => `dddddddd-${String(n).padStart(4, '0')}-4ddd-8ddd-dddddddddddd`;
const FULL1 = { carrying: 0, fielded: 9, lost: 0, roe: 100 }; // M1: 220 credits, 2 stars
const CODE = 'C6-TEST-CODE';

function setup(race?: (db: D1Like) => Promise<void>) {
  const clock = { now: T0 };
  let fired = false;
  const h = accountHarness({
    now: T0,
    handler: (req, env) =>
      handleAccount(req, race === undefined ? env : { ...env, ACCOUNTS: hooked(env.ACCOUNTS) }, clock.now, {
        fetch: async () => new Response('no', { status: 500 }),
        minWinSeconds: { [M1]: 60, [M2]: 60 },
        coupons: testCouponTable(CODE),
      }),
  });
  function hooked(inner: D1Like): D1Like {
    return {
      ...inner,
      prepare: (q: string) => inner.prepare(q),
      batch: async (ss: D1Stmt[]) => {
        if (!fired && race !== undefined && ss.length > 2) {
          fired = true;
          await race(inner);
        }
        return inner.batch(ss);
      },
    };
  }
  return { h, clock };
}
type S = ReturnType<typeof setup>;

const setFlag = (s: S, value: string) =>
  s.h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', ?1, 1) ON CONFLICT (name) DO UPDATE SET value = ?1").bind(value).run();
const earned = (missionId: string, amount: number) => ({ source: 'earned', amount, missionId, at: 1 });
const brigadeOf = (o: Record<string, unknown>) => ({ version: 2, balance: 0, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, grants: [], coupons: [], ...o });
/** A member, and (unless `brigade` is null) a stored campaign whose brigade is the device-written, client-trusted one. */
async function member(s: S, brigade: object | null, opts: { open?: boolean } = {}): Promise<string> {
  const { cookie } = await seedWalletMember(s.h.db, 'm1', T0);
  if (brigade !== null) {
    await s.h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 1, 1)").bind(JSON.stringify(brigade)).run();
  }
  if (opts.open !== false) await setFlag(s, 'open');
  return cookie;
}

const q = async (s: S, sql: string) => (await s.h.db.prepare(sql).all()).results;
const first = async <R>(s: S, sql: string) => (await s.h.db.prepare(sql).first<R>()) as R;
const CREDIT_KEYS = ['balance', 'earned_total', 'paid', 'campaign_paid', 'unlocks', 'upgrades'] as const;
const pick = (o: Record<string, unknown>) => Object.fromEntries(CREDIT_KEYS.map((k) => [k, o[k]]));
async function row(s: S) {
  const r = await first<Record<string, unknown> | null>(s, "SELECT * FROM brigade_state WHERE member_id = 'm1'");
  if (r === null) return null;
  const parse = (k: string) => JSON.parse(String(r[k])) as unknown;
  return { balance: r.balance, earned_total: r.earned_total, paid: parse('paid'), campaign_paid: parse('campaign_paid'), unlocks: parse('unlocks'), upgrades: parse('upgrades'), revision: r.revision as number };
}
const migrates = async (s: S) =>
  (await q(s, "SELECT kind, delta, detail, nonce FROM credit_journal WHERE member_id = 'm1' AND kind = 'migrate' ORDER BY id")).map((r) => ({
    ...(r as object),
    detail: JSON.parse(String((r as { detail: string }).detail)) as unknown,
  }));
const rawMirror = async (s: S) => JSON.parse((await first<{ brigade: string }>(s, "SELECT brigade FROM campaign_state WHERE member_id = 'm1'")).brigade) as Record<string, unknown>;
const state = async (s: S, cookie: string) =>
  (await (await s.h.call('GET', '/api/account/state', { cookie })).json()) as { campaign: { brigade: Record<string, unknown>; revision: number } | null; credits?: unknown };
const campRev = async (s: S) => (await first<{ revision: number } | null>(s, "SELECT revision FROM campaign_state WHERE member_id = 'm1'"))?.revision ?? 0;
/** C-1 and the rollback mirror: the balance is the journal's sum, and the stored column AND the canonical read `GET state`
 *  answers (which bounds a balance by its grants) both equal the row. */
async function mirrored(s: S, cookie: string, what: string): Promise<void> {
  const r = await row(s);
  expect(r, `${what}: a row`).not.toBeNull();
  const want = pick(r as Record<string, unknown>);
  expect(pick(await rawMirror(s)), `${what}: campaign_state.brigade`).toEqual(want);
  const c = (await state(s, cookie)).campaign;
  expect(c === null ? null : pick(c.brigade), `${what}: GET state campaign.brigade`).toEqual(want);
  const sum = (await first<{ n: number }>(s, "SELECT COALESCE(SUM(delta), 0) AS n FROM credit_journal WHERE member_id = 'm1'")).n;
  expect(r?.balance, `${what}: SUM(delta)`).toBe(sum);
}

const FORGED = brigadeOf({ balance: 50_000, earned_total: 50_000, unlocks: ['mbt_lavi'], grants: [earned(M1, 50_000)] });
const put = async (s: S, cookie: string, brigade: object = FORGED) =>
  s.h.call('PUT', '/api/account/campaign', { cookie, body: { op_id: op(), base: await campRev(s), ledger: {}, brigade, tutorialDone: true } });
async function win(s: S, cookie: string, o: { campaign?: boolean; mission?: string; credit?: object; stars?: number } = {}) {
  const startId = op();
  expect((await s.h.call('POST', '/api/account/mission/start', { cookie, body: { op_id: startId, missionId: o.mission ?? M1 } })).status).toBe(200);
  s.clock.now += MIN;
  const r = await s.h.call('POST', '/api/account/victory', {
    cookie,
    body: { op_id: op(), missionId: o.mission ?? M1, stars: o.stars ?? 2, start: startId, base: await campRev(s), campaign: o.campaign === false ? null : { ledger: {}, brigade: FORGED, tutorialDone: true }, credit: o.credit ?? FULL1 },
  });
  expect(r.status).toBe(200);
  return (await r.json()) as { campaign: { brigade: Record<string, unknown>; revision: number } | null; credits: { granted: number; balance: number } };
}
/** A row beside NO campaign row, with its one `migrate` row (C-1 holds): since the C6 review no route makes this (a seed
 *  needs a source, and a claim's seed stores its campaign), so it is set up by hand for the backstops that guard it. */
async function bareRow(s: S, balance = 0): Promise<void> {
  await s.h.db.batch([
    s.h.db.prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', ?1, ?1, '{}', '{}', '[]', '{}', '{}', '{}', 1, 1)").bind(balance),
    s.h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', ?1, '{}', 'by-hand', 'migrate')").bind(balance),
  ]);
}
const D310 = { ledger: {}, brigade: brigadeOf({ balance: 310, earned_total: 310, grants: [earned(M2, 310)] }), tutorialDone: false };
/** Where a device's credits went: the row's balance, and the `claim` slots' balances. */
async function kept(s: S): Promise<{ row: number | null; slots: number[] }> {
  const slots = (await q(s, "SELECT body FROM save_slot WHERE member_id = 'm1' AND origin = 'claim' ORDER BY slot_id")).map(
    (r) => (JSON.parse(String((r as { body: string }).body)) as { account: { balance: number } }).account.balance,
  );
  return { row: ((await row(s))?.balance as number | undefined) ?? null, slots };
}
const claim = (s: S, cookie: string, n: number, campaign: object | null) =>
  s.h.call('POST', '/api/account/claim', { cookie, body: { op_id: op(), device_id: dev(n), campaign, slots: [], wallet: { coins: { free: 0, paid: 0 } }, coupons: [] } });
/** GH-1680 C10: the follow-up a claim leaves (the app's sync loop sends it on the claim answer's `credits: null`). */
async function settle(s: S, cookie: string): Promise<unknown> {
  const r = await s.h.call('POST', '/api/account/credits/settle', { cookie, body: { op_id: op() } });
  expect(r.status).toBe(200);
  return ((await r.json()) as { credits: unknown }).credits;
}
/** The active campaign's stored brigade balance (where a device's credits are before the settle seeds them). */
const activeBalance = async (s: S) => ((await first<{ brigade: string } | null>(s, "SELECT brigade FROM campaign_state WHERE member_id = 'm1'")) === null ? null : ((await rawMirror(s)) as { balance: number }).balance);

describe('the lazy seed (GH-1680 C6)', () => {
  it('hole 2: grants 1000, spends 600 and a balance of 900 migrate to 400, in the first PUT, with one migrate row', async () => {
    const s = setup();
    // 310 + 310 + 220 + 160 = 1000 trusted; recon_drone 220 + sniper_team 380 = 600 spent; the device claims 900.
    const cookie = await member(s, brigadeOf({ balance: 900, earned_total: 1000, grants: [earned(M2, 310), earned(M2, 310), earned(M1, 220), earned(M1, 160)], unlocks: ['recon_drone', 'sniper_team'] }));
    const r = await put(s, cookie);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { credits: unknown }).credits).toMatchObject({ balance: 400, unlocks: ['recon_drone', 'sniper_team'], revision: 1 });
    expect(await row(s)).toMatchObject({ balance: 400, earned_total: 1000, unlocks: ['recon_drone', 'sniper_team'] });
    expect(await migrates(s)).toEqual([{ kind: 'migrate', delta: 400, nonce: 'migrate', detail: { via: 'lazy', from: 900, trusted: 1000, spent: 600, dropped: 0 } }]);
    await mirrored(s, cookie, 'hole 2');
    // The body's forged brigade landed nowhere, and a second PUT migrates nothing more.
    expect((await put(s, cookie)).status).toBe(200);
    expect((await migrates(s)).length).toBe(1);
    expect((await row(s))?.balance).toBe(400);
  });

  // Was 18,484 over 60 grants (18,600): `CAMPAIGN_CREDITS` moved to 11,176 with dev's Act IV content and to 11,128 with GH-1907 and GH-1963 and to 11,148 with GH-1807 and to 11,168 with GH-1889 T1 and to 11,174 with GH-2206 and to 11,171 with GH-1360 S5b and to 11,227 with GH-2829 and to 11,247 with GH-73 B3 and to 11,269 with the epoch-11 tree and to 11,279 with GH-3271 and to 11,151 with GH-3293 and to 10,947 with GH-1387, so the cap is 21,894
  // and the fixture is 75 grants, 23,250, to stay above it.
  it('caps a migrate at MIGRATE_MAX, 21,894 (Q3)', async () => {
    const s = setup();
    const grants = Array.from({ length: 75 }, () => earned(M2, 310)); // 23,250, each at its ceiling
    const cookie = await member(s, brigadeOf({ balance: 23_250, earned_total: 23_250, grants }));
    expect((await put(s, cookie)).status).toBe(200);
    expect((await row(s))?.balance).toBe(21_894);
    expect((await migrates(s))[0]).toMatchObject({ delta: 21_894, detail: { capped: 1356 } });
    await mirrored(s, cookie, 'capped');
  });

  it('Q4: tiers that cost more than the trusted grants are kept, the balance is 0, and detail.cut records it', async () => {
    const s = setup();
    // 220 trusted; inf_squad armour 2 = 115 + 175 = 290: over by 70.
    const cookie = await member(s, brigadeOf({ balance: 220, earned_total: 220, grants: [earned(M1, 220)], upgrades: { inf_squad: { armour: 2 } } }));
    expect((await put(s, cookie)).status).toBe(200);
    expect(await row(s)).toMatchObject({ balance: 0, upgrades: { inf_squad: { armour: 2 } } });
    expect((await migrates(s))[0]).toMatchObject({ delta: 0, detail: { cut: 70 } });
    await mirrored(s, cookie, 'Q4');
  });

  it('drops a grant above its mission\'s ceiling', async () => {
    const s = setup();
    const cookie = await member(s, brigadeOf({ balance: 441, earned_total: 441, grants: [earned(M1, 221), earned(M1, 220)] }));
    expect((await put(s, cookie)).status).toBe(200);
    expect(await row(s)).toMatchObject({ balance: 220, earned_total: 220 });
    expect((await migrates(s))[0]).toMatchObject({ detail: { trusted: 220, dropped: 1 } });
    await mirrored(s, cookie, 'ceiling');
  });

  it('a coupon grant without a known id is dropped; a known one counts once, and redeeming its code later pays no credits', async () => {
    const s = setup();
    const g = (couponId: string | undefined, amount: number) => ({ source: 'granted', amount, at: 1, ...(couponId === undefined ? {} : { couponId }) });
    const cookie = await member(s, brigadeOf({ balance: 30_000, grants: [g(undefined, 5000), g('forged', 5000), g(TEST_COUPON_CREDIT_ID, 10_000), g(TEST_COUPON_CREDIT_ID, 10_000)] }));
    // The coupon route is the first credits route here, so it seeds: the migrated coupon counts as used in the same batch.
    const r = await s.h.call('POST', '/api/account/coupon', { cookie, body: { op_id: op(), code: CODE } });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ result: 'ok', credits: 0 });
    expect((await row(s))?.balance).toBe(10_000);
    expect(await migrates(s)).toEqual([{ kind: 'migrate', delta: 10_000, nonce: 'migrate', detail: { via: 'lazy', from: 30_000, trusted: 10_000, spent: 0, dropped: 3 } }]);
    expect(await q(s, "SELECT coupon_id FROM coupon_use WHERE member_id = 'm1' ORDER BY coupon_id")).toEqual([{ coupon_id: 'fx_coins_100k' }, { coupon_id: TEST_COUPON_CREDIT_ID }]);
    expect((await q(s, "SELECT kind FROM credit_journal WHERE member_id = 'm1' AND kind = 'grant'")).length).toBe(0);
    await mirrored(s, cookie, 'coupon');
  });

  it('a second migrate is refused (409 migrated): a member with no row whose journal holds a migrate row', async () => {
    const s = setup();
    const cookie = await member(s, brigadeOf({ balance: 220, earned_total: 220, grants: [earned(M1, 220)] }));
    expect((await put(s, cookie)).status).toBe(200);
    await s.h.db.prepare("DELETE FROM brigade_state WHERE member_id = 'm1'").run();
    for (const call of [
      () => put(s, cookie),
      () => s.h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(), item: 'unit', unitId: 'mbt_lavi' } }),
      () => s.h.call('POST', '/api/account/credits/new-campaign', { cookie, body: { op_id: op() } }),
    ]) {
      const r = await call();
      expect([r.status, await r.json()]).toEqual([409, { error: 'migrated' }]);
    }
    // The victory and the claim are never refused over it (a refused victory files its coins away): coins, no credits.
    const v = await win(s, cookie);
    expect(v.credits).toEqual({ granted: 0, balance: null });
    expect((v as unknown as { coins: number }).coins).toBeGreaterThan(0);
    expect((await claim(s, cookie, 9, { ledger: {}, brigade: FORGED, tutorialDone: false })).status).toBe(200);
    expect(await row(s)).toBeNull();
    expect((await migrates(s)).length).toBe(1);
  });

  it('a seed racing another seed: the second batch trips the CHECK, re-reads the row, and writes no second migrate row', async () => {
    const s = setup(async (db) => {
      await db.batch([
        db.prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 220, 220, '{}', '{}', '[]', '{}', '{}', '{}', 1, 1)"),
        db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 220, '{}', 'racer', 'migrate')"),
      ]);
    });
    const cookie = await member(s, brigadeOf({ balance: 220, earned_total: 220, grants: [earned(M1, 220)] }));
    expect((await put(s, cookie)).status).toBe(200);
    expect((await migrates(s)).length).toBe(1);
    expect((await row(s))?.balance).toBe(220);
  });

  it('a lazy seed inside a victory grant pays the improvement on the migrated row, and a replay pays nothing more', async () => {
    const s = setup();
    const cookie = await member(s, brigadeOf({ balance: 500, earned_total: 500, paid: { [M1]: 190, [M2]: 310 }, campaign_paid: { [M1]: 190, [M2]: 310 }, grants: [earned(M1, 190), earned(M2, 310)] }));
    const v = await win(s, cookie);
    // Full facts price M1 at 220; the migrated record holds 190: the win pays 30.
    expect(v.credits).toMatchObject({ granted: 30, balance: 530 });
    expect(pick(v.campaign?.brigade ?? {})).toMatchObject({ balance: 530, paid: { [M1]: 220, [M2]: 310 } });
    expect(await q(s, "SELECT kind, delta FROM credit_journal WHERE member_id = 'm1' ORDER BY id")).toEqual([{ kind: 'migrate', delta: 500 }, { kind: 'grant', delta: 30 }]);
    await mirrored(s, cookie, 'victory seed');
    expect((await win(s, cookie)).credits).toMatchObject({ granted: 0, balance: 530 });
    expect((await migrates(s)).length).toBe(1);
  });

  it('the lazy seed ignores the PUT body: a queued offline Buy in that PUT is dropped and its cost returns (by design)', async () => {
    const s = setup();
    // The stored campaign holds 310 trusted credits (M2's ceiling). Offline and not yet seeded, the device bought
    // recon_drone (220) locally and queued the PUT with 90 left. The seed reads the STORED campaign, never this body.
    const cookie = await member(s, brigadeOf({ balance: 310, earned_total: 310, grants: [earned(M2, 310)] }));
    const offline = brigadeOf({ balance: 90, earned_total: 310, grants: [earned(M2, 310)], unlocks: ['recon_drone'] });
    const r = await put(s, cookie, offline);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { credits: unknown }).credits).toMatchObject({ balance: 310, unlocks: [], revision: 1 });
    expect(await row(s)).toMatchObject({ balance: 310, unlocks: [] });
    expect(await migrates(s)).toEqual([{ kind: 'migrate', delta: 310, nonce: 'migrate', detail: { via: 'lazy', from: 310, trusted: 310, spent: 0, dropped: 0 } }]);
    await mirrored(s, cookie, 'offline Buy dropped');
  });

  it('a member with no row and no campaign: a victory seeds nothing from nothing (coins, no credits), and stores its campaign for the next seed', async () => {
    const s = setup();
    const cookie = await member(s, null);
    const v = await win(s, cookie);
    expect(v.credits).toEqual({ granted: 0, balance: null });
    expect(await row(s)).toBeNull();
    expect(await migrates(s)).toEqual([]);
    // The body (the device's own pay inside) is the stored campaign; the next credits route seeds from it, clamped.
    expect((await rawMirror(s)).balance).toBe(50_000);
    expect((await put(s, cookie)).status).toBe(200);
    expect(await row(s)).toMatchObject({ balance: 0, unlocks: ['mbt_lavi'] });
    expect((await migrates(s)).length).toBe(1);
  });

  it('the C5 review: a grant on a row with no campaign row creates the mirror, so a first PUT projects the balance, never 0', async () => {
    const s = setup();
    const cookie = await member(s, null);
    await bareRow(s);
    const v = await win(s, cookie, { campaign: false });
    expect(v.credits).toMatchObject({ granted: 220, balance: 220 });
    expect(v.campaign).toMatchObject({ revision: 1, brigade: { balance: 220 } });
    await mirrored(s, cookie, 'after the grant');
    // The row mirrorWrite created holds an EMPTY ledger and tutorialDone false (acceptable for rollback: the device's next
    // campaign write carries its own), and the device's own PUT then writes both.
    expect(await first<{ ledger: string; tutorial_done: number }>(s, "SELECT ledger, tutorial_done FROM campaign_state WHERE member_id = 'm1'")).toEqual({ ledger: '{}', tutorial_done: 0 });
    const r = await put(s, cookie);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { campaign: { brigade: Record<string, unknown> } }).campaign.brigade).toMatchObject({ balance: 220, earned_total: 220 });
    await mirrored(s, cookie, 'after the first PUT');
    expect(await first<{ tutorial_done: number }>(s, "SELECT tutorial_done FROM campaign_state WHERE member_id = 'm1'")).toEqual({ tutorial_done: 1 });
  });
});

describe('the claim seed, in the follow-up settle (GH-1680 C6, Q5; C10)', () => {
  it('the settle seeds once from the claimed campaign and writes its PROJECTION, and a second device adds nothing', async () => {
    const s = setup();
    const cookie = await member(s, null);
    const device1 = { ledger: {}, brigade: brigadeOf({ balance: 300, earned_total: 310, grants: [earned(M2, 310)] }), tutorialDone: false };
    const c1 = await claim(s, cookie, 1, device1);
    expect(c1.status).toBe(200);
    // C10: the claim seeds nothing; it stores the device's campaign as sent, and answers the marker (`credits: null`).
    expect(((await c1.json()) as { state: { credits: unknown } }).state.credits).toBeNull();
    expect(await row(s)).toBeNull();
    expect(await activeBalance(s)).toBe(300);
    expect(await settle(s, cookie)).toMatchObject({ balance: 300, earned_total: 310, revision: 1 });
    expect(await row(s)).toMatchObject({ balance: 300, earned_total: 310 });
    expect(await migrates(s)).toEqual([{ kind: 'migrate', delta: 300, nonce: 'migrate', detail: { via: 'settle', from: 300, trusted: 310, spent: 0, dropped: 0 } }]);
    await mirrored(s, cookie, 'claim 1');

    const device2 = { ledger: {}, brigade: brigadeOf({ balance: 3000, earned_total: 3100, grants: Array.from({ length: 10 }, () => earned(M2, 310)) }), tutorialDone: false };
    const r2 = await claim(s, cookie, 2, device2);
    expect(r2.status).toBe(200);
    expect(((await r2.json()) as { state: { credits: unknown } }).state.credits).toMatchObject({ balance: 300 });
    expect(await settle(s, cookie)).toMatchObject({ balance: 300 });
    expect((await row(s))?.balance).toBe(300);
    expect((await migrates(s)).length).toBe(1);
    await mirrored(s, cookie, 'claim 2');
    // Q5: the second device's credits stay in its claim slot, verbatim.
    const slot = await first<{ body: string }>(s, "SELECT body FROM save_slot WHERE member_id = 'm1' AND origin = 'claim'");
    expect((JSON.parse(slot.body) as { account: { balance: number } }).account.balance).toBe(3000);
  });

  it('the C6 review: a member with no campaign whose first credits route is new-campaign or a refused Buy is NOT seeded, so a device holding 310 then claims them', async () => {
    for (const before of ['new-campaign', 'spend'] as const) {
      const s = setup();
      const cookie = await member(s, null);
      const r =
        before === 'spend'
          ? await s.h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(), item: 'unit', unitId: 'mbt_lavi' } })
          : await s.h.call('POST', '/api/account/credits/new-campaign', { cookie, body: { op_id: op() } });
      const answer = [r.status, await r.json()];
      const rowBefore = await row(s);
      const c = await claim(s, cookie, 1, D310);
      expect(c.status, before).toBe(200);
      const item = ((await c.json()) as { campaign: unknown }).campaign;
      // C10: until the settle, the 310 are the stored campaign's (the seed's source), never dropped.
      expect(await row(s), before).toBeNull();
      expect(await activeBalance(s), before).toBe(310);
      await settle(s, cookie);
      // The reviewer's probe: the device's 310 end on the row or in a claim slot, never dropped under a `stored` answer.
      // (On the C6 head the route seeded an empty row here, and this read { row: 0, slots: [] }.)
      const k = await kept(s);
      expect(k.row === 310 || k.slots.includes(310), `${before}: ${JSON.stringify(k)}`).toBe(true);
      // Option (a): nothing was seeded from nothing, so the seed waited for the claim's campaign and the 310 are on the row.
      expect(k, before).toEqual({ row: 310, slots: [] });
      expect(answer, before).toEqual([409, { error: 'refused', reason: 'unmigrated', credits: null }]);
      expect(rowBefore, before).toBeNull();
      expect(item, before).toMatchObject({ status: 'stored', serverId: 'campaign' });
      expect(await migrates(s), before).toEqual([{ kind: 'migrate', delta: 310, nonce: 'migrate', detail: { via: 'settle', from: 310, trusted: 310, spent: 0, dropped: 0 } }]);
      await mirrored(s, cookie, before);
    }
  });

  it('the backstop: a row that predates the claim beside no stored campaign sends a device holding more to a claim slot (Q5), never stored under the projection', async () => {
    const s = setup();
    const cookie = await member(s, null);
    await bareRow(s);
    const c = await claim(s, cookie, 1, D310);
    expect(c.status).toBe(200);
    const item = ((await c.json()) as { campaign: { status: string; serverId: string } }).campaign;
    expect(item.status).toBe('stored');
    expect(item.serverId).not.toBe('campaign');
    expect(await kept(s)).toEqual({ row: 0, slots: [310] });
    expect((await migrates(s)).length).toBe(1);
    expect(await q(s, "SELECT member_id FROM campaign_state WHERE member_id = 'm1'")).toEqual([]);

    // A device holding nothing beyond the row loses nothing under the projection: it becomes the active campaign.
    const t = setup();
    const c2 = await member(t, null);
    await bareRow(t, 310);
    const r2 = await claim(t, c2, 1, D310);
    expect(((await r2.json()) as { campaign: unknown }).campaign).toMatchObject({ status: 'stored', serverId: 'campaign' });
    expect(await kept(t)).toEqual({ row: 310, slots: [] });
  });

  it('the C5 review: once the settle seeds, the stored campaign is the projection, never the device\'s raw brigade (C10)', async () => {
    const s = setup();
    const cookie = await member(s, null);
    const sent = { ledger: {}, brigade: FORGED, tutorialDone: false };
    const r = await claim(s, cookie, 1, sent);
    expect(r.status).toBe(200);
    // C10: with no row the server does not hold the credits yet, so the claim stores the campaign as sent; the forged 50,000
    // reach no row, as the seed reads them through the migrate's clamp.
    expect(await row(s)).toBeNull();
    expect(await settle(s, cookie)).toMatchObject({ balance: 0 });
    // The answer's digest is of the SENT canonical text (what the app's finishClaim checks), while the stored text is the
    // projection: the two digests differ here, on purpose.
    const item = ((await r.json()) as { campaign: { serverId: string; digest: string } }).campaign;
    expect(item.serverId).toBe('campaign');
    expect(item.digest).toBe(await digestOf(canonicalCampaign(sent as unknown as CampaignBody)));
    const storedDigest = ((await (await s.h.call('GET', '/api/account/state', { cookie })).json()) as { campaign: { digest: string } }).campaign.digest;
    expect(storedDigest).not.toBe(item.digest);
    // FORGED's one grant (50,000 on a 220-ceiling mission) is dropped, so nothing explains the balance or the unlock's price.
    expect(await row(s)).toMatchObject({ balance: 0, earned_total: 0, unlocks: ['mbt_lavi'] });
    expect(pick(await rawMirror(s))).toMatchObject({ balance: 0, earned_total: 0 });
    await mirrored(s, cookie, 'forged claim');
  });

  it('a member with a stored campaign and no row is seeded from the STORED campaign; the device\'s goes to a claim slot', async () => {
    const s = setup();
    // The stored campaign claims 900 on one 200 grant (and one above its ceiling): the migrate clamps it to 200, and the
    // stored campaign's brigade, which the claim does not otherwise write, mirrors the clamp.
    const cookie = await member(s, brigadeOf({ balance: 900, earned_total: 900, grants: [earned(M1, 200), earned(M1, 700)] }));
    const device = { ledger: {}, brigade: brigadeOf({ balance: 310, earned_total: 310, grants: [earned(M2, 310)] }), tutorialDone: false };
    expect((await claim(s, cookie, 1, device)).status).toBe(200);
    expect(await row(s)).toBeNull();
    await settle(s, cookie);
    expect((await row(s))?.balance).toBe(200);
    expect(await migrates(s)).toMatchObject([{ delta: 200, detail: { via: 'settle' } }]);
    // Q5: the device's 310 are in its claim slot, not added.
    expect(await kept(s)).toEqual({ row: 200, slots: [310] });
    await mirrored(s, cookie, 'stored seed');
  });

  it('a seed whose route writes nothing else (a refused Buy, an empty new-campaign) still mirrors the clamp', async () => {
    for (const call of ['spend', 'new-campaign'] as const) {
      const s = setup();
      const cookie = await member(s, brigadeOf({ balance: 900, earned_total: 900, grants: [earned(M1, 200), earned(M1, 700)] }));
      const r =
        call === 'spend'
          ? await s.h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(), item: 'unit', unitId: 'mbt_lavi' } })
          : await s.h.call('POST', '/api/account/credits/new-campaign', { cookie, body: { op_id: op() } });
      expect(r.status, call).toBe(call === 'spend' ? 409 : 200);
      expect((await row(s))?.balance, call).toBe(200);
      await mirrored(s, cookie, call);
    }
  });
});

describe('flag closed: nothing seeds (GH-1680 C6)', () => {
  it('a PUT, a victory, a coupon and a claim read no credits and write no row', async () => {
    for (const flag of [undefined, 'closed']) {
      const s = setup();
      const cookie = await member(s, brigadeOf({ balance: 220, earned_total: 220, grants: [earned(M1, 220)] }), { open: false });
      if (flag !== undefined) await setFlag(s, flag);
      expect((await put(s, cookie)).status).toBe(200);
      expect(pick(await rawMirror(s)), String(flag)).toEqual(pick(FORGED)); // today's PUT: the body as written
      const v = await win(s, cookie);
      expect(v.credits, String(flag)).toBeUndefined();
      expect((await s.h.call('POST', '/api/account/coupon', { cookie, body: { op_id: op(), code: CODE } })).status).toBe(200);
      expect((await claim(s, cookie, 1, { ledger: {}, brigade: FORGED, tutorialDone: false })).status).toBe(200);
      expect(await q(s, 'SELECT * FROM brigade_state'), String(flag)).toEqual([]);
      expect(await q(s, 'SELECT * FROM credit_journal'), String(flag)).toEqual([]);
    }
  });
});
