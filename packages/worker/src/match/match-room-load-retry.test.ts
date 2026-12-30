/**
 * GH-2513: a MatchRoom whose cold `load()` throws retries on the next request, and its 50 ms clock never leaks an
 * unhandled rejection. On the existing fake Durable Object (`fake-do.ts`), in a file of its own so the four open PRs
 * that edit `match-room.test.ts` are not touched.
 */
import { setImmediate as realImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../d1';
import { deliverClose, FakeState, openSocket, type FakeSocket } from './fake-do';
import { CLOCK_BACKOFF_MAX_TICKS, CLOCK_FAILURE_KINDS, LOAD_RETRY_MS, MatchRoom, TICK_MS } from './match-room';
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
      // GH-2715: the line is the summary alone, never the error object (whose message a parse error fills with stored text).
      expect(clockLines.map((c) => c.length)).toEqual([2]);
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
    // GH-2715: failures in a row back off to one try a CLOCK_BACKOFF_MAX_TICKS, so this takes more ticks than kinds.
    await vi.advanceTimersByTimeAsync((CLOCK_FAILURE_KINDS + 4) * CLOCK_BACKOFF_MAX_TICKS * TICK_MS);
    await realImmediate();
    expect(n).toBeGreaterThan(CLOCK_FAILURE_KINDS);
    expect(errors.mock.calls.filter((c) => c[0] === 'MatchRoom: clock tick failed')).toHaveLength(CLOCK_FAILURE_KINDS);
    // One line says the rest are dropped, once.
    expect(errors.mock.calls.filter((c) => c[0] === 'MatchRoom: further clock failure kinds suppressed')).toHaveLength(1);
  });
});

describe('a failing clock backs off, and a load clears only its own memo (GH-2715, the R5 read of PR 2539)', () => {
  async function playing(): Promise<MatchRoom> {
    const room = await created(new FakeState());
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    await room.webSocketMessage(ws0.asSocket(), JSON.stringify({ t: 'ready' }));
    await room.webSocketMessage(ws1.asSocket(), JSON.stringify({ t: 'ready' }));
    return room;
  }

  // The try ticks are LITERALS, from the first failed try: waits of 0, 1, 3, 7, 15 ticks, then 19 for ever (about one try a
  // second at 50 ms). Nothing here is read from the code under test, so a changed base or cap is red (the steward's read).
  it('apply() throwing on every tick is tried at ticks 0, 1, 3, 7, 15, 31, then every 20; the first tick that lands resets it', async () => {
    const room = await playing();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const at: number[] = [];
    let failing = true;
    vi.spyOn(room as unknown as { apply(): Promise<void> }, 'apply').mockImplementation(async () => { at.push(Date.now()); if (failing) throw new Error('apply refused'); });
    await vi.advanceTimersByTimeAsync(200 * 50);
    await realImmediate();
    const ticks = at.map((t) => ((t - (at[0] as number)) / 50));
    expect(ticks).toEqual([0, 1, 3, 7, 15, 31, 51, 71, 91, 111, 131, 151, 171, 191]);
    // It heals: the next try lands within one wait, and from then on every tick runs again.
    failing = false;
    await vi.advanceTimersByTimeAsync(20 * 50);
    await realImmediate();
    const healedAt = at.length;
    await vi.advanceTimersByTimeAsync(20 * 50);
    await realImmediate();
    expect(at.length - healedAt).toBe(20);
    // The streak was reset by the tick that landed: one new failure costs no wait, the very next tick is tried.
    failing = true;
    await vi.advanceTimersByTimeAsync(50);
    await realImmediate();
    failing = false;
    const oneFailure = at.length;
    await vi.advanceTimersByTimeAsync(2 * 50);
    await realImmediate();
    expect(at.length - oneFailure).toBe(2);
  });

  // The steward's read of PR 2724 (F2): the room's clock stops with a wait still owed (19 ticks, a streak of 6). The next clock on
  // the same instance must start with its first tick, not the rest of that wait.
  it('a room purged mid-backoff, then made again on the same instance: the new clock runs from its first tick', async () => {
    const state = new FakeState();
    const room = await created(state);
    const ws0 = await hello(room, 0);
    const ws1 = await hello(room, 1);
    await room.webSocketMessage(ws0.asSocket(), JSON.stringify({ t: 'ready' }));
    await room.webSocketMessage(ws1.asSocket(), JSON.stringify({ t: 'ready' }));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let tries = 0;
    let failing = true;
    vi.spyOn(room as unknown as { apply(): Promise<void> }, 'apply').mockImplementation(async () => { tries++; if (failing) throw new Error('apply refused'); });
    // The sixth failed try (tick 31 from the first) leaves a wait of 19.
    await vi.advanceTimersByTimeAsync(33 * 50);
    await realImmediate();
    expect(tries, 'six failed tries, the last one owing a wait of 19').toBe(6);
    await (room as unknown as { purge(): Promise<void> }).purge();
    failing = false;
    vi.restoreAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // The same instance makes a room again and starts its clock.
    expect((await room.fetch(post('/create', { code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'p-host', callsign: 'Host' }))).status).toBe(200);
    expect((await room.fetch(post('/join', { player: 'p-guest', callsign: 'Guest' }))).status).toBe(200);
    const a0 = await hello(room, 0);
    const a1 = await hello(room, 1);
    await room.webSocketMessage(a0.asSocket(), JSON.stringify({ t: 'ready' }));
    await room.webSocketMessage(a1.asSocket(), JSON.stringify({ t: 'ready' }));
    let again = 0;
    vi.spyOn(room as unknown as { apply(): Promise<void> }, 'apply').mockImplementation(async () => { again++; });
    await vi.advanceTimersByTimeAsync(3 * 50);
    await realImmediate();
    expect(again, 'the new clock is not paying the old one\'s wait').toBe(3);
  });

  // F2's other site: the clock also stops when the room stops wanting one (both seats gone), and starts again on the same
  // instance when a seat comes back. That clock too must start with its first tick.
  it('both seats leave mid-backoff and one comes back: the clock that restarts runs from its first tick', async () => {
    const room = await playing();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const inner = room as unknown as { apply(...a: unknown[]): Promise<void> };
    const real = inner.apply.bind(room);
    let tries = 0;
    let failing = true;
    vi.spyOn(inner, 'apply').mockImplementation(async (...a: unknown[]) => { tries++; if (failing) throw new Error('apply refused'); return real(...a); });
    await vi.advanceTimersByTimeAsync(33 * 50);
    await realImmediate();
    expect(tries, 'six failed tries, the last one owing a wait of 19').toBe(6);
    failing = false;
    for (const ws of room['ctx'].getWebSockets()) await deliverClose(room, ws as unknown as FakeSocket);
    expect(room['clock'], 'nobody connected: the clock stopped').toBeNull();
    await hello(room, 0);
    expect(room['clock'], 'a seat came back: the clock runs again').not.toBeNull();
    const before = tries;
    await vi.advanceTimersByTimeAsync(3 * 50);
    await realImmediate();
    expect(tries - before, 'the new clock is not paying the old one\'s wait').toBeGreaterThanOrEqual(3);
  });

  // GH-2726 (N6): the restart clears the STREAK as well as the wait. Its first failure is then the first of a run: no wait, and
  // the very next tick is tried. Keep the old streak (6) and that failure owes 19.
  it('a clock restarted after a failing run: its first failure costs no wait, the next tick is tried', async () => {
    const room = await playing();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const inner = room as unknown as { apply(...a: unknown[]): Promise<void> };
    const real = inner.apply.bind(room);
    let tries = 0;
    let failing = true;
    vi.spyOn(inner, 'apply').mockImplementation(async (...a: unknown[]) => { tries++; if (failing) throw new Error('apply refused'); return real(...a); });
    await vi.advanceTimersByTimeAsync(33 * 50);
    await realImmediate();
    expect(tries, 'six failed tries: a streak of 6').toBe(6);
    failing = false;
    for (const ws of room['ctx'].getWebSockets()) await deliverClose(room, ws as unknown as FakeSocket);
    expect(room['clock'], 'nobody connected: the clock stopped').toBeNull();
    await hello(room, 0);
    expect(room['clock'], 'a seat came back: the clock runs again').not.toBeNull();
    // One failed tick on the new clock, then healthy.
    failing = true;
    const before = tries;
    await vi.advanceTimersByTimeAsync(50);
    await realImmediate();
    expect(tries - before, 'the first tick of the new clock was tried, and failed').toBe(1);
    failing = false;
    await vi.advanceTimersByTimeAsync(50);
    await realImmediate();
    expect(tries - before, 'one failure after a restart: the very next tick is tried').toBe(2);
  });

  it('a parse error in a tick logs its name and no quoted text', async () => {
    const room = await playing();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(room as unknown as { apply(): Promise<void> }, 'apply').mockImplementation(async () => { JSON.parse('dana.cohen@example.com'); });
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    await realImmediate();
    const lines = errors.mock.calls.filter((c) => c[0] === 'MatchRoom: clock tick failed');
    expect(lines).toHaveLength(1);
    expect(lines[0]?.[1]).toMatch(/^SyntaxError: /);
    expect(lines[0]?.join(' ')).not.toContain('dana');
  });

  // The one way a load can reject after its memo was replaced: its own post-load apply (`gone`) throws after `this.loading` was
  // cleared, while the room was purged and a new load began. That rejection must not mark the NEW memo failed, or a caller after
  // LOAD_RETRY_MS drops the pending load and starts a second one beside it (two copies of the room, the race the memo prevents).
  it('a load that rejects after its memo was replaced does not mark the new memo failed: no second load starts beside it', async () => {
    const state = new FakeState();
    await created(state);
    const cold = roomOn(state);
    const inner = cold as unknown as { st: unknown; reconcileSockets(): unknown[]; apply(): Promise<void> };
    let failApply: (e: Error) => void = () => undefined;
    vi.spyOn(inner, 'reconcileSockets').mockReturnValueOnce([{ kind: 'test-gone' }]);
    vi.spyOn(inner, 'apply').mockImplementationOnce(() => new Promise<void>((_, reject) => { failApply = reject; }));
    // Load A: reads the room, clears its memo, then awaits the apply.
    const a = cold.fetch(new Request('https://room/state')).catch((e: unknown) => e);
    await realImmediate();
    await realImmediate();
    // The room is purged meanwhile, and load B begins and hangs on its first read.
    inner.st = null;
    const real = state.storage.get.bind(state.storage);
    let metaReads = 0;
    let releaseB: () => void = () => undefined;
    const held = new Promise<void>((r) => { releaseB = r; });
    vi.spyOn(state.storage, 'get').mockImplementation(async <T,>(key: string): Promise<T | undefined> => {
      if (key === 'meta') { metaReads++; await held; }
      return real<T>(key);
    });
    const b = cold.fetch(new Request('https://room/state'));
    await realImmediate();
    expect(metaReads).toBe(1);
    // A rejects now, its memo long replaced by B's.
    failApply(new Error('apply refused'));
    expect(await a).toBeInstanceOf(Error);
    // Past the hold: a third request must share B, not start a load of its own.
    vi.setSystemTime(NOW + LOAD_RETRY_MS + 1);
    const c = cold.fetch(new Request('https://room/state'));
    await realImmediate();
    expect(metaReads).toBe(1);
    releaseB();
    expect((await b).status).toBe(200);
    expect((await c).status).toBe(200);
  });
});
