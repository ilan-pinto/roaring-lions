// GH-3004: the room's storage pacing and budget, end to end on the real `handleMatch` and `MatchRoom` over the fake Durable
// Object and the test accounts D1: a sandbox create is counted in the day's room budget; one seat ordering on every tick writes
// rows at the paced rate, not one a tick; the other seat still gets every frame; and the write-through recovery (R36) is unchanged.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Frame } from '@lions/net';
import type { Env, DurableObjectNamespaceLike } from '../d1';
import { openTestD1 } from '../test-d1';
import { ACCOUNTS_MIGRATIONS } from '../account/test-kit';
import { FakeState, openSocket, type FakeSocket } from './fake-do';
import { MatchRoom, TICK_MS } from './match-room';
import { MAX_PENDING_CMDS_PER_SEAT } from './room-core';
import { handleMatch } from './routes';

const NOW = 1_790_000_000_000;
beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('a sandbox room is counted, a seat ordering every tick is paced in rows, the other seat gets every frame, and a revived room re-sends no order', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);   // the chat flag's read: no telemetry database here
  const made = new Map<string, { state: FakeState; room: MatchRoom }>();
  const accounts = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
  const env = { DB: {}, ACCOUNTS: accounts, TICKET_SECRET: 's' } as unknown as Env;
  (env as { ROOMS?: unknown }).ROOMS = {
    idFromName: (n: string) => n,
    get: (n: string) => {
      let r = made.get(n);
      if (!r) { const state = new FakeState(); r = { state, room: new MatchRoom(state, env) }; made.set(n, r); }
      const { room } = r;
      return { fetch: (q: Request) => room.fetch(q) };
    },
  } as unknown as DurableObjectNamespaceLike;
  const post = (path: string, body: unknown): Promise<Response> => handleMatch(new Request(`https://game.test/api/match${path}`, {
    method: 'POST', headers: { origin: 'https://game.test', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(body),
  }), env, NOW);

  // A sandbox create is counted, as a guest's room.
  const created = await post('', { player: 'a', build: 'b1', map: 'tel_marum' });
  expect(created.status).toBe(201);
  expect(accounts.raw.prepare(`SELECT key, n FROM rate_day WHERE scope = 'rooms'`).all()).toEqual([{ key: 'guest', n: 1 }]);
  const host = (await created.json()) as { code: string; ticket: string };
  const guest = (await (await post(`/${host.code}/join`, { player: 'b' })).json()) as { ticket: string };
  const { state, room } = made.get(host.code) ?? (() => { throw new Error('no room'); })();

  const say = (r: MatchRoom, w: FakeSocket, m: unknown): Promise<void> => r.webSocketMessage(w.asSocket(), JSON.stringify(m));
  const ws0 = openSocket(room);
  const ws1 = openSocket(room);
  await say(room, ws0, { t: 'hello', ticket: host.ticket, build: 'b1' });
  await say(room, ws1, { t: 'hello', ticket: guest.ticket, build: 'b1' });
  await say(room, ws0, { t: 'ready' });
  await say(room, ws1, { t: 'ready' });
  const tickOf = (): number => (room as unknown as { st: { tick: number } }).st.tick;
  let seq = 0;
  /** `ticks` clock ticks of room `r`; seat 0 sends one order before each when `orders`; both seats ack each. */
  const runOn = async (r: MatchRoom, w0: FakeSocket, w1: FakeSocket, ticks: number, orders: boolean): Promise<number> => {
    const before = state.storage.rowsWritten;
    for (let i = 0; i < ticks; i++) {
      if (orders) await say(r, w0, { t: 'cmd', seq: seq++, cmd: { kind: 'halt', ids: [1] } });
      await vi.advanceTimersByTimeAsync(TICK_MS);
      const tick = (r as unknown as { st: { tick: number } }).st.tick - 1;
      await say(r, w0, { t: 'ack', tick });
      await say(r, w1, { t: 'ack', tick });
    }
    return state.storage.rowsWritten - before;
  };
  const run = (ticks: number, orders: boolean): Promise<number> => runOn(room, ws0, ws1, ticks, orders);

  expect(await run(60, false)).toBe(3);         // 3 s quiet: a batch a second
  await run(3000, true);                        // both of seat 0's budgets are spent here
  const paced = await run(600, true);           // 30 s of an order every tick, past them
  // One order frame a second (30), each closing the batch a quiet second would close anyway, the watchdog's re-arms (6).
  expect(paced).toBeLessThanOrEqual(40);
  expect(paced).toBeGreaterThanOrEqual(30);

  // The other seat got every frame, contiguous from 0; seat 0's orders past the pending cap are refused as before.
  const got = (ws1.messages() as { t: string; tick?: number; cmds?: Frame['cmds'] }[]).filter((m) => m.t === 'frame');
  expect(got.map((m) => m.tick)).toEqual(Array.from({ length: got.length }, (_, i) => i));
  expect(got.length).toBe(tickOf());
  const stamped = got.reduce((n, m) => n + (m.cmds?.length ?? 0), 0);
  const waiting = (room as unknown as { st: { pending: unknown[] } }).st.pending.length;
  expect(stamped + waiting).toBeLessThanOrEqual(seq);
  expect(waiting).toBeLessThanOrEqual(MAX_PENDING_CMDS_PER_SEAT);

  // Recovery (R36): the isolate dies; a new instance revives from storage. Every frame that carried an order was written
  // through, so the revived room continues past the last of them, and the frames it may mint again were all empty.
  const lastWithOrders = Math.max(...got.filter((m) => (m.cmds?.length ?? 0) > 0).map((m) => m.tick ?? -1));
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now);
  const revived = new MatchRoom(state, env);
  const ws1b = openSocket(revived);
  await say(revived, ws1b, { t: 'hello', ticket: guest.ticket, build: 'b1' });
  const log = (ws1b.messages() as { t: string; frames?: Frame[] }[]).filter((m) => m.t === 'log').flatMap((m) => m.frames ?? []);
  const revivedTick = (revived as unknown as { st: { tick: number } }).st.tick;
  expect(revivedTick).toBeGreaterThan(lastWithOrders);
  expect(log.map((f) => f.tick)).toEqual(Array.from({ length: revivedTick }, (_, i) => i));
  const byTick = new Map(got.map((m) => [m.tick, m.cmds ?? []]));
  expect(log.every((f) => JSON.stringify(f.cmds) === JSON.stringify(byTick.get(f.tick)))).toBe(true);
  expect(got.filter((m) => (m.tick ?? 0) >= revivedTick).every((m) => (m.cmds?.length ?? 0) === 0)).toBe(true);

  // The woken room keeps seat 0's sustained pace: its budget is read back from the log, not handed out afresh.
  const ws0b = openSocket(revived);
  await say(revived, ws0b, { t: 'hello', ticket: host.ticket, build: 'b1' });
  const afterWake = await runOn(revived, ws0b, ws1b, 600, true);
  expect(afterWake).toBeLessThanOrEqual(40);
}, 60_000);
