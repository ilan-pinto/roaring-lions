/**
 * GH-2515: a device that claimed before and whose stored `device_claim.result` does not read back. Its claim, through the
 * Worker's own `fetch`, answers a JSON 500 `{ error: 'storage' }` (500, not 503: the manager's ruling on GH-2482) with the
 * session-refresh cookie, and writes nothing to the member's data: every such table reads back byte-identical and no op
 * answer is stored, so a retry after the row is repaired answers it. The day counters (`rate_day`) and the session's own
 * slide are not member data, as in GH-2482. A sound stored result still answers 200 with it, byte for byte.
 */
import { describe, expect, it, vi } from 'vitest';
import worker from '../index';
import { CLAIMS_PER_DAY, SESSION_COOKIE } from './config';
import { accountHarness, seedWalletMember } from './test-kit';

const op = (n: number): string => `${String(n).padStart(8, '0')}-5555-4555-8555-555555555555`;
const DEVICE = 'dddddddd-0001-4ddd-8ddd-dddddddddddd';
const DATA = ['campaign_state', 'wallet', 'coin_journal', 'account_op', 'save_slot', 'brigade_state', 'credit_journal', 'device_claim', 'coupon_use'];

async function member(result: string) {
  const h = accountHarness({ handler: (req, e) => worker.fetch(req, e) });
  const now = Date.now();
  const { cookie } = await seedWalletMember(h.db, 'm1', now, { free: 500 });
  await h.db.prepare("UPDATE session SET last_seen_day = last_seen_day - 1 WHERE member_id = 'm1'").run(); // this request slides it
  await h.db.prepare("INSERT INTO device_claim VALUES ('m1', ?1, ?2, ?3)").bind(DEVICE, now, result).run();
  const snapshot = async (): Promise<Record<string, string[]>> => {
    const out: Record<string, string[]> = {};
    for (const t of DATA) out[t] = (await h.db.prepare(`SELECT * FROM ${t}`).all()).results.map((r) => JSON.stringify(r)).sort();
    return out;
  };
  const claim = (n: number) =>
    h.call('POST', '/api/account/claim', { cookie, body: { op_id: op(n), device_id: DEVICE, campaign: null, slots: [], wallet: { coins: { free: 1_000_000, paid: 0 } }, coupons: [] } });
  return { h, snapshot, claim, cookie };
}

describe('an unreadable stored device_claim result (GH-2515)', () => {
  // Not JSON, and JSON that is not an object (the claim only ever stores an object).
  for (const bad of ['{', 'not json', '{"wallet":', 'null', '42', '"x"', '[]']) {
    it(`a result of ${JSON.stringify(bad)}: a JSON 500 storage with the session cookie, and nothing written`, async () => {
      const m = await member(bad);
      const before = await m.snapshot();
      const r = await m.claim(1);
      expect(await m.snapshot()).toEqual(before); // first, so a route that wrote shows as a write
      expect(r.status).toBe(500);
      expect(r.headers.get('content-type')).toMatch(/^application\/json/);
      expect(await r.json()).toEqual({ error: 'storage' });
      expect(r.headers.get('set-cookie')).toMatch(new RegExp(`^${SESSION_COOKIE}=`));
    });
  }

  it('the log names the member, the device and the failure, never the stored text', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Not JSON from its first character: V8's message then quotes the input ('"secret-slot-name" is not valid JSON').
    const m = await member('secret-slot-name');
    expect((await m.claim(3)).status).toBe(500);
    const line = errors.mock.calls.find((c) => c[0] === 'device_claim result does not read back');
    expect(line?.slice(0, 5)).toEqual(['device_claim result does not read back', 'm1', DEVICE, 'SyntaxError', 16]);
    // Every logged argument as text (an Error's own message included: JSON.stringify would read one as {}).
    const logged = errors.mock.calls.flat().map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join('\n');
    expect(logged).not.toContain('secret-slot-name');
    errors.mockRestore();
  });

  it('spends none of the day\'s budgets: rate_day is untouched, and after more retries than CLAIMS_PER_DAY another device still claims', async () => {
    const m = await member('{');
    const counters = async (): Promise<string[]> => (await m.h.db.prepare('SELECT * FROM rate_day').all()).results.map((r) => JSON.stringify(r)).sort();
    const before = await counters();
    for (let n = 1; n <= CLAIMS_PER_DAY + 2; n++) expect((await m.claim(n)).status).toBe(500);
    expect(await counters()).toEqual(before);
    const other = await m.h.call('POST', '/api/account/claim', {
      cookie: m.cookie,
      body: { op_id: op(99), device_id: 'dddddddd-0002-4ddd-8ddd-dddddddddddd', campaign: null, slots: [], wallet: { coins: { free: 0, paid: 0 } }, coupons: [] },
    });
    expect(other.status).toBe(200);
  });

  it('M15: a repeated device\'s claim reads the device row once (the early read), never again in the build', async () => {
    const m = await member(JSON.stringify({ wallet: { free: 7, paid: 0 }, campaign: null, slots: [], coupons: [] }));
    const inner = m.h.db;
    const reads: string[] = [];
    m.h.env.ACCOUNTS = {
      prepare: (sql: string) => {
        if (/FROM device_claim WHERE member_id = \?1 AND device_id = \?2/.test(sql)) reads.push(sql);
        return inner.prepare(sql);
      },
      batch: (ss) => inner.batch(ss),
    };
    expect((await m.claim(50)).status).toBe(200);
    expect(reads).toHaveLength(1);
  });

  it('an op answered before its row went bad replays its stored answer, 200: the early read runs after the replay', async () => {
    const m = await member(JSON.stringify({ wallet: { free: 7, paid: 0 }, campaign: null, slots: [], coupons: [] }));
    const first = await m.claim(40);
    expect(first.status).toBe(200);
    const answered = await first.json();
    await m.h.db.prepare("UPDATE device_claim SET result = '{' WHERE device_id = ?1").bind(DEVICE).run();
    const again = await m.claim(40);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(answered);
  });

  it('the 500 is never stored as the op answer: the same op id after the row is repaired answers the stored result', async () => {
    const m = await member('{');
    expect((await m.claim(1)).status).toBe(500);
    await m.h.db.prepare("UPDATE device_claim SET result = '{\"ok\":1}' WHERE device_id = ?1").bind(DEVICE).run();
    const r = await m.claim(1);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: 1 });
  });

  it('control: a sound stored result answers 200 with it, byte for byte (beside the state)', async () => {
    const stored = { wallet: { free: 7, paid: 0 }, campaign: null, slots: [{ id: 's1', status: 'stored' }], coupons: [], note: 'é ' };
    const m = await member(JSON.stringify(stored));
    const r = await m.claim(2);
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    expect(Object.keys(body).at(-1)).toBe('state'); // the route lays the state after the stored result
    delete body.state;
    expect(JSON.stringify(body)).toBe(JSON.stringify(stored));
  });
});
