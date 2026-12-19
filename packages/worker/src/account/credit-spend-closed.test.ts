/**
 * GH-1680 C4's closed-switch case of `POST credits/spend`, moved out of `credit-spend.test.ts` at GH-2682: the switch ships
 * OPEN, so this file keeps the CLOSED world (the one the one-way guard and any rollback design return to) under test by the
 * same `vi.mock` the open files use. The prices are literals read off the unit JSON: mbt_lavi firepower 3 is 950.
 */
import { describe, expect, it, vi } from 'vitest';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember } from './test-kit';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: false }));

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-7777-4777-8777-777777777777`;

function setup() {
  const h = accountHarness({ now: T0, handler: (req, env) => handleAccount(req, env, T0, { fetch: async () => new Response('no', { status: 500 }) }) });
  return { h };
}
type S = ReturnType<typeof setup>;
const setFlag = (s: S, value: string) =>
  s.h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', ?1, 1) ON CONFLICT (name) DO UPDATE SET value = ?1").bind(value).run();
const member = async (s: S) => (await seedWalletMember(s.h.db, 'm1', T0, { free: 0 })).cookie;
const creditBuy = (s: S, cookie: string, body: object) => s.h.call('POST', '/api/account/credits/spend', { cookie, body: { op_id: op(), ...body } });
const row = async (s: S) => s.h.db.prepare("SELECT balance, picks FROM brigade_state WHERE member_id = 'm1'").first<{ balance: number; picks: string }>();
const spends = async (s: S) =>
  (await s.h.db.prepare("SELECT detail FROM credit_journal WHERE kind = 'spend' ORDER BY id").all()).results.map((r) => ({ detail: JSON.parse(String((r as { detail: string }).detail)) as Record<string, unknown> }));
/** C-1: the balance is the journal's sum. */
async function balanced(s: S): Promise<number> {
  const b = await row(s);
  const sum = (await s.h.db.prepare("SELECT COALESCE(SUM(delta), 0) AS n FROM credit_journal WHERE member_id = 'm1'").first<{ n: number }>())?.n;
  expect(b?.balance).toBe(sum);
  return b?.balance ?? -1;
}

describe('credits/spend with the switch closed', () => {
  it('while BRANCHES_OPEN is false a pick is never read: the run onto firepower 3 is the plain run, and no pick is written', async () => {
    const s = setup();
    const cookie = await member(s);
    await setFlag(s, 'open');
    await s.h.db
      .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 2000, 2000, '{}', '{}', '[\"mbt_lavi\"]', '{\"mbt_lavi\":{\"firepower\":2}}', '{}', '{}', 1, 1)")
      .run();
    await s.h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 2000, '{}', 'seed', 'migrate')").run();
    for (const pick of [2, 7, 'x']) {
      const r = await creditBuy(s, cookie, { item: 'tier', unitId: 'mbt_lavi', track: 'firepower', to: 3, pick });
      expect(r.status, String(pick)).toBe(pick === 2 ? 200 : 409); // the first lands; the others find the track maxed
    }
    expect(await balanced(s)).toBe(1050); // firepower 3 is 950
    expect(JSON.parse(String((await row(s))?.picks))).toEqual({});
    expect((await spends(s))[0]).toMatchObject({ detail: { item: 'tier', to: 3, price: 950 } });
    expect((await spends(s))[0]).not.toHaveProperty('detail.pick');
  });

});
