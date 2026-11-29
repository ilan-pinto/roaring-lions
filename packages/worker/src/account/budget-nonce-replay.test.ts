/**
 * GH-1680 C3 follow-up: `budgetedOp`'s nonce-replay retry (budget.ts, `isNonceReplay` beside `isCasFailure`). PR 1718's
 * review dropped it with a one-line mutation and every worker test stayed green, so nothing held it. This file does.
 *
 * The race it exists for, staged through the real `POST victory` route: two victory ops name ONE start. A credit grant's
 * journal row carries the start's id as its `nonce` (credit_journal's UNIQUE (member_id, nonce)). Victory B reads the
 * start as unused; victory A lands in full (consumes the start, grants, moves the brigade revision); B then reads the
 * brigade FRESH, so its guarded `brigade_state` write passes its CHECK and the batch fails on the nonce UNIQUE instead,
 * which `isCasFailure` does not match. The revisions moved, so it is a lost race: `budgetedOp` re-runs B's build, which
 * now reads the start as used and pays nothing. Without the retry the UNIQUE error escapes the route; with `CAS_TRIES` at 1
 * B answers 409 `busy`.
 *
 * For B's batch to fail on the nonce and not on a CHECK, neither victory may write the wallet: the member has already
 * won M1 at 3 stars (welcome, first win and every star paid), so both pay coins 0 and only the credit half writes.
 *
 * Every expected number is a literal read off `data/accounts/credit_bounds.json` for M1 `beit_sahwan_breach` (as
 * credit-grant.test.ts reads it): WORST1 prices 100 credits at 1 star, FULL1 220 at 2 stars.
 */
import { parseWorld, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it, vi, afterEach } from 'vitest';
import type { D1Like, D1Stmt } from '../d1';
import { metered, newMeter, type Meter } from '../test-d1-meter';
import { budgetedOp } from './budget';
import { creditWrite, MIGRATE_NONCE, readBrigade } from './credit';
import { handleAccount } from './routes';
import { accountHarness, ctxFor, seedWalletMember } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const MIN = 120_000;
/** The Workers Free plan's D1 queries per invocation, a batch as one (claim-budget.test.ts gates the claim against it). */
const LIMIT = 50;
const [M1 = ''] = worldMissionIds(parseWorld(world));
const op = (n: number): string => `${String(n).padStart(8, '0')}-7777-4777-8777-777777777777`;
const FULL1 = { carrying: 0, fielded: 9, lost: 0, roe: 100 }; // M1: 220 credits, 2 stars
const WORST1 = { carrying: 0, fielded: 9, lost: 9, roe: 0 }; // M1: 100 credits, 1 star
/** The victory build's read of the start it names (victory.ts): the race lands right after it. */
const START_READ = 'SELECT kind, response FROM account_op WHERE member_id = ?1 AND op_id = ?2';

afterEach(() => vi.restoreAllMocks());

/** `db`, with `race` (when armed) run once, right after the first start read returns: the start was read unused, and
 *  everything the build reads after it (the brigade included) sees the racer's write. */
function racing(db: D1Like, hook: { race: (() => Promise<void>) | null }): D1Like {
  const wrap = (inner: D1Stmt): D1Stmt => ({
    bind: (...v) => wrap(inner.bind(...v)),
    run: () => inner.run(),
    all: <T>() => inner.all<T>(),
    first: async <T>() => {
      const r = await inner.first<T>();
      const race = hook.race;
      if (race !== null) {
        hook.race = null;
        await race();
      }
      return r;
    },
  });
  return { prepare: (sql) => (sql === START_READ ? wrap(db.prepare(sql)) : db.prepare(sql)), batch: (ss) => db.batch(ss) };
}

function setup() {
  const clock = { now: T0 };
  const hook: { race: (() => Promise<void>) | null } = { race: null };
  /** One meter per invocation, in call order. */
  const meters: Meter[] = [];
  const h = accountHarness({
    now: T0,
    handler: (req, env, now) => {
      const meter = newMeter();
      meters.push(meter);
      const db = racing(metered(env.ACCOUNTS, meter, { limit: LIMIT, by: 'calls' }), hook);
      return handleAccount(req, { ...env, ACCOUNTS: db }, clock.now || now, { fetch: async () => new Response('no', { status: 500 }), minWinSeconds: { [M1]: 60 } });
    },
  });
  return { h, clock, hook, meters };
}
type S = ReturnType<typeof setup>;

const start = (s: S, cookie: string, n: number) => s.h.call('POST', '/api/account/mission/start', { cookie, body: { op_id: op(n), missionId: M1 } });
const win = (s: S, cookie: string, n: number, o: { start: number; stars: number; credit?: unknown }) =>
  s.h.call('POST', '/api/account/victory', {
    cookie,
    body: { op_id: op(n), missionId: M1, stars: o.stars, start: op(o.start), base: 0, campaign: null, ...(o.credit === undefined ? {} : { credit: o.credit }) },
  });
const q = async (s: S, sql: string) => (await s.h.db.prepare(sql).all()).results;

/** A member with a brigade row at 0, the credits flag open, and M1 already won at 3 stars (no credit facts: no grant),
 *  so a later M1 victory pays no coins and writes no wallet. Returns the cookie. */
async function member(s: S): Promise<string> {
  const { cookie } = await seedWalletMember(s.h.db, 'm1', T0);
  await s.h.db
    .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 0, 0, '{}', '{}', '[]', '{}', '{}', '{}', 1, 1)")
    .run();
  await s.h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  expect((await start(s, cookie, 1)).status).toBe(200);
  s.clock.now += MIN;
  const first = await win(s, cookie, 2, { start: 1, stars: 3 });
  expect(first.status).toBe(200);
  expect(((await first.json()) as { coins: number }).coins).toBeGreaterThan(0); // the fixture paid every coin M1 has
  return cookie;
}

describe('budgetedOp: a replayed grant nonce is a lost race, retried (GH-1680 C3)', () => {
  it('two victories on one start: the loser fails on the nonce UNIQUE, retries, and lands paying nothing; one grant stands', async () => {
    const s = setup();
    const cookie = await member(s);
    expect((await start(s, cookie, 10)).status).toBe(200);
    s.clock.now += MIN;
    const wallet0 = await q(s, 'SELECT * FROM wallet');

    let raced: { status: number; body: unknown } | null = null;
    s.hook.race = async () => {
      const r = await win(s, cookie, 11, { start: 10, stars: 1, credit: WORST1 });
      raced = { status: r.status, body: await r.json() };
    };
    const invocation = s.meters.length; // B's meter is the next one
    const b = await win(s, cookie, 12, { start: 10, stars: 2, credit: FULL1 });
    const meter = s.meters[invocation];

    // The racer (A) landed inside B's build, and was paid M1's 100 for its own report.
    expect(s.hook.race).toBeNull();
    expect(raced).toMatchObject({ status: 200, body: { coins: 0, credits: { granted: 100, balance: 100 } } });
    // B: without the race its better report would be paid the 120 difference. Its first batch lost on the nonce, its re-run
    // read the start as used, and it answers 200 paying nothing (never a thrown UNIQUE, never 409 busy).
    expect(b.status).toBe(200);
    expect(await b.json()).toMatchObject({ coins: 0, credits: { granted: 0, balance: 100 } });
    // Exactly one grant for the start, A's; the balance is the journal's sum; the day counter counted A's grant alone.
    expect(await q(s, "SELECT kind, delta, op_id, nonce FROM credit_journal WHERE member_id = 'm1' ORDER BY id")).toEqual([
      { kind: 'grant', delta: 100, op_id: op(11), nonce: op(10) },
    ]);
    expect(await q(s, "SELECT balance, earned_total, revision FROM brigade_state WHERE member_id = 'm1'")).toEqual([{ balance: 100, earned_total: 100, revision: 2 }]);
    expect(await q(s, "SELECT n FROM rate_day WHERE scope = 'acct-credits' AND key = 'm1'")).toEqual([{ n: 100 }]);
    // Neither victory wrote the wallet (the precondition of a nonce, not a CHECK, failure), and B's op is stored once.
    expect(await q(s, 'SELECT * FROM wallet')).toEqual(wallet0);
    expect(await q(s, `SELECT kind FROM account_op WHERE op_id IN ('${op(10)}', '${op(11)}', '${op(12)}') ORDER BY op_id`)).toEqual([
      { kind: 'mission.start.used' },
      { kind: 'victory' },
      { kind: 'victory' },
    ]);

    // Within the retry cap (`CAS_TRIES` is 3): B's invocation made exactly two batches (the lost one and the landing one),
    // and stayed under the platform's 50 queries (the meter throws on the 51st, and `over` records it even if swallowed).
    // The count is pinned exactly, as claim-budget.test.ts pins the claim's: 24 of 50 (A's queries are metered on its own
    // invocation), so a third try or a new query on this path shows here.
    expect(meter?.log.filter((l) => l.includes(' batch(')).length, meter?.log.join('\n')).toBe(2);
    expect(meter?.over).toBe(0);
    expect(meter?.calls, meter?.log.join('\n')).toBeLessThanOrEqual(LIMIT);
    expect(meter?.calls).toBe(24);

    // A retry of B's own op answers its stored result and writes nothing.
    const again = await win(s, cookie, 12, { start: 10, stars: 2, credit: FULL1 });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ coins: 0, credits: { granted: 0, balance: 100 } });
    expect(await q(s, "SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm1'")).toEqual([{ n: 1 }]);
  });

  // The other half of the same line: a nonce replay with NO revision moved is not a race but the bug, a 500 (never a
  // retry against nothing, never a thrown error).
  it('a nonce replay with no revision moved answers 500 at once, on the first try', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    await h.db
      .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 5, 5, '{}', '{}', '[]', '{}', '{}', '{}', 1, 1)")
      .run();
    // The nonce is already in the journal, and nothing moves while the op runs.
    await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'grant', 5, '{}', 'seed', 'n-1')").run();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    const out = await budgetedOp(ctxFor(h.env, T0), { memberId: 'm1', opId: op(40), kind: 'test' }, async () => {
      attempts++;
      const before = await readBrigade(h.db, 'm1');
      if (before === null) throw new Error('seeded');
      const entry = { kind: 'grant' as const, delta: 7, detail: {}, opId: op(40), nonce: 'n-1', at: T0 };
      return { statements: creditWrite(h.db, before, { ...before, balance: before.balance + 7, earned_total: before.earned_total + 7 }, [entry], T0), status: 200, response: { ok: true } };
    });
    expect(out).toEqual({ status: 500, body: { error: 'server' } });
    expect(attempts).toBe(1);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(await h.db.prepare("SELECT balance, revision FROM brigade_state WHERE member_id = 'm1'").first()).toEqual({ balance: 5, revision: 1 });
  });
});

// GH-1752 gap 2 (GH-1680 C6): the `migrated` branch in `budgetedOp`. `readOrSeed` refuses a migrated member BEFORE any batch
// (credit-migrate.ts), so every route test answering 409 `migrated` takes that path and none reached this one: dropping the
// branch left all 788 worker account tests green. This is the window between them: the seed was planned on a read that saw
// no row and no migrate row, and by its batch a migrate row stands while the member still has no brigade row. The seed's
// own `migrate` row then trips the journal's UNIQUE with no revision moved, and the answer is 409 `migrated`, never the 500.
describe('budgetedOp: a seed whose migrate row was beaten to the journal answers 409 migrated (GH-1680 C6, GH-1752)', () => {
  it('a member with no row whose journal gained its migrate row after the seed was planned: 409 migrated, one try, nothing written', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    const meter = newMeter();
    const db = metered(h.env.ACCOUNTS, meter, { limit: LIMIT, by: 'calls' });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    const out = await budgetedOp(ctxFor({ ...h.env, ACCOUNTS: db }, T0), { memberId: 'm1', opId: op(50), kind: 'test' }, async () => {
      attempts++;
      // The seed is planned: no row, and (until the line below) no migrate row.
      expect(await readBrigade(db, 'm1')).toBeNull();
      // A migrate row lands for the member, and no brigade row with it (the migrated member whose row is gone).
      await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 0, '{}', 'earlier', 'migrate')").run();
      const state = { balance: 0, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, picks: {}, legacy: {} };
      const entry = { kind: 'migrate' as const, delta: 0, detail: { via: 'lazy' }, opId: op(50), nonce: MIGRATE_NONCE, at: T0 };
      return { statements: creditWrite(db, { memberId: 'm1', row: null }, state, [entry], T0), status: 200, response: { ok: true } };
    });
    expect(out).toEqual({ status: 409, body: { error: 'migrated' } });
    expect(attempts).toBe(1);
    expect(errors).not.toHaveBeenCalled();
    // Nothing of the seed stands: no row, one migrate row (the earlier one), and no stored answer for the op.
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1'").first()).toEqual({ n: 0 });
    expect((await h.db.prepare("SELECT op_id FROM credit_journal WHERE member_id = 'm1'").all()).results).toEqual([{ op_id: 'earlier' }]);
    // The issue's bound is 48 of the platform's 50; the reading is pinned exactly, so a new query on this path shows here.
    expect(meter.over).toBe(0);
    expect(meter.calls, meter.log.join('\n')).toBeLessThanOrEqual(48);
    expect(meter.calls, meter.log.join('\n')).toBe(12);
  });

  // The branch's two guards, each held by its answer and not only by the meter: a nonce replay with nothing moved is the
  // 500 bug unless BOTH the member has no row AND its journal holds the migrate row.
  it.each([
    { name: 'a member WITH a row whose journal holds the migrate row', row: true, journal: 'migrate' },
    { name: 'a member with no row whose journal holds no migrate row (another nonce replayed)', row: false, journal: 'n-1' },
  ])('$name: a nonce replay with nothing moved is still 500, never 409 migrated', async ({ row, journal }) => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    if (row) {
      await h.db
        .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 0, 0, '{}', '{}', '[]', '{}', '{}', '{}', 1, 1)")
        .run();
    }
    await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'grant', 0, '{}', 'earlier', ?1)").bind(journal).run();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const out = await budgetedOp(ctxFor(h.env, T0), { memberId: 'm1', opId: op(60), kind: 'test' }, async () => {
      const before = await readBrigade(h.db, 'm1');
      const state = { balance: 0, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, picks: {}, legacy: {} };
      const entry = { kind: 'grant' as const, delta: 0, detail: {}, opId: op(60), nonce: journal, at: T0 };
      return { statements: creditWrite(h.db, before ?? { memberId: 'm1', row: null }, state, [entry], T0), status: 200, response: { ok: true } };
    });
    expect(out).toEqual({ status: 500, body: { error: 'server' } });
  });
});
