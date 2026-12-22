/**
 * GH-2592 (from the R5 reads of PRs 2581 and 2587): one `brigade_state` row whose column is not JSON, or not the container
 * this Worker writes there, answers the GH-2482 contract: a JSON 500 `storage` from every account route that reads it, and
 * nothing written to the member's data. Read as empty, as it was before, a lost `paid` would have let a mission pay its
 * credits again within the day's cap, and the next write would have laid the default over the stored text.
 *
 * Every route here runs with the credits flag open (closed, no route reads the row). Routes that do not read the row are
 * listed in `UNREAD` with the reason, and answer as they would for a sound row. The admin card keeps every other field and
 * says the credits cannot be read; the admin correction is the same 500.
 */
import { emptyAccount, parseWorld, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it, vi } from 'vitest';
import worker from '../index';
import { op, snapshot } from './campaign-unreadable-kit';
import { SESSION_COOKIE } from './config';
import { accountHarness, seedWalletMember } from './test-kit';
import { adminKit, addMember, gameCookie } from '../admin/kit';

const [M1 = ''] = worldMissionIds(parseWorld(world));
type Column = 'paid' | 'campaign_paid' | 'unlocks' | 'upgrades' | 'picks' | 'legacy';
const SOUND: Record<Column, string> = { paid: '{}', campaign_paid: '{}', unlocks: '[]', upgrades: '{}', picks: '{}', legacy: '{}' };
/** Not the container this Worker writes there: an array for an object, an object for the unlocks' array. */
const WRONG: Record<Column, string> = { paid: '[]', campaign_paid: '7', unlocks: '{}', upgrades: '"x"', picks: 'null', legacy: '[1]' };

async function member(col: Column, bad: string) {
  const h = accountHarness({ handler: (req, e) => worker.fetch(req, e) });
  const now = Date.now();
  const { cookie } = await seedWalletMember(h.db, 'm1', now, { free: 500 });
  await h.db
    .prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 3, ?2)")
    .bind(JSON.stringify(emptyAccount()), now)
    .run();
  const cols = { ...SOUND, [col]: bad };
  await h.db
    .prepare(
      `INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at)
       VALUES ('m1', 900, 900, ?1, ?2, ?3, ?4, ?5, ?6, 2, ?7)`,
    )
    .bind(cols.paid, cols.campaign_paid, cols.unlocks, cols.upgrades, cols.picks, cols.legacy, now)
    .run();
  await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  // The session was last seen yesterday, so this request slides it and its answer must carry the refreshed cookie.
  await h.db.prepare("UPDATE session SET last_seen_day = last_seen_day - 1 WHERE member_id = 'm1'").run();
  return { h, cookie };
}

const DEVICE = 'dddddddd-0002-4ddd-8ddd-dddddddddddd';
const CASES: { name: string; method: string; path: string; body?: unknown }[] = [
  { name: 'victory', method: 'POST', path: 'victory', body: { op_id: op(2), missionId: M1, stars: 2, start: op(1), base: 3, campaign: null } },
  { name: 'mission/start', method: 'POST', path: 'mission/start', body: { op_id: op(1), missionId: M1 } },
  { name: 'spend', method: 'POST', path: 'spend', body: { op_id: op(3), item: 'unit', unitId: 'dozer_d9' } },
  { name: 'coupon', method: 'POST', path: 'coupon', body: { op_id: op(4), code: 'NOPE' } },
  { name: 'reset-free', method: 'POST', path: 'reset-free', body: { op_id: op(5) } },
  { name: 'campaign PUT', method: 'PUT', path: 'campaign', body: { op_id: op(6), base: 3, ledger: {}, brigade: emptyAccount(), tutorialDone: false } },
  { name: 'claim', method: 'POST', path: 'claim', body: { op_id: op(7), device_id: DEVICE, campaign: null, slots: [], wallet: { coins: { free: 0, paid: 0 } }, coupons: [] } },
  { name: 'state', method: 'GET', path: 'state' },
  { name: 'credits/spend', method: 'POST', path: 'credits/spend', body: { op_id: op(9), item: 'unit', unitId: 'mbt_lavi' } },
  { name: 'credits/new-campaign', method: 'POST', path: 'credits/new-campaign', body: { op_id: op(10) } },
  { name: 'credits/settle', method: 'POST', path: 'credits/settle', body: { op_id: op(11) } },
];

/** Routes that do not read the row, and why: they answer as they would for a sound row. */
const UNREAD: Record<string, string> = {
  // It writes the mission's start token from the campaign alone; the victory that settles the start reads the row.
  'mission/start': 'start token only',
};

describe('an unreadable brigade_state row answers a JSON 500 and writes nothing (GH-2592)', () => {
  for (const c of CASES) {
    it(`${c.name}, paid is '{'${UNREAD[c.name] === undefined ? '' : ` (does not read the row: ${UNREAD[c.name]})`}`, async () => {
      const { h, cookie } = await member('paid', '{');
      const before = await snapshot(h);
      const r = await h.call(c.method, `/api/account/${c.path}`, { cookie, ...(c.body === undefined ? {} : { body: c.body }) });
      if (UNREAD[c.name] !== undefined) {
        expect(r.status).toBe(200);
        return;
      }
      // The no-write check runs first, so a route that read the row as a default and wrote shows as a write, not a status.
      expect(await snapshot(h)).toEqual(before);
      expect(r.status).toBe(500);
      expect(r.headers.get('content-type')).toMatch(/^application\/json/);
      expect(await r.json()).toEqual({ error: 'storage' });
      expect(r.headers.get('set-cookie')).toMatch(new RegExp(`^${SESSION_COOKIE}=`));
    });
  }

  for (const col of Object.keys(SOUND) as Column[]) {
    for (const [what, bad] of [['not JSON', '{'], ['the wrong container', WRONG[col]]] as const) {
      it(`${col} is ${what} (${bad}): credits/spend and state answer 500 storage, nothing written`, async () => {
        const { h, cookie } = await member(col, bad);
        const before = await snapshot(h);
        const spend = await h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(20), item: 'unit', unitId: 'mbt_lavi' } });
        const state = await h.call('GET', '/api/account/state', { cookie });
        expect(await snapshot(h)).toEqual(before);
        expect([spend.status, await spend.json(), state.status, await state.json()]).toEqual([500, { error: 'storage' }, 500, { error: 'storage' }]);
      });
    }
  }

  it('the control: the same member with every column sound reads its credits', async () => {
    const { h, cookie } = await member('paid', '{}');
    const r = await h.call('GET', '/api/account/state', { cookie });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { credits: { balance: number } }).credits.balance).toBe(900);
  });

  // From the security read (GH-2592): a REPLAYED claim runs no build, so its answer's state read is the first to parse the
  // row. It answers the same 500 `storage` with the session cookie, not the top-level 500 `internal`.
  it('a replayed claim whose row went bad since answers 500 storage with the session cookie', async () => {
    const { h, cookie } = await member('paid', '{}');
    const body = CASES.find((c) => c.name === 'claim')?.body;
    expect((await h.call('POST', '/api/account/claim', { cookie, body })).status).toBe(200);
    await h.db.prepare("UPDATE brigade_state SET picks = 'null' WHERE member_id = 'm1'").run();
    await h.db.prepare("UPDATE session SET last_seen_day = last_seen_day - 1 WHERE member_id = 'm1'").run();
    const before = await snapshot(h);
    const r = await h.call('POST', '/api/account/claim', { cookie, body });
    expect(await snapshot(h)).toEqual(before);
    expect([r.status, await r.json()]).toEqual([500, { error: 'storage' }]);
    expect(r.headers.get('set-cookie')).toMatch(new RegExp(`^${SESSION_COOKIE}=`));
  });

  it('the log names the member, the column, the failure and the length, never the stored text', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { h, cookie } = await member('upgrades', 'secret-upgrades-text');
    expect((await h.call('GET', '/api/account/state', { cookie })).status).toBe(500);
    const line = errors.mock.calls.find((c) => c[0] === 'brigade_state row does not read back');
    expect(line).toEqual(['brigade_state row does not read back', 'm1', 'upgrades', 'SyntaxError', 20]);
    const logged = errors.mock.calls.flat().map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join('\n');
    expect(logged).not.toContain('secret-upgrades-text');
    errors.mockRestore();
  });

  it('a retry with the same op id after the row is repaired runs (the 500 was never stored as the answer)', async () => {
    const { h, cookie } = await member('unlocks', '{');
    const body = { op_id: op(21), item: 'unit', unitId: 'mbt_lavi' };
    expect((await h.call('POST', '/api/account/credits/spend', { cookie, body })).status).toBe(500);
    await h.db.prepare("UPDATE brigade_state SET unlocks = '[]' WHERE member_id = 'm1'").run();
    expect((await h.call('POST', '/api/account/credits/spend', { cookie, body })).status).not.toBe(500);
  });
});

describe('the admin pages with an unreadable brigade_state row (GH-2592)', () => {
  async function admin() {
    const k = adminKit();
    await addMember(k.db, { id: 'adm', publicId: 'ADMQ0001', name: 'The Lead' });
    await addMember(k.db, { id: 'm1', publicId: 'K7Q2ABCD', name: 'Sandstorm', free: 40, brigade: emptyAccount() as unknown as Record<string, unknown>, campaignRevision: 9 });
    await k.db
      .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 900, 900, '{', '{}', '[]', '{}', '{}', '{}', 2, 1)")
      .run();
    await k.db.prepare("INSERT INTO admin_member VALUES ('adm', 1)").run();
    for (const f of ['admin', 'credits']) await k.db.prepare("INSERT INTO flags VALUES (?1, 'open', 1)").bind(f).run();
    return { k, game: await gameCookie(k.db, 'adm') };
  }

  it('the card keeps the member and the coins and says the credits cannot be read', async () => {
    const { k, game } = await admin();
    const r = await k.call('GET', '/stats/api/members/K7Q2ABCD', { game });
    expect(r.status).toBe(200);
    const d = (await r.json()) as { member: { publicId: string }; coins: { free: number }; credits: unknown };
    expect([d.member.publicId, d.coins.free, d.credits]).toEqual(['K7Q2ABCD', 40, { unreadable: true }]);
  });

  it('a credits correction answers 500 storage and writes nothing', async () => {
    const { k, game } = await admin();
    const rows = async () => [
      await k.db.prepare("SELECT * FROM brigade_state WHERE member_id = 'm1'").first(),
      await k.db.prepare("SELECT * FROM campaign_state WHERE member_id = 'm1'").first(),
      (await k.db.prepare("SELECT COUNT(*) AS n FROM admin_action WHERE action = 'credits'").first<{ n: number }>())?.n,
      (await k.db.prepare('SELECT COUNT(*) AS n FROM credit_journal').first<{ n: number }>())?.n,
    ];
    const was = await rows();
    const r = await k.call('POST', '/stats/api/members/K7Q2ABCD/credits', {
      game,
      body: { op_id: '00000000-0000-4000-8000-000000000002', mode: 'grant', amount: 100, reason: 'compensation for a lost campaign', revision: 2 },
    });
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: 'storage' });
    expect(await rows()).toEqual(was);
  });
});
