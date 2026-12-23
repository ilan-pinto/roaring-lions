/**
 * GH-1680 C9 with the switch CLOSED (`BRANCHES_OPEN` false, mocked; it ships open since GH-2682): the branch-open settle does nothing. A row holding the
 * Lavi's firepower 3 with no pick reads, writes and journals exactly as before C9, and a row that holds a pick is not
 * stripped by a settle against the closed (empty) table; since C10 it refuses every write instead (BRANCHES_OPEN is one-way,
 * below). `branch-settle.test.ts` flips the switch open.
 */
import { BRANCHES_OPEN } from '@lions/data/branches-open';
import { describe, expect, it, vi } from 'vitest';
import { branchesOneWay, settleRow, type BrigadeRow } from './credit';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember } from './test-kit';

// GH-2682: the switch ships OPEN; this file keeps the CLOSED world under test (the world the one-way guard, C10, and
// any rollback design would return to), by the same `vi.mock` the open files use. Hoisted above the imports.
vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: false }));

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-c0c0-4c0c-8c0c-c0c0c0c0c0c0`;

const rowOf = (picks: BrigadeRow['picks']): BrigadeRow => ({
  memberId: 'm1', balance: 5000, earned_total: 5000, paid: {}, campaign_paid: {}, unlocks: [], upgrades: { mbt_lavi: { firepower: 3 } }, picks, legacy: {}, revision: 1,
});

async function setup(picks: string) {
  const h = accountHarness({ now: T0, handler: (req, env, at) => handleAccount(req, env, at, { fetch: async () => new Response('no', { status: 500 }) }) });
  const { cookie } = await seedWalletMember(h.db, 'm1', T0, { free: 5000 });
  await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  await h.db
    .prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 5000, 5000, '{}', '{}', '[]', '{\"mbt_lavi\":{\"firepower\":3}}', ?1, '{}', 1, 1)")
    .bind(picks)
    .run();
  await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 5000, '{}', 'seed', 'migrate')").run();
  const brigade = { version: 2, balance: 0, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [], upgrades: { mbt_lavi: { firepower: 3 } }, grants: [], coupons: [] };
  await h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 1, 1)").bind(JSON.stringify(brigade)).run();
  const put = () => h.call('PUT', '/api/account/campaign', { cookie, body: { op_id: op(), base: 1, ledger: {}, brigade, tutorialDone: false } });
  const raw = () => h.db.prepare("SELECT balance, upgrades, picks, legacy, revision, updated_at FROM brigade_state WHERE member_id = 'm1'").first<Record<string, unknown>>();
  const journal = async () => (await h.db.prepare("SELECT kind, nonce FROM credit_journal WHERE member_id = 'm1' ORDER BY id").all<{ kind: string; nonce: string | null }>()).results;
  return { h, cookie, put, raw, journal };
}

describe('the branch-open settle while BRANCHES_OPEN is false (GH-1680 C9)', () => {
  it('the switch is the shipped one', () => {
    expect(BRANCHES_OPEN).toBe(false);
  });

  it('settleRow answers the row itself, by identity: no pick is added and none is stripped', () => {
    const bare = rowOf({});
    expect(settleRow(bare)).toBe(bare);
    const held = rowOf({ mbt_lavi: { firepower: 2 } });
    expect(settleRow(held)).toBe(held);
  });

  it('a state read answers the row as stored: no pick, no marker', async () => {
    const s = await setup('{}');
    const r = await s.h.call('GET', '/api/account/state', { cookie: s.cookie });
    expect(((await r.json()) as { credits: unknown }).credits).toMatchObject({ picks: {}, legacy: {}, revision: 1 });
  });

  it('a write leaves a row with no pick byte for byte and journals no settle', async () => {
    const s = await setup('{}');
    const before = await s.raw();
    expect((await s.put()).status).toBe(200);
    expect(await s.raw()).toEqual(before);
    expect(await s.journal()).toEqual([{ kind: 'migrate', nonce: 'migrate' }]);
  });

  it('the branch routes are not registered: Switch and Return answer as any unknown route', async () => {
    const s = await setup('{}');
    for (const path of ['branch/switch', 'branch/return']) {
      const r = await s.h.call('POST', `/api/account/${path}`, { cookie: s.cookie, body: { op_id: op(), unitId: 'mbt_lavi', track: 'firepower' } });
      expect(r.status, path).toBe(404);
    }
  });
});

/**
 * BRANCHES_OPEN is ONE-WAY (the lead's ruling, 22 Nov): closing it after it opened is a rollback that needs its own design.
 * Closed, a row holding a pick or a legacy marker can only have been written while it was open, so every write and guard of it
 * refuses (`branchesOneWay`, in `credit.ts`, zero reads), the claim's included; reads still answer.
 */
describe('BRANCHES_OPEN is one-way: a row written while it was open refuses every write once it is closed (GH-1680 C10)', () => {
  for (const [what, picks, legacy] of [['a pick', '{"mbt_lavi":{"firepower":2}}', '{}'], ['a legacy marker alone', '{}', '{"mbt_lavi":{"firepower":true}}']] as const) {
    it(`${what}: a PUT, a coin Buy, a credit Buy and a claim answer 503 branches_closed and write nothing; GET state still answers`, async () => {
      const s = await setup(picks);
      if (legacy !== '{}') await s.h.db.prepare("UPDATE brigade_state SET legacy = ?1 WHERE member_id = 'm1'").bind(legacy).run();
      const before = await s.raw();
      const calls = {
        put: () => s.put(),
        coin: () => s.h.call('POST', '/api/account/spend', { cookie: s.cookie, body: { op_id: op(), item: 'unit', unitId: 'dozer_d9' } }),
        credit: () => s.h.call('POST', '/api/account/credits/spend', { cookie: s.cookie, body: { op_id: op(), item: 'unit', unitId: 'recon_drone' } }),
        claim: () => s.h.call('POST', '/api/account/claim', { cookie: s.cookie, body: { op_id: op(), device_id: op(), campaign: null, slots: [], wallet: {}, coupons: [] } }),
      };
      for (const [name, call] of Object.entries(calls)) {
        const r = await call();
        expect([name, r.status, await r.json()]).toEqual([name, 503, { error: 'branches_closed' }]);
      }
      expect(await s.raw()).toEqual(before);
      expect(await s.journal()).toEqual([{ kind: 'migrate', nonce: 'migrate' }]);
      expect((await s.h.call('GET', '/api/account/state', { cookie: s.cookie })).status).toBe(200);
    });
  }

  it('open, the same row writes (the guard is the close alone)', () => {
    const held = rowOf({ mbt_lavi: { firepower: 2 } });
    expect(() => branchesOneWay(held, true)).not.toThrow();
    expect(() => branchesOneWay(held, false)).toThrow();
    expect(() => branchesOneWay(rowOf({}), false)).not.toThrow();
  });
});
