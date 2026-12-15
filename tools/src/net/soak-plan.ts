/**
 * `pnpm net:soak` (GH-1790, part of GH-913 and GH-1397): the PURE half. The plan of rooms the soak opens, the
 * arguments, and the judge that turns what the seats and the relay measured into a verdict with every cap stated
 * beside its margin. Nothing here opens a socket, so `soak-plan.test.ts` can hand it any reading and watch it fail.
 *
 * The soak is several rooms at once in ONE local relay (`local-relay.ts`: the real Worker routes and the real
 * `MatchRoom` over the fake Durable Object, in Node), each played to its end by two in-process seats that live in a
 * child process (`soak-host.ts`), so the 35-minute rooms share one relay and its alarm poll, as production's share
 * one Worker, and the seats do not share its event loop.
 */
import { SNAPSHOT_MAX_COMPRESSED_BYTES, SNAPSHOT_MAX_RAW_BYTES, FORFEIT_MS, matchCapMinutesOf, maxLogCmdChars } from '@lions/net';
import { MAX_LOG_CMD_CHARS } from '../../../packages/worker/src/match/room-core';
import { rowBounds } from './budget-measure';

// ---------------------------------------------------------------------------------------------------- the plan

/** What a room's two seats do.
 *  - `idle`: nothing ordered; the room runs the whole cap.
 *  - `heavy`: the design's heavy pair, 120 orders a minute a seat of 30 ids, kept near home so the room runs the cap.
 *  - `battle`: `rush`, a real fight between the default forces; it ends when it ends, before the cap.
 *  - `mass-heavy`: `heavy` with 150 living a side (the room's own force repeated in rings, in BOTH seats' worlds
 *    before tick 0); near home, so the room runs the cap.
 *  - `mass-battle`: `rush` with 150 a side; it ends when it ends. */
export const PLAYS = ['idle', 'heavy', 'battle', 'mass-heavy', 'mass-battle'] as const;
export type Play = (typeof PLAYS)[number];

/** Living units a side in a `mass-*` room (design: 150 a side). */
export const MASS_PER_SIDE = 150;
export const isMass = (p: Play): boolean => p === 'mass-heavy' || p === 'mass-battle';
export const orderingPlay = (p: Play): 'idle' | 'heavy' | 'rush' => (p === 'idle' ? 'idle' : p === 'heavy' || p === 'mass-heavy' ? 'heavy' : 'rush');
/** A play that keeps its two forces apart, so the room runs until the map's cap. */
export const runsToCap = (p: Play): boolean => p === 'idle' || p === 'heavy' || p === 'mass-heavy';

/** A drop injected into one seat of one room, once the room has run `afterTick` ticks.
 *  - `cut`: the seat's socket is cut and kept cut for `dropMs`; the seat's own transport reconnects by itself when
 *    the line is back (the log replay from its own clock), its world kept.
 *  - `reload`: the seat's whole client is dropped with no `bye`, and `dropMs` later a NEW client takes the seat
 *    back by snapshot (`AgentClient.connect` with `rejoin`), as a browser reload does.
 *  `expect` is what the room must do: a drop under `FORFEIT_MS` resumes play, over it ends the room `forfeit`. */
export interface Probe {
  kind: 'cut' | 'reload';
  seat: 0 | 1;
  afterTick: number;
  dropMs: number;
  expect: 'resume' | 'forfeit';
}

export interface RoomPlan {
  /** A short label for the report: `<map>:<play>`, with the probe appended. */
  id: string;
  map: string;
  play: Play;
  probe: Probe | null;
  /** Which seats spawn the 150-a-side bodies into their own world; default both. A test sets one seat only: the two
   *  worlds then differ from tick 0, which the room's hash exchange must catch (the proof that the soak can see a desync). */
  massSeats?: readonly (0 | 1)[];
}

/** The three maps of 96 or more the lobby offers are `milh_flats_l` and `wadi_tarfan_l` (96x96); a third 96 is not
 *  shipped, so the third is `rujm_sawda`, 80x80. */
export const SOAK_MAPS = ['milh_flats_l', 'wadi_tarfan_l', 'rujm_sawda'] as const;

const probe = (kind: Probe['kind'], seat: 0 | 1, afterTick: number, seconds: number): Probe => ({
  kind, seat, afterTick, dropMs: seconds * 1000, expect: seconds * 1000 < FORFEIT_MS ? 'resume' : 'forfeit',
});

const room = (map: string, play: Play, p: Probe | null = null): RoomPlan => ({
  id: `${map}:${play}${p === null ? '' : `+${p.kind}${p.dropMs / 1000}s`}`, map, play, probe: p,
});

/** The default plan: nine rooms that run the whole cap (an idle, a heavy and a 150-a-side heavy on each map), five
 *  battles that end when they end, and one room cut for 61 s, which must forfeit. Reconnects: a cut of 5, 30 and 59 s
 *  on the three heavy rooms and a reload (snapshot rejoin) of 5, 30 and 59 s on the three 150-a-side rooms. */
export function defaultPlan(): RoomPlan[] {
  const [milh, wadi, rujm] = SOAK_MAPS;
  return [
    room(milh, 'idle'), room(wadi, 'idle'), room(rujm, 'idle'),
    room(milh, 'heavy', probe('cut', 1, 6000, 5)), room(wadi, 'heavy', probe('cut', 1, 6000, 30)), room(rujm, 'heavy', probe('cut', 1, 6000, 59)),
    room(milh, 'mass-heavy', probe('reload', 1, 12_000, 5)), room(wadi, 'mass-heavy', probe('reload', 1, 12_000, 30)), room(rujm, 'mass-heavy', probe('reload', 1, 12_000, 59)),
    room(milh, 'battle'), room(wadi, 'battle'), room(rujm, 'battle'),
    room(milh, 'mass-battle'), room(wadi, 'mass-battle'),
    // The 61 s cut sits in a room of its own: it forfeits, so it never reaches the cap.
    room(wadi, 'idle', probe('cut', 0, 1200, 61)),
  ];
}

// ------------------------------------------------------------------------------------------------- arguments

export interface Args {
  /** Rooms to open, from the head of the plan; default all of it. */
  rooms: number | null;
  /** Only these maps; default all three. */
  maps: string[];
  /** Only these plays; default all. */
  plays: Play[];
  /** Only rooms whose id contains this text (after the other filters); default all. */
  only: string | null;
  /** No drop injection. */
  probes: boolean;
  /** The relay's clock period in ms: the room's own 50 is real time. */
  tickMs: number;
  /** Seat hosts (child processes); default min(3, cores - 1), at least 1. */
  hosts: number;
  /** A seat stops at this tick instead of the map's cap (a smoke run); the room is then read at the cap by `capOutcome`. */
  capTicks: number | null;
  /** The reload probe's room needs a snapshot: the cadence the relay mints, in ticks (default the room's own). */
  snapshotEvery: number | null;
  out: string | null;
  /** Run the seats in this process instead of children (the tests). */
  inProcess: boolean;
  /** A plan given outright, instead of the default one (the tests); never set by the command line. */
  plan: RoomPlan[] | null;
}

export function parseArgs(argv: readonly string[], cpus = 4): Args | { error: string } {
  const got = new Map<string, string>();
  for (const arg of argv) {
    if (arg === '--') continue;
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (m === null) return { error: `unexpected argument "${arg}"` };
    got.set(m[1], m[2] ?? '1');
  }
  const known = new Set(['rooms', 'maps', 'plays', 'only', 'no-probes', 'tick-ms', 'hosts', 'cap-ticks', 'snapshot-every', 'out', 'in-process']);
  for (const k of got.keys()) if (!known.has(k)) return { error: `unknown option --${k}` };
  const whole = (k: string, d: number | null, lo: number, hi: number): number | null | { error: string } => {
    const v = got.get(k);
    if (v === undefined) return d;
    const n = Number(v);
    return Number.isInteger(n) && n >= lo && n <= hi ? n : { error: `--${k} is a whole number from ${lo} to ${hi}` };
  };
  const rooms = whole('rooms', null, 1, 64);
  const tickMs = whole('tick-ms', 50, 1, 1000);
  const hosts = whole('hosts', Math.max(1, Math.min(3, cpus - 1)), 1, 16);
  const capTicks = whole('cap-ticks', null, 20, 1_000_000);
  const snapshotEvery = whole('snapshot-every', null, 20, 72_000);
  for (const v of [rooms, tickMs, hosts, capTicks, snapshotEvery]) if (typeof v === 'object' && v !== null) return v;
  const maps = (got.get('maps') ?? SOAK_MAPS.join(',')).split(',').filter((s) => s !== '');
  for (const m of maps) if (!(SOAK_MAPS as readonly string[]).includes(m)) return { error: `--maps names ${SOAK_MAPS.join(', ')}` };
  const plays = (got.get('plays') ?? PLAYS.join(',')).split(',').filter((s) => s !== '');
  for (const p of plays) if (!(PLAYS as readonly string[]).includes(p)) return { error: `--plays names ${PLAYS.join(', ')}` };
  return {
    rooms: rooms as number | null, maps, plays: plays as Play[], only: got.get('only') ?? null, probes: !got.has('no-probes'), tickMs: tickMs as number,
    hosts: hosts as number, capTicks: capTicks as number | null, snapshotEvery: snapshotEvery as number | null,
    out: got.get('out') ?? null, inProcess: got.has('in-process'), plan: null,
  };
}

/** The plan after the filters of `args`. */
export function planOf(a: Pick<Args, 'rooms' | 'maps' | 'plays' | 'probes'> & { only?: string | null; plan?: RoomPlan[] | null }): RoomPlan[] {
  if (a.plan !== undefined && a.plan !== null) return a.plan;
  let p = defaultPlan().filter((r) => a.maps.includes(r.map) && a.plays.includes(r.play));
  // The 61 s room exists only for its drop: without probes it would be a second idle room under the same name.
  if (!a.probes) p = p.filter((r) => r.probe?.expect !== 'forfeit').map((r) => ({ ...r, probe: null, id: `${r.map}:${r.play}` }));
  if (a.only !== undefined && a.only !== null) p = p.filter((r) => r.id.includes(a.only as string));
  return a.rooms === null ? p : p.slice(0, a.rooms);
}

// ------------------------------------------------------------------------------------------------- readings

/** What one seat's host reports at the end of its room. */
export interface SeatReport {
  seat: 0 | 1;
  /** The seat's world size, so the report can name what was played. */
  width: number;
  height: number;
  /** The tick the seat's sim reached. */
  tick: number;
  /** `sim.hash()` at that tick, or null when the seat never built a world. */
  hash: number | null;
  /** The match's result as this seat read it, in words; null when it had none. */
  result: string | null;
  /** The room's own ending (`over`, `forfeit`, `void`, `desync`, `expired`), when the room told this seat one. */
  ending: string | null;
  /** The transport's last status kind. */
  status: string;
  /** Desyncs this seat saw (the room's `desync`, or its own mismatch). */
  desyncs: number;
  /** The transport's reconnect counters (a cut seat's, or a reloaded seat's NEW client's). */
  reconnects: { count: number; lastOutageMs: number | null; lastReplayMs: number | null };
  /** How a reloaded seat came back: `snapshot` with its tick, or `full` with the reason; null when it did not reload. */
  rejoin: string | null;
  /** The injected drop: when the seat dropped and how long it was away, in wall ms; null when none. */
  drop: { atTick: number; awayMs: number; backAtTick: number | null } | null;
  /** Orders this seat's policy returned and the commands the room stamped from them. */
  orders: number;
  /** Lifetime spawns (`sim.entityCount`) at its largest, and the sim's capacity. */
  maxEntities: number;
  capacity: number;
  /** The flow-field pool at its largest (`sim.flowFieldCount`), and the map's cells. */
  maxFlowFields: number;
  cells: number;
  /** The largest world this seat encoded, raw and gzip, over the run. */
  maxRaw: number;
  maxGzip: number;
  /** The seat's snapshot uploads (encodes) and the ones the room refused or that failed, mismatches included. */
  uploads: { encodes: number; stored: number; held: number; recorded: number; mismatch: number; refused: number; failed: number } | null;
  /** The seat's RSS at its end, MiB. */
  rssMiB: number;
  errors: string[];
}

/** What the relay measured for one room. */
export interface RelayReading {
  rows: { total: number; batch: number; snapshot: number; alarm: number; state: number };
  cmdChars: number;
  commands: number;
  storedChars: number;
  /** The largest snapshot the room held, gzip bytes (the producer's own upload, as the room stored it); 0 when none. */
  maxSnapshotGzip: number;
  snapshotUploads: number;
  /** Wall seconds the room was open, from both seats started to both done. */
  wallSeconds: number;
}

export interface RoomReading {
  plan: RoomPlan;
  seats: SeatReport[];
  relay: RelayReading | null;
}

export interface RoomVerdict {
  id: string;
  ok: boolean;
  failures: string[];
  /** One line per cap, each with its margin. */
  lines: string[];
  /** The room ran to the map's cap (or the smoke's cap): counts toward the "full cap" tally. */
  fullCap: boolean;
  ticks: number;
}

const pct = (n: number, cap: number): string => `${((100 * n) / cap).toFixed(1)}%`;
const line = (what: string, n: number, cap: number, unit = ''): string => `${what}: ${n.toLocaleString('en-US')}${unit} of ${cap.toLocaleString('en-US')}${unit} (${pct(n, cap)}), margin ${(cap - n).toLocaleString('en-US')}${unit}`;

/** The most fields the restore budget allows on `cells` cells (`POOL_RESTORE_BUDGET_BYTES` / 5 bytes a cell). */
export const POOL_RESTORE_BUDGET_BYTES = 64 * 1024 * 1024;
export const restoreFieldBudget = (cells: number): number => Math.floor(POOL_RESTORE_BUDGET_BYTES / (cells * 5));

/** Judges one room. A failure names the number. `capTicks` is the smoke's override (null: the map's own cap). */
export function judgeRoom(r: RoomReading, capTicks: number | null = null, realTime = true): RoomVerdict {
  const failures: string[] = [];
  const lines: string[] = [];
  const id = r.plan.id;
  const probe = r.plan.probe;
  const [a, b] = r.seats;
  const ticks = Math.max(0, ...r.seats.map((s) => s.tick));
  const cap = capTicks ?? matchCapMinutesOf({ map: r.plan.map }) * 1200;

  for (const s of r.seats) for (const e of s.errors.slice(0, 3)) failures.push(`seat ${s.seat}: ${e}`);

  // Desync: the room's own hash exchange, each seat's transport, and the two worlds' hashes at the same tick.
  const desyncs = r.seats.reduce((n, s) => n + s.desyncs, 0);
  lines.push(`desyncs: ${desyncs}`);
  if (desyncs > 0) failures.push(`${desyncs} desync(s) reported`);
  if (r.seats.some((s) => s.ending === 'desync')) failures.push('the room ended desync');
  if (a !== undefined && b !== undefined && a.hash !== null && b.hash !== null) {
    if (a.tick === b.tick) {
      lines.push(`final state hash at tick ${a.tick}: seat 0 ${a.hash}, seat 1 ${b.hash}${a.hash === b.hash ? ' (equal)' : ' (DIFFER)'}`);
      if (a.hash !== b.hash) failures.push(`the two worlds' hashes differ at tick ${a.tick}`);
    } else {
      lines.push(`the seats ended at different ticks (${a.tick}, ${b.tick}): hashes not compared`);
      if (probe?.expect !== 'forfeit') failures.push(`the seats ended at different ticks (${a.tick}, ${b.tick})`);
    }
  }

  // How it ended.
  const forfeit = probe?.expect === 'forfeit';
  const endings = new Set(r.seats.map((s) => s.ending).filter((e): e is string => e !== null));
  const results = r.seats.map((s) => s.result);
  if (forfeit) {
    if (!r.seats.some((s) => s.ending === 'forfeit' || (s.result ?? '').includes('forfeit'))) failures.push(`a ${probe.dropMs / 1000} s drop did not forfeit the room (endings: ${[...endings].join(', ') || 'none'}; results: ${results.join(' | ')})`);
    else lines.push(`a ${probe.dropMs / 1000} s drop (over FORFEIT_MS ${FORFEIT_MS / 1000} s) forfeited the room: ${results.join(' | ')}`);
  } else {
    if (endings.has('void') || endings.has('forfeit') || endings.has('expired')) failures.push(`the room ended ${[...endings].join(', ')}`);
    if (results.some((x) => x === null)) failures.push('a seat reached no result');
  }
  const fullCap = runsToCap(r.plan.play) && !forfeit && ticks >= cap;
  if (runsToCap(r.plan.play) && !forfeit) {
    if (ticks < cap) failures.push(`the room ran to tick ${ticks}, short of its cap ${cap}`);
    if (!results.every((x) => x !== null && x.includes('time'))) failures.push(`at the cap the result is "${results.join(' | ')}", not a decision on time`);
  }

  // The drop: resumed, with how long it was away and how.
  if (probe !== null && !forfeit) {
    const s = r.seats[probe.seat];
    const d = s?.drop ?? null;
    if (d === null) failures.push('the injected drop never happened');
    else {
      const how = probe.kind === 'cut'
        ? `reconnected by the seat's own transport, outage ${s.reconnects.lastOutageMs ?? '?'} ms, replay ${s.reconnects.lastReplayMs ?? '?'} ms`
        : `came back by ${s.rejoin ?? 'no rejoin outcome'}`;
      lines.push(`${probe.kind} ${probe.dropMs / 1000} s at tick ${d.atTick} (away ${(d.awayMs / 1000).toFixed(2)} s; forfeit at ${FORFEIT_MS / 1000} s, margin ${((FORFEIT_MS - d.awayMs) / 1000).toFixed(2)} s): ${how}; back at tick ${d.backAtTick ?? '?'}`);
      if (d.backAtTick === null) failures.push(`seat ${probe.seat} never came back after a ${probe.dropMs / 1000} s drop`);
      if (probe.kind === 'cut' && (s.reconnects.count < 1)) failures.push('the cut seat never reconnected');
      if (probe.kind === 'reload' && s.rejoin !== null && !s.rejoin.startsWith('snapshot')) failures.push(`the reloaded seat did not rejoin by snapshot (${s.rejoin})`);
    }
  }

  // The caps, each with its margin.
  const rel = r.relay;
  if (rel !== null) {
    const minutes = ticks / 1200;
    const bounds = rowBounds(minutes);
    lines.push(`rows: ${rel.rows.total.toLocaleString('en-US')} (batch ${rel.rows.batch}, snapshot ${rel.rows.snapshot}, alarm ${rel.rows.alarm}, state ${rel.rows.state}) over ${minutes.toFixed(1)} game minutes; section-4 bound ${Math.round(bounds.idle)} idle to ${Math.round(bounds.busy)} busy, margin to busy ${Math.round(bounds.busy - rel.rows.total)}`);
    // The row model is per GAME minute, and the watchdog's rows follow the WALL clock: only a room played at the room's own
    // tick (real time) is judged on rows. A compressed run reports them and says so.
    if (!realTime) lines.push('rows are not judged: the room ran on a compressed clock (--tick-ms), so wall-clock rows are not game minutes');
    else if (rel.rows.total > bounds.busy) failures.push(`rows ${rel.rows.total} exceed the busy bound ${Math.round(bounds.busy)}`);
    const maxChars = maxLogCmdChars({ map: r.plan.map }, MAX_LOG_CMD_CHARS);
    lines.push(`${line('command-log characters', rel.cmdChars, maxChars)}, ${rel.commands} commands (${(rel.commands / Math.max(minutes, 1 / 60)).toFixed(0)} a minute, both seats), stored frame JSON ${rel.storedChars.toLocaleString('en-US')}`);
    if (rel.cmdChars > maxChars) failures.push(`command characters ${rel.cmdChars} exceed the cap ${maxChars}`);
    if (rel.cmdChars > 0.9 * maxChars) failures.push(`command characters ${rel.cmdChars} are over 90% of the cap ${maxChars}`);
    lines.push(`${line('largest snapshot held, gzip', rel.maxSnapshotGzip, SNAPSHOT_MAX_COMPRESSED_BYTES, ' B')} over ${rel.snapshotUploads} stored`);
    if (rel.maxSnapshotGzip > SNAPSHOT_MAX_COMPRESSED_BYTES) failures.push(`a stored snapshot exceeded the compressed cap`);
  }
  const maxRaw = Math.max(0, ...r.seats.map((s) => s.maxRaw));
  const maxGzip = Math.max(0, ...r.seats.map((s) => s.maxGzip));
  if (maxRaw > 0) {
    lines.push(line('largest world encoded, raw', maxRaw, SNAPSHOT_MAX_RAW_BYTES, ' B'));
    lines.push(line('largest world encoded, gzip', maxGzip, SNAPSHOT_MAX_COMPRESSED_BYTES, ' B'));
    if (maxRaw > SNAPSHOT_MAX_RAW_BYTES) failures.push(`a world encoded to ${maxRaw} B raw, over ${SNAPSHOT_MAX_RAW_BYTES}`);
    if (maxGzip > SNAPSHOT_MAX_COMPRESSED_BYTES) failures.push(`a world encoded to ${maxGzip} B gzip, over ${SNAPSHOT_MAX_COMPRESSED_BYTES}`);
  }
  const ents = Math.max(0, ...r.seats.map((s) => s.maxEntities));
  const capacity = a?.capacity ?? 0;
  if (capacity > 0) {
    lines.push(line('lifetime spawns (entity slots used)', ents, capacity));
    if (ents > capacity) failures.push(`lifetime spawns ${ents} exceed the capacity ${capacity}`);
  }
  const fields = Math.max(0, ...r.seats.map((s) => s.maxFlowFields));
  const cells = a?.cells ?? 0;
  if (cells > 0) {
    const allowed = restoreFieldBudget(cells);
    lines.push(`${line('flow-field pool high-water', fields, allowed)} (restore budget ${POOL_RESTORE_BUDGET_BYTES / 1048576} MiB at ${cells} cells, 5 bytes a cell; the pool's floor is 128)`);
    if (fields > allowed) failures.push(`the flow-field pool reached ${fields}, past the ${allowed} a snapshot restore allows`);
  }
  for (const s of r.seats) {
    const u = s.uploads;
    if (u !== null && (u.mismatch > 0 || u.refused > 0 || u.failed > 0)) failures.push(`seat ${s.seat} snapshot uploads: ${u.mismatch} mismatch, ${u.refused} refused, ${u.failed} failed`);
  }
  return { id, ok: failures.length === 0, failures, lines, fullCap, ticks };
}

export interface SoakVerdict {
  ok: boolean;
  failures: string[];
  rooms: RoomVerdict[];
  /** Rooms that ran to the cap, and the distinct maps among them. */
  fullCapRooms: number;
  fullCapMaps: string[];
  /** The concurrency bar: at least this many rooms at once, each to the cap, on this many maps. */
  bar: { rooms: number; maps: number };
}

/** The acceptance bar: 8 or more concurrent rooms to the full cap, on 3 maps. A smaller plan (a filtered run) cannot
 *  claim it and says so rather than fail. */
export const SOAK_BAR = { rooms: 8, maps: 3 } as const;

export function judgeSoak(readings: readonly RoomReading[], o: { capTicks: number | null; claim: boolean; realTime?: boolean }): SoakVerdict {
  const rooms = readings.map((r) => judgeRoom(r, o.capTicks, o.realTime ?? true));
  const failures = rooms.flatMap((v) => v.failures.map((f) => `${v.id}: ${f}`));
  const full = rooms.filter((v) => v.fullCap);
  const maps = [...new Set(readings.filter((_, i) => rooms[i].fullCap).map((r) => r.plan.map))];
  if (o.claim) {
    if (full.length < SOAK_BAR.rooms) failures.push(`only ${full.length} rooms ran to the cap, the bar is ${SOAK_BAR.rooms}`);
    if (maps.length < SOAK_BAR.maps) failures.push(`the full-cap rooms cover ${maps.length} maps, the bar is ${SOAK_BAR.maps}`);
  }
  return { ok: failures.length === 0, failures, rooms, fullCapRooms: full.length, fullCapMaps: maps, bar: { ...SOAK_BAR } };
}
