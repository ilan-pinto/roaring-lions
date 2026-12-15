/**
 * GH-1680 C4 with the branch switch CLOSED (`BRANCHES_OPEN` mocked false: the shipped switch is open since GH-2248, and turning it
 * back off is a one-line change that must stay covered): `credits/spend` never reads a `pick`, and the run onto the Lavi's firepower 3
 * (950 credits) is the plain run, with no pick written. `credit-spend-branch.test.ts` holds the shipped, open switch.
 */
import { describe, expect, it, vi } from 'vitest';
import { BRANCHES_OPEN } from '@lions/data/branches-open';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember } from './test-kit';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: false }));

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-7777-4777-8777-777777777777`;

describe('credits/spend with the switch closed', () => {
  it('the switch is closed (the mock reached this Worker)', () => {
    expect(BRANCHES_OPEN).toBe(false);
  });

  it('a pick is never read: the run onto firepower 3 is the plain run, and no pick is written', async () => {
    const h = accountHarness({ now: T0, handler: (req, env) => handleAccount(req, env, T0, { fetch: async () => new Response('no', { status: 500 }) }) });
    const { cookie } = await seedWalletMember(h.db, 'm1', T0, { free: 0 });
    await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
    await h.db
      .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 2000, 2000, '{}', '{}', '[\"mbt_lavi\"]', '{\"mbt_lavi\":{\"firepower\":2}}', '{}', '{}', 1, 1)")
      .run();
    await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 2000, '{}', 'seed', 'migrate')").run();
    const buy = (pick: unknown) =>
      h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(), item: 'tier', unitId: 'mbt_lavi', track: 'firepower', to: 3, pick } });
    for (const pick of [2, 7, 'x']) {
      const r = await buy(pick);
      expect(r.status, String(pick)).toBe(pick === 2 ? 200 : 409); // the first lands; the others find the track maxed
    }
    const row = await h.db.prepare("SELECT balance, picks FROM brigade_state WHERE member_id = 'm1'").first<{ balance: number; picks: string }>();
    const sum = (await h.db.prepare("SELECT COALESCE(SUM(delta), 0) AS n FROM credit_journal WHERE member_id = 'm1'").first<{ n: number }>())?.n;
    expect([row?.balance, sum]).toEqual([1050, 1050]); // firepower 3 is 950, and the journal balances
    expect(JSON.parse(String(row?.picks))).toEqual({});
    const spent = (await h.db.prepare("SELECT detail FROM credit_journal WHERE kind = 'spend' ORDER BY id").all<{ detail: string }>()).results.map((r) => JSON.parse(r.detail) as Record<string, unknown>);
    expect(spent[0]).toMatchObject({ item: 'tier', to: 3, price: 950 });
    expect(spent[0]).not.toHaveProperty('pick');
  });
});
