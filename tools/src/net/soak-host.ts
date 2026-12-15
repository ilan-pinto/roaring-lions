/**
 * `pnpm net:soak`, the SEAT half (GH-1790): a host plays the two seats of each room it is given, in this process,
 * against a local relay it reaches over loopback. The orchestrator (`soak.ts`) runs one host per child process, so
 * the seats' sims do not share an event loop with the relay's rooms.
 *
 * What a host adds to the arena's in-process player (`players.ts`):
 *  - the three scripted plays and, for the `mass-*` plays, 150 living a side. The extra bodies are the room's own
 *    force repeated in rings round each anchor, spawned into the seat's own world BEFORE tick 0 and identically in
 *    both seats' worlds (the pattern `snapshot-witness.ts`'s `stressWorld` uses). A room cannot be given more than
 *    its default force by a command: production is capped at 40/56, so 150 a side is a harness scenario, not a
 *    lobby one. A snapshot carries the bodies, so a seat that comes back by snapshot has them; a seat that fell
 *    back to a full replay does not, and its hash then differs from the other seat's, which the judge reads.
 *  - a CUTTABLE socket: `cutFor(ms)` closes the live socket and refuses every reconnect for `ms`, so the seat's own
 *    `WsTransport` retries each second until the line is back. That is the "connection lost" path, with the world
 *    kept and the log replayed from the seat's own clock.
 *  - a RELOAD: the seat's client is released with no `bye` and, `ms` later, a new client takes the seat back by
 *    snapshot (`AgentClient.connect` with `rejoin`), as a browser reload does.
 *  - sampling: lifetime spawns, the flow-field pool and the size of the encoded world, once a game second.
 */
import { gzipSync } from 'node:zlib';
import { memoryUsage } from 'node:process';
import { fx } from '@lions/sim';
import { encodeSim } from '../../../packages/sim/src/snapshot';
import type { SocketLike } from '@lions/net';
import type { MatchWorld } from '../../../packages/app/src/net/match-world';
import { REALTIME_EVERY_TICKS } from '../../../packages/app/src/net/computer/policy';
import { AgentClient, type AgentClientOptions } from './agent-client';
import { capOutcome } from './cap';
import { heavyPolicy } from './budget-measure';
import { nodeSocket } from './node-socket';
import { inProcess, passive, rush, type PlayerReport, type Policy, type RunningPlayer } from './players';
import { MASS_PER_SIDE, isMass, orderingPlay, type Play, type Probe, type SeatReport } from './soak-plan';

// ------------------------------------------------------------------------------------------------- the pieces

/** The design's heavy pair: 120 orders a minute a seat, of 30 ids each. */
export const HEAVY_ORDERS_PER_MIN = 120;
export const HEAVY_IDS = 30;
/** Orders a policy call returns so that one call every `REALTIME_EVERY_TICKS` (5 s) makes `HEAVY_ORDERS_PER_MIN`. */
export const heavyPerCall = (): number => Math.round((HEAVY_ORDERS_PER_MIN * (REALTIME_EVERY_TICKS / 20)) / 60);

/** The policy of a play. */
export function policyFor(play: Play): Policy {
  const kind = orderingPlay(play);
  return kind === 'idle' ? passive : kind === 'rush' ? rush : heavyPolicy(HEAVY_IDS, heavyPerCall());
}

/**
 * Fills `w` to `perSide` living a side with the room's own force repeated in rings round each anchor, and returns
 * the bodies added. Deterministic in `w` alone: two worlds built from one config come out byte-identical.
 */
export function massWorld(w: Pick<MatchWorld, 'sim' | 'bySide' | 'anchors' | 'endOfSide'>, perSide: number): number {
  const sim = w.sim;
  const before = sim.entityCount;
  for (const side of [0, 1] as const) {
    const proto = w.bySide[side].map((id) => sim.state.typeIdx[id]);
    if (proto.length === 0) throw new Error(`soak: side ${side} has no default force to repeat`);
    const [ax, ay] = w.anchors[w.endOfSide[side]];
    let have = proto.length;
    let k = 0;
    for (let r = 1; have < perSide && r < 40; r++) {
      for (let dx = -r; dx <= r && have < perSide; dx++) {
        for (const dy of [-r, r]) {
          const x = ax + dx;
          const y = ay + dy;
          if (have >= perSide) break;
          if (x < 1 || y < 1 || x >= sim.width - 1 || y >= sim.height - 1 || sim.blocked[y * sim.width + x] !== 0) continue;
          sim.spawn(proto[k++ % proto.length], side, fx.from(x) + fx.from(1) / 2, fx.from(y) + fx.from(1) / 2);
          have++;
        }
      }
    }
    if (have < perSide) throw new Error(`soak: side ${side} reached ${have} of ${perSide} living`);
  }
  return sim.entityCount - before;
}

/** A socket factory whose line can be cut: `cutFor(ms)` closes the live socket, and every open attempt until the
 *  line is back gets a socket that closes at once. The transport's retry (one a second) is what finds the line again. */
export interface Cuttable {
  open: () => SocketLike;
  cutFor(ms: number): void;
  /** Open attempts refused while cut. */
  refused(): number;
}

export function cuttable(url: string, origin: string, now: () => number = Date.now, make: (u: string, o: string) => SocketLike = nodeSocket): Cuttable {
  let live: SocketLike | null = null;
  let until = 0;
  let refused = 0;
  return {
    open: () => {
      if (now() < until) {
        refused++;
        const dead: SocketLike = { onopen: null, onmessage: null, onclose: null, send: () => {}, close: () => {} };
        setTimeout(() => dead.onclose?.({ code: 1006 }), 0);
        return dead;
      }
      live = make(url, origin);
      return live;
    },
    cutFor: (ms) => {
      until = now() + ms;
      live?.close();
    },
    refused: () => refused,
  };
}

// ------------------------------------------------------------------------------------------------------- a seat

export interface SeatJob {
  plan: { id: string; map: string; play: Play; probe: Probe | null; massSeats?: readonly (0 | 1)[] };
  code: string;
  seat: 0 | 1;
  ticket: string;
  build: string;
  /** The relay's `url` and `origin`. */
  server: string;
  origin: string;
  /** A smoke's stop tick; null: the seat plays until the room's own result. */
  capTicks: number | null;
  /** Ticks between the seat's samples of its own world (1 game second = 20 ticks). */
  sampleEveryMs?: number;
}

const sleep = (ms: number): Promise<void> => new Promise((res) => { setTimeout(res, ms); });
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface SeatRun {
  done: Promise<SeatReport>;
  /** The tick the seat has run (follows it across a reload). */
  tick(): number;
  /** Stops the seat now (the orchestrator's deadline); the report then says it did not finish. */
  abort(why: string): void;
}

/** Plays one seat of one room to its end and reports it. Never throws: a failure is the report's `errors`. */
export function runSeat(job: SeatJob, log: (line: string) => void): SeatRun {
  const say = (s: string): void => { log(`[${job.plan.id} seat ${job.seat}] ${s}`); };
  const errors: string[] = [];
  // The plan's drop belongs to ONE seat of the room; the other plays on untouched.
  const probe = job.plan.probe !== null && job.plan.probe.seat === job.seat ? job.plan.probe : null;
  const target = new URL(`/api/match/${job.code}/ws`, job.server.replace(/^http/, 'ws'));
  const link = cuttable(target.toString(), job.origin);
  let desyncs = 0;
  const clientLog = (line: string): void => {
    if (/^desync at tick/.test(line)) desyncs++;
    say(line);
  };
  const base = (): AgentClientOptions => ({
    server: job.server, code: job.code, ticket: job.ticket, build: job.build, role: 'seat', seat: job.seat, log: clientLog, open: link.open,
    snapshots: { produce: true },
  });

  let client: AgentClient = new AgentClient(base());
  let player: RunningPlayer | null = null;
  let orders = 0;
  const counted = (p: Policy): Policy => async (view) => { const out = await p(view); orders += out.length; return out; };
  const start = async (c: AgentClient, mass: boolean): Promise<RunningPlayer> => {
    const p = await inProcess(job.plan.play, counted(policyFor(job.plan.play)), { log: clientLog }).start({
      server: job.server, origin: job.origin, code: job.code, seat: job.seat, ticket: job.ticket, build: job.build,
      ...(job.capTicks === null ? {} : { capTicks: job.capTicks }), client: c,
    });
    // Registered AFTER the player's own `ready` handler, which only arms its interval: nothing has been pumped yet.
    if (mass) {
      c.ready.then(() => {
        const w = c.world();
        if (w !== null) massWorld(w, MASS_PER_SIDE);
      }, () => {});
    }
    return p;
  };

  let maxEntities = 0;
  let maxFields = 0;
  let maxRaw = 0;
  let maxGzip = 0;
  let width = 0;
  let height = 0;
  let capacity = 0;
  let lastEncodeTick = -1;
  const sample = (encode: boolean): void => {
    const w = client.world();
    if (w === null) return;
    const sim = w.sim;
    width = sim.width;
    height = sim.height;
    capacity = sim.capacity;
    maxEntities = Math.max(maxEntities, sim.entityCount);
    maxFields = Math.max(maxFields, sim.flowFieldCount);
    const tick = client.tick();
    if (encode && tick > lastEncodeTick && tick > 0) {
      lastEncodeTick = tick;
      const raw = encodeSim(sim, { frameTick: tick - 1 }, w.runtime ?? undefined);
      maxRaw = Math.max(maxRaw, raw.length);
      maxGzip = Math.max(maxGzip, gzipSync(raw).length);
    }
  };

  let drop: SeatReport['drop'] = null;
  let rejoin: string | null = null;
  let prior: { reconnects: SeatReport['reconnects'] } | null = null;
  let aborted: string | null = null;
  /** The injected drop in flight: the seat is not finished while it is. */
  let reloading: Promise<void> | null = null;
  let stopTimers: () => void = () => {};

  const run = async (): Promise<SeatReport> => {
    player = await start(client, isMass(job.plan.play) && (job.plan.massSeats ?? [0, 1]).includes(job.seat));
    let fired = false;
    const sampler = setInterval(() => {
      sample(client.tick() - lastEncodeTick >= 6000);
      if (probe !== null && !fired && client.tick() >= probe.afterTick) {
        fired = true;
        reloading = inject(probe);
      }
    }, job.sampleEveryMs ?? 1000);
    stopTimers = () => { clearInterval(sampler); };

    const inject = async (p: Probe): Promise<void> => {
      const at = client.tick();
      const t0 = Date.now();
      try {
        if (p.kind === 'cut') {
          drop = { atTick: at, awayMs: p.dropMs, backAtTick: null };
          const before = client.transport.stats().reconnects.count;
          say(`cut for ${p.dropMs} ms at tick ${at}`);
          link.cutFor(p.dropMs);
          // Back when the transport has reconnected (a `log` answered), or the room has told it the match is over.
          for (;;) {
            await sleep(100);
            if (aborted !== null || player === null) return;
            const st = client.transport.stats().reconnects.count;
            if (st > before) break;
            if (client.result() !== null) break;
          }
          drop.awayMs = client.transport.stats().reconnects.lastOutageMs ?? Date.now() - t0;
          drop.backAtTick = client.tick();
        } else {
          drop = { atTick: at, awayMs: p.dropMs, backAtTick: null };
          say(`reload: released at tick ${at}, back in ${p.dropMs} ms`);
          prior = { reconnects: client.transport.stats().reconnects };
          sample(true);
          await player?.release?.();
          await sleep(p.dropMs);
          if (aborted !== null) return;
          const fresh = await AgentClient.connect({ ...base(), snapshots: { produce: true, rejoin: true } });
          client = fresh;
          player = await start(fresh, false);
          await fresh.ready.then(() => undefined, () => undefined);
          const out = fresh.rejoin();
          rejoin = out === null ? null : out.path === 'snapshot' ? `snapshot from tick ${out.from} (restore ${out.restoreMs.toFixed(0)} ms)` : `full replay (${String(out.reason)})`;
          drop.awayMs = Date.now() - t0;
          drop.backAtTick = fresh.tick();
        }
      } catch (e) {
        errors.push(`the ${p.kind} probe failed: ${messageOf(e)}`);
      }
    };

    // Wait for the seat's player to finish, following the client across a reload.
    for (;;) {
      const p: RunningPlayer | null = player;
      const report: PlayerReport | null = await (p?.done ?? Promise.resolve(null));
      if (report !== null) for (const e of report.errors.slice(0, 4)) errors.push(e);
      // A reload releases the old player (so its `done` resolves) and swaps in a new one a drop later: wait for the
      // drop to finish, and loop on the new player. A finished drop that left the same player is the seat's end.
      if (reloading !== null) {
        await reloading;
        reloading = null;
      }
      if (player === p) break;
    }
    stopTimers();
    sample(true);
    const w = client.world();
    const result = client.result();
    const st = client.transport.status();
    const sim = w?.sim ?? null;
    const ending = st.kind === 'closed' ? st.reason : null;
    // A smoke stops its seats at `capTicks`; the match is then read at that cap, as `net:budget` does.
    const atCap = result === null && job.capTicks !== null && sim !== null && client.tick() >= job.capTicks ? capOutcome(sim, undefined, { map: job.plan.map }) : null;
    const text = result !== null
      ? (result.kind === 'draw' ? `draw (${result.by})` : `side ${result.side} won (${result.by})`)
      : atCap === null ? null : atCap.kind === 'draw' ? `draw (${atCap.by}, read at the cap)` : `side ${atCap.side} won (${atCap.by}, read at the cap)`;
    if (st.kind === 'desync') desyncs++;
    const stats = client.snapshotStats();
    await client.snapshotIdle().catch(() => undefined);
    try { await player?.stop(); } catch { /* the room is over; the next close still runs */ }
    const reconnects = client.transport.stats().reconnects;
    return {
      seat: job.seat, width, height, tick: client.tick(), hash: sim === null ? null : sim.hash(), result: text, ending,
      status: st.kind, desyncs,
      reconnects: { count: reconnects.count + (prior?.reconnects.count ?? 0), lastOutageMs: reconnects.lastOutageMs ?? prior?.reconnects.lastOutageMs ?? null, lastReplayMs: reconnects.lastReplayMs ?? prior?.reconnects.lastReplayMs ?? null },
      rejoin, drop, orders, maxEntities, capacity, maxFlowFields: maxFields, cells: width * height, maxRaw, maxGzip,
      uploads: stats === null ? null : { encodes: stats.encodes, stored: stats.stored, held: stats.held, recorded: stats.recorded, mismatch: stats.mismatch, refused: stats.refused, failed: stats.failed },
      rssMiB: Math.round(memoryUsage().rss / 1048576),
      errors: aborted === null ? errors : [...errors, aborted],
    };
  };

  const done = run().catch((e: unknown): SeatReport => {
    stopTimers();
    errors.push(`the seat failed: ${messageOf(e)}`);
    return {
      seat: job.seat, width, height, tick: client.tick(), hash: null, result: null, ending: null, status: 'failed', desyncs, reconnects: { count: 0, lastOutageMs: null, lastReplayMs: null },
      rejoin, drop, orders, maxEntities, capacity, maxFlowFields: maxFields, cells: width * height, maxRaw, maxGzip, uploads: null, rssMiB: Math.round(memoryUsage().rss / 1048576), errors,
    };
  });
  return {
    done,
    tick: () => client.tick(),
    abort: (why) => {
      aborted = why;
      void player?.release?.();
    },
  };
}
