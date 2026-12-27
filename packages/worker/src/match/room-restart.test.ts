/**
 * What a restart of the room does to a match (GH-2958): the real `MatchRoom`
 * over the fake Durable Object runtime and two real `WsTransport`s. Each
 * player's hash is a checksum of every order it has run, so two games that ran
 * different orders void the match exactly as two real sims would.
 *
 * A DEPLOY drops every socket and tells the room nothing (`FakeState.vanish`);
 * an EVICTION keeps the hibernated sockets listed. Every case is run as both.
 */
import { setImmediate as realImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WsTransport, type Frame, type Seat, type ServerMsg, type SocketLike } from '@lions/net';
import type { Env } from '../d1';
import { FakeState, deliverAlarm, deliverClose, openSocket, type FakeSocket } from './fake-do';
import { MatchRoom, TICK_MS } from './match-room';
import { gzip, snapshotBytes } from './snapshot-fixture';
import { signTicket } from './ticket';

const NOW = 1_790_000_000_000;
const SECRET = 'room-restart-test-secret';
const CODE = 'RSTART';
const BUILD = 'b-restart';
/** The chat switch reads as open, and nothing is logged. */
const DB = { prepare: () => ({ bind: () => ({ first: async () => null, run: async () => ({ meta: { changes: 0 } }), all: async () => ({ results: [] }) }), first: async () => null }) };
const env = { DB, ASSETS: { fetch: async () => new Response('') }, TICKET_SECRET: SECRET } as unknown as Env;
/** Fake timers never fire the inflate's zero-delay timer turn: a real event-loop turn stands in. */
const YIELD = { inflateYield: (): Promise<void> => realImmediate() };
const ticketOf = (seat: Seat): Promise<string> => signTicket(SECRET, { matchId: CODE, seat, player: seat === 0 ? 'Host' : 'Guest', exp: NOW + 7200 * 1000 });

interface Wire { server: FakeSocket; client: SocketLike; received: ServerMsg[]; live: boolean }

class Game {
  readonly state = new FakeState();
  room = new MatchRoom(this.state, env, { ...YIELD, snapshotEveryTicks: 60 });
  readonly wires: Wire[] = [];
  private readonly pending = new Set<Promise<unknown>>();
  track(p: Promise<unknown>): void {
    this.pending.add(p);
    const done = (): void => { this.pending.delete(p); };
    p.then(done, done);
  }
  async flush(): Promise<void> { while (this.pending.size > 0) await Promise.all([...this.pending]); }
  readonly open = (): SocketLike => {
    const server = openSocket(this.room);
    const client: SocketLike = {
      onopen: null, onmessage: null, onclose: null,
      send: (data) => { if (wire.live) this.track(this.room.webSocketMessage(server.asSocket(), data)); },
      close: () => {
        if (!wire.live) return;
        wire.live = false;
        this.track(deliverClose(this.room, server, 1000, 'client closed'));
        this.track(Promise.resolve().then(() => client.onclose?.({})));
      },
    };
    const wire: Wire = { server, client, received: [], live: true };
    server.onSend((text) => {
      if (!wire.live) return;
      wire.received.push(JSON.parse(text) as ServerMsg);
      client.onmessage?.({ data: text });
    });
    this.wires.push(wire);
    this.track(Promise.resolve().then(() => client.onopen?.({})));
    return client;
  };
  /** Closes the ROOM asked for reach their clients, as the network would deliver them. */
  private relayCloses(): void {
    for (const w of this.wires) {
      if (!w.live || !w.server.closed) continue;
      w.live = false;
      this.track(deliverClose(this.room, w.server, w.server.closed.code, w.server.closed.reason));
      w.client.onclose?.({ code: w.server.closed.code });
    }
  }
  /** `n` room ticks: the clock, the alarm when due, the closes, and every player's frames. */
  async run(players: Player[], n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
      await vi.advanceTimersByTimeAsync(TICK_MS);
      const { storage } = this.state;
      if (storage.alarmAt !== null && storage.alarmAt <= Date.now()) await deliverAlarm(this.room, storage);
      await this.flush();
      this.relayCloses();
      for (const p of players) p.pump();
      await this.flush();
    }
  }
  /** The object is replaced. Its clock and memory go; storage stays, and so do the players' own timers. */
  restart(how: How): void {
    (this.room as unknown as { stopClock(): void }).stopClock();
    this.room = new MatchRoom(this.state, env, { ...YIELD, snapshotEveryTicks: 60 });
    if (how === 'evicted') return;
    const live = this.wires.filter((w) => w.live);
    this.state.vanish(...live.map((w) => w.server));
    for (const w of live) { w.live = false; w.client.onclose?.({}); }
  }
  /** Every frame in storage and in the open batch, as a rejoining seat would be sent them. */
  log(): Frame[] { return (this.room as unknown as { readLog(): Frame[] }).readLog(); }
  /** What is on disk alone. */
  saved(): Frame[] { return [...this.state.storage.batches.entries()].sort((a, b) => a[0] - b[0]).flatMap(([, t]) => JSON.parse(t) as Frame[]); }
}
type How = 'deploy' | 'evicted';

class Player {
  readonly taken: Frame[] = [];
  readonly desyncs: number[] = [];
  readonly endings: string[] = [];
  readonly t: WsTransport;
  constructor(private readonly game: Game, readonly seat: Seat, ticket: string) {
    this.t = new WsTransport(game.open, ticket, BUILD, {
      onStart: () => undefined,
      onDesync: (tick) => { this.desyncs.push(tick); },
      onEnded: (reason) => { this.endings.push(reason); },
    });
  }
  pump(): void {
    for (const f of this.t.take(10)) {
      this.taken.push(f);
      this.t.reportTick(f.tick, f.tick % 20 === 19 ? this.world() : null);
    }
  }
  /** A checksum of every order run so far, with its tick. */
  private world(): number {
    let h = 7;
    for (const c of JSON.stringify(this.taken.filter((f) => f.cmds.length > 0))) h = (h * 31 + c.charCodeAt(0)) | 0;
    return h | 0;
  }
  order(id: number): void { this.t.queueCommand({ kind: 'halt', ids: [id] }); }
  /** The page goes away: nothing of this transport ever reconnects. */
  gone(): void {
    const w = this.game.wires.filter((x) => x.live).find((x) => (this.t as unknown as { sock: SocketLike | null }).sock === x.client);
    const sock = (this.t as unknown as { sock: SocketLike | null }).sock;
    if (sock) { sock.onopen = null; sock.onmessage = null; sock.onclose = null; }
    const timer = (this.t as unknown as { reconnectTimer: ReturnType<typeof setTimeout> | null }).reconnectTimer;
    if (timer !== null) clearTimeout(timer);
    if (w) w.client.close();
  }
}
/** The newest tick this player has received, run or not. */
const newestOf = (p: Player): number => (p.t as unknown as { clock: { newest: number } }).clock.newest;
/** Every order in `frames`, by its id, in the order they run. */
const ordersIn = (frames: readonly Frame[]): number[] => frames.flatMap((f) => f.cmds.flatMap((c) => (c.cmd.kind === 'halt' ? c.cmd.ids : [])));
const upTo = (frames: readonly Frame[], n: number): Frame[] => frames.slice(0, n);

/** Two players, `quiet` ticks run, then order 1 from seat 0 and `after` more ticks: the frames since the order are unsaved. */
async function playing(quiet: number, after: number): Promise<{ g: Game; p0: Player; p1: Player }> {
  const g = new Game();
  await g.room.fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'Host', callsign: 'Host', mode: 'versus' }) }));
  await g.room.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: 'Guest', callsign: 'Guest' }) }));
  const p0 = new Player(g, 0, await ticketOf(0));
  const p1 = new Player(g, 1, await ticketOf(1));
  await g.flush();
  p0.t.ready();
  p1.t.ready();
  await g.flush();
  await g.run([p0, p1], quiet);
  p0.order(1);
  await g.flush();
  await g.run([p0, p1], after);
  expect(ordersIn(g.log())).toEqual([1]);
  return { g, p0, p1 };
}
/** The one thing every case asks: the match lives, both games ran the same frames, and the room's log is those frames. */
function same(g: Game, players: Player[], orders: number[]): void {
  for (const p of players) {
    expect(p.desyncs, `seat ${p.seat} desync`).toEqual([]);
    expect(p.endings, `seat ${p.seat} ended`).toEqual([]);
    expect(p.t.status().kind, `seat ${p.seat}`).toBe('live');
    expect(p.taken.map((f) => f.tick)).toEqual([...p.taken.keys()]);
    expect(p.taken).toEqual(upTo(g.log(), p.taken.length));
    expect(ordersIn(p.taken), `seat ${p.seat} orders`).toEqual(orders);
  }
}
/** Until both players are back and the room mints again: an evicted room nobody writes to is woken by its alarm (5 s),
 *  and a reconnect waits a second. */
const BACK = 230;
/** Up to the first tick both have a new connection (or `BACK` ticks, where they kept the old one). */
async function firstBack(g: Game, players: Player[]): Promise<void> {
  for (let i = 0; i < BACK && g.wires.filter((w) => w.live && g.wires.indexOf(w) >= 2).length < 2; i++) await g.run(players, 1);
}

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe.each<How>(['deploy', 'evicted'])('a room restarted in mid-match (%s)', (how) => {
  it('both players come back: they play on, on the same frames', async () => {
    const { g, p0, p1 } = await playing(30, 12);
    g.restart(how);
    await firstBack(g, [p0, p1]);
    await g.run([p0, p1], 120);
    same(g, [p0, p1], [1]);
    expect(p0.taken.length).toBeGreaterThan(130);
  });

  it('an order given as soon as the match goes on is run by both, once, and is in the log', async () => {
    const { g, p0, p1 } = await playing(30, 12);
    const heard = newestOf(p0);
    g.restart(how);
    await firstBack(g, [p0, p1]);
    p1.order(2);
    await g.flush();
    await g.run([p0, p1], 100);
    same(g, [p0, p1], [1, 2]);
    // Never in a frame either player had already been sent.
    expect(g.log().find((f) => ordersIn([f]).includes(2))?.tick).toBeGreaterThan(heard);
  });

  it('...and a player who reloads afterwards runs it too', async () => {
    const { g, p0, p1 } = await playing(30, 12);
    g.restart(how);
    await firstBack(g, [p0, p1]);
    p0.order(2);
    await g.flush();
    await g.run([p0, p1], 60);
    p1.gone();
    const again = new Player(g, 1, await ticketOf(1));
    await g.run([p0, again], 160);
    same(g, [p0, again], [1, 2]);
  });

  it('one player reloads the page at the restart, the other comes back', async () => {
    const { g, p0, p1 } = await playing(30, 70);
    g.restart(how);
    p1.gone();
    const again = new Player(g, 1, await ticketOf(1));
    await g.run([p0, again], BACK);
    p0.order(2);
    await g.run([p0, again], 160);
    same(g, [p0, again], [1, 2]);
  });

  it('both reload: the match goes on from what was saved', async () => {
    const { g, p0, p1 } = await playing(30, 70);
    g.restart(how);
    p0.gone();
    p1.gone();
    const a = new Player(g, 0, await ticketOf(0));
    const b = new Player(g, 1, await ticketOf(1));
    await g.run([a, b], 100);
    same(g, [a, b], [1]);
  });

  it('while a player still loads the battlefield for the first time: it goes on loading, and the match plays on', async () => {
    const g = new Game();
    await g.room.fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ code: CODE, matchId: CODE, map: 'tel_marum', build: BUILD, player: 'Host', callsign: 'Host', mode: 'versus' }) }));
    await g.room.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player: 'Guest', callsign: 'Guest' }) }));
    const p0 = new Player(g, 0, await ticketOf(0));
    const p1 = new Player(g, 1, await ticketOf(1));
    await g.flush();
    p0.t.ready();
    p1.t.ready();
    await g.flush();
    const spent = (): { replayUsedMs: number[]; stalledMs: number[] } => (g.room as unknown as { st: { replayUsedMs: number[]; stalledMs: number[] } }).st;
    await g.run([p0], 30 * 20);   // seat 1's socket is open and its battlefield is not up: it runs nothing
    expect(spent().replayUsedMs[1]).toBeGreaterThan(27_000);
    g.restart(how);
    await g.run([p0], 65 * 20);   // 95 s in all: past where a wait alone would have lost it
    expect([p0.endings, p1.endings]).toEqual([[], []]);
    // The restart gives back at most one step, and the drop it makes is the only thing on the two minutes.
    expect(spent().replayUsedMs[1]).toBeGreaterThan(70_000);
    expect(spent().stalledMs[1]).toBeLessThan(5_000);
    await g.run([p0, p1], 200);
    same(g, [p0, p1], []);
    // Seat 1 never loaded anything twice, so nobody is told it did.
    const stalls = g.wires.flatMap((w) => w.received).filter((m) => m.t === 'stall' && m.seat === 1);
    expect(stalls.length).toBeGreaterThan(0);
    expect(stalls.filter((m) => m.t === 'stall' && m.replay !== undefined)).toEqual([]);
  });

  it('two restarts in a row, the second before anybody is back', async () => {
    const { g, p0, p1 } = await playing(30, 60);
    g.restart(how);
    await deliverAlarm(g.room, g.state.storage);   // the first new object wakes, and writes what it finds
    g.restart(how);
    await firstBack(g, [p0, p1]);
    p0.order(2);
    await g.flush();
    await g.run([p0, p1], 100);
    same(g, [p0, p1], [1, 2]);
  });

  // Every place in a quiet stretch, its two ends and the ticks where the behind stall (40) and the save (100) turn over.
  it.each([1, 2, 19, 20, 39, 40, 41, 42, 60, 97, 98, 99, 100, 101, 102, 150])('%i ticks after the last order: nobody is left waiting, and the next order runs', async (after) => {
    const { g, p0, p1 } = await playing(7, after);
    const heard = newestOf(p0);
    g.restart(how);
    await firstBack(g, [p0, p1]);
    await g.run([p0, p1], 3);
    const resumedAt = g.log().length;
    p1.order(2);
    await g.flush();
    await g.run([p0, p1], 60);
    same(g, [p0, p1], [1, 2]);
    expect(resumedAt).toBeGreaterThan(heard);
    expect(g.log().length - resumedAt).toBeGreaterThanOrEqual(58);   // a frame a tick: nothing stalled
  });
});

it('the order that wakes an evicted room is not lost with its socket: both run it, once', async () => {
  const { g, p0, p1 } = await playing(7, 50);
  g.restart('evicted');
  p1.order(2);   // on the socket it already had
  await firstBack(g, [p0, p1]);
  await g.run([p0, p1], 60);
  same(g, [p0, p1], [1, 2]);
});

it('a surrender that wakes an evicted room is taken', async () => {
  const { g, p1 } = await playing(7, 50);
  g.restart('evicted');
  p1.t.surrender();
  await g.flush();
  expect((g.room as unknown as { st: { endedReason: string; surrendered: Seat } }).st).toMatchObject({ endedReason: 'surrender', surrendered: 1 });
});

it.each<[number, number, number]>([[0, 0, 24], [30, 30, 54], [60, 60, 84], [240, 120, 144]])('a minute with %i orders is at most %i order frames, and at most %i rows', async (orders, frames, rows) => {
  const { g, p0, p1 } = await playing(0, 1);
  const before = g.state.storage.rowsWritten;
  for (let t = 0; t < 1200; t++) {
    // Two seats, spread evenly: at 240 both order in the same tick, twice a second.
    if (orders > 0 && t % (orders === 240 ? 10 : 1200 / orders) === 0) { p0.order(t + 2); if (orders === 240) p1.order(t + 2); }
    await g.run([p0, p1], 1);
  }
  const stamped = g.log().slice(8).filter((f) => f.cmds.length > 0).length;
  expect(stamped).toBeLessThanOrEqual(frames);
  expect(stamped).toBeGreaterThan(frames - 3);
  const wrote = g.state.storage.rowsWritten - before;
  expect(wrote).toBeLessThanOrEqual(rows);
  expect(wrote).toBeGreaterThan(rows - 16);   // the meter runs
});

it('an order goes out to both players on the tick that takes it, and is saved by then', async () => {
  const { g, p0, p1 } = await playing(7, 50);
  p0.order(2);
  await g.flush();
  await g.run([p0, p1], 1);
  for (const w of g.wires) {
    const f = w.received.filter((m) => m.t === 'frame').at(-1);
    expect(f).toMatchObject({ tick: 57, cmds: [{ seat: 0, cmd: { kind: 'halt', ids: [2] } }] });
  }
  expect(g.saved().at(-1)).toMatchObject({ tick: 57, cmds: [{ seat: 0 }] });
});

describe('the players had received different frames', () => {
  it.each<[Seat, number]>([[1, 5], [0, 5], [1, 45], [0, 30]])('seat %i missed the last %i: it is sent them, and both play on', async (short, missed) => {
    const { g, p0, p1 } = await playing(7, 50);
    const wire = g.wires[short];
    wire.live = false;   // its frames never arrive; the room has not noticed
    const other = short === 0 ? p1 : p0;
    // Only the ticks before the silence stalls the room.
    await g.run([other], Math.min(missed, 38));
    const ahead = newestOf(other);
    wire.live = true;
    g.restart('deploy');
    await firstBack(g, [p0, p1]);
    other.order(2);
    await g.flush();
    await g.run([p0, p1], 100);
    same(g, [p0, p1], [1, 2]);
    expect(g.log().find((f) => ordersIn([f]).includes(2))?.tick).toBeGreaterThan(ahead);
  });
});

describe('how far a player says it had got is believed only just after a restart, and only so far', () => {
  const say = async (g: Game, seat: Seat, from: number): Promise<Wire> => {
    const c = g.open();
    const wire = g.wires[g.wires.length - 1];
    const ticket = await ticketOf(seat);
    await g.flush();
    c.send(JSON.stringify({ t: 'hello', ticket, build: BUILD, from }));
    await g.flush();
    return wire;
  };
  const frames = (w: Wire): number => w.received.filter((m) => m.t === 'frame').length;

  it('after a restart: 99 ticks past what was saved is believed, 100 is not', async () => {
    for (const [ahead, filled] of [[99, 99], [100, 0], [2_000_000_000, 0]]) {
      const { g, p0, p1 } = await playing(7, 1);
      const saved = g.saved().length;
      expect(saved).toBe(8);
      g.restart('deploy');
      p0.gone();
      p1.gone();
      await say(g, 0, saved + ahead);
      expect(g.log().length, `${ahead} ahead`).toBe(saved + filled);
      expect(ordersIn(g.log())).toEqual([1]);
      vi.clearAllTimers();
      vi.setSystemTime(NOW);
    }
  });

  it('with no restart: a player who comes back claiming more moves nothing', async () => {
    const { g, p0, p1 } = await playing(7, 10);
    p1.gone();
    await g.flush();
    const before = g.log().length;
    await say(g, 1, before + 50);
    expect(g.log().length).toBe(before);
    void p0;
  });

  it('once the match has gone on, a claim moves nothing again', async () => {
    const { g, p0, p1 } = await playing(7, 10);
    g.restart('deploy');
    await g.run([p0, p1], BACK + 10);
    p1.gone();
    await g.flush();
    const before = g.log().length;
    const w = await say(g, 1, before + 50);
    expect(g.log().length).toBe(before);
    expect(frames(w)).toBe(0);
  });
});

it('a match decided just before the restart is still settled: both reports are taken', async () => {
  const { g, p0, p1 } = await playing(7, 55);   // 62 frames sent, 0..59 run: 59 is a hash tick, where a sim decides
  expect(p0.taken.at(-1)?.tick).toBe(59);
  const result = { winner: 0, by: 'annihilation' } as const;
  g.restart('deploy');   // before either report reached the room
  p0.t.over(59, result);
  p1.t.over(59, result);
  await g.run([p0, p1], BACK);
  const st = (g.room as unknown as { st: { over: number[]; closeAtMs: number | null } }).st;
  expect(st.over).toEqual([59, 59]);
  expect(st.closeAtMs).not.toBeNull();
  expect([...p0.endings, ...p1.endings]).toEqual([]);
});

it('a stored snapshot is never newer than the saved frames', async () => {
  const { g } = await playing(7, 60);
  const digest = g.wires[0].received.some((m) => m.t === 'hashOk' && m.tick === 59);
  expect(digest).toBe(true);
  const agreed = [...(g.room as unknown as { agreedDigests: Map<number, number> }).agreedDigests];
  expect(agreed.map(([t]) => t)).toEqual([59]);
  const statuses: number[] = [];
  for (const seat of [0, 1] as const) {
    const res = await g.room.fetch(new Request('https://room/snapshot', {
      method: 'POST', headers: { authorization: `Bearer ${await ticketOf(seat)}`, 'x-snapshot-tick': '59' },
      body: await gzip(snapshotBytes({ frameTick: 59, matchDigest: agreed[0][1] })), duplex: 'half',
    } as RequestInit));
    statuses.push(res.status);
  }
  expect(statuses[1]).toBe(201);
  expect(g.state.storage.snapshotRow?.frame_tick).toBe(59);
  expect(g.saved().map((f) => f.tick)).toEqual([...Array(67).keys()]);
});
