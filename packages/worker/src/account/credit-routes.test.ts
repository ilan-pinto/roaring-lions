/**
 * GH-1680 C5: every credit write goes through `brigade_state`, with a rollback mirror (the approved design §3, §4).
 * While `flags.credits` is open and the member has a row:
 *   - `PUT campaign` and `victory` IGNORE the body's brigade (hole 1); their answer's `campaign.brigade` is the row's projection;
 *   - a coupon's credits are a `grant` row, `reset-free` is a `reset` row, `credits/new-campaign` clears `campaign_paid`;
 *   - in the same batch, `campaign_state.brigade` mirrors the row, so closing the flag reads what the row holds.
 * Closed, every route is today's (the rest of this directory's specs run closed and are unchanged).
 *
 * Every oracle is a literal: mbt_lavi `unlock.price` 720; inf_squad armour tiers 115, 175, 250; M1 `beit_sahwan_breach`
 * full facts price 220 (2 stars), M2 `beit_sahwan_1_recon` full facts 310 (3 stars) (`credit_bounds.json`); the test coupon
 * grants 10,000 credits (`testCouponTable`).
 */
import { parseWorld, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it } from 'vitest';
import type { D1Like, D1Stmt } from '../d1';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember, testCouponTable, TEST_COUPON_CREDIT_ID } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const MIN = 120_000;
const [M1 = '', M2 = ''] = worldMissionIds(parseWorld(world));
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-c5c5-4c5c-8c5c-c5c5c5c5c5c5`;
const FULL1 = { carrying: 0, fielded: 9, lost: 0, roe: 100 }; // M1: 220 credits, 2 stars
const FULL2 = { carrying: 2, fielded: 10, lost: 0, roe: 100 }; // M2: 310 credits, 3 stars
const CODE = 'C5-TEST-CODE';

/** `race`: runs once, on the inner database, just before the FIRST batch of more than two statements (another writer's
 *  commit landing between a route's read and its batch). */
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

interface Seed {
  balance: number;
  upgrades?: Record<string, Record<string, number>>;
  unlocks?: string[];
  campaign_paid?: Record<string, number>;
  /** The campaign row (true by default): its brigade is the row's own mirror, its grants explaining the balance. */
  campaign?: boolean;
}
/** A migrated member: the row, its balancing journal row, and a campaign whose brigade mirrors the row. */
async function seed(s: S, o: Seed): Promise<string> {
  const { cookie } = await seedWalletMember(s.h.db, 'm1', T0);
  const fields = { balance: o.balance, earned_total: o.balance, paid: o.campaign_paid ?? {}, campaign_paid: o.campaign_paid ?? {}, unlocks: o.unlocks ?? [], upgrades: o.upgrades ?? {} };
  await s.h.db
    .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', ?1, ?1, ?2, ?2, ?3, ?4, '{}', '{}', 1, 1)")
    .bind(o.balance, JSON.stringify(fields.campaign_paid), JSON.stringify(fields.unlocks), JSON.stringify(fields.upgrades))
    .run();
  if (o.balance > 0) await s.h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', ?1, '{}', 'seed', 'migrate')").bind(o.balance).run();
  if (o.campaign !== false) {
    const brigade = { version: 2, ...fields, grants: o.balance > 0 ? [{ source: 'earned', amount: o.balance, missionId: M1, at: 1 }] : [], coupons: [] };
    await s.h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 1, 1)").bind(JSON.stringify(brigade)).run();
  }
  return cookie;
}

const first = async <R>(s: S, sql: string) => (await s.h.db.prepare(sql).first<R>()) as R;
const CREDIT_KEYS = ['balance', 'earned_total', 'paid', 'campaign_paid', 'unlocks', 'upgrades'] as const;
const pick = (o: Record<string, unknown>) => Object.fromEntries(CREDIT_KEYS.map((k) => [k, o[k]]));
async function row(s: S) {
  const r = await first<Record<string, unknown>>(s, "SELECT * FROM brigade_state WHERE member_id = 'm1'");
  const parse = (k: string) => JSON.parse(String(r[k])) as unknown;
  return { balance: r.balance, earned_total: r.earned_total, paid: parse('paid'), campaign_paid: parse('campaign_paid'), unlocks: parse('unlocks'), upgrades: parse('upgrades'), revision: r.revision as number };
}
const rawMirror = async (s: S) => JSON.parse((await first<{ brigade: string }>(s, "SELECT brigade FROM campaign_state WHERE member_id = 'm1'")).brigade) as Record<string, unknown>;
const state = async (s: S, cookie: string) => (await (await s.h.call('GET', '/api/account/state', { cookie })).json()) as { campaign: { brigade: Record<string, unknown>; revision: number; ledger: object } | null; credits?: unknown };
const campRev = async (s: S) => (await first<{ revision: number }>(s, "SELECT revision FROM campaign_state WHERE member_id = 'm1'")).revision;
/** C-1: the balance is the journal's sum. */
async function balanced(s: S): Promise<void> {
  const sum = (await first<{ n: number }>(s, "SELECT COALESCE(SUM(delta), 0) AS n FROM credit_journal WHERE member_id = 'm1'")).n;
  expect((await row(s)).balance).toBe(sum);
}
/** The mirror equals the row: the stored column AND the canonical read `GET state` answers (which bounds by the grants). */
async function mirrored(s: S, cookie: string, what: string): Promise<void> {
  const r = pick(await row(s));
  expect(pick(await rawMirror(s)), `${what}: campaign_state.brigade`).toEqual(r);
  const c = (await state(s, cookie)).campaign;
  expect(c === null ? null : pick(c.brigade), `${what}: GET state campaign.brigade`).toEqual(r);
  await balanced(s);
}

const put = async (s: S, cookie: string, brigade: object, ledger: object = {}) =>
  s.h.call('PUT', '/api/account/campaign', { cookie, body: { op_id: op(), base: await campRev(s), ledger, brigade, tutorialDone: true } });
async function win(s: S, cookie: string, mission: string, credit: object, stars: number, withCampaign: boolean) {
  const startId = op();
  expect((await s.h.call('POST', '/api/account/mission/start', { cookie, body: { op_id: startId, missionId: mission } })).status).toBe(200);
  s.clock.now += MIN;
  const forged = { version: 2, balance: 999_999, earned_total: 999_999, paid: {}, campaign_paid: {}, unlocks: ['mbt_lavi'], upgrades: { inf_squad: { armour: 3 } }, grants: [{ source: 'earned', amount: 999_999, missionId: M1, at: 1 }], coupons: [] };
  const r = await s.h.call('POST', '/api/account/victory', {
    cookie,
    body: { op_id: op(), missionId: mission, stars, start: startId, base: await campRev(s), campaign: withCampaign ? { ledger: {}, brigade: forged, tutorialDone: true } : null, credit },
  });
  expect(r.status).toBe(200);
  return (await r.json()) as { campaign: { brigade: Record<string, unknown> } | null; credits: { granted: number; balance: number; row?: { balance: number; revision: number } } };
}
const FORGED = { version: 2, balance: 50_000, earned_total: 50_000, paid: {}, campaign_paid: {}, unlocks: ['mbt_lavi'], upgrades: { inf_squad: { armour: 3 } }, grants: [{ source: 'earned', amount: 50_000, missionId: M1, at: 1 }], coupons: [] };

describe('hole 1: a PUT never writes a credit (GH-1680 C5)', () => {
  it('PUT drops a tier, then PUT re-adds it: the row, the mirror and the answer keep the tier; the ledger and flag are written', async () => {
    const s = setup();
    const cookie = await seed(s, { balance: 300, upgrades: { inf_squad: { armour: 2 } } });
    await setFlag(s, 'open');
    const before = await row(s);
    const dropped = await put(s, cookie, { ...FORGED, balance: 300, upgrades: {} }, { 'campaign.mission_results': {} });
    expect(dropped.status).toBe(200);
    const a1 = (await dropped.json()) as { campaign: { brigade: Record<string, unknown>; ledger: object; tutorialDone: boolean } };
    expect(a1.campaign.brigade.upgrades).toEqual({ inf_squad: { armour: 2 } });
    expect(a1.campaign.tutorialDone).toBe(true);
    const readded = await put(s, cookie, { ...FORGED, balance: 300, upgrades: { inf_squad: { armour: 3 } } });
    expect(readded.status).toBe(200);
    expect(((await readded.json()) as { campaign: { brigade: Record<string, unknown> } }).campaign.brigade).toMatchObject({ balance: 300, upgrades: { inf_squad: { armour: 2 } }, unlocks: [] });
    // The row never moved (no PUT writes it), and the campaign's brigade is still its mirror, whatever the bodies said.
    expect(await row(s)).toEqual(before);
    await mirrored(s, cookie, 'after two PUTs');
    expect((await state(s, cookie)).campaign?.revision).toBe(3); // both PUTs landed: the ledger half is the device's
  });

  it("a credit write landing between a PUT's read and its batch sends the PUT round again (the brigade guard), never a stale projection", async () => {
    // The racer: another device's credit Buy of 720 commits after the PUT read the row at revision 1.
    const s = setup(async (db) => {
      await db.batch([
        db.prepare("UPDATE brigade_state SET balance = 280, unlocks = '[\"mbt_lavi\"]', revision = 2 WHERE member_id = 'm1'"),
        db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 2, 'spend', -720, '{}', 'racer', NULL)"),
      ]);
    });
    const cookie = await seed(s, { balance: 1000 });
    await setFlag(s, 'open');
    // A PUT batch is the campaign write, the brigade guard and the op: three statements, so the race fires before it.
    expect((await put(s, cookie, FORGED)).status).toBe(200);
    expect((await row(s)).balance).toBe(280);
    expect(pick(await rawMirror(s))).toMatchObject({ balance: 280, unlocks: ['mbt_lavi'] });
  });

  it("a campaign write landing between a credit Buy's read and its batch sends the Buy round again (the mirror's guard)", async () => {
    // The racer: another device's PUT commits a bigger ledger (revision 2) after the Buy read the campaign at revision 1.
    const LEDGER = '{"c5.no_rule_key":"a ledger key with no sanitise rule, kept as written"}';
    const s = setup(async (db) => {
      await db.prepare("UPDATE campaign_state SET ledger = ?1, revision = 2 WHERE member_id = 'm1'").bind(LEDGER).run();
    });
    const cookie = await seed(s, { balance: 1000 });
    await setFlag(s, 'open');
    expect((await s.h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(), item: 'unit', unitId: 'mbt_lavi' } })).status).toBe(200);
    const c = await first<{ ledger: string; brigade: string; tutorial_done: number; bytes: number }>(s, "SELECT ledger, brigade, tutorial_done, bytes FROM campaign_state WHERE member_id = 'm1'");
    expect(c.ledger).toBe(LEDGER);
    // `bytes` is the canonical text's length, and the canonical text is these three stored columns, in this order.
    const text = `{"ledger":${c.ledger},"brigade":${c.brigade},"tutorialDone":${c.tutorial_done === 1 ? 'true' : 'false'}}`;
    expect(c.bytes).toBe(new TextEncoder().encode(text).length);
    expect(JSON.parse(c.brigade)).toMatchObject({ balance: 280, unlocks: ['mbt_lavi'] });
  });

  it('GH-1680 C6: open with no row and no stored campaign, the PUT seeds nothing and writes the body as today; the next PUT seeds from it', async () => {
    const s = setup();
    const { cookie } = await seedWalletMember(s.h.db, 'm1', T0);
    await setFlag(s, 'open');
    const r = await s.h.call('PUT', '/api/account/campaign', { cookie, body: { op_id: op(), base: 0, ledger: {}, brigade: FORGED, tutorialDone: false } });
    expect(r.status).toBe(200);
    // Nothing to migrate from (the C6 review): no row from nothing, and the body is stored as the unmigrated path stores it.
    expect(((await r.json()) as { credits?: unknown }).credits).toBeUndefined();
    expect(await first<{ n: number }>(s, "SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1'")).toEqual({ n: 0 });
    expect(pick(await rawMirror(s))).toEqual({ balance: 50_000, earned_total: 50_000, paid: {}, campaign_paid: {}, unlocks: ['mbt_lavi'], upgrades: { inf_squad: { armour: 3 } } });
    // The next PUT seeds from that STORED campaign, through the migrate's clamp: FORGED's one grant (50,000 on a 220-ceiling
    // mission) is dropped, so the balance is 0 and the unlock and tiers are kept (Q4).
    const r2 = await s.h.call('PUT', '/api/account/campaign', { cookie, body: { op_id: op(), base: 1, ledger: {}, brigade: FORGED, tutorialDone: false } });
    expect(r2.status).toBe(200);
    expect(((await r2.json()) as { credits: unknown }).credits).toMatchObject({ balance: 0, earned_total: 0, unlocks: ['mbt_lavi'], revision: 1 });
    await mirrored(s, cookie, 'the seeding PUT');
    expect(await first<{ n: number }>(s, "SELECT COUNT(*) AS n FROM credit_journal WHERE kind = 'migrate' AND nonce = 'migrate'")).toEqual({ n: 1 });
  });

  it('closed: the PUT writes the body as today and reads no row (the seeded row is untouched)', async () => {
    for (const flag of [undefined, 'closed']) {
      const s = setup();
      const cookie = await seed(s, { balance: 300, upgrades: { inf_squad: { armour: 2 } } });
      if (flag !== undefined) await setFlag(s, flag);
      const before = await row(s);
      expect((await put(s, cookie, FORGED)).status).toBe(200);
      expect(pick(await rawMirror(s)), String(flag)).toEqual(pick(FORGED));
      expect(await row(s)).toEqual(before);
    }
  });
});

describe('the rollback mirror equals brigade_state after every route (GH-1680 C5)', () => {
  it('PUT, victory with and without a campaign, credits/spend, coupon, new-campaign, reset-free', async () => {
    const s = setup();
    const cookie = await seed(s, { balance: 1000, upgrades: { inf_squad: { armour: 1 } } });
    await setFlag(s, 'open');
    await mirrored(s, cookie, 'seed');

    expect((await put(s, cookie, FORGED)).status).toBe(200);
    await mirrored(s, cookie, 'PUT');

    const v1 = await win(s, cookie, M1, FULL1, 2, true);
    expect(v1.credits).toMatchObject({ granted: 220, balance: 1220, row: { balance: 1220 } });
    expect(v1.campaign?.brigade).toMatchObject({ balance: 1220, unlocks: [], upgrades: { inf_squad: { armour: 1 } } });
    await mirrored(s, cookie, 'victory with a campaign');

    const v2 = await win(s, cookie, M2, FULL2, 3, false);
    expect(v2.credits).toMatchObject({ granted: 310, balance: 1530 });
    await mirrored(s, cookie, 'victory with no campaign');

    expect((await s.h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(), item: 'unit', unitId: 'mbt_lavi' } })).status).toBe(200);
    expect((await row(s)).balance).toBe(810);
    await mirrored(s, cookie, 'credits/spend');

    expect((await s.h.call('POST', '/api/account/coupon', { cookie, body: { op_id: op(), code: CODE } })).status).toBe(200);
    expect((await row(s)).balance).toBe(10_810);
    await mirrored(s, cookie, 'coupon');

    const nc = await s.h.call('POST', '/api/account/credits/new-campaign', { cookie, body: { op_id: op() } });
    expect(nc.status).toBe(200);
    expect((await row(s)).campaign_paid).toEqual({});
    expect((await row(s)).paid).toEqual({ [M1]: 220, [M2]: 310 });
    await mirrored(s, cookie, 'new-campaign');

    expect((await s.h.call('POST', '/api/account/reset-free', { cookie, body: { op_id: op() } })).status).toBe(200);
    expect(await row(s)).toMatchObject({ balance: 0, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {} });
    await mirrored(s, cookie, 'reset-free');
  });

  it('a credit write leaves the campaign revision alone: a queued campaign op built before it still lands', async () => {
    const s = setup();
    const cookie = await seed(s, { balance: 1000 });
    await setFlag(s, 'open');
    const base = await campRev(s);
    expect((await s.h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(), item: 'unit', unitId: 'mbt_lavi' } })).status).toBe(200);
    expect(await campRev(s)).toBe(base);
    const r = await s.h.call('PUT', '/api/account/campaign', { cookie, body: { op_id: op(), base, ledger: {}, brigade: FORGED, tutorialDone: true } });
    expect(r.status).toBe(200);
  });

  it('closing the flag reads the mirror: GET state carries no credits, and the campaign brigade is the row as it stood', async () => {
    const s = setup();
    const cookie = await seed(s, { balance: 1000 });
    await setFlag(s, 'open');
    await win(s, cookie, M1, FULL1, 2, false);
    expect((await s.h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(), item: 'unit', unitId: 'mbt_lavi' } })).status).toBe(200);
    const held = pick(await row(s));
    expect(held).toMatchObject({ balance: 500, unlocks: ['mbt_lavi'] });
    await setFlag(s, 'closed');
    const st = await state(s, cookie);
    expect(st).not.toHaveProperty('credits');
    expect(st.campaign === null ? null : pick(st.campaign.brigade)).toEqual(held);
    // ...and every route is today's again: a PUT writes its body's brigade.
    expect((await put(s, cookie, FORGED)).status).toBe(200);
    expect(pick(await rawMirror(s))).toEqual(pick(FORGED));
  });
});

describe('coupon and reset rows (GH-1680 C5)', () => {
  it("a coupon's credits are one grant row (source coupon, nonce coupon:<id>), and the invariant holds", async () => {
    const s = setup();
    const cookie = await seed(s, { balance: 40 });
    await setFlag(s, 'open');
    const r = await s.h.call('POST', '/api/account/coupon', { cookie, body: { op_id: op(), code: CODE } });
    expect(r.status).toBe(200);
    const a = (await r.json()) as { credits: number; creditsRow: { balance: number; revision: number }; campaign: { brigade: { balance: number; coupons: string[] } } };
    expect([a.credits, a.creditsRow.balance, a.creditsRow.revision, a.campaign.brigade.balance]).toEqual([10_000, 10_040, 2, 10_040]);
    const rows = (await s.h.db.prepare("SELECT kind, delta, detail, nonce FROM credit_journal WHERE op_id != 'seed' ORDER BY id").all<{ kind: string; delta: number; detail: string; nonce: string }>()).results;
    expect(rows.map((x) => ({ ...x, detail: JSON.parse(x.detail) as unknown }))).toEqual([{ kind: 'grant', delta: 10_000, detail: { source: 'coupon', couponId: TEST_COUPON_CREDIT_ID }, nonce: `coupon:${TEST_COUPON_CREDIT_ID}` }]);
    expect(a.campaign.brigade.coupons).toContain(TEST_COUPON_CREDIT_ID);
    await mirrored(s, cookie, 'coupon');
    // A second use is refused by coupon_use, as before: nothing more is granted.
    const again = await s.h.call('POST', '/api/account/coupon', { cookie, body: { op_id: op(), code: CODE } });
    expect(((await again.json()) as { result: string }).result).toBe('used');
    expect((await row(s)).balance).toBe(10_040);
  });

  it('closed: a coupon writes no credit row and leaves the row alone; its credits land in the campaign brigade as today', async () => {
    const s = setup();
    const cookie = await seed(s, { balance: 40 });
    const before = await row(s);
    expect((await s.h.call('POST', '/api/account/coupon', { cookie, body: { op_id: op(), code: CODE } })).status).toBe(200);
    expect(await row(s)).toEqual(before);
    expect((await rawMirror(s)).balance).toBe(10_040);
    expect((await first<{ n: number }>(s, "SELECT COUNT(*) AS n FROM credit_journal WHERE op_id != 'seed'")).n).toBe(0);
  });

  it('reset-free writes one reset row taking the balance to 0, so balance = SUM(delta) still holds', async () => {
    const s = setup();
    const cookie = await seed(s, { balance: 700, upgrades: { inf_squad: { armour: 2 } }, unlocks: ['mbt_lavi'] });
    await setFlag(s, 'open');
    const r = await s.h.call('POST', '/api/account/reset-free', { cookie, body: { op_id: op() } });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { creditsRow: unknown }).creditsRow).toMatchObject({ balance: 0, unlocks: [], upgrades: {}, revision: 2 });
    const rows = (await s.h.db.prepare("SELECT kind, delta, detail FROM credit_journal WHERE op_id != 'seed'").all<{ kind: string; delta: number; detail: string }>()).results;
    expect(rows).toEqual([{ kind: 'reset', delta: -700, detail: '{"balance":700}' }]);
    await mirrored(s, cookie, 'reset');
  });
});

describe('credits/new-campaign (GH-1680 C5)', () => {
  it('closed: the dispatcher 404, before a session is read', async () => {
    const s = setup();
    const cookie = await seed(s, { balance: 10, campaign_paid: { [M1]: 10 } });
    const r = await s.h.call('POST', '/api/account/credits/new-campaign', { cookie, body: { op_id: op() } });
    expect([r.status, await r.json()]).toEqual([404, { error: 'not_found' }]);
    expect((await row(s)).campaign_paid).toEqual({ [M1]: 10 });
  });

  it('clears campaign_paid and nothing else, with no journal row; an empty record writes nothing; no row and no campaign is 409 unmigrated', async () => {
    const s = setup();
    const cookie = await seed(s, { balance: 10, campaign_paid: { [M1]: 10 } });
    await setFlag(s, 'open');
    const r = await s.h.call('POST', '/api/account/credits/new-campaign', { cookie, body: { op_id: op() } });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { credits: unknown }).credits).toMatchObject({ balance: 10, paid: { [M1]: 10 }, campaign_paid: {}, revision: 2 });
    expect((await first<{ n: number }>(s, "SELECT COUNT(*) AS n FROM credit_journal WHERE op_id != 'seed'")).n).toBe(0);
    await mirrored(s, cookie, 'new-campaign');
    const again = await s.h.call('POST', '/api/account/credits/new-campaign', { cookie, body: { op_id: op() } });
    expect(again.status).toBe(200);
    expect((await row(s)).revision).toBe(2);

    const t = setup();
    const { cookie: c2 } = await seedWalletMember(t.h.db, 'm1', T0);
    await setFlag(t, 'open');
    const none = await t.h.call('POST', '/api/account/credits/new-campaign', { cookie: c2, body: { op_id: op() } });
    // GH-1680 C6 review: nothing to migrate from, so no row is made from nothing (a later claim seeds from its campaign).
    expect([none.status, await none.json()]).toEqual([409, { error: 'refused', reason: 'unmigrated', credits: null }]);
    expect(await first<{ n: number }>(t, "SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1'")).toEqual({ n: 0 });
  });
});

describe('a victory ignores its body brigade (GH-1680 C5)', () => {
  it('the forged brigade of a victory body lands nowhere; the grant is the server\'s', async () => {
    const s = setup();
    const cookie = await seed(s, { balance: 0 });
    await setFlag(s, 'open');
    const v = await win(s, cookie, M1, FULL1, 2, true);
    expect(v.credits.granted).toBe(220);
    expect(pick(v.campaign?.brigade ?? {})).toEqual({ balance: 220, earned_total: 220, paid: { [M1]: 220 }, campaign_paid: { [M1]: 220 }, unlocks: [], upgrades: {} });
    await mirrored(s, cookie, 'victory');
  });
});
