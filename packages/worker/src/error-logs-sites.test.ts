/**
 * GH-2738: each site the census (error-logs.test.ts) moved to `errorSummary`, driven to its catch with an error that
 * quotes a stored row. The fixture is a real `JSON.parse` failure on a row naming a member, so V8 writes the row into
 * the message; each line logged (or message built) must equal a LITERAL, never the helper's own answer.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { D1Like } from './d1';
import worker from './index';
import { accountHarness, seedWalletMember } from './account/test-kit';
import { seatMemberOf } from './account/seat-member';
import { SESSION_COOKIE } from './account/config';
import { admitRoom, refundRoom, ROOM_BUDGET_SCOPE, ROOM_GUEST_KEY } from './match/room-budget';
import { openTestD1 } from './test-d1';
import { ACCOUNTS_MIGRATIONS } from './account/test-kit';
import { purgeEvents } from './ingest';
import { runCronPass } from './cron';
import type { Env } from './d1';

const STORED = 'dana@x.com, Herzl 12';
const parseFailure = (): Error => { try { JSON.parse(STORED); } catch (e) { if (e instanceof Error) return e; } throw new Error('it parsed'); };
/** What a log may keep of it: the name, and the message up to its first quote. */
const SUMMARY = 'SyntaxError: Unexpected token …';
const NOW = 1_790_000_000_000;
const logs = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);
const linesOf = (spy: { mock: { calls: unknown[][] } }, head: string): unknown[][] => spy.mock.calls.filter((c) => c[0] === head);
afterEach(() => { vi.restoreAllMocks(); });

/** A statement that rejects (or throws) with `err` at every way of running it. */
const failing = (err: Error) => {
  const fail = (): Promise<never> => Promise.reject(err);
  const st = { bind: () => st, first: fail, all: fail, run: fail, raw: fail };
  return st;
};
/** The real accounts database, except a statement `fails(sql, args)` picks, which rejects with `err`. */
function flaky(fails: (sql: string, args: unknown[]) => boolean, err: Error): D1Like {
  const d = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
  return {
    ...d,
    prepare: (sql: string) => {
      const real = d.prepare(sql);
      return { ...real, bind: (...args: unknown[]) => (fails(sql, args) ? failing(err) : real.bind(...args)) } as ReturnType<D1Like['prepare']>;
    },
    batch: d.batch.bind(d),
  } as D1Like;
}

describe('the fixture', () => {
  it('is a real leak: the raw message quotes the stored row', () => {
    expect(parseFailure().message).toContain('dana@x.com');
  });
});

describe('match/room-budget.ts', () => {
  const ENV = { TICKET_SECRET: 'a-secret-long-enough-for-the-test-0123456789' };
  // The guarded bump of the day's row (ADMIT_SQL), after the address is counted; not the read of the day's sums before it (GH-3004).
  const isTotal = (sql: string, a: unknown[]): boolean => a[0] === ROOM_BUDGET_SCOPE && sql.startsWith('INSERT INTO rate_day');
  const isGiveBack = (sql: string): boolean => sql.startsWith('UPDATE rate_day SET n = n - 1');

  it('the day count fails, and the address give-back fails after it', async () => {
    const err = logs();
    const r = await admitRoom({ ...ENV, ACCOUNTS: flaky((s, a) => isTotal(s, a) || isGiveBack(s), parseFailure()) }, 'guest', NOW, '203.0.113.9');
    expect(r).toEqual({ ok: true, ticket: { ip: null, key: null } });
    expect(linesOf(err, 'room budget: total count failed, room admitted')).toEqual([['room budget: total count failed, room admitted', SUMMARY]]);
    expect(linesOf(err, 'room budget: address give-back failed')).toEqual([['room budget: address give-back failed', SUMMARY]]);
  });

  it('the address count fails (the whole count rejects)', async () => {
    const err = logs();
    const r = await admitRoom({ ...ENV, ACCOUNTS: flaky(() => true, parseFailure()) }, 'guest', NOW, '203.0.113.9');
    expect(r.ok).toBe(true);
    expect(linesOf(err, 'room budget: count failed, room admitted')).toEqual([['room budget: count failed, room admitted', SUMMARY]]);
  });

  it('a refund fails', async () => {
    const err = logs();
    await refundRoom({ ACCOUNTS: flaky((s) => isGiveBack(s), parseFailure()) }, { ip: null, key: ROOM_GUEST_KEY }, NOW);
    expect(err.mock.calls).toEqual([['room budget: refund failed', SUMMARY]]);
  });
});

describe('account/seat-member.ts', () => {
  it('the accounts database fails: a guest is seated, and the line is the summary', async () => {
    const err = logs();
    const req = new Request('https://x/match', { headers: { cookie: `${SESSION_COOKIE}=tok` } });
    const got = await seatMemberOf(req, { ACCOUNTS: flaky(() => true, parseFailure()) } as unknown as Parameters<typeof seatMemberOf>[1], NOW);
    expect(got).toBeNull();
    expect(err.mock.calls).toEqual([['seatMemberOf: accounts database failed, seating a guest', SUMMARY]]);
  });
});

describe('ingest.ts: a purge that fails at two steps', () => {
  it('builds its AggregateError message from summaries: the stored row is in neither', async () => {
    const d = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    const boom = parseFailure();
    const all: D1Like = { ...d, prepare: () => failing(boom) as unknown as ReturnType<D1Like['prepare']>, batch: () => Promise.reject(boom) } as D1Like;
    const e = await purgeEvents(all, NOW).then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(AggregateError);
    expect((e as Error).message).toBe(`purgeEvents: 2 steps failed -- batch slices: ${SUMMARY}; legacy delete: ${SUMMARY}`);
    expect((e as AggregateError).errors).toEqual([boom, boom]);
  });
});

describe('a stored row that does not read back, through the Worker (account/slots.ts, account/op.ts)', () => {
  async function member() {
    const h = accountHarness({ handler: (req, e) => worker.fetch(req, e) });
    const now = Date.now();
    const { cookie } = await seedWalletMember(h.db, 'm1', now, { free: 500 });
    return { h, cookie, now };
  }

  it('GET slots/:id on a body that is not JSON', async () => {
    const { h, cookie, now } = await member();
    await h.db.prepare("INSERT INTO save_slot (member_id, slot_id, name, saved_at, build, origin, body, bytes) VALUES ('m1', 'bad', 'Slot', ?1, 'b', 'player', ?2, 8)").bind(now, STORED).run();
    const err = logs();
    expect((await h.call('GET', '/api/account/slots/bad', { cookie })).status).toBe(500);
    expect(linesOf(err, 'save_slot body does not read back')).toEqual([['save_slot body does not read back', 'bad', SUMMARY]]);
  });

  it('a replayed spend whose stored answer is not JSON', async () => {
    const { h, cookie, now } = await member();
    const op = '00000001-5555-4555-8555-555555555555';
    await h.db.prepare("INSERT INTO account_op (member_id, op_id, kind, at, response) VALUES ('m1', ?1, 'spend', ?2, ?3)").bind(op, now, STORED).run();
    const err = logs();
    expect((await h.call('POST', '/api/account/spend', { cookie, body: { op_id: op, item: 'unit', unitId: 'dozer_d9' } })).status).toBe(500);
    expect(linesOf(err, 'account_op answer does not read back')).toEqual([['account_op answer does not read back', 'm1', op, SUMMARY]]);
  });
});

describe('cron.ts: what a failed pass throws to the runtime (scheduled() does not catch)', () => {
  it('every sweep failing on a stored row: the thrown errors are made from summaries, and none is a reason', async () => {
    const boom = parseFailure();
    const broken = { prepare: () => failing(boom), batch: () => Promise.reject(boom), exec: () => Promise.reject(boom) } as unknown as D1Like;
    const err = logs();
    const thrown = await runCronPass({ DB: broken, ACCOUNTS: broken } as unknown as Env, NOW, 'main').then(() => null, (x: unknown) => x);
    expect(thrown).toBeInstanceOf(AggregateError);
    const errors = (thrown as AggregateError).errors as unknown[];
    expect(errors.length).toBeGreaterThan(1);
    expect(errors.filter((e) => e === boom)).toEqual([]);
    // The purges fail at every step, so theirs are their own AggregateErrors, summarised whole (and cut at 120 code points).
    const PURGE_EVENTS = 'AggregateError: purgeEvents: 2 steps failed -- batch slices: SyntaxError: Unexpected token …; legacy delete: SyntaxError: Unexpected tok…';
    const PURGE_PLAYERS = 'AggregateError: purgePlayers: 3 steps failed -- heal: SyntaxError: Unexpected token …; retention slices: SyntaxError: Unexpected token ……';
    const lines = [SUMMARY, PURGE_EVENTS, PURGE_PLAYERS, SUMMARY, SUMMARY, SUMMARY];
    expect(err.mock.calls.map((c) => c[1])).toEqual(lines);
    expect(errors.map((e) => (e as Error).message.replace(/^\w+: /, ''))).toEqual(lines);
    expect((thrown as Error).message).not.toContain('dana');
  });
});
