/**
 * GH-1680 C3: a victory grants brigade credits, behind `flags.credits` (the approved design §2, rulings Q2 and Q7).
 * Every expected number is a literal read off `data/accounts/credit_bounds.json` for the two missions used:
 *   M1 `beit_sahwan_breach`: carrying 0, force 9, ceiling 220. Full facts price 220 (2 stars); all lost at Conduct 0, 100 (1 star).
 *   M2 `beit_sahwan_1_recon`: carrying 2, force 10, ceiling 310. Full facts price 310 (3 stars).
 * (The oracle never imports the pricing it checks: a test that recomputed `creditValue` would pass any change to it.)
 */
import { CAMPAIGN_CREDITS, parseWorld, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const MIN = 120_000;
const [M1 = '', M2 = ''] = worldMissionIds(parseWorld(world));
const op = (n: number): string => `${String(n).padStart(8, '0')}-5555-4555-8555-555555555555`;
const FULL1 = { carrying: 0, fielded: 9, lost: 0, roe: 100 }; // M1: 220 credits, 2 stars
const WORST1 = { carrying: 0, fielded: 9, lost: 9, roe: 0 }; // M1: 100 credits, 1 star
const FULL2 = { carrying: 2, fielded: 10, lost: 0, roe: 100 }; // M2: 310 credits, 3 stars

afterEach(() => vi.restoreAllMocks());

function setup() {
  const clock = { now: T0 };
  const h = accountHarness({
    now: T0,
    handler: (req, env, now) => handleAccount(req, env, clock.now || now, { fetch: async () => new Response('no', { status: 500 }), minWinSeconds: { [M1]: 60, [M2]: 60 } }),
  });
  return { h, clock };
}
type S = ReturnType<typeof setup>;

const setFlag = (s: S, value: string) =>
  s.h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', ?1, 1) ON CONFLICT (name) DO UPDATE SET value = ?1").bind(value).run();
/** A raw `brigade_state` row and its balancing journal row (a fixture, as test-kit's coin rows are). */
async function seedBrigade(s: S, o: { balance?: number; paid?: Record<string, number>; campaign_paid?: Record<string, number> } = {}) {
  const balance = o.balance ?? 0;
  await s.h.db
    .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', ?1, ?1, ?2, ?3, '[]', '{}', '{}', '{}', 1, 1)")
    .bind(balance, JSON.stringify(o.paid ?? {}), JSON.stringify(o.campaign_paid ?? {}))
    .run();
  if (balance > 0) await s.h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', ?1, '{}', 'seed', 'migrate')").bind(balance).run();
}
const openLedger = (s: S, ledger: Record<string, unknown>) =>
  s.h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', ?1, '{}', 4, 1, 1)").bind(JSON.stringify(ledger)).run();

async function member(s: S) {
  return (await seedWalletMember(s.h.db, 'm1', T0)).cookie;
}
const start = (s: S, cookie: string, n: number, mission = M1) => s.h.call('POST', '/api/account/mission/start', { cookie, body: { op_id: op(n), missionId: mission } });
const win = (s: S, cookie: string, n: number, o: { start: number; stars?: number; mission?: string; credit?: unknown }) =>
  s.h.call('POST', '/api/account/victory', {
    cookie,
    body: { op_id: op(n), missionId: o.mission ?? M1, stars: o.stars ?? 2, start: op(o.start), base: 0, campaign: null, ...(o.credit === undefined ? {} : { credit: o.credit }) },
  });
/** A start at the clock, then a win one window later: returns the win's answer. */
async function play(s: S, cookie: string, n: number, o: { stars?: number; mission?: string; credit?: unknown }) {
  await start(s, cookie, n, o.mission ?? M1);
  s.clock.now += MIN;
  const r = await win(s, cookie, n + 1, { start: n, ...o });
  expect(r.status).toBe(200);
  // GH-1680 C5 added `credits.row` (the row after the grant, for the app's cache); these C3 oracles read the two figures.
  const b = (await r.json()) as { coins: number; credits?: { granted: number; balance: number | null; row?: unknown } };
  if (b.credits === undefined) return b;
  const { row: _row, ...credits } = b.credits;
  void _row;
  return { ...b, credits };
}
const q = async (s: S, sql: string) => (await s.h.db.prepare(sql).all()).results;
const brigade = async (s: S) => (await s.h.db.prepare("SELECT balance, earned_total, paid, campaign_paid, revision FROM brigade_state WHERE member_id = 'm1'").first<{ balance: number; earned_total: number; paid: string; campaign_paid: string; revision: number }>());
const journal = (s: S) => q(s, "SELECT kind, delta, detail, nonce FROM credit_journal WHERE member_id = 'm1' AND op_id != 'seed' ORDER BY id");
const dayCount = async (s: S) => ((await s.h.db.prepare("SELECT n FROM rate_day WHERE scope = 'acct-credits' AND key = 'm1' AND day = ?1").bind(Math.floor(s.clock.now / DAY)).first<{ n: number }>())?.n ?? 0);
/** C-1, checked after every paying step: the balance is the journal's sum. */
async function balances(s: S): Promise<number> {
  const b = await brigade(s);
  const sum = (await s.h.db.prepare("SELECT COALESCE(SUM(delta), 0) AS n FROM credit_journal WHERE member_id = 'm1'").first<{ n: number }>())?.n;
  expect(b?.balance).toBe(sum);
  return b?.balance ?? -1;
}

describe('victory credits: the flag (GH-1680 C3)', () => {
  /** Every row a victory could touch, and its answer, for one seeded run under `flag` (undefined: no row at all). */
  async function run(flag: string | undefined, credit: unknown = FULL1) {
    const s = setup();
    const cookie = await member(s);
    await seedBrigade(s, { balance: 40 });
    if (flag !== undefined) await setFlag(s, flag);
    const answer = await play(s, cookie, 1, { credit });
    const rows = {
      wallet: await q(s, 'SELECT * FROM wallet'),
      coins: await q(s, 'SELECT * FROM coin_journal'),
      brigade: await q(s, 'SELECT * FROM brigade_state'),
      credits: await q(s, 'SELECT * FROM credit_journal'),
      days: await q(s, 'SELECT * FROM rate_day ORDER BY scope'),
      ops: await q(s, 'SELECT * FROM account_op ORDER BY op_id'),
      campaign: await q(s, 'SELECT * FROM campaign_state'),
    };
    return { answer, rows };
  }

  it('closed (no row, or any value but open) is byte-identical to a victory with no credit facts: no answer field, no credit row', async () => {
    const today = await run(undefined, undefined); // the body an older client sends, flag absent: what a victory did before C3
    expect(today.answer.coins).toBeGreaterThan(0);
    expect(today.answer).not.toHaveProperty('credits');
    for (const flag of [undefined, 'closed', 'OPEN', 'opened', '', ' open']) {
      const closed = await run(flag);
      expect(closed, String(flag)).toEqual(today);
    }
    // The seeded row and its journal stood still: the fixture's 40, its one row, and no acct-credits counter.
    expect(today.rows.brigade).toMatchObject([{ balance: 40, revision: 1 }]);
    expect(today.rows.credits).toHaveLength(1);
    expect(JSON.stringify(today.rows.days)).not.toContain('acct-credits');
  });

  it("open: the same run grants the mission's credits as a grant row whose nonce is the start's id", async () => {
    const open = await run('open');
    expect(open.answer.credits).toMatchObject({ granted: 220, balance: 260 });
    expect(open.answer.coins).toBe((await run(undefined)).answer.coins); // the coins are unchanged by the grant
    expect(open.rows.brigade).toMatchObject([{ balance: 260, earned_total: 260, paid: `{"${M1}":220}`, campaign_paid: `{"${M1}":220}`, revision: 2 }]);
    expect(open.rows.credits).toMatchObject([{ kind: 'migrate', delta: 40 }, { kind: 'grant', delta: 220, nonce: op(1), op_id: op(2) }]);
    expect(JSON.parse(String((open.rows.credits[1] as { detail: string }).detail))).toEqual({ missionId: M1, value: 220, scope: 'campaign' });
  });
});

describe('victory credits: what is paid (GH-1680 C3, flag open)', () => {
  async function opened(seed: Parameters<typeof seedBrigade>[1] = {}) {
    const s = setup();
    const cookie = await member(s);
    await seedBrigade(s, seed);
    await setFlag(s, 'open');
    return { s, cookie };
  }

  it('replay the same nonce: the second victory pays 0 credits, and the journal holds one grant (the slice falsification)', async () => {
    const { s, cookie } = await opened();
    expect((await play(s, cookie, 1, { stars: 1, credit: WORST1 })).credits).toEqual({ granted: 100, balance: 100 });
    // A second victory op naming the SAME start, with a better report the improvement rule alone would pay 120 for: only
    // the consumed nonce stands between it and a grant.
    const again = await win(s, cookie, 3, { start: 1, stars: 2, credit: FULL1 });
    expect(again.status).toBe(200);
    expect(((await again.json()) as { credits: unknown }).credits).toMatchObject({ granted: 0, balance: 100 });
    // ...and the first op's own retry answers its stored result, writing nothing.
    const retry = await win(s, cookie, 2, { start: 1, stars: 1, credit: WORST1 });
    expect(((await retry.json()) as { credits: unknown }).credits).toMatchObject({ granted: 100, balance: 100 });
    expect(await journal(s)).toHaveLength(1);
    expect(await balances(s)).toBe(100);
  });

  it('improvement only: a worse run pays its worth, a better one the difference, the same one nothing', async () => {
    const { s, cookie } = await opened();
    expect((await play(s, cookie, 1, { stars: 1, credit: WORST1 })).credits?.granted).toBe(100);
    expect((await play(s, cookie, 3, { stars: 2, credit: FULL1 })).credits?.granted).toBe(120);
    expect((await play(s, cookie, 5, { stars: 2, credit: FULL1 })).credits?.granted).toBe(0);
    expect((await play(s, cookie, 7, { stars: 1, credit: WORST1 })).credits?.granted).toBe(0);
    expect((await journal(s)).map((r) => (r as { delta: number }).delta)).toEqual([100, 120]);
    expect(await balances(s)).toBe(220);
    expect(JSON.parse((await brigade(s))?.campaign_paid ?? '')).toEqual({ [M1]: 220 });
  });

  it("scope: an out-of-scope (lifetime) start pays 0 where the lifetime record already holds the run; once open, the campaign's record pays it", async () => {
    // As after a new campaign: the lifetime best holds 310 for M2, the campaign's record is empty.
    const { s, cookie } = await opened({ paid: { [M2]: 310 } });
    const out = await play(s, cookie, 1, { mission: M2, stars: 3, credit: FULL2 }); // M2 is not open: the start stored 'lifetime'
    expect(out.coins).toBeGreaterThan(0); // the coins are paid as ever
    expect(out.credits).toEqual({ granted: 0, balance: 0 });
    await openLedger(s, { 'campaign.completed_missions': [M1] }); // now M2 is open in the stored campaign
    expect((await play(s, cookie, 3, { mission: M2, stars: 3, credit: FULL2 })).credits).toEqual({ granted: 310, balance: 310 });
    expect(JSON.parse(String((await journal(s)).map((r) => (r as { detail: string }).detail)[0]))).toMatchObject({ scope: 'campaign' });
  });

  // The steward's review of C2: a start stored before C2 deployed carries no `scope`. It pays its coins and no credits.
  it('a start stored with no scope (before C2) pays the coins and no credits; the same start with its scope pays', async () => {
    const pre = async (strip: boolean) => {
      const { s, cookie } = await opened();
      await start(s, cookie, 1);
      if (strip) await s.h.db.prepare("UPDATE account_op SET response = json_remove(response, '$.b.scope') WHERE kind = 'mission.start'").run();
      const stored = await s.h.db.prepare("SELECT response FROM account_op WHERE kind = 'mission.start'").first<{ response: string }>();
      expect(stored?.response.includes('"scope"')).toBe(!strip); // the fixture did what it says
      s.clock.now += MIN;
      const r = await win(s, cookie, 2, { start: 1, credit: FULL1 });
      return { s, answer: (await r.json()) as { coins: number; credits: unknown } };
    };
    const old = await pre(true);
    expect(old.answer.coins).toBeGreaterThan(0);
    expect(old.answer.credits).toMatchObject({ granted: 0, balance: 0 });
    expect(await journal(old.s)).toEqual([]);
    // ...and the start was still consumed: its coins are paid once, as ever.
    expect(await q(old.s, "SELECT kind FROM account_op WHERE op_id = '" + op(1) + "'")).toEqual([{ kind: 'mission.start.used' }]);
    const current = await pre(false);
    expect(current.answer.coins).toBe(old.answer.coins);
    expect(current.answer.credits).toMatchObject({ granted: 220, balance: 220 });
  });

  it('Q7: stars that disagree with the facts pay the coins and no credits, and it is logged', async () => {
    const { s, cookie } = await opened();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const out = await play(s, cookie, 1, { stars: 3, credit: FULL1 }); // the facts imply 2 stars
    expect(out.credits).toEqual({ granted: 0, balance: 0 });
    expect(out.coins).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toEqual({ missionId: M1, stars: 3, factStars: 2 });
    expect(await journal(s)).toEqual([]);
    // The coins are exactly what the same claimed stars pay with no facts at all.
    const ref = await opened();
    expect((await play(ref.s, ref.cookie, 1, { stars: 3 })).coins).toBe(out.coins);
  });

  it('the clamp: facts past the bound price at the ceiling, never above it', async () => {
    const { s, cookie } = await opened();
    const out = await play(s, cookie, 1, { stars: 2, credit: { carrying: 9, fielded: 900, lost: 0, roe: 100 } });
    expect(out.credits).toEqual({ granted: 220, balance: 220 });
  });

  it('Q2: the day cap stops at 10,970 granted, records only what it paid, and the next UTC day pays the rest', async () => {
    // Was 9242: dev's content (Jurf Nadi, Mina Sahil, Khan Rafid IV; `stores.ts`) moved the campaign's pay to 11,176; GH-1907 with GH-1963 moved it to 11,128; GH-2206 to 11,174; GH-1360 S5b (2026-12-15, VEHICLE_TO_INFANTRY_GAP 1 -> 2) to 11,171; GH-2829 (GH-7 S6) to 11,227; GH-73 B3 (the barrier resist) to 11,247; the epoch-11 tree to 11,269; GH-3271 to 11,279; GH-3293 to 11,151; GH-1387 to 10,970.
    expect(CAMPAIGN_CREDITS).toBe(10970);
    const { s, cookie } = await opened();
    await s.h.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('acct-credits', 'm1', ?1, 10920)").bind(Math.floor(T0 / DAY)).run();
    expect((await play(s, cookie, 1, { credit: FULL1 })).credits).toEqual({ granted: 50, balance: 50 });
    expect(await dayCount(s)).toBe(10970);
    expect(JSON.parse(String(((await journal(s))[0] as { detail: string }).detail))).toEqual({ missionId: M1, value: 220, scope: 'campaign', capped: 170 });
    expect(JSON.parse((await brigade(s))?.campaign_paid ?? '')).toEqual({ [M1]: 50 });
    // Spent for today: the same run pays nothing more.
    expect((await play(s, cookie, 3, { credit: FULL1 })).credits?.granted).toBe(0);
    // The next UTC day: the remainder, and the day's own count starts again.
    s.clock.now = T0 + DAY;
    expect((await play(s, cookie, 5, { credit: FULL1 })).credits?.granted).toBe(170);
    expect(await dayCount(s)).toBe(170);
    expect(await balances(s)).toBe(220);
  });

  it('pays nothing, and still answers 200 with the coins, for a malformed credit, no credit, or a member with no row and nothing to migrate', async () => {
    const { s, cookie } = await opened();
    expect((await play(s, cookie, 1, { credit: { ...FULL1, lost: 1.5 } })).credits).toEqual({ granted: 0, balance: 0 });
    expect((await play(s, cookie, 3, {})).credits).toEqual({ granted: 0, balance: 0 });
    // No row and no stored campaign: nothing to migrate, so (the C6 review) the victory seeds no row from nothing and pays
    // no credits, as before C6. The member's one migrate waits for a real source (a claim's campaign), and the device's
    // local pay rides the campaign it stores. A grant never creates the row itself.
    const bare = setup();
    const c2 = await member(bare);
    await setFlag(bare, 'open');
    const out = await play(bare, c2, 1, { credit: FULL1 });
    expect(out.coins).toBeGreaterThan(0);
    expect(out.credits).toEqual({ granted: 0, balance: null });
    expect(await q(bare, 'SELECT * FROM brigade_state')).toEqual([]);
    expect(await q(bare, 'SELECT * FROM credit_journal')).toEqual([]);
  });
});
