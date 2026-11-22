/**
 * GH-1680 C4: `POST credits/spend`, a credit Buy on the server behind `flags.credits` (the approved design §3).
 * Every price is a literal read off the unit JSON, never imported from the code under test:
 *   mbt_lavi `unlock.price` 720; inf_squad armour tiers 115, 175, 250.
 */
import { describe, expect, it } from 'vitest';
import type { D1Like, D1Stmt } from '../d1';
import { handleAccount } from './routes';
import { accountHarness, racingD1, seedWalletMember, setWalletEntitlements } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-7777-4777-8777-777777777777`;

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
      return handleAccount(req, { ...env, ACCOUNTS: db }, T0, { fetch: async () => new Response('no', { status: 500 }) });
    },
  });
  return { h, racing: () => racing };
}
type S = ReturnType<typeof setup>;

const setFlag = (s: S, value: string) =>
  s.h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', ?1, 1) ON CONFLICT (name) DO UPDATE SET value = ?1").bind(value).run();
/** A raw `brigade_state` row and its balancing journal row (a fixture). */
async function seedBrigade(s: S, o: { balance: number; upgrades?: object; unlocks?: string[]; picks?: object }) {
  await s.h.db
    .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', ?1, ?1, '{}', '{}', ?2, ?3, ?4, '{}', 1, 1)")
    .bind(o.balance, JSON.stringify(o.unlocks ?? []), JSON.stringify(o.upgrades ?? {}), JSON.stringify(o.picks ?? {}))
    .run();
  if (o.balance > 0) await s.h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', ?1, '{}', 'seed', 'migrate')").bind(o.balance).run();
}
const member = async (s: S, free = 0) => (await seedWalletMember(s.h.db, 'm1', T0, { free })).cookie;
const creditBuy = (s: S, cookie: string, body: object) => s.h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(), ...body } });
const coinBuy = (s: S, cookie: string, body: object) => s.h.call('POST', '/api/account/spend', { cookie, body: { op_id: op(), ...body } });
const q = async (s: S, sql: string) => (await s.h.db.prepare(sql).all()).results;
const row = async (s: S) =>
  s.h.db.prepare("SELECT balance, unlocks, upgrades, picks, revision FROM brigade_state WHERE member_id = 'm1'").first<{ balance: number; unlocks: string; upgrades: string; picks: string; revision: number }>();
const spends = async (s: S) =>
  (await q(s, "SELECT kind, delta, detail, nonce FROM credit_journal WHERE kind = 'spend' ORDER BY id")).map((r) => ({ ...(r as object), detail: JSON.parse(String((r as { detail: string }).detail)) as unknown }));
/** C-1 after every step: the balance is the journal's sum. */
async function balanced(s: S): Promise<number> {
  const b = await row(s);
  const sum = (await s.h.db.prepare("SELECT COALESCE(SUM(delta), 0) AS n FROM credit_journal WHERE member_id = 'm1'").first<{ n: number }>())?.n;
  expect(b?.balance).toBe(sum);
  return b?.balance ?? -1;
}
const everything = async (s: S) => ({
  brigade: await q(s, 'SELECT * FROM brigade_state'),
  credits: await q(s, 'SELECT * FROM credit_journal'),
  wallet: await q(s, 'SELECT * FROM wallet'),
  coins: await q(s, 'SELECT * FROM coin_journal'),
  ops: await q(s, 'SELECT * FROM account_op'),
});

describe('credits/spend: the flag (GH-1680 C4)', () => {
  it('closed (no row, or any value but open) answers what an unknown path answers, and writes nothing', async () => {
    for (const flag of [undefined, 'closed', 'OPEN', '', ' open']) {
      const s = setup();
      const cookie = await member(s, 1000);
      await seedBrigade(s, { balance: 1000 });
      if (flag !== undefined) await setFlag(s, flag);
      const before = await everything(s);
      const r = await creditBuy(s, cookie, { item: 'unit', unitId: 'mbt_lavi' });
      const unknown = await s.h.call('POST', '/api/account/credits/nothing-here', { cookie, body: { op_id: op() } });
      expect([r.status, await r.json()], String(flag)).toEqual([unknown.status, await unknown.json()]);
      expect(r.status).toBe(404);
      expect(await everything(s)).toEqual(before);
    }
  });

  it('closed: GET state has no credits field; open, it carries the row (or null with none)', async () => {
    const s = setup();
    const cookie = await member(s);
    const state = async () => (await (await s.h.call('GET', '/api/account/state', { cookie })).json()) as Record<string, unknown>;
    expect(await state()).not.toHaveProperty('credits');
    await setFlag(s, 'open');
    expect((await state()).credits).toBeNull();
    await seedBrigade(s, { balance: 500, upgrades: { inf_squad: { armour: 1 } } });
    expect((await state()).credits).toEqual({ balance: 500, earned_total: 500, paid: {}, campaign_paid: {}, unlocks: [], upgrades: { inf_squad: { armour: 1 } }, picks: {}, legacy: {}, revision: 1 });
    await setFlag(s, 'closed');
    expect(await state()).not.toHaveProperty('credits');
  });

  it('closed: the coin spend prices against the campaign brigade, never brigade_state (today)', async () => {
    // brigade_state says inf_squad armour 1 is owned on credits; the campaign says nothing. Closed, the coin Buy of armour 1
    // is the next tier and lands; open, brigade_state owns it and the Buy of tier 1 is refused.
    const run = async (flag: string | undefined) => {
      const s = setup();
      const cookie = await member(s, 5000);
      await seedBrigade(s, { balance: 0, upgrades: { inf_squad: { armour: 1 } } });
      if (flag !== undefined) await setFlag(s, flag);
      return (await coinBuy(s, cookie, { item: 'tier', unitId: 'inf_squad', track: 'armour', tier: 1 })).status;
    };
    expect(await run(undefined)).toBe(200);
    expect(await run('closed')).toBe(200);
    expect(await run('open')).toBe(409);
  });
});

describe('credits/spend, open', () => {
  async function open(balance: number, o: { upgrades?: object; free?: number } = {}) {
    const s = setup();
    const cookie = await member(s, o.free ?? 0);
    await setFlag(s, 'open');
    await seedBrigade(s, { balance, upgrades: o.upgrades });
    return { s, cookie };
  }

  it('a unit Buy charges the JSON price (720) whatever price is sent, and journals one spend row', async () => {
    for (const price of [undefined, 1, 0, 999_999, -5]) {
      const { s, cookie } = await open(1000);
      const r = await creditBuy(s, cookie, { item: 'unit', unitId: 'mbt_lavi', ...(price === undefined ? {} : { price }) });
      expect(r.status, String(price)).toBe(200);
      expect(((await r.json()) as { credits: { balance: number; unlocks: string[]; revision: number } }).credits).toMatchObject({ balance: 280, unlocks: ['mbt_lavi'], revision: 2 });
      expect(await balanced(s)).toBe(280);
      expect(await spends(s)).toEqual([{ kind: 'spend', delta: -720, nonce: null, detail: { item: 'unit', unitId: 'mbt_lavi', price: 720 } }]);
    }
  });

  it('a tier Buy charges the run the server derives (115 for armour 1), ignoring a sent price and a sent from', async () => {
    const { s, cookie } = await open(1000);
    const r = await creditBuy(s, cookie, { item: 'tier', unitId: 'inf_squad', track: 'armour', to: 1, price: 1, from: 1 });
    expect(r.status).toBe(200);
    expect(await balanced(s)).toBe(885);
    expect(JSON.parse(String((await row(s))?.upgrades))).toEqual({ inf_squad: { armour: 1 } });
    // The next: armour 2 at 175. A stale `to` (armour 1 again, or a skip to 3) is `closed` and charges nothing.
    for (const to of [1, 3]) {
      const stale = await creditBuy(s, cookie, { item: 'tier', unitId: 'inf_squad', track: 'armour', to });
      expect([stale.status, ((await stale.json()) as { reason: string }).reason]).toEqual([409, 'closed']);
    }
    expect((await creditBuy(s, cookie, { item: 'tier', unitId: 'inf_squad', track: 'armour', to: 2 })).status).toBe(200);
    expect(await balanced(s)).toBe(710);
    expect((await spends(s)).map((x) => (x as unknown as { delta: number }).delta)).toEqual([-115, -175]);
  });

  it('a coin-held tier makes the credit run fill the earned path below it (115 + 175 for to 2)', async () => {
    const { s, cookie } = await open(1000, { free: 5000 });
    await setWalletEntitlements(s.h.db, 'm1', { units: {}, upgrades: { inf_squad: { armour: { tier: 1, paidTiers: 0 } } } });
    expect((await creditBuy(s, cookie, { item: 'tier', unitId: 'inf_squad', track: 'armour', to: 1 })).status).toBe(409);
    expect((await creditBuy(s, cookie, { item: 'tier', unitId: 'inf_squad', track: 'armour', to: 2 })).status).toBe(200);
    expect(await balanced(s)).toBe(710);
  });

  it('a short balance answers 409 credits with the row as it stands, and writes nothing', async () => {
    const { s, cookie } = await open(719);
    const before = await everything(s);
    const r = await creditBuy(s, cookie, { item: 'unit', unitId: 'mbt_lavi', price: 1 });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'refused', reason: 'credits', credits: expect.objectContaining({ balance: 719, revision: 1 }) });
    const tier = await creditBuy(s, cookie, { item: 'tier', unitId: 'mbt_lavi', track: 'armour', to: 1 });
    expect([tier.status, ((await tier.json()) as { reason: string }).reason]).toEqual([409, 'closed']); // lavi is not bought
    const { s: s2, cookie: c2 } = await open(114);
    const short = await creditBuy(s2, c2, { item: 'tier', unitId: 'inf_squad', track: 'armour', to: 1 });
    expect([short.status, ((await short.json()) as { reason: string }).reason]).toEqual([409, 'credits']);
    expect(await everything(s)).toEqual(before);
  });

  it('refuses what is not for sale as closed: an owned unit, an unknown unit or track, a malformed ask is a 400', async () => {
    const { s, cookie } = await open(5000);
    expect((await creditBuy(s, cookie, { item: 'unit', unitId: 'mbt_lavi' })).status).toBe(200);
    for (const body of [{ item: 'unit', unitId: 'mbt_lavi' }, { item: 'unit', unitId: 'no_such' }, { item: 'unit', unitId: 'inf_squad' }, { item: 'tier', unitId: 'inf_squad', track: 'nope', to: 1 }]) {
      const r = await creditBuy(s, cookie, body);
      expect([r.status, ((await r.json()) as { reason: string }).reason], JSON.stringify(body)).toEqual([409, 'closed']);
    }
    for (const body of [{ item: 'tier', unitId: 'inf_squad', track: 'armour' }, { item: 'tier', unitId: 'inf_squad', track: 'armour', to: 0 }, { item: 'gift', unitId: 'x' }, { item: 'unit' }]) {
      expect((await creditBuy(s, cookie, body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('GH-1680 C6: a member with no brigade_state row is seeded in the Buy\'s batch (no campaign: an empty row), then decided on it', async () => {
    const s = setup();
    const cookie = await member(s);
    await setFlag(s, 'open');
    const r = await creditBuy(s, cookie, { item: 'unit', unitId: 'mbt_lavi' });
    expect(r.status).toBe(409);
    // The refusal is the seeded row's: 0 credits, short of 720. The seed stands (it rode the stored 409), so the view exists.
    expect(await r.json()).toMatchObject({ error: 'refused', reason: 'credits', credits: { balance: 0, revision: 1 } });
    expect(await row(s)).toMatchObject({ balance: 0, revision: 1 });
    expect(await q(s, "SELECT kind, delta, nonce FROM credit_journal WHERE member_id = 'm1'")).toEqual([{ kind: 'migrate', delta: 0, nonce: 'migrate' }]);
  });

  it('while BRANCHES_OPEN is false a pick is never read: the run onto firepower 3 is the plain run, and no pick is written', async () => {
    const s = setup();
    const cookie = await member(s);
    await setFlag(s, 'open');
    await s.h.db
      .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 2000, 2000, '{}', '{}', '[\"mbt_lavi\"]', '{\"mbt_lavi\":{\"firepower\":2}}', '{}', '{}', 1, 1)")
      .run();
    await s.h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 2000, '{}', 'seed', 'migrate')").run();
    for (const pick of [2, 7, 'x']) {
      const r = await creditBuy(s, cookie, { item: 'tier', unitId: 'mbt_lavi', track: 'firepower', to: 3, pick });
      expect(r.status, String(pick)).toBe(pick === 2 ? 200 : 409); // the first lands; the others find the track maxed
    }
    expect(await balanced(s)).toBe(1050); // firepower 3 is 950
    expect(JSON.parse(String((await row(s))?.picks))).toEqual({});
    expect((await spends(s))[0]).toMatchObject({ detail: { item: 'tier', to: 3, price: 950 } });
    expect((await spends(s))[0]).not.toHaveProperty('detail.pick');
  });

  it('needs a session', async () => {
    const { s } = await open(1000);
    expect((await s.h.call('POST', '/api/account/credits/spend', { body: { op_id: op(), item: 'unit', unitId: 'mbt_lavi' } })).status).toBe(401);
    expect(await balanced(s)).toBe(1000);
  });

  it('a replay of one op id answers the stored result and charges once', async () => {
    const { s, cookie } = await open(1000);
    const body = { op_id: op(), item: 'unit', unitId: 'mbt_lavi' };
    const a = await s.h.call('POST', '/api/account/credits/spend', { cookie, body });
    const b = await s.h.call('POST', '/api/account/credits/spend', { cookie, body });
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await b.json()).toEqual(await a.json());
    expect(await balanced(s)).toBe(280);
  });
});

describe('a coin Buy and a credit Buy of one tier, priced off one read', () => {
  for (const order of ['coin first', 'credit first'] as const) {
    it(`cannot both land (${order})`, async () => {
      const s = setup({ race: 2 });
      const cookie = await member(s, 5000);
      await setFlag(s, 'open');
      await seedBrigade(s, { balance: 1000 });
      const coin = () => coinBuy(s, cookie, { item: 'tier', unitId: 'inf_squad', track: 'armour', tier: 1 });
      const credit = () => creditBuy(s, cookie, { item: 'tier', unitId: 'inf_squad', track: 'armour', to: 1 });
      const [a, b] = order === 'coin first' ? await Promise.all([coin(), credit()]) : await Promise.all([credit(), coin()]);
      expect(s.racing()?.opened()).toBe(true);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const coinTier = (await q(s, "SELECT COUNT(*) AS n FROM coin_journal WHERE kind = 'tier'"))[0] as { n: number };
      expect(coinTier.n + (await spends(s)).length).toBe(1);
      await balanced(s);
    });
  }

  it('a coin Buy that lands between a credit Buy\'s read and its batch sends it round again, and it is refused', async () => {
    // The credit Buy read armour at coins 0, earned 0 (to 1); the coin Buy of armour 1 lands first; the re-read's run is to 2.
    const s = setup({
      beforeFirstBatch: async (db) => {
        await db.prepare("UPDATE wallet SET entitlements = ?1, revision = revision + 1 WHERE member_id = 'm1'").bind(JSON.stringify({ units: {}, upgrades: { inf_squad: { armour: { tier: 1, paidTiers: 0 } } } })).run();
      },
    });
    const cookie = await member(s, 5000);
    await setFlag(s, 'open');
    await seedBrigade(s, { balance: 1000 });
    const r = await creditBuy(s, cookie, { item: 'tier', unitId: 'inf_squad', track: 'armour', to: 1 });
    expect([r.status, ((await r.json()) as { reason: string }).reason]).toEqual([409, 'closed']);
    expect(await balanced(s)).toBe(1000);
  });

  it('a credit Buy that lands between a coin Buy\'s read and its batch sends it round again, and it is refused', async () => {
    const s = setup({
      beforeFirstBatch: async (db) => {
        await db.prepare("UPDATE brigade_state SET upgrades = ?1, revision = revision + 1 WHERE member_id = 'm1'").bind(JSON.stringify({ inf_squad: { armour: 1 } })).run();
      },
    });
    const cookie = await member(s, 5000);
    await setFlag(s, 'open');
    await seedBrigade(s, { balance: 1000 });
    const r = await coinBuy(s, cookie, { item: 'tier', unitId: 'inf_squad', track: 'armour', tier: 1 });
    expect([r.status, ((await r.json()) as { reason: string }).reason]).toEqual([409, 'closed']);
    expect(await q(s, "SELECT * FROM coin_journal WHERE kind = 'tier'")).toEqual([]);
  });
});
