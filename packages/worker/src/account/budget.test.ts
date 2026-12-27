import { parseWorld, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it, vi } from 'vitest';
import { budgetedOp } from './budget';
import { OpReject } from './op';
import { asRoar, capGuard, readWallet, walletWrite } from './coin';
import { CAS_TRIES } from './config';
import { creditWrite, readBrigade } from './credit';
import { ACCOUNT_ROUTES } from './routes';
import { accountHarness, ctxFor, memberTablesInMigration, seedWalletMember, swappableHarness } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const op = (n: number): string => `${String(n).padStart(8, '0')}-2222-4222-8222-222222222222`;
const M1 = worldMissionIds(parseWorld(world))[0] ?? '';
type H = ReturnType<typeof accountHarness>;

async function memberRows(h: H): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of memberTablesInMigration()) out[t] = (await h.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())?.n ?? 0;
  return out;
}
const spend = (h: H, n: number) =>
  h.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('acct-ops', 'm1', ?1, ?2) ON CONFLICT (scope, key, day) DO UPDATE SET n = ?2").bind(Math.floor(T0 / DAY), n).run();
const opsToday = async (h: H): Promise<number> =>
  (await h.db.prepare("SELECT n FROM rate_day WHERE scope = 'acct-ops' AND key = 'm1'").first<{ n: number }>())?.n ?? 0;

describe('budgetedOp', () => {
  it('retry_spends_no_budget', async () => {
    const h = accountHarness({ now: T0 });
    const { cookie } = await seedWalletMember(h.db, 'm1', T0);
    await spend(h, 399);
    const patch = (id: string) => h.call('PATCH', '/api/account/profile', { cookie, body: { op_id: id, displayName: 'Alpha' } });
    const a = await patch(op(1));
    expect(a.status).toBe(200);
    expect(await opsToday(h)).toBe(400);
    const b = await patch(op(1));
    expect([b.status, await b.json()]).toEqual([200, await a.clone().json()]);
    expect(await opsToday(h)).toBe(400);
    const before = await memberRows(h);
    expect((await patch(op(2))).status).toBe(429);
    expect(await memberRows(h)).toEqual(before);
  });

  it('the budget is charged once across retries, and an exhausted race answers 409 busy', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    const ctx = ctxFor(h.env, T0);
    const losses = async (lose: number) => {
      let attempts = 0;
      return {
        attempts: () => attempts,
        out: await budgetedOp(ctx, { memberId: 'm1', opId: op(lose + 10), kind: 'test' }, async () => {
          const before = await readWallet(h.db, 'm1');
          // Another writer lands between this read and this batch, `lose` times.
          if (attempts++ < lose) await h.db.prepare("UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'").run();
          return { statements: walletWrite(h.db, before, { roar: asRoar(before, []), earnLifetime: before.earnLifetime }, []), status: 200, response: { ok: true } };
        }),
      };
    };
    const landed = await losses(2);
    expect(landed.out).toEqual({ status: 200, body: { ok: true } });
    expect(landed.attempts()).toBe(3);
    expect(await opsToday(h)).toBe(1);
    const busy = await losses(CAS_TRIES);
    expect(busy.out).toEqual({ status: 409, body: { error: 'busy' } });
    expect(busy.attempts()).toBe(CAS_TRIES);
    expect(await opsToday(h)).toBe(2);
    expect(await h.db.prepare('SELECT COUNT(*) AS n FROM account_op').first()).toEqual({ n: 1 });
  });

  // GH-1680 C3 (C1's review): a credit write guards `brigade_state` like the wallet, so the race check must read the brigade
  // revision too, or a lost credit race (nothing else moved) answers 500 instead of retrying.
  it('a lost brigade_state race retries and lands, never 500', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    await h.db
      .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 0, 0, '{}', '{}', '[]', '{}', '{}', '{}', 1, 1)")
      .run();
    const ctx = ctxFor(h.env, T0);
    let attempts = 0;
    const out = await budgetedOp(ctx, { memberId: 'm1', opId: op(30), kind: 'test' }, async () => {
      const before = await readBrigade(h.db, 'm1');
      if (before === null) throw new Error('seeded');
      // Another credit writer lands between this read and this batch, twice. Only the brigade revision moves.
      if (attempts++ < 2) await h.db.prepare("UPDATE brigade_state SET revision = revision + 1 WHERE member_id = 'm1'").run();
      const entry = { kind: 'grant' as const, delta: 5, detail: {}, opId: op(30), nonce: null, at: T0 };
      return { statements: creditWrite(h.db, before, { ...before, balance: before.balance + 5 }, [entry], T0), status: 200, response: { ok: true } };
    });
    expect(out).toEqual({ status: 200, body: { ok: true } });
    expect(attempts).toBe(3);
    expect(await h.db.prepare("SELECT balance FROM brigade_state WHERE member_id = 'm1'").first()).toEqual({ balance: 5 });
  });

  // The claim's query budget (`claim-budget.test.ts`): the revisions read after a lost race is the next try's `seen` (one read,
  // not two). A later try that fails a CHECK with nothing moved since THAT read is still the bug, a 500, never a lenient retry
  // against the first read.
  it('a CHECK failure on a later try with nothing moved since the last race answers 500, not busy', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    const ctx = ctxFor(h.env, T0);
    let attempts = 0;
    let stale: Awaited<ReturnType<typeof readWallet>> | null = null;
    const errors: unknown[] = [];
    const quiet = console.error;
    console.error = (...a: unknown[]) => void errors.push(a);
    try {
      const out = await budgetedOp(ctx, { memberId: 'm1', opId: op(40), kind: 'test' }, async () => {
        // The first try loses a real race; every try writes at the revision the FIRST read saw, so the second fails its
        // guard although nothing moved after the first failure.
        stale ??= await readWallet(h.db, 'm1');
        if (attempts++ === 0) await h.db.prepare("UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'").run();
        return { statements: walletWrite(h.db, stale, { roar: asRoar(stale, []), earnLifetime: stale.earnLifetime }, []), status: 200, response: { ok: true } };
      });
      expect(out).toEqual({ status: 500, body: { error: 'server' } });
      expect(attempts).toBe(2);
      expect(errors.length).toBe(1);
    } finally {
      console.error = quiet;
    }
  });

  // The same, after a tripped slot guard (`retryOnCap`, the claim's R24): the re-run's `seen` is re-read there too. A racer
  // that moved the wallet while the first try tripped the cap must not make the second try's real bug (a CHECK failure with
  // nothing moved since) look like a lost race: it answers 500 at once, and the third try (which would land) never runs.
  it('retryOnCap re-reads the revisions: a CHECK failure after a cap retry with nothing moved since answers 500', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    const ctx = ctxFor(h.env, T0);
    let attempts = 0;
    let stale: Awaited<ReturnType<typeof readWallet>> | null = null;
    const errors: unknown[] = [];
    const quiet = console.error;
    console.error = (...a: unknown[]) => void errors.push(a);
    try {
      const out = await budgetedOp(ctx, { memberId: 'm1', opId: op(41), kind: 'test', retryOnCap: true }, async () => {
        const n = attempts++;
        if (n === 0) {
          stale = await readWallet(h.db, 'm1');
          // A racer moves the wallet, and this try's slot guard trips (a count of 1 against a cap of 0).
          await h.db.prepare("UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'").run();
          return { statements: [capGuard(h.db, 'm1', 'SELECT 1', 0)], status: 200, response: { ok: true } };
        }
        // The second try writes at the stale revision (the bug); a third would write at the fresh one and land.
        const w = n === 1 && stale !== null ? stale : await readWallet(h.db, 'm1');
        return { statements: walletWrite(h.db, w, { roar: asRoar(w, []), earnLifetime: w.earnLifetime }, []), status: 200, response: { ok: true } };
      });
      expect(out).toEqual({ status: 500, body: { error: 'server' } });
      expect(attempts).toBe(2);
      expect(errors.length).toBe(1);
    } finally {
      console.error = quiet;
    }
  });

  it('a bad op id is a 400 and spends nothing; an OpReject writes nothing', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    const ctx = ctxFor(h.env, T0);
    expect(await budgetedOp(ctx, { memberId: 'm1', opId: 'nope', kind: 'test' }, async () => ({ statements: [], status: 200, response: 1 }))).toEqual({ status: 400, body: { error: 'op_id' } });
    expect(await opsToday(h)).toBe(0);
    const rejected = await budgetedOp(ctx, { memberId: 'm1', opId: op(3), kind: 'test' }, async () => { throw new OpReject(404, { error: 'nope' }); });
    expect(rejected).toEqual({ status: 404, body: { error: 'nope' } });
    expect(await h.db.prepare('SELECT COUNT(*) AS n FROM account_op').first()).toEqual({ n: 0 });
  });
});

// GH-2515: the optional `before` read, ahead of every budget check and charge.
describe('budgetedOp with a before read (GH-2515)', () => {
  const ok = async () => ({ statements: [], status: 200, response: { ok: true } });

  it('an OpReject from before answers its status and body: nothing charged, nothing stored, and the build never runs', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    let built = 0;
    let checked = 0;
    const out = await budgetedOp(
      ctxFor(h.env, T0),
      {
        memberId: 'm1', opId: op(70), kind: 'test',
        extra: { check: async () => { checked++; return true; }, bump: async () => true },
        before: async () => { throw new OpReject(500, { error: 'storage' }); },
      },
      async () => { built++; return ok(); },
    );
    expect(out).toEqual({ status: 500, body: { error: 'storage' } });
    expect([built, checked, await opsToday(h)]).toEqual([0, 0, 0]);
    expect(await h.db.prepare('SELECT COUNT(*) AS n FROM account_op').first()).toEqual({ n: 0 });
  });

  it('any other throw from before (a D1 error) propagates: it is not swallowed into an answer', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    const run = budgetedOp(ctxFor(h.env, T0), { memberId: 'm1', opId: op(71), kind: 'test', before: async () => { throw new Error('D1_ERROR: network'); } }, ok);
    await expect(run).rejects.toThrow('D1_ERROR: network');
    expect(await opsToday(h)).toBe(0);
  });

  it('a replayed op id answers as stored and never runs before (the stored-answer replay comes first)', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    const ctx = ctxFor(h.env, T0);
    expect(await budgetedOp(ctx, { memberId: 'm1', opId: op(72), kind: 'test' }, ok)).toEqual({ status: 200, body: { ok: true } });
    let befores = 0;
    const again = await budgetedOp(ctx, { memberId: 'm1', opId: op(72), kind: 'test', before: async () => { befores++; throw new OpReject(500, { error: 'storage' }); } }, ok);
    expect(again).toEqual({ status: 200, body: { ok: true } });
    expect(befores).toBe(0);
    expect(await opsToday(h)).toBe(1);
  });

  it('the revisions are read before before: a write landing after it (in the charges) is a lost race that re-runs, never a 500', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    let early: Awaited<ReturnType<typeof readWallet>> | null = null;
    let attempts = 0;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const out = await budgetedOp(
      ctxFor(h.env, T0),
      {
        memberId: 'm1', opId: op(73), kind: 'test',
        before: async (d) => { early = await readWallet(d, 'm1'); },
        // Another tab writes the wallet while this op is charged.
        extra: { check: async () => true, bump: async (d) => { await d.prepare("UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'").run(); return true; } },
      },
      async () => {
        // The first try reuses the early read, as the claim does; a re-run reads afresh.
        const w = attempts++ === 0 && early !== null ? early : await readWallet(h.db, 'm1');
        return { statements: walletWrite(h.db, w, { roar: asRoar(w, []), earnLifetime: w.earnLifetime }, []), status: 200, response: { ok: true } };
      },
    );
    expect(out).toEqual({ status: 200, body: { ok: true } });
    expect(attempts).toBe(2);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('a failure the route names in lostRace re-runs the build (within CAS_TRIES); one it does not name still throws', async () => {
    const h = accountHarness({ now: T0 });
    await seedWalletMember(h.db, 'm1', T0);
    const ctx = ctxFor(h.env, T0);
    let attempts = 0;
    const taken = new Error('UNIQUE constraint failed: thing.key');
    const out = await budgetedOp(ctx, { memberId: 'm1', opId: op(74), kind: 'test', lostRace: (e) => e === taken }, async () => {
      if (attempts++ === 0) throw taken;
      return ok();
    });
    expect(out).toEqual({ status: 200, body: { ok: true } });
    expect(attempts).toBe(2);
    const always = await budgetedOp(ctx, { memberId: 'm1', opId: op(75), kind: 'test', lostRace: () => true }, async () => { throw taken; });
    expect(always).toEqual({ status: 409, body: { error: 'busy' } });
    await expect(budgetedOp(ctx, { memberId: 'm1', opId: op(76), kind: 'test' }, async () => { throw taken; })).rejects.toThrow('thing.key');
  });
});

// A2-25: every write route is budgeted. Each later A2 task adds its own rows here.
interface BudgetRow { key: string; call: (h: H, cookie: string) => Promise<Response> }
const BUDGETED: BudgetRow[] = [
  { key: 'PATCH profile', call: (h, cookie) => h.call('PATCH', '/api/account/profile', { cookie, body: { op_id: op(50), displayName: 'Alpha' } }) },
  { key: 'DELETE identity/:id', call: (h, cookie) => h.call('DELETE', '/api/account/identity/ip', { cookie, body: { op_id: op(51) } }) },
  { key: 'POST mission/start', call: (h, cookie) => h.call('POST', '/api/account/mission/start', { cookie, body: { op_id: op(52), missionId: M1 } }) },
  { key: 'POST victory', call: (h, cookie) => h.call('POST', '/api/account/victory', { cookie, body: { op_id: op(53), missionId: M1, stars: 1, start: null, base: 0, campaign: null } }) },
  { key: 'POST spend', call: (h, cookie) => h.call('POST', '/api/account/spend', { cookie, body: { op_id: op(54), item: 'unit', unitId: 'dozer_d9' } }) },
  { key: 'POST coupon', call: (h, cookie) => h.call('POST', '/api/account/coupon', { cookie, body: { op_id: op(55), code: 'x' } }) },
  { key: 'PUT campaign', call: (h, cookie) => h.call('PUT', '/api/account/campaign', { cookie, body: { op_id: op(57), base: 0, ledger: {}, brigade: {}, tutorialDone: false } }) },
  { key: 'PUT slots/:id', call: (h, cookie) => h.call('PUT', '/api/account/slots/s1', { cookie, body: { op_id: op(58), name: 'A', savedAt: 1, build: 'b', body: { version: 1, id: 's1', name: 'A', savedAt: 1, build: 'b', ledger: {}, account: {} } } }) },
  { key: 'DELETE slots/:id', call: (h, cookie) => h.call('DELETE', '/api/account/slots/s1', { cookie, body: { op_id: op(59) } }) },
  { key: 'POST claim', call: (h, cookie) => h.call('POST', '/api/account/claim', { cookie, body: { op_id: op(60), device_id: op(61), campaign: null, slots: [], wallet: {}, coupons: [] } }) },
  { key: 'POST reset-free', call: (h, cookie) => h.call('POST', '/api/account/reset-free', { cookie, body: { op_id: op(56) } }) },
  // GH-1680 C4: behind `flags.credits` (closed, it is the dispatcher's 404 and spends nothing), so the row opens it.
  {
    key: 'POST credits/spend',
    call: async (h, cookie) => {
      await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
      return h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(62), item: 'unit', unitId: 'mbt_lavi' } });
    },
  },
  // GH-1680 C5: "New campaign"'s credit half, behind the same flag.
  {
    key: 'POST credits/new-campaign',
    call: async (h, cookie) => {
      await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
      return h.call('POST', '/api/account/credits/new-campaign', { cookie, body: { op_id: op(63) } });
    },
  },
  // GH-1680 C10: the credits work a claim leaves, behind the same flag.
  {
    key: 'POST credits/settle',
    call: async (h, cookie) => {
      await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
      return h.call('POST', '/api/account/credits/settle', { cookie, body: { op_id: op(64) } });
    },
  },
];
// Not budgeted, by name. `DELETE identity/:id` is NOT here: it is budgeted (plan §0.48), so it is in the table above.
const EXEMPT = new Set(['POST delete', 'POST gone', 'POST logout', 'POST logout-all', 'POST steam/start', 'POST google/start']);

describe('every write route refuses over budget (A2-25)', () => {
  for (const row of BUDGETED) {
    it(`${row.key}: acct-ops spent answers 429 and writes nothing`, async () => {
      const h = accountHarness({ now: T0 });
      const { cookie } = await seedWalletMember(h.db, 'm1', T0);
      await h.db.prepare("INSERT INTO member_identity (id, member_id, provider, subject, created_at) VALUES ('is','m1','steam','76561197960287930',?1)").bind(T0).run();
      await h.db.prepare("INSERT INTO member_identity (id, member_id, provider, subject, created_at) VALUES ('ip','m1','passkey','c1',?1)").bind(T0).run();
      await spend(h, 400);
      const before = await memberRows(h);
      // T0 is 01:00 UTC: 23 hours, 82,800 s, are left of the day, and the answer says so, as a read's day limit does.
      const res = await row.call(h, cookie);
      expect([res.status, await res.json(), res.headers.get('retry-after')]).toEqual([429, { error: 'limit' }, '82800']);
      expect(await memberRows(h)).toEqual(before);
    });
  }

  const start = (h: H, cookie: string, id: string) => h.call('POST', '/api/account/mission/start', { cookie, body: { op_id: id, missionId: M1 } });
  const told = async (r: Response) => [r.status, await r.json(), r.headers.get('retry-after')];

  it('the count for all spent: the same answer, with the seconds to the next UTC day', async () => {
    const h = accountHarness({ now: T0 });
    const { cookie } = await seedWalletMember(h.db, 'm1', T0);
    await h.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('acct-all', '', ?1, 20000)").bind(Math.floor(T0 / DAY)).run();
    expect(await told(await start(h, cookie, op(70)))).toEqual([429, { error: 'limit' }, '82800']);
    expect(await opsToday(h)).toBe(0);
  });

  it("a route's own day count spent (the claim's five): the same answer", async () => {
    const h = accountHarness({ now: T0 });
    const { cookie } = await seedWalletMember(h.db, 'm1', T0);
    await h.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('acct-claim', 'm1', ?1, 5)").bind(Math.floor(T0 / DAY)).run();
    const res = await h.call('POST', '/api/account/claim', { cookie, body: { op_id: op(71), device_id: op(72), campaign: null, slots: [], wallet: {}, coupons: [] } });
    expect(await told(res)).toEqual([429, { error: 'limit' }, '82800']);
  });

  it('the last second of the day says 1, and the next day the same write is taken', async () => {
    const clock = { t: 20_001 * DAY - 1000 };
    const { h } = swappableHarness(T0, clock);
    const { cookie } = await seedWalletMember(h.db, 'm1', T0);
    await h.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('acct-ops', 'm1', 20000, 400)").run();
    const ask = () => h.call('POST', '/api/account/mission/start', { cookie, body: { op_id: op(73), missionId: M1 } });
    expect(await told(await ask())).toEqual([429, { error: 'limit' }, '1']);
    clock.t = 20_001 * DAY - 1;
    expect(await told(await ask())).toEqual([429, { error: 'limit' }, '1']);
    clock.t = 20_001 * DAY;
    const next = await ask();
    expect([next.status, next.headers.get('retry-after')]).toEqual([200, null]);
  });

  it("only a day's count says when: the per-minute limiter's 429 and every other answer carry no such header", async () => {
    const minute = accountHarness({ now: T0, denyLimiter: ['ACCOUNT_OP_LIMIT'] });
    const m = await seedWalletMember(minute.db, 'm1', T0);
    expect(await told(await start(minute, m.cookie, op(74)))).toEqual([429, { error: 'limit' }, null]);

    const h = accountHarness({ now: T0 });
    const { cookie } = await seedWalletMember(h.db, 'm1', T0);
    const taken = await start(h, cookie, op(75));
    expect([taken.status, taken.headers.get('retry-after')]).toEqual([200, null]);
    const bad = await h.call('POST', '/api/account/mission/start', { cookie, body: { op_id: op(76), missionId: 'no-such-mission' } });
    expect([bad.status, bad.headers.get('retry-after')]).toEqual([400, null]);
    // A write the server already answered comes back as stored, also on a spent day: nothing to wait for.
    await spend(h, 400);
    const again = await start(h, cookie, op(75));
    expect([again.status, await again.json(), again.headers.get('retry-after')]).toEqual([200, await taken.clone().json(), null]);
  });

  it('the wait is never stored with the answer: a refusal writes no op row, so the next day has nothing to replay', async () => {
    const h = accountHarness({ now: T0 });
    const { cookie } = await seedWalletMember(h.db, 'm1', T0);
    await spend(h, 400);
    expect((await start(h, cookie, op(77))).status).toBe(429);
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM account_op').first<{ n: number }>())?.n).toBe(0);
  });

  it('every non-GET route is budgeted or named exempt', () => {
    const seen = new Set(BUDGETED.map((r) => r.key));
    const unlisted = ACCOUNT_ROUTES.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.pattern}`).filter((k) => !seen.has(k) && !EXEMPT.has(k));
    expect(unlisted).toEqual([]);
    // Neither list names a route that does not exist (a renamed route cannot hide in it).
    const real = new Set(ACCOUNT_ROUTES.map((r) => `${r.method} ${r.pattern}`));
    expect([...seen, ...EXEMPT].filter((k) => !real.has(k))).toEqual([]);
  });
});
