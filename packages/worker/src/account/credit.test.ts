/** GH-1680 C1: the credits ledger (0005_credits.sql) and its one writer, `creditWrite`. Inert: tests are its only caller. */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isCasFailure } from './coin';
import { creditWrite, isDeviceClaimTaken, isNonceReplay, readBrigade, type BrigadeState, type CreditEntry, type CreditKind } from './credit';
import { accountHarness } from './test-kit';

const T0 = 20_000 * 86_400_000;
type H = ReturnType<typeof accountHarness>;

const EMPTY: BrigadeState = { balance: 0, earned_total: 0, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, picks: {}, legacy: {} };
const entry = (kind: CreditKind, delta: number, nonce: string | null = null, opId = 'op-1'): CreditEntry => ({ kind, delta, detail: { source: 'test' }, opId, nonce, at: T0 });

async function seed(ids: string[] = ['m1']): Promise<H> {
  const h = accountHarness({ foreignKeys: true, now: T0 });
  for (const id of ids) {
    await h.db.prepare('INSERT INTO member VALUES (?1, ?2, ?3, ?4, 1, 1)').bind(id, `PUB-${id}`, `h-${id}`, `u-${id}`).run();
  }
  return h;
}

/** Reads the row (or the no-row marker), moves the balance to `to` with `j`, and runs the batch. */
async function move(h: H, to: number, j: CreditEntry[], patch: Partial<BrigadeState> = {}, memberId = 'm1'): Promise<void> {
  const row = await readBrigade(h.db, memberId);
  const before = row ?? { memberId, row: null };
  const base: BrigadeState = row ?? EMPTY;
  await h.db.batch(creditWrite(h.db, before, { ...base, ...patch, balance: to }, j, T0));
}

const balanceOf = async (h: H, m = 'm1'): Promise<number> =>
  (await h.db.prepare('SELECT balance FROM brigade_state WHERE member_id = ?1').bind(m).first<{ balance: number }>())?.balance ?? -99;
const sumOf = async (h: H, m = 'm1'): Promise<number> =>
  (await h.db.prepare('SELECT COALESCE(SUM(delta), 0) AS s FROM credit_journal WHERE member_id = ?1').bind(m).first<{ s: number }>())?.s ?? -99;
const rowsOf = async (h: H): Promise<number> => (await h.db.prepare('SELECT COUNT(*) AS n FROM credit_journal').first<{ n: number }>())?.n ?? -99;

async function caught(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  return null;
}

describe('creditWrite (GH-1680 C1)', () => {
  it('the_journal_balances (C-1): after every write of a sequence over every kind, balance = SUM(delta)', async () => {
    const h = await seed(['m1', 'm2']);
    const steps: [number, CreditEntry[]][] = [
      [400, [entry('migrate', 400, 'migrate')]], // the first write inserts the row
      [650, [entry('grant', 250, 'start-a')]],
      [500, [entry('spend', -150)]],
      [450, [entry('spend', -100), entry('refund', 50)]], // two rows in one write
      [480, [entry('admin', 30)]],
      [0, [entry('reset', -480)]],
      [90, [entry('grant', 90, 'start-b')]],
    ];
    for (const [to, j] of steps) {
      await move(h, to, j);
      // The balance landed where the step asked (a literal), AND the journal sums to it: the second alone could pass on a
      // write that moved neither.
      expect(await balanceOf(h), `after ${j.map((e) => e.kind).join('+')}`).toBe(to);
      expect(await sumOf(h), 'the journal balances').toBe(to);
    }
    expect((await readBrigade(h.db, 'm1'))?.revision).toBe(steps.length);
    expect(await rowsOf(h)).toBe(8);
    // Another member's ledger is its own.
    await move(h, 7, [entry('migrate', 7, 'migrate')], {}, 'm2');
    expect([await balanceOf(h, 'm2'), await sumOf(h, 'm2'), await sumOf(h, 'm1')]).toEqual([7, 7, 90]);
  });

  it('writes every field of the row and reads it back', async () => {
    const h = await seed();
    const after: BrigadeState = {
      balance: 120, earned_total: 300, paid: { m_a: 200 }, campaign_paid: { m_a: 100 }, unlocks: ['dozer_d9'],
      // GH-2682: a pick and a marker on the Lavi's real branched track (firepower, tier 3), so the open read's settle keeps them;
      // one on a track that does not branch (armour) is stripped by that settle, which is the C9 rule, not this writer's.
      upgrades: { mbt_lavi: { armour: 2, firepower: 3 } }, picks: { mbt_lavi: { firepower: 1 } }, legacy: { mbt_lavi: { firepower: true } },
    };
    await h.db.batch(creditWrite(h.db, { memberId: 'm1', row: null }, after, [entry('migrate', 120, 'migrate')], T0));
    expect(await readBrigade(h.db, 'm1')).toEqual({ ...after, memberId: 'm1', revision: 1 });
    expect((await h.db.prepare('SELECT updated_at AS u FROM brigade_state').first<{ u: number }>())?.u).toBe(T0);
    expect(await readBrigade(h.db, 'nobody')).toBeNull();
  });

  // GH-1680 C3 (the steward's review of C1): `updated_at` is the request's clock, not the last entry's `at`, so a fresh row
  // written with no entries (a zero-balance seed) is stamped `now`, never 0, and an entry-less update moves it too.
  it('stamps updated_at with now on a fresh write with no entries, and on an entry-less update', async () => {
    const h = await seed();
    await h.db.batch(creditWrite(h.db, { memberId: 'm1', row: null }, EMPTY, [], T0 + 7));
    const stamp = async () => (await h.db.prepare('SELECT updated_at AS u FROM brigade_state').first<{ u: number }>())?.u;
    expect(await stamp()).toBe(T0 + 7);
    const row = await readBrigade(h.db, 'm1');
    if (row === null) throw new Error('no row');
    await h.db.batch(creditWrite(h.db, row, { ...row, unlocks: ['dozer_d9'] }, [], T0 + 9));
    expect(await stamp()).toBe(T0 + 9);
  });

  it('a mismatched journal throws before anything is written', async () => {
    const h = await seed();
    const none = { memberId: 'm1', row: null };
    expect(() => creditWrite(h.db, none, { ...EMPTY, balance: 100 }, [entry('migrate', 90, 'migrate')], T0)).toThrow(/sums to 90, the balance moved 100/);
    expect(() => creditWrite(h.db, none, { ...EMPTY, balance: 100 }, [], T0)).toThrow(/sums to 0/);
    expect(() => creditWrite(h.db, none, { ...EMPTY, balance: 100.5 }, [entry('migrate', 100.5, 'migrate')], T0)).toThrow(/not an integer/);
    expect(() => creditWrite(h.db, none, { ...EMPTY, balance: 100, earned_total: 0.5 }, [entry('migrate', 100, 'migrate')], T0)).toThrow(/not an integer/);
    // A non-integer delta whose sum is still an integer is refused too.
    expect(() => creditWrite(h.db, none, { ...EMPTY, balance: 1 }, [entry('grant', 0.5), entry('grant', 0.5)], T0)).toThrow(/delta is not an integer/);
    await move(h, 100, [entry('migrate', 100, 'migrate')]);
    const row = await readBrigade(h.db, 'm1');
    if (row === null) throw new Error('no row');
    expect(() => creditWrite(h.db, row, { ...row, balance: 40 }, [entry('spend', -50)], T0)).toThrow(/sums to -50, the balance moved -60/);
    // An unmoved balance with no entries is a plain update (a pick-only change would be one).
    expect(() => creditWrite(h.db, row, { ...row, picks: { x: { y: 2 } } }, [], T0)).not.toThrow();
    expect([await balanceOf(h), await sumOf(h)]).toEqual([100, 100]);
  });

  // GH-2515 M17: the claim's lost-race predicate, against the database's own texts (each raised by a real duplicate insert,
  // never typed here): true for the device_claim key only; the op log's key and the journal's nonce are not it.
  it('isDeviceClaimTaken is true for a second device_claim row and false for the account_op and credit_journal keys', async () => {
    const h = await seed(['m1']);
    const raised = async (sql: string): Promise<unknown> => {
      await h.db.prepare(sql).run();
      return caught(h.db.prepare(sql).run());
    };
    const device = await raised("INSERT INTO device_claim (member_id, device_id, at, result) VALUES ('m1', 'd1', 1, '{}')");
    const opRow = await raised("INSERT INTO account_op (member_id, op_id, kind, at, response) VALUES ('m1', 'o1', 'test', 1, '{}')");
    const nonce = await raised("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 0, '{}', 'x', 'migrate')");
    for (const e of [device, opRow, nonce]) expect(e, String(e)).toBeInstanceOf(Error);
    expect([isDeviceClaimTaken(device), isDeviceClaimTaken(opRow), isDeviceClaimTaken(nonce)]).toEqual([true, false, false]);
    expect(isNonceReplay(nonce)).toBe(true); // the texts are the real ones: the journal's own predicate reads its own
    expect(isDeviceClaimTaken(String((device as Error).message))).toBe(true); // a thrown string reads the same
  });

  it('a double grant is refused by the UNIQUE nonce, and the batch fails whole', async () => {
    const h = await seed(['m1', 'm2']);
    await move(h, 250, [entry('grant', 250, 'start-a')]);
    const err = await caught(move(h, 500, [entry('grant', 250, 'start-a', 'op-2')]));
    expect(err).toBeInstanceOf(Error);
    expect(isNonceReplay(err)).toBe(true);
    expect(isCasFailure(err)).toBe(false);
    expect([await balanceOf(h), await sumOf(h), await rowsOf(h)]).toEqual([250, 250, 1]);
    expect((await readBrigade(h.db, 'm1'))?.revision).toBe(1);
    // A second migrate trips the same key (§4, "a second migrate is refused").
    const migrateRow = () => h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id, nonce) VALUES ('m1', 1, 'migrate', 0, '{}', 'x', 'migrate')").run();
    await migrateRow();
    expect(isNonceReplay(await caught(migrateRow()))).toBe(true);
    // The key is per member: another member's start id is never refused because of this one's.
    await move(h, 250, [entry('grant', 250, 'start-a')], {}, 'm2');
    // NULL nonces (spends, admin) are all distinct: two of them in a row land.
    await move(h, 200, [entry('spend', -50)]);
    await move(h, 150, [entry('spend', -50)]);
    await move(h, 160, [entry('admin', 10), entry('admin', 0)]);
    expect([await balanceOf(h), await sumOf(h)]).toEqual([160, 160]);
  });

  it('a stale write fails whole through the CHECK, as the wallet guard does', async () => {
    const h = await seed();
    await move(h, 100, [entry('migrate', 100, 'migrate')]);
    const mine = await readBrigade(h.db, 'm1');
    if (mine === null) throw new Error('no row');
    await move(h, 80, [entry('spend', -20)]); // another request lands first
    const err = await caught(h.db.batch(creditWrite(h.db, mine, { ...mine, balance: 150 }, [entry('grant', 50, 'start-z')], T0)));
    expect(isCasFailure(err)).toBe(true);
    expect([await balanceOf(h), await sumOf(h), await rowsOf(h)]).toEqual([80, 80, 2]);
    expect((await readBrigade(h.db, 'm1'))?.revision).toBe(2);
  });

  it('a lost seed race is a lost race too: a second insert for one member trips the CHECK, never a second row', async () => {
    const h = await seed();
    const a = creditWrite(h.db, { memberId: 'm1', row: null }, { ...EMPTY, balance: 10 }, [entry('grant', 10, 'start-1')], T0);
    const b = creditWrite(h.db, { memberId: 'm1', row: null }, { ...EMPTY, balance: 30 }, [entry('grant', 30, 'start-2')], T0);
    await h.db.batch(a);
    const err = await caught(h.db.batch(b));
    expect(isCasFailure(err)).toBe(true);
    expect([await balanceOf(h), await sumOf(h), await rowsOf(h)]).toEqual([10, 10, 1]);
  });

  it('the schema fences: the balance range, the kinds, and the cascade from member', async () => {
    const h = await seed();
    await expect(h.db.batch(creditWrite(h.db, { memberId: 'm1', row: null }, { ...EMPTY, balance: 10_000_001 }, [entry('grant', 10_000_001)], T0))).rejects.toThrow(/CHECK/);
    await h.db.batch(creditWrite(h.db, { memberId: 'm1', row: null }, { ...EMPTY, balance: 10_000_000 }, [entry('grant', 10_000_000)], T0));
    const row = await readBrigade(h.db, 'm1');
    if (row === null) throw new Error('no row');
    await expect(h.db.batch(creditWrite(h.db, row, { ...row, balance: -1 }, [entry('spend', -10_000_001)], T0))).rejects.toThrow(/CHECK/);
    const kind = (k: string) => h.db.prepare("INSERT INTO credit_journal (member_id, at, kind, delta, detail, op_id) VALUES ('m1', 1, ?1, 0, '{}', 'x')").bind(k).run();
    for (const k of ['grant', 'spend', 'refund', 'migrate', 'admin', 'reset']) await kind(k);
    for (const k of ['earn', 'coupon', 'bogus']) await expect(kind(k), k).rejects.toThrow(/CHECK/);
    await h.db.prepare("DELETE FROM member WHERE id = 'm1'").run();
    expect(await readBrigade(h.db, 'm1')).toBeNull();
    expect(await rowsOf(h)).toBe(0);
  });
});

describe('only credit.ts writes the credits (C-2, the twin of A2-27)', () => {
  it('UPDATE brigade_state, INSERT INTO brigade_state and INSERT INTO credit_journal appear in credit.ts alone', () => {
    // The whole worker source, not one directory: a writer added under admin/ or beside index.ts is a second writer too.
    const root = fileURLToPath(new URL('..', import.meta.url));
    const files = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('test-kit.ts') && !f.endsWith('.test-helper.ts'));
    expect(files.length).toBeGreaterThanOrEqual(60);
    const hits = (re: RegExp) => files.filter((f) => re.test(readFileSync(root + f, 'utf8'))).map((f) => f.replace(/\\/g, '/'));
    // Every SQLite spelling of a write (GH-1680 C3, the steward's review): `UPDATE OR <conflict>`, `INSERT OR <conflict>
    // INTO` and the bare `REPLACE INTO`, as well as the plain forms. Each new form was seen red with a stray file.
    const update = (t: string) => new RegExp(`\\bUPDATE\\s+(?:OR\\s+\\w+\\s+)?${t}\\b`, 'i');
    const insert = (t: string) => new RegExp(`\\b(?:INSERT\\s+(?:OR\\s+\\w+\\s+)?|REPLACE\\s+)INTO\\s+${t}\\b`, 'i');
    expect(hits(update('brigade_state'))).toEqual(['account/credit.ts']);
    expect(hits(insert('brigade_state'))).toEqual(['account/credit.ts']);
    expect(hits(update('credit_journal'))).toEqual([]); // append-only: nothing updates a journal row
    expect(hits(insert('credit_journal'))).toEqual(['account/credit.ts']);
    // ...and its callers are the victory grant (GH-1680 C3), the credit Buy and new-campaign (C4, C5), the coupon and
    // reset (C5, spend.ts), the branch moves (C5), the migrate's seed (C6) and the admin correction (C7, kind 'admin'):
    // no other source file names creditWrite.
    expect(hits(/\bcreditWrite\b/).sort()).toEqual([
      'account/branch.ts',
      'account/credit-grant.ts',
      'account/credit-migrate.ts',
      'account/credit-spend.ts',
      'account/credit.ts',
      'account/spend.ts',
      'admin/credits.ts',
    ]);
  });
});
