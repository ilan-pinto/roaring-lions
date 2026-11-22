import { parseWorld, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it } from 'vitest';
import { CAMPAIGN_BODY_MAX } from './config';
import { handleAccount } from './routes';
import { accountHarness, failingD1, seedWalletMember } from './test-kit';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const [M1 = '', M2 = ''] = worldMissionIds(parseWorld(world));
const op = (n: number): string => `${String(n).padStart(8, '0')}-4444-4444-8444-444444444444`;
const BODY = { ledger: {}, brigade: {}, tutorialDone: false };

/** A harness whose clock the test moves, and whose win floors it may set (R4). */
function setup(opts: { floors?: Record<string, number>; failLate?: boolean } = {}) {
  const clock = { now: T0 };
  const h = accountHarness({
    now: T0,
    handler: (req, env, now) =>
      handleAccount(req, opts.failLate === true ? { ...env, ACCOUNTS: failingD1(env.ACCOUNTS, /mission\.start\.used/) } : env, clock.now || now, {
        fetch: async () => new Response('no', { status: 500 }),
        ...(opts.floors !== undefined ? { minWinSeconds: opts.floors } : {}),
      }),
  });
  return { h, clock };
}
type S = ReturnType<typeof setup>;

const start = (s: S, cookie: string, n: number, mission = M1) => s.h.call('POST', '/api/account/mission/start', { cookie, body: { op_id: op(n), missionId: mission } });
const win = (s: S, cookie: string, n: number, o: { start?: number | null; stars?: number; base?: number; campaign?: unknown; mission?: string; challenge?: unknown; credit?: unknown } = {}) =>
  s.h.call('POST', '/api/account/victory', {
    cookie,
    body: {
      op_id: op(n),
      missionId: o.mission ?? M1,
      stars: o.stars ?? 2,
      start: o.start === null ? null : op(o.start ?? n - 1),
      base: o.base ?? 0,
      campaign: o.campaign === undefined ? null : o.campaign,
      ...(o.challenge === undefined ? {} : { challenge: o.challenge }),
      ...(o.credit === undefined ? {} : { credit: o.credit }),
    },
  });
const seedCampaign = (s: S, revision: number) =>
  s.h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1','{}','{}',4,?1,1)").bind(revision).run();

async function snapshot(s: S) {
  const q = async (sql: string) => (await s.h.db.prepare(sql).all()).results;
  return {
    campaign: await q('SELECT * FROM campaign_state'),
    wallet: await q('SELECT * FROM wallet'),
    journal: await q('SELECT * FROM coin_journal'),
    ops: await q('SELECT member_id, op_id, kind FROM account_op'),
  };
}
const freeOf = async (s: S): Promise<number> => (await s.h.db.prepare('SELECT free FROM wallet').first<{ free: number }>())?.free ?? -1;
const lifetimeOf = async (s: S) => JSON.parse((await s.h.db.prepare('SELECT earn_lifetime AS e FROM wallet').first<{ e: string }>())?.e ?? '{}') as { missions: Record<string, { won: boolean; stars: number }> };
const journalSum = async (s: S): Promise<number> => (await s.h.db.prepare('SELECT COALESCE(SUM(free_delta),0) AS n FROM coin_journal').first<{ n: number }>())?.n ?? -1;

async function member(s: S) {
  return (await seedWalletMember(s.h.db, 'm1', T0)).cookie;
}
const MIN = 120_000;

describe('mission/start', () => {
  it('refuses a mission off the world with 400 mission', async () => {
    const s = setup();
    const cookie = await member(s);
    const r = await start(s, cookie, 1, 'not_a_mission');
    expect([r.status, await r.json()]).toEqual([400, { error: 'mission' }]);
    expect((await snapshot(s)).ops).toEqual([]);
  });

  it('answers { start, missionId, at, scope } and a replay answers the same after the nonce is used', async () => {
    const s = setup();
    const cookie = await member(s);
    const a = await start(s, cookie, 1);
    expect([a.status, await a.json()]).toEqual([200, { start: op(1), missionId: M1, at: T0, scope: 'campaign' }]);
    s.clock.now = T0 + MIN;
    expect((await win(s, cookie, 2, { start: 1 })).status).toBe(200);
    const again = await start(s, cookie, 1);
    expect([again.status, await again.json()]).toEqual([200, { start: op(1), missionId: M1, at: T0, scope: 'campaign' }]);
  });

  // GH-1680 C2 (design section 2): the start stores the scope a later credit grant is measured against, by `missionOpen` over
  // the member's STORED ledger: 'campaign' for a mission open in that campaign, 'lifetime' for one that is not.
  it('stores scope: lifetime for a mission not yet open, campaign once the stored ledger opens it, and the replay keeps the first', async () => {
    const s = setup();
    const cookie = await member(s);
    const scopeOf = async (n: number, mission: string) => ((await (await start(s, cookie, n, mission)).json()) as { scope?: unknown }).scope;
    expect(await scopeOf(1, M1)).toBe('campaign'); // no campaign row: the first mission of the first town is open
    expect(await scopeOf(2, M2)).toBe('lifetime'); // its town's second mission, before the first is done
    await s.h.db
      .prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', ?1, '{}', 4, 1, 1)")
      .bind(JSON.stringify({ 'campaign.completed_missions': [M1] }))
      .run();
    expect(await scopeOf(3, M2)).toBe('campaign');
    expect(await scopeOf(2, M2)).toBe('lifetime'); // op 2's stored answer, not a fresh read
  });
});

describe('victory', () => {
  it('A2-6 earn_is_lifetime: 120, then 0 for a repeat, then 5 for a third star', async () => {
    const s = setup();
    const cookie = await member(s);
    await start(s, cookie, 1);
    s.clock.now = T0 + MIN;
    const first = await (await win(s, cookie, 2, { start: 1, stars: 2 })).json() as { coins: number };
    expect(first.coins).toBe(120);
    expect(await freeOf(s)).toBe(120);
    await start(s, cookie, 3);
    s.clock.now += MIN;
    expect(((await (await win(s, cookie, 4, { start: 3, stars: 2 })).json()) as { coins: number }).coins).toBe(0);
    await start(s, cookie, 5);
    s.clock.now += MIN;
    expect(((await (await win(s, cookie, 6, { start: 5, stars: 3 })).json()) as { coins: number }).coins).toBe(5);
    expect(await freeOf(s)).toBe(125);
    expect(await journalSum(s)).toBe(125);
    expect((await lifetimeOf(s)).missions[M1]).toEqual({ won: true, stars: 3 });
  });

  it('A2-9 victory_is_all_or_none: a failure after the wallet, journal and campaign writes leaves the campaign, wallet, journal and ops as they were', async () => {
    const s = setup({ failLate: true });
    const cookie = await member(s);
    await seedCampaign(s, 3);
    await start(s, cookie, 1);
    s.clock.now = T0 + MIN;
    const before = await snapshot(s);
    await expect(win(s, cookie, 2, { start: 1, base: 3, campaign: BODY })).rejects.toThrow(/injected failure/);
    expect(await snapshot(s)).toEqual(before);
    expect((before.campaign[0] as { revision: number }).revision).toBe(3);
  });

  it('A2-16 the_floor_withholds_coins: 59 s records the ledger and pays nothing, 60 s pays', async () => {
    const s = setup({ floors: { [M1]: 60 } });
    const cookie = await member(s);
    await seedCampaign(s, 3);
    await start(s, cookie, 1);
    s.clock.now = T0 + 59_000;
    const walletBefore = (await snapshot(s)).wallet;
    const early = await (await win(s, cookie, 2, { start: 1, base: 3, campaign: BODY })).json() as { coins: number; campaign: { revision: number } };
    expect(early.coins).toBe(0);
    expect(early.campaign.revision).toBe(4);
    expect((await s.h.db.prepare('SELECT revision FROM campaign_state').first<{ revision: number }>())?.revision).toBe(4);
    expect((await snapshot(s)).wallet).toEqual(walletBefore);
    expect(await freeOf(s)).toBe(0);
    s.clock.now = T0 + 60_000;
    const late = await (await win(s, cookie, 3, { start: 1, base: 4, campaign: BODY })).json() as { coins: number };
    expect(late.coins).toBe(120);
  });

  it('A2-33 no_nonce_defers_the_coins: start null records the ledger and pays 0; a later win pays in full', async () => {
    const s = setup();
    const cookie = await member(s);
    s.clock.now = T0 + MIN;
    const offline = await (await win(s, cookie, 1, { start: null, stars: 0, base: 0, campaign: BODY })).json() as { coins: number; campaign: { revision: number } };
    expect(offline.coins).toBe(0);
    expect(offline.campaign.revision).toBe(1);
    expect(await freeOf(s)).toBe(0);
    expect((await lifetimeOf(s)).missions[M1]).toBeUndefined();
    s.clock.now = T0 + 2 * MIN;
    await start(s, cookie, 2);
    s.clock.now = T0 + 3 * MIN;
    const online = await (await win(s, cookie, 3, { start: 2, stars: 0, base: 1, campaign: BODY })).json() as { coins: number };
    expect(online.coins).toBe(110);
  });

  it('a_nonce_is_used_once: two victories on one start pay once', async () => {
    const s = setup();
    const cookie = await member(s);
    await start(s, cookie, 1);
    s.clock.now = T0 + MIN;
    expect(((await (await win(s, cookie, 2, { start: 1 })).json()) as { coins: number }).coins).toBe(120);
    expect(((await (await win(s, cookie, 3, { start: 1, stars: 3 })).json()) as { coins: number }).coins).toBe(0);
    expect(await freeOf(s)).toBe(120);
    expect((await s.h.db.prepare("SELECT kind FROM account_op WHERE op_id = ?1").bind(op(1)).first<{ kind: string }>())?.kind).toBe('mission.start.used');
  });

  it('a_nonce_for_another_mission_pays_nothing', async () => {
    const s = setup();
    const cookie = await member(s);
    await start(s, cookie, 1, M2);
    s.clock.now = T0 + MIN;
    expect(((await (await win(s, cookie, 2, { start: 1, mission: M1 })).json()) as { coins: number }).coins).toBe(0);
    expect(await freeOf(s)).toBe(0);
  });

  it('a nonce older than the age limit pays nothing', async () => {
    const s = setup();
    const cookie = await member(s);
    await start(s, cookie, 1);
    s.clock.now = T0 + 7 * DAY + 1;
    const stale = await (await win(s, cookie, 2, { start: 1 })).json() as { coins: number };
    expect(stale.coins).toBe(0);
    s.clock.now = T0 + 7 * DAY;
    expect(((await (await win(s, cookie, 3, { start: 1 })).json()) as { coins: number }).coins).toBe(120);
  });

  it('a_stale_victory_still_pays (§0.20): coins paid, conflict slot, server campaign unchanged', async () => {
    const s = setup();
    const cookie = await member(s);
    await seedCampaign(s, 3);
    await start(s, cookie, 1);
    s.clock.now = T0 + MIN;
    const r = await win(s, cookie, 2, { start: 1, base: 2, campaign: { ...BODY, tutorialDone: true } });
    const out = await r.json() as { coins: number; conflict: { slot: { origin: string } } };
    expect([r.status, out.coins, out.conflict.slot.origin]).toEqual([200, 120, 'conflict']);
    const row = await s.h.db.prepare('SELECT revision, tutorial_done FROM campaign_state').first<{ revision: number; tutorial_done: number }>();
    expect(row).toEqual({ revision: 3, tutorial_done: 0 });
    expect((await s.h.db.prepare("SELECT COUNT(*) AS n FROM save_slot WHERE origin = 'conflict'").first<{ n: number }>())?.n).toBe(1);
  });

  it('a_retried_victory_answers_once: the same op id gives the same body and one set of journal rows', async () => {
    const s = setup();
    const cookie = await member(s);
    await start(s, cookie, 1);
    s.clock.now = T0 + MIN;
    const a = await win(s, cookie, 2, { start: 1 });
    const first = await a.json();
    const rows = (await snapshot(s)).journal.length;
    expect(rows).toBe(3);
    const b = await win(s, cookie, 2, { start: 1 });
    expect([b.status, await b.json()]).toEqual([200, first]);
    expect((await snapshot(s)).journal.length).toBe(3);
    expect(await journalSum(s)).toBe(120);
  });

  it('a_nonce_is_the_members_own (risk d): m2 naming m1\'s start pays 0 and leaves m1\'s row a live start', async () => {
    const s = setup();
    const c1 = await member(s);
    const c2 = (await seedWalletMember(s.h.db, 'm2', T0)).cookie;
    await start(s, c1, 1);
    s.clock.now = T0 + MIN;
    const r = await win(s, c2, 2, { start: 1 });
    expect([r.status, ((await r.json()) as { coins: number }).coins]).toEqual([200, 0]);
    expect((await s.h.db.prepare("SELECT free FROM wallet WHERE member_id = 'm2'").first<{ free: number }>())?.free).toBe(0);
    const row = await s.h.db.prepare('SELECT kind FROM account_op WHERE member_id = ?1 AND op_id = ?2').bind('m1', op(1)).first<{ kind: string }>();
    expect(row?.kind).toBe('mission.start');
    // m1 can still use it.
    expect(((await (await win(s, c1, 3, { start: 1 })).json()) as { coins: number }).coins).toBe(120);
  });

  it('a body over CAMPAIGN_BODY_MAX answers 413 and writes nothing', async () => {
    const s = setup();
    const cookie = await member(s);
    await start(s, cookie, 1);
    const before = await snapshot(s);
    const r = await win(s, cookie, 2, { start: 1, campaign: { ...BODY, pad: 'x'.repeat(CAMPAIGN_BODY_MAX) } });
    expect([r.status, await r.json()]).toEqual([413, { error: 'too_large' }]);
    expect(await snapshot(s)).toEqual(before);
  });

  it('a stale victory with 4 system slots held answers conflict held and still pays', async () => {
    const s = setup();
    const cookie = await member(s);
    await seedCampaign(s, 3);
    for (let i = 0; i < 4; i++) {
      await s.h.db.prepare("INSERT INTO save_slot (member_id, slot_id, name, saved_at, build, origin, body, bytes) VALUES ('m1', ?1, 'c', 1, 'b', 'conflict', '{}', 2)").bind(`sys${i}`).run();
    }
    await start(s, cookie, 1);
    s.clock.now = T0 + MIN;
    const r = await win(s, cookie, 2, { start: 1, base: 2, campaign: BODY });
    const out = await r.json() as { coins: number; conflict: unknown };
    expect([r.status, out.coins, out.conflict]).toEqual([200, 120, { held: true }]);
    expect((await s.h.db.prepare('SELECT COUNT(*) AS n FROM save_slot').first<{ n: number }>())?.n).toBe(4);
    expect(await freeOf(s)).toBe(120);
  });

  it('refuses a malformed body with 400 and writes nothing', async () => {
    const s = setup();
    const cookie = await member(s);
    const r = await s.h.call('POST', '/api/account/victory', { cookie, body: { op_id: op(1), missionId: M1, stars: 'x', start: null, base: 0, campaign: null } });
    expect([r.status, await r.json()]).toEqual([400, { error: 'body' }]);
    expect((await snapshot(s)).ops).toEqual([]);
  });
});

// GH-1395 slice 1 (lead ruling D1, check C13): a beaten challenge pays 10 Roar coins once per account, through this
// route and nothing else; the body's `challenge` is a client fact at the trust of `stars`, gated like the coins it rides
// with (a plausible nonce), by the challenge index, and by the LIFETIME record.
describe('victory: the challenge coin', () => {
  const PLAIN = 'khan_rafid_1_recon';
  const floors = { [M1]: 1, [PLAIN]: 1 };
  type Answer = { coins: number; awards: { source: string; coins: number; missionId?: string }[] };
  const challengeAwards = (a: Answer) => a.awards.filter((x) => x.source === 'challenge');

  it('pays exactly 10, once: a second challenge win of the mission pays 0', async () => {
    const s = setup({ floors });
    const cookie = await member(s);
    await start(s, cookie, 1);
    s.clock.now += MIN;
    const first = (await (await win(s, cookie, 2, { start: 1, stars: 2, challenge: true })).json()) as Answer;
    expect(challengeAwards(first)).toEqual([{ source: 'challenge', coins: 10, missionId: M1 }]);
    expect(first.coins).toBe(100 + 10 + 10 + 10);
    expect((await lifetimeOf(s)).missions[M1]).toEqual({ won: true, stars: 2, challenge: true });
    await start(s, cookie, 3);
    s.clock.now += MIN;
    const second = (await (await win(s, cookie, 4, { start: 3, stars: 2, challenge: true })).json()) as Answer;
    expect(second.coins).toBe(0);
    expect(await freeOf(s)).toBe(130);
    expect(await journalSum(s)).toBe(130);
  });

  it('a replay of the same op answers its stored result and writes no second journal row', async () => {
    const s = setup({ floors });
    const cookie = await member(s);
    await start(s, cookie, 1);
    s.clock.now += MIN;
    const a = await (await win(s, cookie, 2, { start: 1, challenge: true })).json();
    const rows = (await snapshot(s)).journal.length;
    const b = await (await win(s, cookie, 2, { start: 1, challenge: true })).json();
    expect(b).toEqual(a);
    expect((await snapshot(s)).journal.length).toBe(rows);
    expect(await freeOf(s)).toBe(130);
  });

  it('a reset of the free half does not reopen it: the lifetime record still holds the flag', async () => {
    const s = setup({ floors });
    const cookie = await member(s);
    await start(s, cookie, 1);
    s.clock.now += MIN;
    await win(s, cookie, 2, { start: 1, challenge: true });
    expect((await s.h.call('POST', '/api/account/reset-free', { cookie, body: { op_id: op(3) } })).status).toBe(200);
    await start(s, cookie, 4);
    s.clock.now += MIN;
    const after = (await (await win(s, cookie, 5, { start: 4, challenge: true })).json()) as Answer;
    // The reset gives the first win and the stars back to `earn` (the rule before GH-1395); the challenge, never.
    expect(after.awards.map((x) => x.source)).toEqual(['welcome', 'first_win', 'star']);
  });

  it('a mission with no challenge pays no challenge coin, whatever the body says', async () => {
    const s = setup({ floors });
    const cookie = await member(s);
    await start(s, cookie, 1, PLAIN);
    s.clock.now += MIN;
    const a = (await (await win(s, cookie, 2, { start: 1, mission: PLAIN, stars: 1, challenge: true })).json()) as Answer;
    expect(challengeAwards(a)).toEqual([]);
    expect(a.coins).toBe(100 + 10 + 5);
    expect((await lifetimeOf(s)).missions[PLAIN]).toEqual({ won: true, stars: 1 });
  });

  it('no plausible nonce, no challenge coin; the next plausible win pays it', async () => {
    const s = setup({ floors });
    const cookie = await member(s);
    s.clock.now += MIN;
    const offline = (await (await win(s, cookie, 1, { start: null, challenge: true })).json()) as Answer;
    expect(offline.coins).toBe(0);
    await start(s, cookie, 2);
    s.clock.now += MIN;
    const later = (await (await win(s, cookie, 3, { start: 2, challenge: true })).json()) as Answer;
    expect(challengeAwards(later)).toEqual([{ source: 'challenge', coins: 10, missionId: M1 }]);
  });

  it('an older client that sends no `challenge` is paid as before; a non-boolean is refused', async () => {
    const s = setup({ floors });
    const cookie = await member(s);
    await start(s, cookie, 1);
    s.clock.now += MIN;
    const old = (await (await win(s, cookie, 2, { start: 1 })).json()) as Answer;
    expect(challengeAwards(old)).toEqual([]);
    expect(old.coins).toBe(120);
    const bad = await win(s, cookie, 3, { start: 1, challenge: 'yes' });
    expect([bad.status, await bad.json()]).toEqual([400, { error: 'body' }]);
  });
});

// GH-1680 C0: a victory may carry the client's credit facts. The route ignores them: the same answer and the same rows as a
// body without them, so an older client keeps working, and a MALFORMED one is treated as absent, never a 400 (a refused
// victory op is filed away with its coins; C3 may make the shape strict once it pays from it).
describe('victory: the credit facts (GH-1680 C0)', () => {
  const CREDIT = { carrying: 2, fielded: 9, lost: 3, roe: 87 };
  const everything = async (s: S) => {
    const q = async (sql: string) => (await s.h.db.prepare(sql).all()).results;
    return { ...(await snapshot(s)), opRows: await q('SELECT * FROM account_op ORDER BY op_id') };
  };
  /** A start and a paying win with a campaign body, the win's body given `credit` (or not). */
  async function run(credit: unknown) {
    const s = setup();
    const cookie = await member(s);
    await start(s, cookie, 1);
    s.clock.now = T0 + MIN;
    const r = await win(s, cookie, 2, { start: 1, base: 0, campaign: BODY, ...(credit === undefined ? {} : { credit }) });
    return { status: r.status, answer: (await r.json()) as unknown, rows: await everything(s) };
  }

  it('a body with credit and one without answer the same and write the same rows: nothing stores, pays or answers it', async () => {
    const withIt = await run(CREDIT);
    const without = await run(undefined);
    expect(without.status).toBe(200);
    expect(withIt).toEqual(without);
    expect((withIt.answer as { coins: number }).coins).toBe(120);
    expect(JSON.stringify(withIt.rows)).not.toMatch(/carrying|fielded/);
    // The edges of the shape are accepted: zeros, and Conduct exactly 100.
    expect((await run({ carrying: 0, fielded: 0, lost: 0, roe: 100 })).status).toBe(200);
  });

  it.each([
    ['null', null],
    ['a string', 'credit'],
    ['an array', [2, 9, 3, 87]],
    ['a missing fact', { carrying: 2, fielded: 9, lost: 3 }],
    ['a fractional fact', { ...CREDIT, lost: 1.5 }],
    ['a string fact', { ...CREDIT, fielded: '9' }],
    ['a negative fact', { ...CREDIT, carrying: -1 }],
    ['Conduct over 100', { ...CREDIT, roe: 101 }],
  ])('treats a malformed credit (%s) as absent: the victory pays and writes exactly what a body without it does', async (_name, credit) => {
    const bad = await run(credit);
    expect(bad.status).toBe(200);
    expect(bad).toEqual(await run(undefined));
  });
});

// GH-1385: the earn journal and the answer checked against the rows. The victory tests read the journal's SUM and the answer's
// coins only, so earn rows with no receipt, rows that lost their missionId, and an answer one revision off the wallet (the
// next guarded write's expected revision) all passed.
describe('what a paying victory writes and answers (GH-1385)', () => {
  const walletRow = async (s: S) => (await s.h.db.prepare('SELECT revision FROM wallet').first<{ revision: number }>())?.revision ?? -1;
  const earnRows = async (s: S) =>
    (await s.h.db.prepare("SELECT free_delta AS d, detail FROM coin_journal WHERE kind = 'earn' ORDER BY id").all<{ d: number; detail: string }>()).results.map((r) => ({ d: r.d, ...(JSON.parse(r.detail) as object) }));

  it('a first win journals one row per award, each with its source, mission and receipt, and answers the wallet row', async () => {
    const s = setup();
    const cookie = await member(s);
    await start(s, cookie, 1);
    s.clock.now = T0 + MIN;
    const r = (await (await win(s, cookie, 2, { start: 1, stars: 2 })).json()) as { coins: number; wallet: { free: number; paid: number; revision: number } };
    expect(r.coins).toBe(120);
    expect(r.wallet.revision).toBe(await walletRow(s));
    const at = T0 + MIN;
    const receipt = (n: number, source: string, free: number, mission?: string) => ({
      kind: 'earn', id: `${at}-${n}`, at, coins: { free, paid: 0 }, source, ...(mission === undefined ? {} : { missionId: mission }),
    });
    expect(await earnRows(s)).toEqual([
      { d: 100, source: 'welcome', receipt: receipt(1, 'welcome', 100) },
      { d: 10, source: 'first_win', missionId: M1, receipt: receipt(2, 'first_win', 10, M1) },
      { d: 10, source: 'star', missionId: M1, receipt: receipt(3, 'star', 10, M1) },
    ]);
  });

  it('a win that pays nothing answers the unchanged wallet row, paid 0', async () => {
    const s = setup();
    const cookie = await member(s);
    await start(s, cookie, 1);
    s.clock.now = T0 + MIN;
    await win(s, cookie, 2, { start: 1, stars: 2 });
    await start(s, cookie, 3);
    s.clock.now += MIN;
    const r = (await (await win(s, cookie, 4, { start: 3, stars: 2 })).json()) as { coins: number; wallet: { free: number; paid: number; revision: number } };
    expect([r.coins, r.wallet.free, r.wallet.paid, r.wallet.revision]).toEqual([0, 120, 0, await walletRow(s)]);
  });
});
