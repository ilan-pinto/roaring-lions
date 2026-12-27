/**
 * GH-3131: a mission's start that is sent again. The app keeps the start's id, sends the same start until the server answers,
 * and holds the win behind it. These are the server's rules that makes safe, each on the real routes with a clock the test
 * moves; the server has no new code for it. Every time here is a literal.
 *
 * The rule under all of them: the start time is the server's own clock, read when it takes the start. Nothing a request
 * carries can set it, so a start taken late can only be later than the truth, and a later start never makes a win easier.
 */
import { parseWorld, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it } from 'vitest';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember } from './test-kit';

const DAY = 86_400_000;
/** 01:00 UTC on day 20,000. */
const T0 = 20_000 * DAY + 3_600_000;
const [M1 = ''] = worldMissionIds(parseWorld(world));
const op = (n: number): string => `${String(n).padStart(8, '0')}-5555-4555-8555-555555555555`;
const BODY = { ledger: {}, brigade: {}, tutorialDone: false };
/** The mission's least time in these tests: 60 s. */
const FLOOR_S = 60;

async function setup() {
  const clock = { now: T0 };
  const h = accountHarness({
    now: T0,
    handler: (req, env) => handleAccount(req, env, clock.now, { fetch: async () => new Response('no', { status: 500 }), minWinSeconds: { [M1]: FLOOR_S } }),
  });
  const { cookie } = await seedWalletMember(h.db, 'm1', T0);
  const start = (n: number, extra: Record<string, unknown> = {}) => h.call('POST', '/api/account/mission/start', { cookie, body: { op_id: op(n), missionId: M1, ...extra } });
  const win = async (n: number, startN: number, base: number): Promise<{ status: number; coins: number }> => {
    const res = await h.call('POST', '/api/account/victory', { cookie, body: { op_id: op(n), missionId: M1, stars: 2, start: op(startN), base, campaign: BODY } });
    return { status: res.status, coins: ((await res.json()) as { coins: number }).coins };
  };
  const count = async (scope: string, day = 20_000): Promise<number> =>
    (await h.db.prepare("SELECT n FROM rate_day WHERE scope = ?1 AND key = 'm1' AND day = ?2").bind(scope, day).first<{ n: number }>())?.n ?? 0;
  const spend = (n: number, day = 20_000) =>
    h.db.prepare("INSERT INTO rate_day (scope, key, day, n) VALUES ('acct-ops', 'm1', ?1, ?2) ON CONFLICT (scope, key, day) DO UPDATE SET n = ?2").bind(day, n).run();
  const free = async (): Promise<number> => (await h.db.prepare('SELECT free FROM wallet').first<{ free: number }>())?.free ?? -1;
  const startRows = async (): Promise<number> => (await h.db.prepare("SELECT COUNT(*) AS n FROM account_op WHERE kind LIKE 'mission.start%'").first<{ n: number }>())?.n ?? -1;
  return { h, clock, cookie, start, win, count, spend, free, startRows };
}
const atOf = async (r: Response): Promise<number> => ((await r.json()) as { at: number }).at;

describe('the same start sent again', () => {
  it('answers what the first one was answered, the time included, and counts one write', async () => {
    const s = await setup();
    const first = await s.start(1);
    const body = await first.clone().json();
    expect([first.status, body]).toEqual([200, { start: op(1), missionId: M1, at: T0, scope: 'campaign' }]);
    expect(await s.count('acct-ops')).toBe(1);
    s.clock.now = T0 + 45_000;
    const again = await s.start(1);
    expect([again.status, await again.json()]).toEqual([200, body]);
    s.clock.now = T0 + 5 * 3_600_000;
    expect(await (await s.start(1)).json()).toEqual(body);
    expect(await s.count('acct-ops')).toBe(1);
    expect(await s.startRows()).toBe(1);
  });

  it('is answered on a day that is spent, when the server took it before: the answer the app lost costs nothing to fetch', async () => {
    const s = await setup();
    const first = await (await s.start(1)).json();
    await s.spend(400);
    expect((await s.start(2)).status).toBe(429);
    const again = await s.start(1);
    expect([again.status, await again.json(), again.headers.get('retry-after')]).toEqual([200, first, null]);
    expect(await s.count('acct-ops')).toBe(400);
  });

  it('refused for the day stores nothing; taken the next day, its time is the next day, never the day it was first sent', async () => {
    const s = await setup();
    await s.spend(400);
    const refused = await s.start(1);
    expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, '82800']);
    expect(await s.startRows()).toBe(0);
    s.clock.now = 20_001 * DAY + 5000;
    expect(await atOf(await s.start(1))).toBe(20_001 * DAY + 5000);
    expect(await s.count('acct-ops', 20_001)).toBe(1);
  });

  it('no field of the request sets the time: at, time, startedAt and a client clock are all ignored', async () => {
    const s = await setup();
    s.clock.now = T0 + 7000;
    const res = await s.start(1, { at: T0 - 600_000, time: T0 - 600_000, startedAt: T0 - 600_000, now: 1, clock: 1 });
    expect(await atOf(res)).toBe(T0 + 7000);
  });
});

describe('the win behind a start that was taken late', () => {
  it('is paid when it arrives the least time after the server took the start, and not one second sooner', async () => {
    const early = await setup();
    early.clock.now = T0 + 400_000; // the mission is over; only now does the start get through
    await early.start(1);
    early.clock.now = T0 + 400_000 + 59_000;
    expect(await early.win(2, 1, 0)).toEqual({ status: 200, coins: 0 });

    const held = await setup();
    held.clock.now = T0 + 400_000;
    await held.start(1);
    held.clock.now = T0 + 400_000 + 60_000;
    expect(await held.win(2, 1, 0)).toEqual({ status: 200, coins: 120 });
    expect(await held.free()).toBe(120);
  });

  it('sent too soon it is unpaid for good: the same win again, long after, gets the stored answer and no coins', async () => {
    const s = await setup();
    s.clock.now = T0 + 400_000;
    await s.start(1);
    s.clock.now = T0 + 400_000 + 10_000;
    expect(await s.win(2, 1, 0)).toEqual({ status: 200, coins: 0 });
    s.clock.now = T0 + 400_000 + 600_000;
    expect(await s.win(2, 1, 0)).toEqual({ status: 200, coins: 0 });
    expect(await s.free()).toBe(0);
  });

  it('that arrives before its start is unpaid for good, whatever arrives after it', async () => {
    const s = await setup();
    s.clock.now = T0 + 400_000;
    expect(await s.win(2, 1, 0)).toEqual({ status: 200, coins: 0 });
    await s.start(1);
    s.clock.now = T0 + 400_000 + 120_000;
    expect(await s.win(2, 1, 0)).toEqual({ status: 200, coins: 0 }); // the same win: the stored answer
    expect(await s.free()).toBe(0);
  });

  it('pays once: a second win naming the same late start gets nothing', async () => {
    const s = await setup();
    await s.start(1);
    s.clock.now = T0 + 60_000;
    expect((await s.win(2, 1, 0)).coins).toBe(120);
    // The start itself is spent, whatever the earn record would refuse on its own.
    expect((await s.h.db.prepare('SELECT kind FROM account_op WHERE op_id = ?1').bind(op(1)).first<{ kind: string }>())?.kind).toBe('mission.start.used');
    expect((await s.win(3, 1, 1)).coins).toBe(0);
    expect(await s.free()).toBe(120);
  });

  it('is not made easier by sending the start many times: every repeat keeps the first time', async () => {
    const s = await setup();
    s.clock.now = T0 + 400_000;
    await s.start(1);
    for (const ms of [5000, 20_000, 40_000]) {
      s.clock.now = T0 + 400_000 + ms;
      expect(await atOf(await s.start(1))).toBe(T0 + 400_000);
    }
    s.clock.now = T0 + 400_000 + 59_999;
    expect((await s.win(2, 1, 0)).coins).toBe(0);
  });
});
