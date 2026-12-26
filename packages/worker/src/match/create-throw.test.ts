/**
 * GH-2514: a versus create whose Durable Object fetch THROWS (an overloaded or reset object) made no room, so it takes the
 * path an error answer takes: `refundRoom` with the same ticket, then the same 502 'room'. In a file of its own so the open
 * PRs that edit `routes.test.ts` and `room-budget.test.ts` are not touched. A COUNTED admission throughout (a real
 * accounts database, a day cap), never a fail-open one.
 */
import { describe, expect, it, vi } from 'vitest';
import type { D1Like, Env } from '../d1';
import { openTestD1 } from '../test-d1';
import { ACCOUNTS_MIGRATIONS } from '../account/test-kit';
import { handleMatch } from './routes';
import { ipKey } from '../rate-day';
import { ROOM_BUDGET_SCOPE, ROOM_GUEST_KEY, ROOM_IP_SCOPE } from './room-budget';

const NOW = 1_790_000_000_000;
const ORIGIN = 'https://roaring-lions.pint12.workers.dev';
const IP = '203.0.113.9';
const post = (body: unknown) => new Request(`${ORIGIN}/api/match`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': IP }, body: JSON.stringify(body) });
const versus = { player: 'p1', callsign: 'A', build: 'b1', mode: 'versus', map: 'tel_marum' };

type Answer = 'throw' | 'sync-throw' | 'error' | 'ok';
/** A rooms namespace whose create answers as `answer()` says; `throw` rejects as a reset object's stub does. */
function world(answer: () => Answer) {
  const d = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
  let statements = 0;
  let ipBumps = 0;
  // Every statement the create route prepares on the accounts database (the D1 budget: one invocation's queries); and how
  // many bound the address's HMAC key, so the address check above cannot pass on a row that was never written.
  const counting: D1Like = {
    prepare: (sql: string) => {
      statements++;
      const st = d.prepare(sql);
      return { ...st, bind: (...v: unknown[]) => { if (v.includes(ROOM_IP_SCOPE) && /INSERT/i.test(sql)) ipBumps++; return st.bind(...v); } } as ReturnType<D1Like['prepare']>;
    },
    batch: (ss) => d.batch(ss),
  };
  const rooms = {
    idFromName: (n: string) => n,
    get: () => ({
      // Not `async`: a `sync-throw` throws before any promise exists, as a broken binding would.
      fetch: (): Promise<Response> => {
        const a = answer();
        if (a === 'sync-throw') throw new Error('Durable Object binding broken');
        if (a === 'throw') return Promise.reject(new Error('Durable Object reset'));
        return Promise.resolve(new Response('', { status: a === 'error' ? 500 : 201 }));
      },
    }),
  };
  const env = { DB: {} as Env['DB'], ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: 'secret', ROOMS: rooms, ACCOUNTS: counting, ROOM_DAY_CAP: '1' } as unknown as Env;
  const count = (scope: string, key: string): number => (d.raw.prepare('SELECT n FROM rate_day WHERE scope = ? AND key = ?').get(scope, key) as { n: number } | undefined)?.n ?? 0;
  return { env, count, statements: () => statements, ipBumps: () => ipBumps, reset: () => { statements = 0; } };
}

describe('a create whose Durable Object fetch throws (GH-2514)', () => {
  it('answers 502 room, gives the counted day place back, and a second create under a cap of 1 is admitted', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let a: Answer = 'throw';
    const w = world(() => a);
    const first = await handleMatch(post(versus), w.env, NOW);
    expect(first.status).toBe(502);
    expect(await first.text()).toBe('room');
    expect(w.count(ROOM_BUDGET_SCOPE, ROOM_GUEST_KEY)).toBe(0); // the total place came back
    // The address's row is keyed by its HMAC (`ipKey`), never the raw address: read it under that key, and see it was there.
    expect(w.count(ROOM_IP_SCOPE, await ipKey('secret', IP, NOW))).toBe(0); // and the address's
    expect(w.ipBumps()).toBe(1);
    a = 'ok';
    expect((await handleMatch(post(versus), w.env, NOW)).status).toBe(201);
    expect(w.count(ROOM_BUDGET_SCOPE, ROOM_GUEST_KEY)).toBe(1);
    expect(errors.mock.calls.some((c) => c[0] === 'match create: the room did not answer')).toBe(true);
    errors.mockRestore();
  });

  it('a synchronous throw from the stub takes the same path: 502, refunded, the next admitted', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let a: Answer = 'sync-throw';
    const w = world(() => a);
    expect((await handleMatch(post(versus), w.env, NOW)).status).toBe(502);
    expect(w.count(ROOM_BUDGET_SCOPE, ROOM_GUEST_KEY)).toBe(0);
    expect(w.count(ROOM_IP_SCOPE, await ipKey('secret', IP, NOW))).toBe(0);
    a = 'ok';
    expect((await handleMatch(post(versus), w.env, NOW)).status).toBe(201);
    vi.restoreAllMocks();
  });

  it('control: a create whose object answers an error takes the same path (502, refunded, the next admitted)', async () => {
    let a: Answer = 'error';
    const w = world(() => a);
    expect((await handleMatch(post(versus), w.env, NOW)).status).toBe(502);
    expect(w.count(ROOM_BUDGET_SCOPE, ROOM_GUEST_KEY)).toBe(0);
    a = 'ok';
    expect((await handleMatch(post(versus), w.env, NOW)).status).toBe(201);
  });

  it('the D1 count: a thrown create prepares exactly what an error answer does (the existing refund), no more', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const thrown = world(() => 'throw');
    await handleMatch(post(versus), thrown.env, NOW);
    const failed = world(() => 'error');
    await handleMatch(post(versus), failed.env, NOW);
    expect(thrown.statements()).toBe(failed.statements());
    expect(thrown.statements()).toBe(6); // the room switch's read and the day's pre-read (GH-3004); admission: address bump, the guest row's guarded bump (GH-2879); refund: that row, address
    vi.restoreAllMocks();
  });
});
