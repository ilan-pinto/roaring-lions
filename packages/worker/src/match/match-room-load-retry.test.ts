/**
 * GH-2513: a MatchRoom whose cold `load()` throws retries on the next request, and its 50 ms clock never leaks an
 * unhandled rejection. On the existing fake Durable Object (`fake-do.ts`), in a file of its own so the four open PRs
 * that edit `match-room.test.ts` are not touched.
 */
import { setImmediate as realImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../d1';
import { FakeState, openSocket, type FakeSocket } from './fake-do';
import { CLOCK_FAILURE_KINDS, LOAD_RETRY_MS, MatchRoom, TICK_MS } from './match-room';
import { signTicket } from './ticket';

const NOW = 1_790_000_000_000;
const SECRET = 'room-test-secret';
const CODE = 'ABCDEF';
const BUILD = 'b1';
const env = { DB: {}, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET } as unknown as Env;
const YIELD = { inflateYield: (): Promise<void> => realImmediate() };

const roomOn = (state: FakeState) => new MatchRoom(state, env, YIELD);
const post = (path: string, body: unknown) => new Request(`https://room${path}`, { method: 'POST', body: JSON.stringify(body) });

async function created(state = new FakeState()): Promise<MatchRoom> {
  const room = roomOn(state);
  expect((await room.fetch(post('/create', { code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Host' }))).status).toBe(200);
  expect((await room.fetch(post('/join', { player: 'p-guest', callsign: 'Guest' }))).status).toBe(200);
  return room;
}
async function hello(room: MatchRoom, seat: 0 | 1): Promise<FakeSocket> {
  const ws = openSocket(room);
  const t = await signTicket(SECRET, { matchId: CODE, seat, player: seat === 0 ? 'p-host' : 'p-guest', exp: NOW + 3600 * 1000 });
  await room.webSocketMessage(ws.asSocket(), JSON.stringify({ t: 'hello', ticket: t, build: BUILD }));
  return ws;
}

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('a cold load that throws is retried (GH-2513)', () => {
  it('storage.get throws once: that request fails, and the next request on the same instance answers from the stored room', async () => {
    const state = new FakeState();
    const warm = await created(state);
    const before = await (await warm.fetch(new Request('https://room/state'))).json();
    // A new instance over the same storage: an eviction, a cold start.
    const cold = roomOn(state);
    const real = state.storage.get.bind(state.storage);
    let failures = 1;
    vi.spyOn(state.storage, 'get').mockImplementation(async <T,>(key: string): Promise<T | undefined> => {
      if (failures > 0) { failures--; throw new Error('storage unavailable'); }
      return real<T>(key);
    });
    await expect(cold.fetch(new Request('https://room/state'))).rejects.toThrow('storage unavailable');
    vi.setSystemTime(NOW + LOAD_RETRY_MS);
    const again = await cold.fetch(new Request('https://room/state'));
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(before);
    expect(before).toMatchObject({ status: 'lobby' });
  });

  it('two requests racing the failing cold start share its one rejection (one read), and the third retries', async () => {
    const state = new FakeState();
    await created(state);
    const cold = roomOn(state);
    const real = state.storage.get.bind(state.storage);
    let calls = 0;
    vi.spyOn(state.storage, 'get').mockImplementation(async <T,>(key: string): Promise<T | undefined> => {
      calls++;
      if (calls === 1) throw new Error('storage unavailable');
      return real<T>(key);
    });
    const [a, b] = await Promise.allSettled([cold.fetch(new Request('https://room/state')), cold.fetch(new Request('https://room/state'))]);
    expect([a.status, b.status]).toEqual(['rejected', 'rejected']);
    expect(calls).toBe(1); // the memo held for the race: one read, one shared failure
    // Inside the hold the failure is still answered, with no read; the first request after it loads again.
    vi.setSystemTime(NOW + LOAD_RETRY_MS - 1);
    await expect(cold.fetch(new Request('https://room/state'))).rejects.toThrow('storage unavailable');
    expect(calls).toBe(1);
    vi.setSystemTime(NOW + LOAD_RETRY_MS);
    expect((await cold.fetch(new Request('https://room/state'))).status).toBe(200);
  });

  it('three requests arriving together after the hold share one new load: exactly one more meta read', async () => {
    const state = new FakeState();
    await created(state);
    const cold = roomOn(state);
    const real = state.storage.get.bind(state.storage);
    let metaReads = 0;
    let failing = true;
    vi.spyOn(state.storage, 'get').mockImplementation(async <T,>(key: string): Promise<T | undefined> => {
      if (key === 'meta') metaReads++;
      if (failing) throw new Error('storage unavailable');
      return real<T>(key);
    });
    await expect(cold.fetch(new Request('https://room/state'))).rejects.toThrow('storage unavailable');
    expect(metaReads).toBe(1);
    failing = false;
    vi.setSystemTime(NOW + LOAD_RETRY_MS);
    const answers = await Promise.all([0, 1, 2].map(() => cold.fetch(new Request('https://room/state'))));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(metaReads).toBe(2);
  });

  it('a load that fails every time is re-run at most once a LOAD_RETRY_MS, however many requests arrive', async () => {
    const state = new FakeState();
    await created(state);
    const cold = roomOn(state);
    let loads = 0;
    vi.spyOn(state.storage, 'get').mockImplementation(async (key: string) => {
      if (key === 'meta') loads++;
      throw new Error('bad row');
    });
    // 100 requests, one every 30 ms: 3 s of a broken room.
    for (let i = 0; i < 100; i++) {
      vi.setSystemTime(NOW + i * 30);
      await expect(cold.fetch(new Request('https://room/state'))).rejects.toThrow('bad row');
    }
    expect(loads).toBeGreaterThan(1); // it does retry
    expect(loads).toBeLessThanOrEqual(Math.ceil((99 * 30) / LOAD_RETRY_MS) + 1);
  });
});

describe('the 50 ms clock catches a throwing tick (GH-2513)', () => {
  it('apply() throws on every tick: no unhandled rejection, and one log line per failure kind', async () => {
    const state = new FakeState();
    const room = await created(state);
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    await room.webSocketMessage(ws0.asSocket(), JSON.stringify({ t: 'ready' }));
    await room.webSocketMessage(ws1.asSocket(), JSON.stringify({ t: 'ready' }));
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown): void => { unhandled.push(e); };
    process.on('unhandledRejection', onUnhandled);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      vi.spyOn(room as unknown as { apply(): Promise<void> }, 'apply').mockRejectedValue(new Error('apply refused'));
      await vi.advanceTimersByTimeAsync(20 * TICK_MS);
      await realImmediate();
      await realImmediate();
      expect(unhandled).toEqual([]);
      const clockLines = errors.mock.calls.filter((c) => c[0] === 'MatchRoom: clock tick failed');
      expect(clockLines.map((c) => c[1])).toEqual(['Error: apply refused']);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it(`at most ${CLOCK_FAILURE_KINDS} kinds are logged, then one suppressed line, so a message that changes every tick cannot log every tick`, async () => {
    const state = new FakeState();
    const room = await created(state);
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    await room.webSocketMessage(ws0.asSocket(), JSON.stringify({ t: 'ready' }));
    await room.webSocketMessage(ws1.asSocket(), JSON.stringify({ t: 'ready' }));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let n = 0;
    vi.spyOn(room as unknown as { apply(): Promise<void> }, 'apply').mockImplementation(async () => { throw new Error(`tick ${n++}`); });
    await vi.advanceTimersByTimeAsync(40 * TICK_MS);
    await realImmediate();
    expect(n).toBeGreaterThan(CLOCK_FAILURE_KINDS);
    expect(errors.mock.calls.filter((c) => c[0] === 'MatchRoom: clock tick failed')).toHaveLength(CLOCK_FAILURE_KINDS);
    // One line says the rest are dropped, once.
    expect(errors.mock.calls.filter((c) => c[0] === 'MatchRoom: further clock failure kinds suppressed')).toHaveLength(1);
  });
});
