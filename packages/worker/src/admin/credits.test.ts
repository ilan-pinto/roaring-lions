/**
 * GH-1680 C7 (GH-695 S6 on the server-held credits): the admin credit correction. Every guard here has a named one-line
 * mutation that turns it red (see the commit). Oracles are literals: `beit_sahwan_breach`'s ceiling is 220
 * (`credit_bounds.json`), so a stored earned grant of 200 there migrates whole; `brigade_state`'s CHECK is
 * `BETWEEN 0 AND 10000000` (`0005_credits.sql`).
 */
import { readFileSync } from 'node:fs';
import { migrateAccount } from '@lions/economy';
import { describe, expect, it } from 'vitest';
import { exportMember } from '../account/export';
import { CREDITS_BALANCE_MAX } from './config';
import { NOW, adminKit, addMember, gameCookie } from './kit';

const ADMIN = { id: 'adm', publicId: 'ADMQ0001', name: 'The Lead' };
const OP = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REASON = 'compensation for a lost campaign';
const URL_M1 = '/stats/api/members/K7Q2ABCD/credits';
const earned = (missionId: string, amount: number) => ({ source: 'earned', amount, missionId, at: 1 });

/**
 * `rowed`: m1 holds a `brigade_state` row (balance 300, revision 4, its one `migrate` row) under a mirror that explains it.
 * `fresh`: m1 has a stored campaign (200 earned on `beit_sahwan_breach`) and NO row yet: the correction seeds it.
 */
async function seeded(shape: 'rowed' | 'fresh' = 'rowed', flags: { admin?: string | null; credits?: string | null } = {}) {
  const k = adminKit();
  await addMember(k.db, ADMIN);
  const brigade =
    shape === 'rowed'
      ? { version: 2, balance: 300, earned_total: 300, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, grants: [earned('beit_sahwan_1_recon', 300)], coupons: [] }
      : { version: 2, balance: 200, earned_total: 200, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, grants: [earned('beit_sahwan_breach', 200)], coupons: [] };
  await addMember(k.db, { id: 'm1', publicId: 'K7Q2ABCD', name: 'Sandstorm', free: 40, brigade, campaignRevision: 9 });
  if (shape === 'rowed') {
    await k.db
      .prepare(
        `INSERT INTO brigade_state (member_id, balance, earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy, revision, updated_at)
         VALUES ('m1', 300, 300, '{}', '{}', '[]', '{}', '{}', '{}', 4, 1)`,
      )
      .run();
    await k.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 300, '{}', 'seed-op', 'migrate')").run();
  }
  await k.db.prepare("INSERT INTO admin_member VALUES ('adm', 1)").run();
  const flag = async (name: string, v: string | null | undefined) => {
    if (v !== null) await k.db.prepare('INSERT INTO flags VALUES (?1, ?2, 1)').bind(name, v ?? 'open').run();
  };
  await flag('admin', flags.admin);
  await flag('credits', flags.credits);
  const admin = await gameCookie(k.db, 'adm');
  let n = 0;
  const rev = shape === 'rowed' ? 4 : 0;
  const post = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    k.call('POST', URL_M1, { body: { op_id: OP(++n), mode: 'grant', amount: 100, reason: REASON, revision: rev, ...body }, game: admin, ...extra });
  const one = async <T>(sql: string) => (await k.db.prepare(sql).first<T>()) as T;
  const state = async () => ({
    row: await k.db.prepare("SELECT balance, revision FROM brigade_state WHERE member_id = 'm1'").first<{ balance: number; revision: number }>(),
    sum: (await one<{ s: number | null }>("SELECT SUM(delta) AS s FROM credit_journal WHERE member_id = 'm1'")).s,
    journal: (await k.db.prepare("SELECT kind, delta, detail, nonce FROM credit_journal WHERE member_id = 'm1' ORDER BY id").all<{ kind: string; delta: number; detail: string; nonce: string | null }>()).results,
    actions: (await k.db.prepare("SELECT mode, delta, \"before\", \"after\", reason, admin_id, member_id, op_id FROM admin_action WHERE action = 'credits' ORDER BY id").all()).results,
    ops: (await one<{ n: number }>('SELECT COUNT(*) AS n FROM account_op')).n,
    mirror: await one<{ brigade: string; revision: number }>("SELECT brigade, revision FROM campaign_state WHERE member_id = 'm1'"),
  });
  return { ...k, admin, post, state, one };
}

const adminRows = <J extends { kind: string }>(journal: J[]): J[] => journal.filter((j) => j.kind === 'admin');

describe('the three modes write through the journal (C7)', () => {
  it('grant, deduct and set: one credit_journal row of kind admin each, one admin_action row each, balance = SUM(delta)', async () => {
    const k = await seeded('rowed');
    const g = await k.post({ mode: 'grant', amount: 100 });
    expect(g.status).toBe(200);
    expect(await g.json()).toEqual({ credits: { balance: 400, revision: 5, updatedAt: NOW }, before: 300, after: 400, delta: 100 });
    const d = await k.post({ mode: 'deduct', amount: 50, revision: 5 });
    expect(await d.json()).toMatchObject({ before: 400, after: 350, delta: -50 });
    const s = await k.post({ mode: 'set', amount: 1000, revision: 6 });
    expect(await s.json()).toMatchObject({ before: 350, after: 1000, delta: 650 });
    const st = await k.state();
    expect(st.row).toEqual({ balance: 1000, revision: 7 });
    expect(st.sum).toBe(1000); // brigade_state.balance = SUM(credit_journal.delta), test C-1's twin
    expect(adminRows(st.journal).map((j) => [j.delta, j.nonce, JSON.parse(j.detail)])).toEqual([
      [100, null, { mode: 'grant', before: 300, after: 400, by: 'admin' }],
      [-50, null, { mode: 'deduct', before: 400, after: 350, by: 'admin' }],
      [650, null, { mode: 'set', before: 350, after: 1000, by: 'admin' }],
    ]);
    expect(st.actions).toEqual([
      { mode: 'grant', delta: 100, before: 300, after: 400, reason: REASON, admin_id: 'adm', member_id: 'm1', op_id: OP(1) },
      { mode: 'deduct', delta: -50, before: 400, after: 350, reason: REASON, admin_id: 'adm', member_id: 'm1', op_id: OP(2) },
      { mode: 'set', delta: 650, before: 350, after: 1000, reason: REASON, admin_id: 'adm', member_id: 'm1', op_id: OP(3) },
    ]);
    expect(st.ops).toBe(3);
    for (const j of adminRows(st.journal)) expect(j.detail).not.toContain(REASON); // the reason stays in admin_action
  });

  it('the rollback mirror moves in the same batch, reads back at the new balance, and the campaign revision stays put', async () => {
    const k = await seeded('rowed');
    expect((await k.post({ mode: 'grant', amount: 100 })).status).toBe(200);
    let st = await k.state();
    expect(st.mirror.revision).toBe(9); // no activity guard needed: a playing device gets no 'stale'
    let mirror = JSON.parse(st.mirror.brigade) as Record<string, unknown>;
    expect(mirror.balance).toBe(400);
    expect(migrateAccount(mirror).balance).toBe(400); // the granted entry explains the grant to the mirror's own bound
    expect(mirror.grants).toEqual([earned('beit_sahwan_1_recon', 300), { source: 'granted', amount: 100, at: NOW }]);
    expect((await k.post({ mode: 'deduct', amount: 250, revision: 5 })).status).toBe(200);
    st = await k.state();
    mirror = JSON.parse(st.mirror.brigade) as Record<string, unknown>;
    expect(migrateAccount(mirror).balance).toBe(150);
    expect((mirror.grants as unknown[]).length).toBe(2); // a deduction edits no grant
  });

  it('leaves earned_total, paid, unlocks and upgrades alone (D8.4)', async () => {
    const k = await seeded('rowed');
    const before = await k.one("SELECT earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy FROM brigade_state WHERE member_id = 'm1'");
    expect((await k.post({})).status).toBe(200);
    expect(await k.one("SELECT earned_total, paid, campaign_paid, unlocks, upgrades, picks, legacy FROM brigade_state WHERE member_id = 'm1'")).toEqual(before);
  });
});

describe('the floor (C7: refused, as the coin route refuses; never clamped)', () => {
  it('a deduction below 0 is a 409 range BEFORE any write; the exact edge is legal', async () => {
    const k = await seeded('rowed');
    const below = await k.post({ mode: 'deduct', amount: 301 });
    expect(below.status).toBe(409);
    expect(await below.json()).toEqual({ error: 'range' });
    expect(await k.state()).toMatchObject({ row: { balance: 300, revision: 4 }, actions: [], ops: 0 });
    expect(adminRows((await k.state()).journal)).toEqual([]);
    const edge = await k.post({ mode: 'deduct', amount: 300 });
    expect(edge.status).toBe(200);
    expect(await k.state()).toMatchObject({ row: { balance: 0, revision: 5 }, sum: 0 });
  });

  it('a set past the CHECK is a 409 range, not a 500; the cap is the migration\'s own', async () => {
    const k = await seeded('rowed');
    const past = await k.post({ mode: 'set', amount: CREDITS_BALANCE_MAX + 1 });
    expect(past.status).toBe(409);
    expect(await past.json()).toEqual({ error: 'range' });
    const sql = readFileSync(new URL('../../migrations-accounts/0005_credits.sql', import.meta.url), 'utf8');
    expect(sql).toContain(`CHECK (balance BETWEEN 0 AND ${CREDITS_BALANCE_MAX})`);
    expect(CREDITS_BALANCE_MAX).toBe(10_000_000);
  });

  it('bad bodies are 400s and write nothing; at most 100,000 credits in one change', async () => {
    const k = await seeded('rowed');
    const cases: [Record<string, unknown>, string][] = [
      [{ mode: 'add' }, 'mode'],
      [{ amount: 0 }, 'amount'],
      [{ amount: 1.5 }, 'amount'],
      [{ amount: 100_001 }, 'amount'],
      [{ mode: 'set', amount: 100_301 }, 'amount'], // a delta of 100,001
      [{ op_id: 'nope' }, 'op_id'],
      [{ revision: -1 }, 'revision'],
      [{ reason: 'seven..' }, 'reason'],
      [{ mode: 'set', amount: 300 }, 'no_change'],
    ];
    for (const [over, error] of cases) {
      const res = await k.post(over);
      expect(res.status, JSON.stringify(over)).toBe(400);
      expect(((await res.json()) as { error: string }).error, JSON.stringify(over)).toBe(error);
    }
    expect(await k.state()).toMatchObject({ row: { balance: 300, revision: 4 }, actions: [] });
  });
});

describe('the revision and the op id (D9.2, D9.3)', () => {
  it('a stale revision is a 409 moved carrying the balance, and writes nothing', async () => {
    const k = await seeded('rowed');
    const res = await k.post({ revision: 3 });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'moved', credits: { balance: 300, revision: 4 } });
    expect(await k.state()).toMatchObject({ row: { balance: 300, revision: 4 }, actions: [] });
  });

  it('a double submit with one op id writes once and answers the stored answer', async () => {
    const k = await seeded('rowed');
    const body = { op_id: OP(77), mode: 'grant', amount: 100, reason: REASON, revision: 4 };
    const a = await k.call('POST', URL_M1, { body, game: k.admin });
    const b = await k.call('POST', URL_M1, { body, game: k.admin });
    expect(b.status).toBe(200);
    expect(await b.json()).toEqual(await a.json());
    expect(await k.state()).toMatchObject({ row: { balance: 400, revision: 5 }, sum: 400, ops: 1 });
    expect((await k.state()).actions.length).toBe(1);
  });
});

describe('a member with no brigade_state row is seeded first (C6 readOrSeed), then corrected', () => {
  it('the card reads the seed it will be (revision 0); the correction writes migrate then admin, in one batch', async () => {
    const k = await seeded('fresh');
    const card = (await (await k.call('GET', '/stats/api/members/K7Q2ABCD', { game: k.admin })).json()) as { credits: unknown };
    expect(card.credits).toEqual({ held: true, balance: 200, earnedTotal: 200, revision: 0, lastChange: null });
    expect((await k.state()).row).toBeNull(); // the card wrote no row
    const res = await k.post({ mode: 'grant', amount: 50, revision: 0 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ credits: { balance: 250, revision: 2, updatedAt: NOW }, before: 200, after: 250, delta: 50 });
    const st = await k.state();
    expect(st.row).toEqual({ balance: 250, revision: 2 });
    expect(st.journal.map((j) => [j.kind, j.delta, j.nonce])).toEqual([['migrate', 200, 'migrate'], ['admin', 50, null]]);
    expect(st.sum).toBe(250);
    expect(migrateAccount(JSON.parse(st.mirror.brigade)).balance).toBe(250);
    const after = (await (await k.call('GET', '/stats/api/members/K7Q2ABCD', { game: k.admin })).json()) as { credits: unknown };
    expect(after.credits).toEqual({ held: true, balance: 250, earnedTotal: 200, revision: 2, lastChange: { at: NOW, kind: 'admin', delta: 50 } });
  });

  it('a deduction below the seed is refused and seeds nothing; a revision other than 0 is moved', async () => {
    const k = await seeded('fresh');
    expect(await (await k.post({ mode: 'deduct', amount: 201 })).json()).toEqual({ error: 'range' });
    expect(await (await k.post({ revision: 1 })).json()).toEqual({ error: 'moved', credits: { balance: 200, revision: 0 } });
    expect(await k.state()).toMatchObject({ row: null, journal: [], actions: [], ops: 0 });
  });
});

describe('a member with no row AND no campaign has nothing to migrate (the C6 review: never seed from nothing)', () => {
  it('the card reads null, and a correction is a 409 no_campaign that seeds and writes nothing', async () => {
    const k = await seeded('rowed');
    await addMember(k.db, { id: 'm2', publicId: 'HAMS0002', name: 'Hamsin Six' }); // no campaign_state, no brigade_state
    const card = (await (await k.call('GET', '/stats/api/members/HAMS0002', { game: k.admin })).json()) as { credits: unknown };
    expect(card.credits).toBeNull();
    const res = await k.call('POST', '/stats/api/members/HAMS0002/credits', { body: { op_id: OP(900), mode: 'grant', amount: 100, reason: REASON, revision: 0 }, game: k.admin });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'no_campaign' });
    const count = async (sql: string) => (await k.one<{ n: number }>(sql)).n;
    expect(await count("SELECT COUNT(*) AS n FROM brigade_state WHERE member_id = 'm2'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM credit_journal WHERE member_id = 'm2'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM campaign_state WHERE member_id = 'm2'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM admin_action WHERE member_id = 'm2' AND action = 'credits'")).toBe(0);
  });
});

describe('the two switches and the gate', () => {
  it('flags.admin closed, or missing, refuses with 503 closed and writes nothing', async () => {
    for (const admin of ['closed', null]) {
      const k = await seeded('rowed', { admin });
      const res = await k.post({});
      expect(res.status, String(admin)).toBe(503);
      expect(await res.json()).toEqual({ error: 'closed' });
      expect(await k.state()).toMatchObject({ row: { balance: 300, revision: 4 }, actions: [], ops: 0 });
    }
  });

  it('flags.credits closed, or missing, refuses with 503 credits_closed, and the card keeps the read-only campaign reading', async () => {
    for (const credits of ['closed', null]) {
      const k = await seeded('fresh', { credits });
      const res = await k.post({});
      expect(res.status, String(credits)).toBe(503);
      expect(await res.json()).toEqual({ error: 'credits_closed' });
      expect(await k.state()).toMatchObject({ row: null, journal: [], actions: [], ops: 0 });
      const card = (await (await k.call('GET', '/stats/api/members/K7Q2ABCD', { game: k.admin })).json()) as { credits: Record<string, unknown> };
      expect(card.credits).toEqual({ balance: 200, earnedTotal: 200, grantedTotal: 0, revision: 9, syncedAt: NOW - 60_000 });
    }
  });

  it('a non-admin, or no game session, is refused and nothing is written', async () => {
    const k = await seeded('rowed');
    const player = await gameCookie(k.db, 'm1');
    const body = { op_id: OP(5), mode: 'grant', amount: 100, reason: REASON, revision: 4 };
    expect((await k.call('POST', URL_M1, { body, game: player })).status).toBe(403);
    expect((await k.call('POST', URL_M1, { body })).status).toBe(401);
    expect((await k.call('POST', URL_M1, { body, game: k.admin, stats: false })).status).toBe(401);
    expect(await k.state()).toMatchObject({ row: { balance: 300, revision: 4 }, actions: [], ops: 0 });
  });

  it("the member's export carries the admin row with by: admin and never the admin's id", async () => {
    const k = await seeded('rowed');
    expect((await k.post({})).status).toBe(200);
    const out = JSON.stringify(await exportMember(k.db, 'm1'));
    expect(out).toContain('\\"by\\":\\"admin\\"');
    expect(out).not.toContain(ADMIN.publicId);
    expect(out).not.toMatch(/\badm\b/);
  });
});
