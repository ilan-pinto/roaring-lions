import { emptyAccount, MAX_COINS, parseWorld, sha256Hex, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_BODY_MAX_BYTES, CAMPAIGN_BODY_MAX } from './config';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember, testCouponTable } from './test-kit';

// GH-1385 batch 5: what the money routes answer, one input each: the caps they read a body under, the 400s they give,
// and the wallet figures they hand back. Every expected value is a literal.

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const [M1 = ''] = worldMissionIds(parseWorld(world));
const op = (n: number): string => `${String(n).padStart(8, '0')}-6666-4666-8666-666666666666`;
const CODE = 'TEST-CODE';
const MIN = 120_000;

function setup(coupons: { id: string; sha256: string; credits?: number; coins?: number }[] = testCouponTable(CODE)) {
  const clock = { now: T0 };
  const h = accountHarness({ now: T0, handler: (req, env) => handleAccount(req, env, clock.now, { fetch: async () => new Response('no', { status: 500 }), coupons }) });
  return { h, clock };
}
type S = ReturnType<typeof setup>;
const member = async (s: S, free = 1000) => (await seedWalletMember(s.h.db, 'm1', T0, { free })).cookie;
const call = (s: S, cookie: string, route: string, body: unknown) => s.h.call('POST', `/api/account/${route}`, { cookie, body });
const callRaw = (s: S, cookie: string, route: string, text: string) =>
  s.h.call('POST', `/api/account/${route}`, { cookie, rawBody: text } as never);
const answer = async (r: Response) => [r.status, await r.json()] as const;
const rowOf = async (s: S) => (await s.h.db.prepare('SELECT free, revision FROM wallet').first<{ free: number; revision: number }>()) as { free: number; revision: number };

describe('a body that is too big is 413 on every money route', () => {
  it('spend, coupon and reset-free at the account cap; victory at the campaign cap', async () => {
    const s = setup();
    const cookie = await member(s);
    const big = JSON.stringify({ op_id: op(1), pad: 'x'.repeat(ACCOUNT_BODY_MAX_BYTES + 10) });
    for (const route of ['spend', 'coupon', 'reset-free', 'mission/start']) expect(await answer(await callRaw(s, cookie, route, big)), route).toEqual([413, { error: 'too_large' }]);
    const huge = JSON.stringify({ op_id: op(2), pad: 'x'.repeat(CAMPAIGN_BODY_MAX + 10) });
    expect(await answer(await callRaw(s, cookie, 'victory', huge))).toEqual([413, { error: 'too_large' }]);
  });
});

describe('a body that is not a request is 400 op_id', () => {
  it('coupon, reset-free and mission/start answer 400 op_id to something that is not JSON, and mission/start to a bad op id', async () => {
    const s = setup();
    const cookie = await member(s);
    for (const route of ['coupon', 'reset-free', 'mission/start']) expect(await answer(await callRaw(s, cookie, route, 'not json')), route).toEqual([400, { error: 'op_id' }]);
    expect(await answer(await call(s, cookie, 'mission/start', { op_id: 'nope', missionId: M1 }))).toEqual([400, { error: 'op_id' }]);
  });
});

describe('the coupon code', () => {
  it('may be 256 characters, and not 257 or a number', async () => {
    const s = setup();
    const cookie = await member(s);
    const ok = await answer(await call(s, cookie, 'coupon', { op_id: op(1), code: 'x'.repeat(256) }));
    expect([ok[0], (ok[1] as { result: string }).result]).toEqual([200, 'unknown']);
    expect(await answer(await call(s, cookie, 'coupon', { op_id: op(2), code: 'x'.repeat(257) }))).toEqual([400, { error: 'body' }]);
    expect(await answer(await call(s, cookie, 'coupon', { op_id: op(3), code: 7 }))).toEqual([400, { error: 'body' }]);
  });

  it('an unknown code answers the wallet as it stands: same free coins, same revision, no campaign', async () => {
    const s = setup();
    const cookie = await member(s);
    const before = await rowOf(s);
    const r = await answer(await call(s, cookie, 'coupon', { op_id: op(1), code: 'WRONG' }));
    const b = r[1] as { result: string; coins: number; credits: number; wallet: { free: number; paid: number; revision: number }; campaign: unknown };
    expect([r[0], b.result, b.coins, b.credits, b.campaign]).toEqual([200, 'unknown', 0, 0, null]);
    expect([b.wallet.free, b.wallet.paid, b.wallet.revision]).toEqual([before.free, 0, before.revision]);
  });

  it('a coupon worth exactly 1 coin is paid: the wallet, the answer and the journal', async () => {
    const s = setup([{ id: 'one-coin', sha256: sha256Hex(CODE), coins: 1 }]);
    const cookie = await member(s, 10);
    const before = await rowOf(s);
    const r = await answer(await call(s, cookie, 'coupon', { op_id: op(1), code: CODE }));
    const b = r[1] as { result: string; coins: number; wallet: { free: number; revision: number } };
    expect([r[0], b.result, b.coins, b.wallet.free, b.wallet.revision]).toEqual([200, 'ok', 1, 11, before.revision + 1]);
    expect((await rowOf(s)).free).toBe(11);
    const j = (await s.h.db.prepare("SELECT kind, free_delta AS d FROM coin_journal WHERE kind = 'coupon'").all<{ kind: string; d: number }>()).results;
    expect(j).toEqual([{ kind: 'coupon', d: 1 }]);
  });
});

describe('a spend', () => {
  it('answers a wallet with no paid coins, and succeeds on a member who has a campaign row', async () => {
    const s = setup();
    const cookie = await member(s);
    await s.h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, updated_at) VALUES ('m1', '{}', ?1, 10, ?2)").bind(JSON.stringify(emptyAccount()), T0).run();
    const r = await answer(await call(s, cookie, 'spend', { op_id: op(1), item: 'unit', unitId: 'dozer_d9' }));
    const w = (r[1] as { wallet: { free: number; paid: number } }).wallet;
    expect([r[0], w.free, w.paid]).toEqual([200, 940, 0]);
    expect((await rowOf(s)).free).toBe(940);
  });
});

describe('mission/start and victory', () => {
  const start = (s: S, cookie: string, n: number) => call(s, cookie, 'mission/start', { op_id: op(n), missionId: M1 });
  const win = (s: S, cookie: string, n: number, over: Record<string, unknown> = {}) =>
    call(s, cookie, 'victory', { op_id: op(n), missionId: M1, stars: 2, start: op(n - 1), base: 0, campaign: null, ...over });

  it('refuses a body that is not a record, a bad op id, and a malformed campaign or base: 400 op_id, op_id, body', async () => {
    const s = setup();
    const cookie = await member(s);
    expect(await answer(await callRaw(s, cookie, 'victory', 'null'))).toEqual([400, { error: 'op_id' }]);
    expect(await answer(await win(s, cookie, 3, { op_id: 'nope' }))).toEqual([400, { error: 'op_id' }]);
    const bad: Record<string, unknown>[] = [
      { campaign: { ledger: 5, brigade: {}, tutorialDone: false } },
      { campaign: { ledger: {}, brigade: 5, tutorialDone: false } },
      { campaign: { ledger: {}, brigade: {}, tutorialDone: 'no' } },
      { campaign: 5 },
      { base: 1.5 },
      { base: -1 },
      { stars: 'two' },
      { challenge: 'yes' },
    ];
    for (const over of bad) expect(await answer(await win(s, cookie, 3, over)), JSON.stringify(over)).toEqual([400, { error: 'body' }]);
  });

  it('a win that earns nothing new leaves the wallet row and its revision alone, and writes no earn row', async () => {
    const s = setup();
    const cookie = await member(s, 0);
    await start(s, cookie, 1);
    s.clock.now = T0 + MIN;
    const first = await answer(await win(s, cookie, 2));
    expect((first[1] as { coins: number }).coins).toBe(120);
    const afterFirst = await rowOf(s);
    const afterEarnRows = (await s.h.db.prepare("SELECT COUNT(*) AS n FROM coin_journal WHERE kind = 'earn'").first<{ n: number }>())?.n ?? -1;
    await start(s, cookie, 3);
    s.clock.now += MIN;
    const second = await answer(await win(s, cookie, 4));
    const b = second[1] as { coins: number; awards: unknown[]; wallet: { free: number; paid: number; revision: number } };
    expect([b.coins, b.awards, b.wallet.free, b.wallet.paid, b.wallet.revision]).toEqual([0, [], 120, 0, afterFirst.revision]);
    expect(await rowOf(s)).toEqual(afterFirst);
    const earnRows = async (): Promise<number> => (await s.h.db.prepare("SELECT COUNT(*) AS n FROM coin_journal WHERE kind = 'earn'").first<{ n: number }>())?.n ?? -1;
    expect(await earnRows()).toBe(afterEarnRows);
  });

  it('a win journals its own receipt; a win at the cap pays nothing into the wallet and journals nothing', async () => {
    const s = setup();
    const cookie = await member(s, 0);
    await start(s, cookie, 1);
    s.clock.now = T0 + MIN;
    const r = await answer(await win(s, cookie, 2));
    const w = (r[1] as { wallet: { receipts: { id: string }[]; paid: number } }).wallet;
    expect(w.paid).toBe(0);
    const rows = (await s.h.db.prepare("SELECT json_extract(detail, '$.receipt.id') AS id FROM coin_journal WHERE kind = 'earn' ORDER BY id").all<{ id: string | null }>()).results;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.id).not.toBeNull();
    expect(rows[rows.length - 1]?.id).toBe(w.receipts[w.receipts.length - 1]?.id);
    // A third star is one award and so one journal row: its receipt is that award's, not dropped for being alone.
    await start(s, cookie, 3);
    s.clock.now += MIN;
    const third = await answer(await win(s, cookie, 4, { stars: 3 }));
    const tw = (third[1] as { coins: number; wallet: { receipts: { id: string }[] } });
    expect(tw.coins).toBe(5);
    const last = await s.h.db.prepare("SELECT json_extract(detail, '$.receipt.id') AS id FROM coin_journal WHERE kind = 'earn' ORDER BY id DESC LIMIT 1").first<{ id: string | null }>();
    expect(last?.id).toBe(tw.wallet.receipts[tw.wallet.receipts.length - 1]?.id);
    expect(last?.id).not.toBeNull();

    const capped = setup();
    const c2 = await member(capped, MAX_COINS);
    await start(capped, c2, 1);
    capped.clock.now = T0 + MIN;
    const cr = await answer(await win(capped, c2, 2));
    expect((cr[1] as { coins: number }).coins).toBe(120); // the answer reports the award; the wallet could not hold it
    expect((await rowOf(capped)).free).toBe(MAX_COINS);
    expect((await capped.h.db.prepare("SELECT COUNT(*) AS n FROM coin_journal WHERE kind = 'earn'").first<{ n: number }>())?.n).toBe(0);
  });
});
