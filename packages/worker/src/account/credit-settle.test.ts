/**
 * GH-1680 C10, the claim split: `POST credits/settle` (the follow-up that seeds what a claim no longer does), and the claim with
 * `flags.credits` closed, which must be today's route byte for byte. The settle's query budget is pinned beside the claim's in
 * `claim-budget.test.ts`; hole 3 across a claim is `credit-settle-branched.test.ts`; Q5 and the C6 wipe probe are
 * `credit-migrate.test.ts`'s "claim seed" block, now through the settle.
 */
import { describe, expect, it } from 'vitest';
import { CREDITS_FACTS_SQL } from './credit';
import { handleAccount } from './routes';
import { accountHarness, seedWalletMember } from './test-kit';
import { world0 } from './claim-budget.test-helper';

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
let seq = 1;
const op = (): string => `${String(seq++).padStart(8, '0')}-c10c-4c10-8c10-c10c10c10c10`;
const RACE = "UPDATE wallet SET revision = revision + 1 WHERE member_id = 'm1'";

async function setup(o: { open?: boolean; camp?: object | null } = {}) {
  const h = accountHarness({ now: T0, handler: (req, env, at) => handleAccount(req, env, at, { fetch: async () => new Response('no', { status: 500 }) }) });
  const { cookie } = await seedWalletMember(h.db, 'm1', T0);
  if (o.open !== false) await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', 'open', 1)").run();
  const camp = o.camp === undefined ? { version: 2, balance: 310, earned_total: 310, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, grants: [{ source: 'earned', amount: 310, missionId: 'beit_sahwan_1_recon', at: 1 }], coupons: [] } : o.camp;
  if (camp !== null) await h.db.prepare("INSERT INTO campaign_state (member_id, ledger, brigade, bytes, revision, updated_at) VALUES ('m1', '{}', ?1, 10, 1, 1)").bind(JSON.stringify(camp)).run();
  return { h, cookie };
}
type H = Awaited<ReturnType<typeof setup>>['h'];
const n = async (h: H, sql: string) => ((await h.db.prepare(sql).first<{ n: number }>()) as { n: number }).n;
const settle = (h: H, cookie: string, opId = op()) => h.call('POST', '/api/account/credits/settle', { cookie, body: { op_id: opId } });

describe('POST credits/settle (GH-1680 C10)', () => {
  it('closed: the dispatcher\'s own 404 before a session is read, and nothing is written', async () => {
    const { h } = await setup({ open: false });
    const r = await h.call('POST', '/api/account/credits/settle', { body: { op_id: op() } });
    expect([r.status, await r.json()]).toEqual([404, { error: 'not_found' }]);
    expect(await n(h, 'SELECT COUNT(*) AS n FROM brigade_state')).toBe(0);
    expect(await n(h, 'SELECT COUNT(*) AS n FROM account_op')).toBe(0);
  });

  it('seeds an unmigrated member once from the stored campaign; a second settle and a replayed op id seed nothing more', async () => {
    const { h, cookie } = await setup();
    const id = op();
    const first = await settle(h, cookie, id);
    expect(first.status).toBe(200);
    const answer = await first.json();
    expect(answer).toMatchObject({ credits: { balance: 310, revision: 1 } });
    expect(await n(h, "SELECT COUNT(*) AS n FROM credit_journal WHERE nonce = 'migrate'")).toBe(1);
    expect(await n(h, "SELECT COUNT(*) AS n FROM credit_journal WHERE json_extract(detail, '$.via') = 'settle'")).toBe(1);
    const again = await settle(h, cookie, id);
    expect(await again.json()).toEqual(answer);
    expect((await settle(h, cookie)).status).toBe(200);
    expect(await n(h, "SELECT COUNT(*) AS n FROM credit_journal WHERE nonce = 'migrate'")).toBe(1);
    expect(await n(h, 'SELECT revision AS n FROM brigade_state')).toBe(1);
  });

  it('nothing to migrate (no row, no campaign): credits null, and no row is made from nothing (the C6 wipe bug)', async () => {
    const { h, cookie } = await setup({ camp: null });
    const r = await settle(h, cookie);
    expect([r.status, await r.json()]).toEqual([200, { credits: null }]);
    expect(await n(h, 'SELECT COUNT(*) AS n FROM brigade_state')).toBe(0);
    expect(await n(h, 'SELECT COUNT(*) AS n FROM credit_journal')).toBe(0);
  });

  it('a member migrated before whose row is gone answers credits null, never 409, so a queued settle cannot wedge the outbox', async () => {
    const { h, cookie } = await setup();
    await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 0, '{}', 'old', 'migrate')").run();
    const r = await settle(h, cookie);
    expect([r.status, await r.json()]).toEqual([200, { credits: null }]);
    expect(await n(h, 'SELECT COUNT(*) AS n FROM brigade_state')).toBe(0);
  });
});

describe('the claim\'s folded credits read (GH-1680 C10)', () => {
  it('closed, the sub-selects read no credit: NULL for the row and the migrate mark, whatever the tables hold', async () => {
    for (const flag of [null, 'closed', 'open']) {
      const { h } = await setup({ open: false });
      if (flag !== null) await h.db.prepare("INSERT INTO flags (name, value, updated_at) VALUES ('credits', ?1, 1)").bind(flag).run();
      await h.db.prepare("INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at) VALUES ('m1', 5, 5, '{}', '{}', '[]', '{}', '{}', '{}', 3, 1)").run();
      await h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 5, '{}', 'x', 'migrate')").run();
      const r = await h.db.prepare(`SELECT ${CREDITS_FACTS_SQL}`).bind('m1').first<{ credits: string | null; brigade: string | null; migrated: number | null }>();
      if (flag === 'open') {
        expect(r?.credits).toBe('open');
        expect(JSON.parse(String(r?.brigade))).toMatchObject({ balance: 5, revision: 3 });
        expect(r?.migrated).toBe(1);
      } else expect(r, String(flag)).toEqual({ credits: flag, brigade: null, migrated: null });
    }
  });

  it('open, a seed that lands between the claim\'s read and its batch fails the batch, and the retry prices and answers the row', async () => {
    // The race seeds the member (a row and its migrate row) ahead of the claim's first batch: the claim read no row.
    const SEED = `INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at)
      VALUES ('m1', 310, 310, '{}', '{}', '[]', '{}', '{}', '{}', 1, 1)`;
    const w = await world0({ fails: 1, race: SEED });
    const r = await w.claim(1);
    expect(r.status).toBe(200);
    expect(w.raced()).toBe(1);
    expect(((await r.json()) as { state: { credits: unknown } }).state.credits).toMatchObject({ balance: 310, revision: 1 });
    // Not vacuous: the first batch really was lost (two batches were sent), and the claim wrote no second row.
    expect(w.meter.log.filter((l) => / batch\(\d+\) UPDATE wallet/.test(l)).length).toBe(2);
    expect(w.count("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm1'")).toBe(1);
  });

  it('flag closed: a claim answers and writes the same bytes whether or not the member holds a credits row', async () => {
    const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
    const dump = async (w: Awaited<ReturnType<typeof world0>>, r: Response) => {
      const tables = ['wallet', 'coin_journal', 'campaign_state', 'save_slot', 'device_claim', 'coupon_use', 'account_op'];
      // The state's slot list is ordered by its random ids: sorted by name, so only a real difference shows.
      const body = JSON.parse(await r.text()) as { state: { slots: { name: string }[] } };
      body.state.slots.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      return JSON.stringify({ status: r.status, body, tables: tables.map((t) => w.rows(`SELECT * FROM ${t}`).map((x) => JSON.stringify(x).replace(UUID, 'uuid')).sort()) }).replace(UUID, 'uuid');
    };
    const out: string[] = [];
    const row = { balance: 5000, upgrades: { mbt_lavi: { firepower: 3 } }, picks: {}, legacy: {} };
    for (const o of [{}, { row }]) {
      const w = await world0({ fails: 1, race: RACE, open: false, ...o });
      const r = await w.claim(1);
      expect(r.status).toBe(200);
      out.push(await dump(w, r));
    }
    expect(out[1]).toBe(out[0]);
  });
});
