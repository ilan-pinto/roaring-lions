/**
 * GH-2483: a stored row that does not read back, driven through its real route by the Worker's own `fetch`. A save slot's
 * body answers `GET slots/:id` with a JSON 503 `storage`; an `account_op` answer that is not JSON answers the replay with
 * the same 503, and the op is NOT applied again (the wallet and the journal do not move).
 */
import { describe, expect, it } from 'vitest';
import worker from '../index';
import { accountHarness, seedWalletMember } from './test-kit';

const op = (n: number): string => `${String(n).padStart(8, '0')}-5555-4555-8555-555555555555`;

async function member() {
  const h = accountHarness({ handler: (req, e) => worker.fetch(req, e) });
  const now = Date.now();
  const { cookie } = await seedWalletMember(h.db, 'm1', now, { free: 500 });
  return { h, cookie, now };
}

const one = async <R>(h: ReturnType<typeof accountHarness>, sql: string): Promise<R> => (await h.db.prepare(sql).first<R>()) as R;

describe('an unreadable save_slot body (GH-2483)', () => {
  it('GET slots/:id answers a JSON 503 storage; a readable slot beside it still answers', async () => {
    const { h, cookie, now } = await member();
    const put = h.db.prepare("INSERT INTO save_slot (member_id, slot_id, name, saved_at, build, origin, body, bytes) VALUES ('m1', ?1, 'Slot', ?2, 'b', 'player', ?3, 8)");
    await put.bind('bad', now, 'not json').run();
    await put.bind('good', now, '{"v":1}').run();
    const r = await h.call('GET', '/api/account/slots/bad', { cookie });
    expect(r.status).toBe(503);
    expect(r.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await r.json()).toEqual({ error: 'storage' });
    const ok = await h.call('GET', '/api/account/slots/good', { cookie });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { body: unknown }).body).toEqual({ v: 1 });
  });
});

describe('an unreadable account_op answer (GH-2483)', () => {
  for (const response of ['not json', '{"s":200,"b":']) {
    it(`a replayed spend whose stored answer is ${JSON.stringify(response)} answers a JSON 503 storage and is not applied again`, async () => {
      const { h, cookie, now } = await member();
      // The op was applied once (no coins moved in this fixture: the 500 is the seed), and its stored answer is unreadable.
      await h.db.prepare("INSERT INTO account_op (member_id, op_id, kind, at, response) VALUES ('m1', ?1, 'spend', ?2, ?3)").bind(op(1), now, response).run();
      const before = { free: (await one<{ free: number }>(h, 'SELECT free FROM wallet')).free, rows: (await one<{ n: number }>(h, 'SELECT COUNT(*) AS n FROM coin_journal')).n };
      const r = await h.call('POST', '/api/account/spend', { cookie, body: { op_id: op(1), item: 'unit', unitId: 'dozer_d9' } });
      expect(r.status).toBe(503);
      expect(r.headers.get('content-type')).toMatch(/^application\/json/);
      expect(await r.json()).toEqual({ error: 'storage' });
      expect((await one<{ free: number }>(h, 'SELECT free FROM wallet')).free).toBe(before.free);
      expect((await one<{ n: number }>(h, 'SELECT COUNT(*) AS n FROM coin_journal')).n).toBe(before.rows);
      expect((await one<{ response: string }>(h, 'SELECT response FROM account_op')).response).toBe(response); // reported, never rewritten
    });
  }

  it('control: the same spend with a fresh op id is applied (the fixture can move coins)', async () => {
    const { h, cookie } = await member();
    const r = await h.call('POST', '/api/account/spend', { cookie, body: { op_id: op(2), item: 'unit', unitId: 'dozer_d9' } });
    expect(r.status).toBe(200);
    expect((await one<{ free: number }>(h, 'SELECT free FROM wallet')).free).toBe(440);
  });
});
