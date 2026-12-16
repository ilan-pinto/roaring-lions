/**
 * GH-2482: one `campaign_state` row whose ledger or brigade is not JSON. Every account route that reads it answers a JSON
 * 500 `storage` through the Worker's own `fetch` (never an uncaught throw, which is the platform's error page), and writes
 * nothing to the member's data in that request: the row reads back byte-identical, so no later write can lay a default
 * over the stored text. The day budget (`rate_day`) and the session's own refresh are not member data and are left out of
 * the comparison: an `OpReject` from a build has always been charged the op budget.
 *
 * The branch routes are shut in shipped code (`BRANCHES_OPEN`): `campaign-unreadable-branch.test.ts` opens them.
 * The status is 500, not 503 (the manager's contract, GH-2482 review): the app's sync loop backs off from a 503 for ever,
 * charging the day op budget each time, but counts a 500 as a strike and files the op as refused after five
 * (`packages/app/src/account/sync.test.ts` pins that for this exact answer).
 * The admin card keeps every other field and says the credits cannot be read; the admin credits correction is the same 500.
 */
import { emptyAccount, parseWorld, worldMissionIds } from '@lions/economy';
import { world } from '@lions/data';
import { describe, expect, it, vi } from 'vitest';
import { corrupted, op, snapshot } from './campaign-unreadable-kit';
import { SESSION_COOKIE } from './config';
import { adminKit, addMember, gameCookie } from '../admin/kit';

const [M1 = ''] = worldMissionIds(parseWorld(world));
interface Case {
  name: string;
  method: string;
  path: string;
  body?: unknown;
  credits?: boolean;
  claimed?: string;
}

const DEVICE = 'dddddddd-0001-4ddd-8ddd-dddddddddddd';
const claimBody = { op_id: op(7), device_id: DEVICE, campaign: null, slots: [], wallet: { coins: { free: 1_000_000, paid: 0 } }, coupons: [] };

const CASES: Case[] = [
  { name: 'victory', method: 'POST', path: 'victory', body: { op_id: op(2), missionId: M1, stars: 2, start: op(1), base: 3, campaign: null } },
  { name: 'mission/start', method: 'POST', path: 'mission/start', body: { op_id: op(1), missionId: M1 } },
  { name: 'spend', method: 'POST', path: 'spend', body: { op_id: op(3), item: 'unit', unitId: 'dozer_d9' } },
  { name: 'coupon', method: 'POST', path: 'coupon', body: { op_id: op(4), code: 'NOPE' } },
  { name: 'reset-free', method: 'POST', path: 'reset-free', body: { op_id: op(5) } },
  { name: 'campaign PUT', method: 'PUT', path: 'campaign', body: { op_id: op(6), base: 3, ledger: {}, brigade: emptyAccount(), tutorialDone: false } },
  { name: 'claim', method: 'POST', path: 'claim', body: claimBody },
  { name: 'claim, this device claimed before (the answer reads the state)', method: 'POST', path: 'claim', body: claimBody, claimed: DEVICE },
  { name: 'state', method: 'GET', path: 'state' },
  { name: 'credits/spend', method: 'POST', path: 'credits/spend', body: { op_id: op(9), item: 'unit', unitId: 'mbt_lavi' }, credits: true },
  { name: 'credits/new-campaign', method: 'POST', path: 'credits/new-campaign', body: { op_id: op(10) }, credits: true },
  { name: 'credits/settle', method: 'POST', path: 'credits/settle', body: { op_id: op(11) }, credits: true },
];

describe('an unreadable campaign_state row answers a JSON 500 and writes nothing (GH-2482)', () => {
  for (const field of ['brigade', 'ledger'] as const) {
    for (const c of CASES) {
      it(`${c.name}, ${field} is '{'`, async () => {
        const { h, cookie } = await corrupted(field, { credits: c.credits, claimed: c.claimed });
        const before = await snapshot(h);
        const r = await h.call(c.method, `/api/account/${c.path}`, { cookie, ...(c.body === undefined ? {} : { body: c.body }) });
        const after = await snapshot(h);
        if (c.claimed === undefined) {
          expect(after).toEqual(before);
        } else {
          // The one exception: a device's repeated claim stores the op's answer (its stored claim result, already in
          // `device_claim`) before the answer reads the state. Nothing of the campaign or the wallet moves.
          expect({ ...after, account_op: [] }).toEqual({ ...before, account_op: [] });
          expect(after.account_op).toHaveLength(1);
        }
        // The no-write check runs first, so a route that read the row as a default and wrote shows as a write, not a status.
        expect(r.status).toBe(500);
        expect(r.headers.get('content-type')).toMatch(/^application\/json/);
        expect(await r.json()).toEqual({ error: 'storage' });
        // The session slid (its day is yesterday): the answer still carries the refreshed cookie, as every route's own answer does.
        expect(r.headers.get('set-cookie')).toMatch(new RegExp(`^${SESSION_COOKIE}=`));
      });
    }
  }

  it('the log names the member, the failure and the lengths, never the stored text', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Not JSON from its first character: V8's message then quotes the input ('"secret-ledger-name" is not valid JSON').
    const { h, cookie } = await corrupted('ledger', { bad: 'secret-ledger-name' });
    expect((await h.call('GET', '/api/account/state', { cookie })).status).toBe(500);
    const line = errors.mock.calls.find((c) => c[0] === 'campaign_state row does not read back');
    expect(line?.slice(0, 4)).toEqual(['campaign_state row does not read back', 'm1', 'SyntaxError', 18]);
    // Every logged argument as text (an Error's own message included: JSON.stringify would read one as {}).
    const logged = errors.mock.calls.flat().map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join('\n');
    expect(logged).not.toContain('secret-ledger-name');
    errors.mockRestore();
  });

  it('a retry with the same op id after the row is repaired runs (the 500 was never stored as the answer)', async () => {
    const { h, cookie } = await corrupted('brigade');
    const body = { op_id: op(1), missionId: M1 };
    expect((await h.call('POST', '/api/account/mission/start', { cookie, body })).status).toBe(500);
    await h.db.prepare("UPDATE campaign_state SET brigade = ?1 WHERE member_id = 'm1'").bind(JSON.stringify(emptyAccount())).run();
    expect((await h.call('POST', '/api/account/mission/start', { cookie, body })).status).toBe(200);
  });
});

describe('the admin pages with an unreadable campaign_state row (GH-2482)', () => {
  async function admin() {
    const k = adminKit();
    await addMember(k.db, { id: 'adm', publicId: 'ADMQ0001', name: 'The Lead' });
    await addMember(k.db, { id: 'm1', publicId: 'K7Q2ABCD', name: 'Sandstorm', free: 40, brigade: emptyAccount() as unknown as Record<string, unknown>, campaignRevision: 9 });
    await k.db.prepare("UPDATE campaign_state SET brigade = '{' WHERE member_id = 'm1'").run();
    await k.db.prepare("INSERT INTO admin_member VALUES ('adm', 1)").run();
    for (const f of ['admin', 'credits']) await k.db.prepare("INSERT INTO flags VALUES (?1, 'open', 1)").bind(f).run();
    return { k, game: await gameCookie(k.db, 'adm') };
  }

  it('the card keeps the member and the coins and says the credits cannot be read', async () => {
    const { k, game } = await admin();
    const r = await k.call('GET', '/stats/api/members/K7Q2ABCD', { game });
    expect(r.status).toBe(200);
    const d = (await r.json()) as { member: { publicId: string }; coins: { free: number }; credits: unknown };
    expect(d.member.publicId).toBe('K7Q2ABCD');
    expect(d.coins.free).toBe(40);
    expect(d.credits).toEqual({ unreadable: true });
  });

  it('a credits correction answers 500 storage and writes nothing', async () => {
    const { k, game } = await admin();
    const row = async () => k.db.prepare("SELECT * FROM campaign_state WHERE member_id = 'm1'").first();
    const was = await row();
    const r = await k.call('POST', '/stats/api/members/K7Q2ABCD/credits', {
      game,
      body: { op_id: '00000000-0000-4000-8000-000000000001', mode: 'grant', amount: 100, reason: 'compensation for a lost campaign', revision: 0 },
    });
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: 'storage' });
    expect(await row()).toEqual(was);
    expect((await k.db.prepare('SELECT COUNT(*) AS n FROM brigade_state').first<{ n: number }>())?.n).toBe(0);
    expect((await k.db.prepare("SELECT COUNT(*) AS n FROM admin_action WHERE action = 'credits'").first<{ n: number }>())?.n).toBe(0);
  });

});
