/**
 * The MatchRoom's rules with no I/O: every input is a function call, every
 * output an `Effect`. The Durable Object (`match-room.ts`) is a thin shell
 * over this so the rules test under node (spec §12). The frame LOG is not
 * held here: the DO keeps each `frame` effect (in batches, see
 * `match-room.ts`) and answers `log` from it; `seatJoin` asks for it through
 * `readLog`.
 */
import {
  canonicalOrder, cleanChat, FORFEIT_MS, isSnapshotTick, REPLAY_ALLOWANCE_MS, LOG_PART_CHARS, MAX_CMDS_PER_SEAT_PER_FRAME, matchCapTicksOf, maxLogCmdChars, PAUSE_MS, PAUSES_PER_SEAT, OVER_CLOSE_MS, snapshotEvery,
  type ClientMsg, type EndedReason, type Faction, type Frame, type MatchConfig, type OverResult, type RecordReason, type Seat, type ServerMsg, type Stamped, type SeatState,
} from '@lions/net';

import { PUBLIC_FACEOFF_MS, PUBLIC_NO_SHOW_MS } from './public-room';

export type RoomStatus = 'lobby' | 'running' | 'stalled' | 'ended';
export interface RoomSeat {
  seat: Seat; player: string; callsign: string; connected: boolean; ready: boolean;
  /** The newest tick the seat has acknowledged; -1 before any. */
  lastAck: number;
  lastSeenMs: number;
  nextSeq: number;
  /** When this seat's socket went, while it is disconnected; null while it is
   *  connected. Wall time, never reset by a pause or a stall (unlike
   *  `lastSeenMs`): the forfeit clock (`forfeitIfDue`) reads it. Persisted with
   *  `connected`, so an eviction does not restart the clock. */
  goneAtMs: number | null;
}
export interface RoomState {
  code: string; matchId: string; createdMs: number;
  status: RoomStatus;
  config: MatchConfig | null;
  seats: [RoomSeat | null, RoomSeat | null];
  /** The tick the NEXT frame will carry. */
  tick: number;
  pending: Stamped[];
  hashes: Record<number, [number | null, number | null]>;
  /** The newest tick whose hashes both seats have reported; -1 before any. Older hashes are replays. */
  lastHashTick: number;
  stall: { reason: 'behind' | 'gone'; seat: Seat } | null;
  endedReason: EndedReason | null;
  /** A player pause in force: who asked, and when the room resumes by itself. While set, no frames flow. */
  pause: { seat: Seat; untilMs: number } | null;
  /** Pauses each seat has left; spent when taken, not when it ends. */
  pausesLeft: [number, number];
  /** When each seat last chatted, for the rate limit; -1 (JSON-safe) before any. */
  lastChatMs: [number, number];
  /** The seat that gave the match up, once one has: by surrendering, by
   *  leaving mid-match (`bye`), or by forfeit (60 s disconnected). The name is
   *  older than the last two; a persisted room keeps it. */
  surrendered: Seat | null;
  /** The map id the lobby shows; '' until the room is given one (Task 3). */
  map: string;
  /** Each seat's faction, by seat (2026-10-14): what the host picked at
   *  `/create`, shown in the lobby and minted into the config. A room from
   *  before it, and every sandbox room, is the KDF mirror. */
  factions: [Faction, Faction];
  /** The tick each seat's sim decided the match on (`over`, L-1), -1 (JSON-safe) before it reports. First report only. */
  over: [number, number];
  /** The result each seat's FIRST `over` carried (A3), stored with `over[seat]`; null before it reports or from an old client. */
  overResults: [OverResult | null, OverResult | null];
  /** When `start` went out (status left `lobby`); null before, and read as `createdMs` for a room persisted before A3. */
  startedMs: number | null;
  /** The record was written (A3, Task 3.4): persisted, so an eviction never writes it twice. */
  recorded: boolean;
  /** When the room closes itself after the result (L-1, R-B26), once armed; null before. */
  closeAtMs: number | null;
  /** #559 F2: each seat's command budget, a token bucket (`CMD_BUDGET`), and when it was last topped up. */
  cmdTokens: [number, number];
  cmdTokensAtMs: [number, number];
  /** #559 H-1: characters of command JSON stamped into frames so far, against `logCmdCharsOf(room)`. */
  cmdChars: number;
  /** GH-3004: each seat's budget of frames that carry its commands (`FRAME_BUDGET`). Memory only in effect: a woken room
   *  starts each seat full (`revive`). */
  frameTokens: [number, number];
  /** GH-3004: each seat's sustained budget of frames that carry its commands (`FRAME_SUSTAIN`). Persisted with the state and
   *  restored on a revive, so a woken room does not hand a seat a fresh burst. */
  sustainTokens: [number, number];
  /** When the room ended, null while it lives: the room is wiped `PURGE_AFTER_MS` later (#559 H-1). */
  endedAtMs: number | null;
  /** Paced rounds (N4a task 6), all MEMORY ONLY: none is in `persistKey`, so the
   *  wait, `done` and the release cost zero rows. The newest round each seat has
   *  finished thinking about (`done`); -1 before any. */
  doneRound: [number, number];
  /** When the last frame of the newest closed round was minted; null before one, and after a wake. */
  roundClosedAtMs: number | null;
  /** The bot seat a round is waiting on, while it waits. */
  roundWait: Seat | null;
  /** GH-2958 part 2: the wall time each seat has held the match stalled (`heldBy`), pauses excluded, since the start.
   *  Persisted with the state whenever it is written, never a reason to write it, so an eviction can only lose the time
   *  charged since the last write (the room's safe direction: a seat is never charged twice). */
  stalledMs: [number, number];
  /** The same time in `STALL_BUCKET_MS` buckets `[bucket, ms]`, oldest first, kept only while the rule has a window
   *  (`StallRule.windowMs`), and only as far back as that window. */
  stallBuckets: [[number, number][], [number, number][]];
  /** When the clock last charged stalled time; null before the first tick and after a wake. */
  stallChargedAtMs: number | null;
  /** Why a `forfeit` ended the room: 'held' when it was the stall limit, null for a disconnect. */
  forfeitCause: 'held' | null;
  /** Whether each seat's battlefield has come up: true from its first ack of the match (from the ack that catches it up, if
   *  its socket dropped before that). Until then it is on its first load (`beginMatch`), and nobody is told it is loading the
   *  match AGAIN (`stallMsg`). Persisted with the state whenever it is written, never a reason to write it: a wake reads the
   *  rest from the tick (`revive`). */
  loaded: [boolean, boolean];
  /** The tick each seat rejoined at, while it is still replaying the log up to it (0 on its first load, which its first ack
   *  ends); null otherwise. Memory only: a woken room takes every seat as caught up (`revive`), so of these only a first
   *  load outlives a wake. */
  replayTo: [number | null, number | null];
  /** The stalled time each seat's first load and replays have spent of `StallRule.replayMs`, the one allowance for the whole
   *  match. Persisted with the state whenever it is written, like `stalledMs`. */
  replayUsedMs: [number, number];
  /** The frame slot (GH-2958 part 2): the seats held when the clock last left the room stalled, the time each has been
   *  charged (before the allowance) since that tick, and when that tick was. A stall costs the other seat the whole slot
   *  however early it ends, so each held seat is charged at least the slot at the next tick. Memory only. */
  slotHeld: Seat[];
  /** Whether each held seat was replaying (H1) when the slot began: what is left of the slot is its replay's too. */
  slotReplaying: [boolean, boolean];
  slotHeldMs: [number, number];
  lastClockMs: number | null;
  /** GH-2958 part 2 (the ruling of 23 Dec): when the room's present wait on each seat began, the first moment it was charged
   *  (`chargeSeat`), through a drop and a pause alike; null while the room is not waiting on it. `BREAK_SILENT_MS` into it,
   *  the wait is a break with its own `FORFEIT_MS` (`breakAtMs`). Memory only: a woken room takes every seat as caught up. */
  waitSinceMs: [number | null, number | null];
  /** Whether the other seat has been told (`dropped`) that this CONNECTED seat's wait became a break; a gone seat is told by
   *  `seatGone`. Memory only. */
  breakTold: [boolean, boolean];
  /** A rejoining seat's replay (text 4): the tick it loads from (a snapshot's, or 0), the newest tick it has acked since,
   *  and the whole percent the room last told (-1 before any). Memory only, like `replayTo`. */
  replayFrom: [number, number];
  replayAt: [number, number];
  replayTold: [number, number];
  /** Where a restarted room goes on from (GH-2958), until it mints its first new frame; null otherwise. The players may
   *  have been sent frames past it that were not saved yet: how far each had got is asked for once, here (`fillTo`).
   *  Persisted with the state, so a second restart before anybody is back still asks. */
  wokeAt: number | null;
}
export type Effect =
  | { kind: 'send'; to: Seat | 'all'; msg: ServerMsg }
  | { kind: 'frame'; frame: Frame }
  /** A second hello REPLACED this seat: its other sockets go, as replaced. */
  | { kind: 'close'; seat: Seat }
  /** The room is over: this seat's sockets close normally (L-1), not as replaced. */
  | { kind: 'shut'; seat: Seat }
  /** Both seats' hashes for a SNAPSHOT tick agreed, on `h` (a signed int32). The
   *  room keeps it in memory only: a snapshot upload for that tick is accepted
   *  only when its header's match digest is this value (snapshot S3). */
  | { kind: 'agreed'; tick: number; h: number };

/** One source for the ack cadence: the client's (`WsTransport`). */
export { ACK_EVERY } from '@lions/net';
export const STALL_BEHIND_TICKS = 40;
export const STALL_SILENT_MS = 2000;

/** GH-2958 part 2 (the lead's ruling, 23 Dec 2026): all the waits one seat causes in a match, breaks included, share two
 *  minutes; whoever uses them up loses. Every wait counts from its first moment, a drop's too; a pause never counts.
 *  Measured first (RL Old Mac, 23 Dec, 600 s a cell, one map): an honest seat on a poor network with one 10 s drop and one
 *  5 s hitch held it 12.3-12.8 s at 1x, 6x and 20x CPU throttle, about 1 s of it from the poor network itself; on a harsh
 *  network 36.4 s. */
export const STALL_LIMIT_MS = 120_000;
/** A wait on one seat that lasts this long is a break (the ruling: "a connection that goes silent counts as a break after
 *  10 s"), with its own `FORFEIT_MS` from then, as a drop has from the drop. Silent means the room is waiting on the seat,
 *  whatever else it sends. */
export const BREAK_SILENT_MS = 10_000;
/** Only the stalled time of the last `STALL_WINDOW_MS` counts; null counts the whole match (the ruling as it stands; a
 *  window is the manager's proposal to the lead, so the rule is written for both and this one constant chooses). */
export const STALL_WINDOW_MS: number | null = null;
/** A window counts whole buckets only, so it reads up to one bucket LESS than the truth, never more. */
export const STALL_BUCKET_MS = 10_000;
/** The most one clock tick charges: the clock runs every 50 ms, and a longer gap is the room's own (an eviction, a stopped
 *  clock), never the seat's, so it is not charged in full. */
export const STALL_CHARGE_CAP_MS = 250;
/** GH-2958 part 2, H1: a seat that rejoins (a reload, a reconnect) replays the log while the room waits on it, and that
 *  wait is not charged, up to this much over the whole MATCH (`@lions/net`'s, which the battlefield names); past it, a
 *  replay is charged like any stall, so reloading again and again cannot hold a match. The first load spends the same
 *  allowance (`beginMatch`): the clock starts when both seats are ready, while each browser still loads the battlefield.
 *  Sized from `net:rejoin-measure`, the worst reload a match allows: a reload at tick 28,800 with no snapshot (the full
 *  log), the browser seat throttled 6x on the low preset, 23 Dec 2026. Gone 0.8 s, then held behind 60.9 s in one stall
 *  (boot 6.6 s, replay 57.1 s at 505 ticks/s); the other seat frozen 61.0 s. One run. 60 s would be a coin toss for
 *  that seat; 120 s covers it with twice the room. So one seat can hold the other at most 120 s (its first load and its
 *  replays) + 120 s (the stall limit) in a match, and 3 x 90 s of pauses. A 20x seat replays far slower than that (under 48
 *  ticks/s): it is not covered. */
export { REPLAY_ALLOWANCE_MS };
/** L5: the count reaches storage on its own every `STALL_WRITE_STEP_MS` of it, up to the limit (`persistKey`). */
export const STALL_WRITE_STEP_MS = 10_000;
export interface StallRule { limitMs: number; windowMs: number | null; replayMs: number }
export const STALL_RULE: StallRule = { limitMs: STALL_LIMIT_MS, windowMs: STALL_WINDOW_MS, replayMs: REPLAY_ALLOWANCE_MS };
/** The least gap between two chat messages from one seat. */
export const CHAT_MIN_GAP_MS = 500;
export const ROOM_TTL_MS = 6 * 3600 * 1000;
/**
 * #559 F2: what one seat's orders may cost both sims. A frame carries at most
 * `MAX_CMDS_PER_SEAT_PER_FRAME` (4) of a seat's commands; more wait in
 * `pending` for the next frames, up to `MAX_PENDING_CMDS_PER_SEAT` (12), and
 * past that are dropped. Each accepted command spends one token of a bucket
 * that holds `CMD_BUDGET.burst` (20) and refills `CMD_BUDGET.perSecond` (20)
 * a second. A real player's heaviest burst is one right-click on a building
 * with a mixed selection -- demolish, garrison and attack-move, three
 * commands (`input/intents.ts`) -- plus a shift-queued order of the same
 * shape: six, which all run, four in the next frame and two 50 ms later.
 * Sustained, 20 a second is 1,200 orders a minute, several times a
 * professional's APM, where the old cap let a seat feed the sims 640.
 */
export const MAX_PENDING_CMDS_PER_SEAT = 12;
export const CMD_BUDGET = { burst: 20, perSecond: 20 } as const;
/**
 * #559 H-1: the most command JSON one room stores, both seats together. An
 * honest order is ~60 characters, so this is tens of thousands of orders --
 * hours of play -- while a seat stuffing every command with ids reaches it in
 * well under a minute. Past it the match is void, as a desync is: the room
 * will not store more, and a log the clients cannot all rejoin from is no
 * match. Empty frames are not counted; they are bounded by time (the TTL).
 *
 * This is the 25-minute cap's figure. A map with a longer match cap (`cap_minutes`, GH-913 L8: Rujm
 * Sawda's 35) stores proportionally more, `maxLogCmdChars`, so a heavy pair cannot void a long match.
 */
export const MAX_LOG_CMD_CHARS = 2_000_000;
/**
 * GH-3004: the room paces the frames that carry a seat's commands, because each such frame is one storage row written
 * (`match-room.ts`, R36). Two buckets a seat, this fast one and `FRAME_SUSTAIN`; each holds `burst` such frames and is refilled
 * by one on every minted tick that is a multiple of its `everyTicks` (on the minted tick, so a pause or a stall refills
 * nothing). While a seat holds a token of both, its waiting commands are stamped exactly as before; otherwise they stay in
 * `pending`, in order, and are stamped once it does. Nothing is refused or dropped by the pacing itself (the per-seat pending
 * cap, `MAX_PENDING_CMDS_PER_SEAT`, refuses past 12 waiting, as before), nothing ends a room, and every frame that carries
 * commands is written through as before: only WHEN a paced seat's commands are stamped changes.
 *  - Rate: while the sustained budget lasts, one frame every 4th tick (5 a second) carries `MAX_CMDS_PER_SEAT_PER_FRAME` (4)
 *    commands, 20 a second, which is `CMD_BUDGET.perSecond`; past it, one frame a second.
 *  - Delay: a paced seat's order waits for its next stamping tick: at most 3 ticks (150 ms) on the 4th-tick grid while 4 or
 *    fewer are waiting, at most 19 (950 ms) once its sustained budget is spent.
 *  - Two seats ordering on the same ticks share each frame; on different ticks each writes its own.
 *  - Burst: well above the order-carrying frames honest play makes (the order desk every machine player goes through, at
 *    its heaviest: 0.59 a second a seat on average, 19 in 30 s at most). A very fast human at 400 orders a minute keeps
 *    this burst for a full minute; at 200 a minute it never runs out.
 */
export const FRAME_BUDGET = { burst: 100, everyTicks: 4 } as const;
/**
 * GH-3004: each seat's sustained pace for the frames that carry its commands, on top of `FRAME_BUDGET`: a bucket of `burst`
 * such frames, refilled by one on every minted tick that is a multiple of `everyTicks` (one a second). A seat's commands are
 * stamped only while it holds a token of both buckets; otherwise they wait in `pending`, in order. It is a seat's own, so one
 * seat's orders never delay the other's. Nothing is refused or dropped by it beyond the existing per-seat pending cap, nothing
 * ends a room, and every frame that carries commands is written through as before.
 *  - Rate: past the burst, one command frame a second a seat, carrying everything the seat has waiting (up to
 *    `MAX_PENDING_CMDS_PER_SEAT`), so the pace itself never costs an order.
 *  - Burst: honest play makes at most about 0.6 such frames a second a seat, sustained over 30 s, below the refill, so it never
 *    draws the burst down. A player at 120 orders a minute, each on its own tick, keeps it for about 10 minutes of nonstop
 *    orders; at 400 a minute, about 2.
 *  - The refill must not go up: the day's room count is sized on one a second with this burst.
 */
export const FRAME_SUSTAIN = { burst: 600, everyTicks: 20 } as const;

/** GH-3004: each seat's `FRAME_SUSTAIN` tokens as they stood before minting tick `nextTick`, replayed from the stored log (every
 *  frame that carried commands was written through, R36, so the log is the truth for them). A woken room takes this, not a
 *  fresh bucket: the state's own copy dates from its last lifecycle write. */
export function sustainOf(frames: readonly Frame[], nextTick: number): [number, number] {
  const spent = new Map<number, [boolean, boolean]>();
  for (const f of frames) {
    if (f.cmds.length === 0) continue;
    spent.set(f.tick, [f.cmds.some((c) => c.seat === 0), f.cmds.some((c) => c.seat === 1)]);
  }
  const tokens: [number, number] = [FRAME_SUSTAIN.burst, FRAME_SUSTAIN.burst];
  for (let t = 0; t < nextTick; t++) {
    if (t % FRAME_SUSTAIN.everyTicks === 0) for (const seat of [0, 1] as const) tokens[seat] = Math.min(FRAME_SUSTAIN.burst, tokens[seat] + 1);
    const by = spent.get(t);
    if (by) for (const seat of [0, 1] as const) if (by[seat]) tokens[seat] -= 1;
  }
  return tokens;
}

/** The command JSON characters this room may store: `MAX_LOG_CMD_CHARS` scaled by its map's match cap. */
export function logCmdCharsOf(st: Pick<RoomState, 'map' | 'config'>): number {
  return maxLogCmdChars(st.config ?? st.map, MAX_LOG_CMD_CHARS);
}
/**
 * GH-3004: the room ends this many MINTED ticks (60 s) after its match cap, unless its own close is already armed. The seats
 * decide a match at the cap on a hash tick (`decideOnHashTick`: at most 20 ticks on), a seat at most `STALL_BEHIND_TICKS` (40)
 * behind before the room stalls (and a stall mints nothing), so `over` reaches the room within about 60 ticks of the cap plus
 * the network: the margin is twenty times that. A pause or a stall mints no tick, so neither shortens a match.
 */
export const CAP_MARGIN_TICKS = 1_200;

/** The minted tick a room ends at: its config's match cap (`matchCapTicksOf`: the map's `cap_minutes`, 30 in a flag set-up
 *  room, else 25 minutes; the config is the room's own, minted at the start, never a seat's message), plus `CAP_MARGIN_TICKS`. */
export function roomEndTick(config: MatchConfig): number {
  return matchCapTicksOf(config) + CAP_MARGIN_TICKS;
}

/** The clock's period in a deployed room, in ms (20 Hz). The local relay may run another (`MatchRoomOptions.tickMs`). */
export const TICK_MS = 50;
/** GH-2958 part 2 (the manager, 24 Dec 2026): how long a room may stay a lobby. A lobby is not a match: nothing is lost when
 *  it ends, and the host makes another room. */
export const LOBBY_MAX_MS = 30 * 60_000;
/** Above everything the rules let both seats spend (`matchWallMs`): time that holds a match and that no seat is charged
 *  for. A clock that runs late (it mints one tick a call and never catches up: 5% late over a 35-minute match is 1.4
 *  minutes), a gap the stall charge caps at `STALL_CHARGE_CAP_MS`, both seats gone at once (a deploy drops every socket),
 *  an eviction until the watchdog brings the clock back. */
export const WALL_SLACK_MS = 10 * 60_000;
/** What a room's end is measured in: its clock's period, and a paced room's share of round waits (`roundGate` waits are
 *  charged to no one). */
export interface RoomClock { readonly tickMs: number; readonly pacedWaitMs: number }
/** A deployed room's: the 50 ms clock, and no share of round waits: no client of the deployed game makes a paced room, so
 *  one there ends with a realtime room. The arena plays paced rooms on the local relay,
 *  which raises the share to the TTL (`MatchRoomOptions.pacedWaitMs`), so its models think as long as before. */
export const DEPLOYED_CLOCK: RoomClock = { tickMs: TICK_MS, pacedWaitMs: 0 };

/** GH-2958 part 2 (the manager, 24 Dec 2026): the longest a started match may stay up, from its start. It is every minute the
 *  rules give both seats together, so an honest match always ends on its own first: the minted ticks to the room's own end
 *  (`roomEndTick`, at the clock's `tickMs` a tick), both seats' pauses, both seats' two minutes of waits (`STALL_LIMIT_MS`)
 *  and of loading, the first load and reloads together (`REPLAY_ALLOWANCE_MS`), `WALL_SLACK_MS`, and in a paced room the
 *  clock's `pacedWaitMs`. Past it the match is void: no result, and no seat named. */
export function matchWallMs(config: MatchConfig, clock: RoomClock = DEPLOYED_CLOCK): number {
  const waits = 2 * PAUSES_PER_SEAT * PAUSE_MS + 2 * STALL_LIMIT_MS + 2 * REPLAY_ALLOWANCE_MS + WALL_SLACK_MS;
  return roomEndTick(config) * clock.tickMs + waits + (config.pace.kind === 'paced' ? clock.pacedWaitMs : 0);
}

/** When the room ends whatever its seats do: a lobby `LOBBY_MAX_MS` after it was made, a started match `matchWallMs` after
 *  its start, and either no later than `ROOM_TTL_MS`. A match whose close is armed is left to its close (`OVER_CLOSE_MS`). */
export function roomDeadlineMs(st: RoomState, clock: RoomClock = DEPLOYED_CLOCK): number {
  const ttl = st.createdMs + ROOM_TTL_MS;
  if (st.status === 'lobby') return Math.min(ttl, st.createdMs + LOBBY_MAX_MS);
  if (st.closeAtMs !== null || st.config === null) return ttl;
  return Math.min(ttl, (st.startedMs ?? st.createdMs) + matchWallMs(st.config, clock));
}

/** Hash ticks only one seat has reported, kept at most this many (forged ticks cannot grow the table). */
const MAX_OPEN_HASHES = 16;

export function createRoom(code: string, matchId: string, nowMs: number, map = '', factions: [Faction, Faction] = ['kdf', 'kdf']): RoomState {
  return { code, matchId, createdMs: nowMs, status: 'lobby', config: null, seats: [null, null], tick: 0, pending: [], hashes: {}, lastHashTick: -1, stall: null, endedReason: null, pause: null, pausesLeft: [PAUSES_PER_SEAT, PAUSES_PER_SEAT], lastChatMs: [-1, -1], surrendered: null, map, factions, over: [-1, -1], overResults: [null, null], startedMs: null, recorded: false, closeAtMs: null, cmdTokens: [CMD_BUDGET.burst, CMD_BUDGET.burst], cmdTokensAtMs: [nowMs, nowMs], cmdChars: 0, frameTokens: [FRAME_BUDGET.burst, FRAME_BUDGET.burst], sustainTokens: [FRAME_SUSTAIN.burst, FRAME_SUSTAIN.burst], endedAtMs: null, doneRound: [-1, -1], roundClosedAtMs: null, roundWait: null, stalledMs: [0, 0], stallBuckets: [[], []], stallChargedAtMs: null, forfeitCause: null, loaded: [false, false], replayTo: [null, null], replayUsedMs: [0, 0], slotHeld: [], slotReplaying: [false, false], slotHeldMs: [0, 0], lastClockMs: null, waitSinceMs: [null, null], breakTold: [false, false], replayFrom: [0, 0], replayAt: [-1, -1], replayTold: [-1, -1], wokeAt: null };
}

/** Every way a room ends goes through here, so the end is dated (#559 H-1). */
function endRoom(st: RoomState, reason: EndedReason, nowMs: number): void {
  st.status = 'ended';
  st.endedReason = reason;
  st.endedAtMs = nowMs;
}

const seatStates = (st: RoomState): SeatState[] =>
  st.seats.flatMap((s) => (s ? [{ seat: s.seat, callsign: s.callsign, connected: s.connected, ready: s.ready }] : []));

export function lobbyMsg(st: RoomState, you: Seat): ServerMsg {
  return { t: 'lobby', config: st.config, seats: seatStates(st), you, map: st.map, factions: st.factions };
}

/** What a seat is told when the room is over (also to a socket that arrives after it ended):
 *  a surrender names who surrendered. */
export function endedMsg(st: RoomState): ServerMsg {
  const reason = st.endedReason;
  if (reason === 'forfeit' && st.surrendered !== null && st.forfeitCause === 'held') return { t: 'ended', reason, seat: st.surrendered, cause: 'held' };
  if ((reason === 'surrender' || reason === 'forfeit' || reason === 'left') && st.surrendered !== null) return { t: 'ended', reason, seat: st.surrendered };
  // A surrender or a forfeit always names its seat; one that somehow does not reads as expired.
  return { t: 'ended', reason: reason === null || reason === 'surrender' || reason === 'forfeit' ? 'expired' : reason };
}

/** Whether a disconnect can forfeit this match now (the lead's ruling,
 *  2026-10-13): a versus match that has started and not ended, whose result
 *  is not already settled. Once the close is armed (L-1) the sims have
 *  decided it and nobody forfeits a decided match. A sandbox room (both seats
 *  on one side) has no winner to name, so its seats only stall it, as before. */
function forfeitApplies(st: RoomState): boolean {
  return (st.status === 'running' || st.status === 'stalled') && st.config?.mode === 'versus' && st.closeAtMs === null;
}

/** When `seat`'s present break began, its `FORFEIT_MS` running from there, or null when it has none (GH-2958 part 2, the
 *  ruling of 23 Dec): a drop is a break from the drop, and a wait on the seat is one `BREAK_SILENT_MS` into it, whichever
 *  came first, so going silent and then dropping cannot start the clock again. A future time for a wait not yet that old. */
export function breakAtMs(st: RoomState, seat: Seat): number | null {
  const s = st.seats[seat];
  if (s === null) return null;
  const wait = st.waitSinceMs[seat];
  // A pause holds a wait's clock still (`endPause` moves it on by the pause), so no wait reaches its break during one.
  const silent = wait === null || st.pause !== null ? null : wait + BREAK_SILENT_MS;
  if (s.goneAtMs === null) return silent;
  return silent === null ? s.goneAtMs : Math.min(s.goneAtMs, silent);
}

/** How long `seat` has before it loses, if the room keeps waiting on it: what is left of its break or of the match's two
 *  minutes, whichever is less. What the other seat is shown (`dropped`). */
function timeLeftMs(st: RoomState, seat: Seat, nowMs: number, rule: StallRule): number {
  const at = breakAtMs(st, seat);
  const pool = rule.limitMs - stalledFor(st, seat, nowMs, rule);
  return Math.max(0, Math.min(at === null ? pool : at + FORFEIT_MS - nowMs, pool));
}

/** When the first seat on a break forfeits, or null when no clock runs. */
export function forfeitDueAt(st: RoomState): number | null {
  if (!forfeitApplies(st)) return null;
  let at: number | null = null;
  for (const seat of [0, 1] as const) {
    const from = breakAtMs(st, seat);
    if (from === null) continue;
    const due = from + FORFEIT_MS;
    if (at === null || due < at) at = due;
  }
  return at;
}

/** A seat disconnected for `FORFEIT_MS` of wall time loses: the room ends
 *  `forfeit`, naming it, and the other seat wins. A pause does not stop the
 *  clock -- it reads `goneAtMs`, which nothing but a reconnect clears -- so a
 *  pause cannot shelter a dropped player. Both seats gone: the one gone LONGER
 *  loses, since it is the first to reach the limit while the other is still
 *  inside it; both gone at the same instant (a deploy that dropped every
 *  socket, `reconcileSockets`) names no loser and voids the match. The answer
 *  does not depend on when it is asked, as long as no reconnect came between:
 *  the DO asks before any hello (`begin`), so a seat reconnecting after the
 *  limit is told it lost rather than cancelling it. The clock asks it every
 *  tick, and the alarm is aimed at it when no clock runs (`alarmFor`). */
export function forfeitIfDue(st: RoomState, nowMs: number): Effect[] {
  const due = forfeitDueAt(st);
  if (due === null || nowMs < due) return [];
  const breaks = ([0, 1] as const).flatMap((seat) => { const at = breakAtMs(st, seat); return at === null ? [] : [{ seat, at }]; })
    .sort((a, b) => a.at - b.at);
  const [first, second] = breaks;
  if (first === undefined) return [];
  st.stall = null;
  st.pause = null;
  st.pending = [];
  if (second !== undefined && second.at === first.at) {
    endRoom(st, 'void', nowMs);
    return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'void' } }];
  }
  endRoom(st, 'forfeit', nowMs);
  st.surrendered = first.seat;
  return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'forfeit', seat: first.seat } }];
}

/** The clock's reading of the breaks (GH-2958 part 2): a seat the room no longer waits on has no wait (and the other seat is
 *  told it is back, if it was told of a break); a connected seat whose wait has lasted `BREAK_SILENT_MS` is on a break, and
 *  the other seat is told once, with the time it has left. A pause changes neither: it does not stop a break's clock. */
function trackBreaks(st: RoomState, nowMs: number, rule: StallRule): Effect[] {
  if (st.pause !== null) return [];
  const held = heldBy(st);
  const out: Effect[] = [];
  for (const seat of [0, 1] as const) {
    const other: Seat = seat === 0 ? 1 : 0;
    if (!held.includes(seat)) {
      st.waitSinceMs[seat] = null;
      if (st.breakTold[seat]) { st.breakTold[seat] = false; out.push({ kind: 'send', to: other, msg: { t: 'back', seat } }); }
      continue;
    }
    const s = st.seats[seat];
    const at = breakAtMs(st, seat);
    if (s !== null && s.connected && !st.breakTold[seat] && at !== null && nowMs >= at) {
      st.breakTold[seat] = true;
      out.push({ kind: 'send', to: other, msg: { t: 'dropped', seat, remainingMs: timeLeftMs(st, seat, nowMs, rule) } });
    }
  }
  return out;
}

/** The seats holding the match stalled now: none unless it is a versus match the forfeit can still end, stalled with no
 *  pause in force. The seat the stall names, every other seat too far behind to run on its own, so the order `stallFor`
 *  reads the seats in never decides who is charged, and every disconnected seat: the ruling of 23 Dec counts a break into
 *  the two minutes too, from its first moment (a reconnect cancels only the break's own `FORFEIT_MS`). */
export function heldBy(st: RoomState): Seat[] {
  if (st.status !== 'stalled' || st.pause !== null || st.stall === null || !forfeitApplies(st)) return [];
  const out: Seat[] = [];
  for (const s of st.seats) {
    if (s === null) continue;
    // A seat that has reported the end has stopped running frames, as an honest client does: never charged.
    if (st.over[s.seat] >= 0) continue;
    // (A seat that runs past the other's reported end is never charged here: that is a contradiction, and the ack that
    // shows it voids the match. Charging it let a forged report put the blame on the honest seat.)
    if (!s.connected || s.seat === st.stall.seat || st.tick - 1 - s.lastAck >= STALL_BEHIND_TICKS) out.push(s.seat);
  }
  return out;
}

/** The clock's charge: the time since the last tick, capped (`STALL_CHARGE_CAP_MS`), to every seat holding the match. */
export function chargeStalls(st: RoomState, nowMs: number, rule: StallRule = STALL_RULE): void {
  const last = st.stallChargedAtMs;
  st.stallChargedAtMs = nowMs;
  if (last === null) return;
  const dt = Math.min(Math.max(0, nowMs - last), STALL_CHARGE_CAP_MS);
  if (dt === 0) return;
  for (const seat of heldBy(st)) chargeSeat(st, seat, dt, nowMs, rule);
}

/** `ms` of holding to `seat`: the replay allowance first while it replays (H1), then the count. */
function chargeSeat(st: RoomState, seat: Seat, ms: number, nowMs: number, rule: StallRule, replaying = st.replayTo[seat] !== null): void {
  st.slotHeldMs[seat] += ms;
  {
    let charge = ms;
    // A seat still replaying to the tick it rejoined at spends the match's replay allowance first (H1).
    if (replaying) {
      const free = Math.min(charge, Math.max(0, rule.replayMs - st.replayUsedMs[seat]));
      st.replayUsedMs[seat] += free;
      charge -= free;
    }
    if (charge === 0) return;
    // The wait on this seat begins at its first charged moment (a replay inside the allowance is no wait).
    if (st.waitSinceMs[seat] === null) st.waitSinceMs[seat] = nowMs - charge;
    st.stalledMs[seat] += charge;
    if (rule.windowMs === null) return;
    const buckets = st.stallBuckets[seat];
    const at = Math.floor(nowMs / STALL_BUCKET_MS);
    const lastBucket = buckets[buckets.length - 1];
    if (lastBucket !== undefined && lastBucket[0] === at) lastBucket[1] += charge;
    else buckets.push([at, charge]);
    // Only what the window can still count is kept.
    const oldest = Math.ceil((nowMs - rule.windowMs) / STALL_BUCKET_MS);
    while (buckets.length > 0 && (buckets[0]?.[0] ?? oldest) < oldest) buckets.shift();
  }
}

/** The clock's floor: each seat the previous tick left holding the room is charged at least the whole slot since then
 *  (capped like the clock's charge), whenever in it the stall ended. Then the slot starts again. */
function chargeSlot(st: RoomState, nowMs: number, rule: StallRule): void {
  const prev = st.lastClockMs;
  st.lastClockMs = nowMs;
  if (prev !== null && st.pause === null && forfeitApplies(st)) {
    const slot = Math.min(Math.max(0, nowMs - prev), STALL_CHARGE_CAP_MS);
    for (const seat of st.slotHeld) {
      const s = st.seats[seat];
      if (s === null || st.over[seat] >= 0) continue;
      const short = slot - st.slotHeldMs[seat];
      if (short > 0) chargeSeat(st, seat, short, nowMs, rule, st.slotReplaying[seat] || st.replayTo[seat] !== null);
    }
  }
  st.slotHeld = [];
  st.slotReplaying = [false, false];
  st.slotHeldMs = [0, 0];
}

/** The stalled time that counts against `seat` now: the whole match, or the whole buckets inside the window. */
export function stalledFor(st: RoomState, seat: Seat, nowMs: number, rule: StallRule = STALL_RULE): number {
  if (rule.windowMs === null) return st.stalledMs[seat];
  const oldest = Math.ceil((nowMs - rule.windowMs) / STALL_BUCKET_MS);
  return st.stallBuckets[seat].reduce((n, [b, ms]) => (b >= oldest ? n + ms : n), 0);
}

/** A seat that has held the match for the limit loses by forfeit, as a disconnect does, naming it, with the cause 'held'.
 *  Both at once (both held it the same time) names no loser and voids the match. */
export function stallForfeitIfDue(st: RoomState, nowMs: number, rule: StallRule = STALL_RULE): Effect[] {
  if (!forfeitApplies(st)) return [];
  const over = ([0, 1] as const).filter((s) => st.seats[s] !== null && stalledFor(st, s, nowMs, rule) >= rule.limitMs);
  const first = over[0];
  if (first === undefined) return [];
  st.stall = null;
  st.pause = null;
  st.pending = [];
  if (over.length === 2) {
    endRoom(st, 'void', nowMs);
    return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'void' } }];
  }
  endRoom(st, 'forfeit', nowMs);
  st.surrendered = first;
  st.forfeitCause = 'held';
  return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'forfeit', seat: first, cause: 'held' } }];
}

/** Each seat on a break, a drop or a wait told as one, with the time it has left: what a rejoining seat is told. */
function droppedMsgs(st: RoomState, nowMs: number, rule: StallRule): ServerMsg[] {
  if (!forfeitApplies(st)) return [];
  return st.seats.flatMap((s) => (s !== null && (s.goneAtMs !== null || st.breakTold[s.seat])
    ? [{ t: 'dropped', seat: s.seat, remainingMs: timeLeftMs(st, s.seat, nowMs, rule) } satisfies ServerMsg]
    : []));
}

/** A verified hello. A second hello for an occupied seat REPLACES it (the
 *  reconnect path, spec §3.5); `readLog` supplies the frames for it. */
export function seatJoin(st: RoomState, seat: Seat, player: string, callsign: string, nowMs: number, readLog: () => Frame[] = () => [], from?: number, rule: StallRule = STALL_RULE): Effect[] {
  const prior = st.seats[seat];
  // GH-2958 part 2 (H1): the stall up to now is charged as it stood; from now this seat replays the log to the current tick,
  // and the room's wait for that comes out of the match's replay allowance (`chargeStalls`) until its ack reaches it.
  if (prior && (st.status === 'running' || st.status === 'stalled')) {
    if (st.status === 'stalled') chargeStalls(st, nowMs, rule);
    st.replayTo[seat] = st.tick;
    // Text 4: how far it has loaded is told from the tick it loads from (a snapshot's, or the start).
    st.replayFrom[seat] = from ?? 0;
    st.replayAt[seat] = (from ?? 0) - 1;
    st.replayTold[seat] = -1;
  }
  // A rejoin cancels the break it ends, a drop's or a wait's (the lead's ruling, 2026-10-13, kept on 23 Dec): the time it
  // held the match stays counted. The other seat was told of a wait's break; a drop's is answered by `back` below.
  const toldWait = prior !== null && prior.connected && st.breakTold[seat];
  st.waitSinceMs[seat] = null;
  st.breakTold[seat] = false;
  st.seats[seat] = { seat, player, callsign, connected: true, ready: prior?.ready ?? false, lastAck: prior?.lastAck ?? -1, lastSeenMs: nowMs, nextSeq: prior?.nextSeq ?? 0, goneAtMs: null };
  const out: Effect[] = [];
  if (prior && prior.connected) out.push({ kind: 'close', seat });
  // A reconnect inside `FORFEIT_MS` cancels the forfeit completely (the
  // caller has already asked `forfeitIfDue`, so a later one ended the room).
  if ((toldWait || (prior && !prior.connected && prior.goneAtMs !== null)) && forfeitApplies(st)) out.push({ kind: 'send', to: 'all', msg: { t: 'back', seat } });
  // #559 L-1: a close armed by the lone-report rule (one `over`, the other seat
  // gone) is disarmed when that seat comes back: it is here to report its own
  // result now, and one seat's early `over` plus a one-second blip of the
  // other must not end a match. Two equal reports stay armed.
  if (prior && !prior.connected && st.closeAtMs !== null && !(st.over[0] >= 0 && st.over[0] === st.over[1])) st.closeAtMs = null;
  if (st.status === 'lobby') {
    out.push({ kind: 'send', to: 'all', msg: lobbyMsg(st, 0) });   // the DO rewrites `you` per socket
  } else if (st.config) {
    for (const msg of logParts(st.config, readLog(), LOG_PART_CHARS, from)) out.push({ kind: 'send', to: seat, msg });
    // The log makes the client live; a pause in force must be told again.
    if (st.pause !== null) out.push({ kind: 'send', to: seat, msg: pausedMsg(st, nowMs, st.pause) });
    // ...and so must the other seat's forfeit clock, if it is gone.
    for (const msg of droppedMsgs(st, nowMs, rule)) out.push({ kind: 'send', to: seat, msg });
    out.push(...recheckStall(st, nowMs, true, rule));
  }
  return out;
}

/** A rejoin's log as `log` messages of at most `maxChars` characters of
 *  frames each (#559 H-1), in tick order; one part for a short log, and one
 *  (empty) part for a match that has minted nothing. A single frame larger
 *  than `maxChars` goes alone rather than being split. A `from` (the hello's,
 *  snapshot S3) is echoed on every part, so a client can tell a log trimmed
 *  to start there from a full one; the caller passes only the frames from it. */
export function logParts(config: MatchConfig, frames: readonly Frame[], maxChars = LOG_PART_CHARS, from?: number): Extract<ServerMsg, { t: 'log' }>[] {
  const runs: Frame[][] = [[]];
  let used = 0;
  for (const f of frames) {
    const size = JSON.stringify(f).length + 1;
    const run = runs[runs.length - 1];
    if (run.length > 0 && used + size > maxChars) { runs.push([f]); used = size; } else { run.push(f); used += size; }
  }
  return runs.map((run, part) => ({ t: 'log', config, frames: run, part, parts: runs.length, ...(from === undefined ? {} : { from }) }));
}

export function pausedMsg(st: RoomState, nowMs: number, pause: { seat: Seat; untilMs: number }): ServerMsg {
  return { t: 'paused', seat: pause.seat, remainingMs: Math.max(0, pause.untilMs - nowMs), pausesLeft: [st.pausesLeft[0], st.pausesLeft[1]] };
}

/** A pause is a stall with a reason, ended by its owner or by the clock. */
function endPause(st: RoomState, nowMs: number): Effect[] {
  // GH-2958 part 2: a pause never counts, and a wait's clock stood still through it: the wait resumes where it was.
  const paused = Math.max(0, nowMs - (st.pause === null ? nowMs : st.pause.untilMs - PAUSE_MS));
  for (const w of [0, 1] as const) { const since = st.waitSinceMs[w]; if (since !== null) st.waitSinceMs[w] = since + paused; }
  st.pause = null;
  // A pause is not silence: every seat's clock of silence restarts now.
  for (const s of st.seats) if (s) s.lastSeenMs = nowMs;
  st.status = 'running';
  st.stall = null;
  st.roundWait = null;   // the resume told clients the room runs: a wait still in force is announced again
  return [{ kind: 'send', to: 'all', msg: { t: 'resume' } }, ...recheckStall(st, nowMs)];
}

export function seatGone(st: RoomState, seat: Seat, nowMs: number, rule: StallRule = STALL_RULE): Effect[] {
  const s = st.seats[seat];
  if (!s) return [];
  // GH-2958 part 2: the stall up to the drop is charged as it stood; from the drop this seat is on the disconnect clock.
  if (s.connected && st.status === 'stalled') chargeStalls(st, nowMs, rule);
  // The first close dates the drop: a second one (a stray socket) does not restart the clock.
  if (s.connected || s.goneAtMs === null) s.goneAtMs = nowMs;
  s.connected = false;
  st.breakTold[seat] = false;   // the drop is told below, with the same clock
  // A replay a drop cuts short is over: the drop is a break, counted as one, and a reconnect starts a replay of its own.
  st.replayTo[seat] = null;
  st.replayTold[seat] = -1;
  s.lastSeenMs = nowMs;
  if (st.status === 'lobby') return [{ kind: 'send', to: 'all', msg: lobbyMsg(st, 0) }];
  armClose(st, nowMs);   // a seat that goes after the other reported the result
  const out: Effect[] = [];
  if (forfeitApplies(st)) out.push({ kind: 'send', to: 'all', msg: { t: 'dropped', seat, remainingMs: timeLeftMs(st, seat, nowMs, rule) } });
  out.push(...recheckStall(st, nowMs, true, rule));
  return out;
}

/** Arms the room's own close (L-1, R-B26) once the result is settled: both
 *  seats reported the SAME `over` tick, or one did and the other seat is not
 *  connected (it may never come back to say so). Two different ticks arm
 *  nothing: the seats diverged, and the hash comparison voids that match.
 *  A lone-report arming is cleared if the absent seat rejoins (#559 L-1,
 *  `seatJoin`), and armed again -- from then -- when it reports or goes. */
function armClose(st: RoomState, nowMs: number): void {
  if (st.closeAtMs !== null || (st.status !== 'running' && st.status !== 'stalled')) return;
  // Two reports that disagree stay unarmed for good: a seat that then goes
  // must not let the lone-report rule below rescue the disagreement.
  if (st.over[0] >= 0 && st.over[1] >= 0 && st.over[0] !== st.over[1]) return;
  const settled = ([0, 1] as const).some((seat) => {
    const tick = st.over[seat];
    if (tick < 0) return false;
    const other = seat === 0 ? 1 : 0;
    return st.over[other] === tick || st.seats[other]?.connected !== true;
  });
  if (settled) st.closeAtMs = nowMs + OVER_CLOSE_MS;
}

/** The room's own close, once its deadline has come (L-1): `ended over` to
 *  both seats, and their sockets closed normally. Ended, the room runs no
 *  clock and no alarm and writes nothing more (`match-room.ts`). The clock
 *  asks this first, before a pause or a stall can hold it, and so does the
 *  alarm, for a room whose clock is not running. */
export function closeIfDue(st: RoomState, nowMs: number): Effect[] {
  if ((st.status !== 'running' && st.status !== 'stalled') || st.closeAtMs === null || nowMs < st.closeAtMs) return [];
  endRoom(st, 'over', nowMs);
  st.stall = null;
  st.pause = null;
  return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'over' } }, { kind: 'shut', seat: 0 }, { kind: 'shut', seat: 1 }];
}

/** GH-687 slice 1 (casual queue design §5.3): the seats of a PUBLIC room that have not said `hello`. */
export const missingSeats = (st: RoomState): (0 | 1)[] => ([0, 1] as const).filter((i) => st.seats[i] === null);

/** A public room's no-show (§5.3): a lobby with a seat that has not said `hello` `PUBLIC_NO_SHOW_MS` after the room was
 *  made ends `expired`, both sockets closed. A room whose seats are both in is never a no-show (its face-off runs). */
export function publicNoShow(st: RoomState, nowMs: number): Effect[] {
  if (st.status !== 'lobby' || missingSeats(st).length === 0 || nowMs < st.createdMs + PUBLIC_NO_SHOW_MS) return [];
  endRoom(st, 'expired', nowMs);
  return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'expired' } }, { kind: 'shut', seat: 0 }, { kind: 'shut', seat: 1 }];
}

/** The match starts now, by either way a room starts one. Silence is measured from here, not from the lobby, and each seat is
 *  on its first load: its browser still loads the battlefield, and the room's wait for that comes out of the seat's one
 *  allowance, as a reload's does, until its first ack. */
function beginMatch(st: RoomState, nowMs: number, config: MatchConfig): Effect[] {
  st.config = config;
  st.status = 'running';
  st.startedMs = nowMs;
  st.replayTo = [0, 0];
  st.loaded = [false, false];   // a lobby stored before this field was kept wakes with both seats taken as loaded
  for (const seatState of st.seats) if (seatState) seatState.lastSeenMs = nowMs;
  return [{ kind: 'send', to: 'all', msg: { t: 'start', config } }];
}

/** The face-off's end (§5.3): both seats have said `hello` and `faceoffAtMs + PUBLIC_FACEOFF_MS` has come, so the match
 *  starts as a Ready by both would start it. No seat sends anything: the lobby is read-only. */
export function publicStart(st: RoomState, faceoffAtMs: number | undefined, nowMs: number, mintConfig: () => MatchConfig): Effect[] {
  if (st.status !== 'lobby' || faceoffAtMs === undefined || missingSeats(st).length > 0 || nowMs < faceoffAtMs + PUBLIC_FACEOFF_MS) return [];
  return beginMatch(st, nowMs, mintConfig());
}

/** When a public lobby next needs the alarm: the face-off's end once both seats are in, else the no-show deadline. */
export function publicDueAt(st: RoomState, faceoffAtMs: number | undefined): number {
  return missingSeats(st).length === 0 && faceoffAtMs !== undefined ? faceoffAtMs + PUBLIC_FACEOFF_MS : st.createdMs + PUBLIC_NO_SHOW_MS;
}

export function seatMessage(st: RoomState, seat: Seat, msg: ClientMsg, nowMs: number, mintConfig: () => MatchConfig, rule: StallRule = STALL_RULE): Effect[] {
  const s = st.seats[seat];
  if (!s) return [];
  s.lastSeenMs = nowMs;
  switch (msg.t) {
    case 'hello': return [];   // handled by the DO before seatJoin
    // N4a: the DO relays a seat's advisor message to that seat's advisor socket
    // (`match-room.ts`); the room's state takes nothing from it, so it writes nothing.
    case 'advisor': return [];
    case 'done': {
      // Only a bot seat in a paced room, and only for a round that has CLOSED:
      // a `done` for the round still being minted must not pre-release the next.
      const pace = pacedOf(st);
      if (pace === null || st.config?.seats[seat].kind !== 'bot') return [];
      if (msg.round > Math.floor(st.tick / pace.roundTicks) - 1 || msg.round <= st.doneRound[seat]) return [];
      st.doneRound[seat] = msg.round;
      return [];
    }
    case 'ready': {
      if (st.status !== 'lobby') return [];
      s.ready = true;
      const both = st.seats[0]?.ready && st.seats[1]?.ready && st.seats[0]?.connected && st.seats[1]?.connected;
      if (!both) return [{ kind: 'send', to: 'all', msg: lobbyMsg(st, 0) }];
      return beginMatch(st, nowMs, mintConfig());
    }
    case 'cmd': {
      if (st.status !== 'running' && st.status !== 'stalled') return [{ kind: 'send', to: seat, msg: { t: 'error', code: 'not_running' } }];
      // Orders wait while the match is paused, for both seats (L-2, R-B27): a cmd
      // that arrives under a pause -- one already in flight when it began
      // included -- is refused outright, never pending and never stamped into
      // any frame, so the seat that did not pause gets no planning time. It
      // takes no `nextSeq` either: the number only orders a seat's commands
      // within a frame, so a refusal leaves the next accepted one contiguous.
      // The sender is told (`cmdRefused`, to that seat alone): a cmd already in
      // flight when the pause began would otherwise vanish with no word -- the
      // client says why once per pause. A cmd accepted BEFORE the pause stays
      // pending and runs in the first frame after the resume; it was sent
      // before, and both seats get it alike.
      if (st.pause !== null) return [{ kind: 'send', to: seat, msg: { t: 'cmdRefused' } }];
      if (st.pending.filter((p) => p.seat === seat).length >= MAX_PENDING_CMDS_PER_SEAT) return [];
      if (!spendCmdToken(st, seat, nowMs)) return [];
      st.pending.push({ seat, seq: s.nextSeq++, cmd: msg.cmd });
      return [];
    }
    case 'ack': {
      // GH-2595: never past the last minted tick, as hash, over and done are bounded by `st.tick`. Clamped, not refused: after
      // a revive an honest client may have run past the restored tick. Unclamped, an ack far ahead hid the seat from the behind stall.
      const acked = Math.min(msg.tick, st.tick - 1);
      // GH-2958 part 2: the end contradicted. An honest sim decides on the same tick for both seats and stops there, so a
      // seat that acks past the tick the other reported as the end means one of the two is lying (or reported another
      // end), and the room cannot tell which: the match is void, as a wrong hash voids it. Read from the ack this seat
      // sent, never from a `lastAck` a wake took as caught up (`revive`). Two agreeing reports arm the close, and then
      // nothing voids (`forfeitApplies`).
      const reportedEnd = st.over[seat === 0 ? 1 : 0];
      if (reportedEnd >= 0 && acked > reportedEnd && forfeitApplies(st)) {
        endRoom(st, 'void', nowMs);
        st.stall = null;
        st.pause = null;
        st.pending = [];
        return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'void' } }];
      }
      if (acked > s.lastAck) s.lastAck = acked;
      // H1: a replay ends when the seat has acked the tick it rejoined at; the stall up to this ack was still its replay's.
      // The ack it sends, never `lastAck`: that keeps the seat's newest ack from before the rejoin, so a seat that reloaded
      // just after acking the newest frame ended its replay at its first ack, and the rest of it was charged.
      const replayTo = st.replayTo[seat];
      if (replayTo !== null && acked > st.replayAt[seat]) st.replayAt[seat] = acked;
      if (replayTo !== null && acked >= replayTo - 1) {
        if (st.status === 'stalled') chargeStalls(st, nowMs, rule);
        st.replayTo[seat] = null;
        st.replayTold[seat] = -1;
      }
      if (st.replayTo[seat] === null) st.loaded[seat] = true;   // it runs the room's frames: its first load is over
      // An ack can only END a stall. Starting one is the clock's decision (and
      // seatGone's), so a healthy seat's ack never races ahead of the metronome.
      const out = recheckStall(st, nowMs, false, rule);
      // Text 4: the room still waits on this seat's replay, which has loaded another `REPLAY_TOLD_STEP` percent.
      if (out.length === 0 && st.status === 'stalled' && st.stall?.seat === seat && st.replayTo[seat] !== null && st.loaded[seat]) {
        const pct = replayPct(st, seat);
        if (pct >= st.replayTold[seat] + REPLAY_TOLD_STEP) {
          st.replayTold[seat] = pct;
          out.push({ kind: 'send', to: 'all', msg: { t: 'stall', reason: st.stall.reason, seat, replay: pct } });
        }
      }
      return out;
    }
    case 'hash': {
      if (st.status !== 'running' && st.status !== 'stalled') return [];
      // A replay, or a tick the room has not minted (#559 M-2, L-2): no seat can
      // hash a frame that does not exist, so a far-future pair is a forgery that
      // would void the match and write a desync row from nothing.
      if (msg.tick < 0 || msg.tick <= st.lastHashTick || msg.tick >= st.tick) return [];
      const pair = st.hashes[msg.tick] ?? [null, null];
      pair[seat] = msg.h;
      st.hashes[msg.tick] = pair;
      const [a, b] = pair;
      if (a === null || b === null) {
        const open = Object.keys(st.hashes).map(Number);
        // Prune the HIGHEST: a forged far-future tick is what a flood adds,
        // and the honest comparison is always the lowest open tick.
        if (open.length > MAX_OPEN_HASHES) delete st.hashes[Math.max(...open)];
        return [];
      }
      st.lastHashTick = msg.tick;
      for (const k of Object.keys(st.hashes)) if (Number(k) <= st.lastHashTick) delete st.hashes[Number(k)];
      if (a === b) {
        const hashOk: Effect = { kind: 'send', to: 'all', msg: { t: 'hashOk', tick: msg.tick } };
        // Before the hashOk, so the room learns the agreed digest before it tells the seats.
        if (st.config !== null && isSnapshotTick(msg.tick, snapshotEvery(st.config))) return [{ kind: 'agreed', tick: msg.tick, h: a }, hashOk];
        return [hashOk];
      }
      endRoom(st, 'void', nowMs);
      return [{ kind: 'send', to: 'all', msg: { t: 'desync', tick: msg.tick, hashes: [a, b] } }];
    }
    case 'bye': {
      if (st.status === 'ended') return [];
      // Leaving a started match is a surrender (the lead's ruling,
      // 2026-10-13): the room names the seat that left, and the other wins.
      // A lobby's leave closes the room for both and names nobody.
      const started = st.status !== 'lobby';
      endRoom(st, 'left', nowMs);
      if (!started) return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'left' } }];
      st.surrendered = seat;
      st.stall = null;
      st.pause = null;
      return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'left', seat } }];
    }
    case 'pause': {
      if ((st.status !== 'running' && st.status !== 'stalled') || st.pause !== null || st.pausesLeft[seat] <= 0) return [];
      // GH-2958 part 2: the stall up to the pause is charged as it stood; the pause charges nobody.
      if (st.status === 'stalled') chargeStalls(st, nowMs, rule);
      st.pausesLeft[seat]--;
      st.pause = { seat, untilMs: nowMs + PAUSE_MS };
      st.status = 'stalled';
      const out: Effect[] = [{ kind: 'send', to: 'all', msg: { t: 'paused', seat, remainingMs: PAUSE_MS, pausesLeft: [st.pausesLeft[0], st.pausesLeft[1]] } }];
      // A pause holds a wait's clock still (`endPause`), so a wait's break is not running through it: the other seat's
      // countdown goes, and comes back from where it stood when the pause ends (`trackBreaks`). A drop's clock runs on.
      for (const w of [0, 1] as const) {
        if (st.breakTold[w]) { st.breakTold[w] = false; out.push({ kind: 'send', to: w === 0 ? 1 : 0, msg: { t: 'back', seat: w } }); }
      }
      return out;
    }
    case 'resume': {
      // Only the pauser ends it early; an ended room stays ended.
      if (st.status === 'ended' || st.pause === null || st.pause.seat !== seat) return [];
      return endPause(st, nowMs);
    }
    case 'surrender': {
      if (st.status === 'ended' || st.status === 'lobby') return [];
      endRoom(st, 'surrender', nowMs);
      st.surrendered = seat;
      return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'surrender', seat } }];
    }
    case 'quick': {
      // GH-1417 S1b: a preset phrase by id. The id was checked against the list by the parser; the room shares the chat rate limit, so
      // a seat cannot out-talk the 500 ms gap by alternating the two kinds.
      if (st.status === 'ended') return [];
      if (st.lastChatMs[seat] >= 0 && nowMs - st.lastChatMs[seat] < CHAT_MIN_GAP_MS) return [];
      st.lastChatMs[seat] = nowMs;
      return [{ kind: 'send', to: 'all', msg: { t: 'quick', seat, id: msg.id } }];
    }
    case 'chat': {
      if (st.status === 'ended') return [];
      // #559 L-3: the callsign rule -- controls to spaces, bidi overrides,
      // zero-width and other format characters dropped, NFKC -- capped by code point.
      const text = cleanChat(msg.text);
      if (text === '' || (st.lastChatMs[seat] >= 0 && nowMs - st.lastChatMs[seat] < CHAT_MIN_GAP_MS)) return [];
      st.lastChatMs[seat] = nowMs;
      return [{ kind: 'send', to: 'all', msg: { t: 'chat', seat, text } }];
    }
    case 'over': {
      // The result this seat's sim reached (L-1): only its first report counts,
      // and only for a tick the room has minted (`st.tick` is the NEXT frame's).
      if ((st.status !== 'running' && st.status !== 'stalled') || st.over[seat] >= 0 || msg.tick >= st.tick) return [];
      // An honest sim decides only on a hash-window tick (decideOnHashTick); any other tick is a forgery
      // that the lone-report rule would otherwise turn into an unconfirmed claim (GH-1075 A3).
      if ((msg.tick + 1) % (st.config?.hashEveryTicks ?? 20) !== 0) return [];
      // The stall up to now is charged as it stood; from now this seat is out of the charge (`heldBy`).
      if (st.status === 'stalled') chargeStalls(st, nowMs, rule);
      st.over[seat] = msg.tick;
      st.overResults[seat] = msg.result ?? null;
      // GH-2958 part 2: two reports that disagree, on the tick or on the result, can never be settled (honest sims decide the
      // same end on the same tick), and neither seat runs on to show which is wrong: the match is void now, as a wrong hash
      // voids it. A result an old client left out is not a disagreement.
      const [r0, r1] = st.overResults;
      if (st.over[0] >= 0 && st.over[1] >= 0 && (st.over[0] !== st.over[1] || (r0 !== null && r1 !== null && !sameResult(r0, r1)))) {
        endRoom(st, 'void', nowMs);
        st.stall = null;
        st.pause = null;
        st.pending = [];
        return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'void' } }, { kind: 'shut', seat: 0 }, { kind: 'shut', seat: 1 }];
      }
      armClose(st, nowMs);
      return [];
    }
  }
}

/** One token of the seat's command budget, if it has one (#559 F2). */
function spendCmdToken(st: RoomState, seat: Seat, nowMs: number): boolean {
  const elapsed = Math.max(0, nowMs - st.cmdTokensAtMs[seat]);
  st.cmdTokens[seat] = Math.min(CMD_BUDGET.burst, st.cmdTokens[seat] + (elapsed * CMD_BUDGET.perSecond) / 1000);
  st.cmdTokensAtMs[seat] = nowMs;
  if (st.cmdTokens[seat] < 1) return false;
  st.cmdTokens[seat] -= 1;
  return true;
}

/** The pace of a paced room, or null (realtime, or no config yet). */
function pacedOf(st: RoomState): { roundTicks: number; roundWallMs: number } | null {
  const pace = st.config?.pace;
  return pace !== undefined && pace.kind === 'paced' ? pace : null;
}

/** The bot seat the NEXT frame must wait for, or null when it may be minted.
 *  A room waits only at a round boundary, only for a bot seat that has not said
 *  `done` for the round just closed, and never past `roundWallMs` from the
 *  round's last frame. A human seat is never waited for. */
export function roundGate(st: RoomState, nowMs: number): Seat | null {
  const pace = pacedOf(st);
  if (pace === null || st.config === null || st.tick <= 0 || st.tick % pace.roundTicks !== 0) return null;
  const round = st.tick / pace.roundTicks - 1;
  if (st.roundClosedAtMs === null || nowMs - st.roundClosedAtMs >= pace.roundWallMs) return null;
  for (const seat of [0, 1] as const) {
    if (st.config.seats[seat].kind === 'bot' && st.doneRound[seat] < round) return seat;
  }
  return null;
}

/** Why the clock must stop, if it must: the first seat that is gone, silent,
 *  or too far behind. Null means run. Silence is judged only while running:
 *  during a stall no frames flow, so a healthy seat has nothing to ack and
 *  would otherwise turn 'silent' and keep the room stalled forever. */
function stallFor(st: RoomState, nowMs: number): { reason: 'behind' | 'gone'; seat: Seat } | null {
  for (const s of st.seats) {
    if (!s) continue;
    // A seat that has reported the end is not waited on while the other has not (GH-2958 part 2): it has stopped, as an
    // honest client does, and is never charged (`heldBy`), so waiting on it held the other seat with no limit. The room
    // runs on: an honest other seat stops at the same end by itself and reports it, and one that runs past it shows the
    // end was not true (its ack voids the match). Both reported: nobody runs, and the room waits for its close.
    if (st.over[s.seat] >= 0 && st.over[s.seat === 0 ? 1 : 0] < 0) continue;
    // Order matters: a seat that is both far behind and silent is reported as
    // 'behind' (the more specific cause); only a dead socket is always 'gone'.
    if (!s.connected) return { reason: 'gone', seat: s.seat };
    if (st.tick - 1 - s.lastAck >= STALL_BEHIND_TICKS) return { reason: 'behind', seat: s.seat };
    // A round wait is not silence: a model thinking for 40 s sends nothing, and that is not a dead socket. Nor is a first
    // load: two seats still loading fall `behind` on the same tick, so neither is charged a moment before the other.
    if (st.status === 'running' && st.roundWait === null && st.loaded[s.seat] && nowMs - s.lastSeenMs > STALL_SILENT_MS) return { reason: 'gone', seat: s.seat };
  }
  return null;
}

function recheckStall(st: RoomState, nowMs: number, mayStall = true, rule: StallRule = STALL_RULE): Effect[] {
  if (st.pause !== null) return [];   // a pause outranks every other reason to stop
  if (st.status !== 'running' && st.status !== 'stalled') return [];
  // GH-2958 part 2: a stall that ends (or changes hands) between two clock ticks is charged up to now, to whoever held it,
  // before anything changes: charged only on the clock, a stall an ack ended before the next tick was never charged at all.
  if (st.status === 'stalled') chargeStalls(st, nowMs, rule);
  const want = stallFor(st, nowMs);
  if (want && st.status === 'running' && mayStall) {
    st.status = 'stalled';
    st.stall = want;
    // The stall is charged from now: one a drop starts between two clock ticks is not charged the slot before it.
    st.stallChargedAtMs = nowMs;
    return [{ kind: 'send', to: 'all', msg: stallMsg(st, want) }];
  }
  if (!want && st.status === 'stalled') {
    st.status = 'running';
    st.stall = null;
    for (const seatState of st.seats) if (seatState) seatState.lastSeenMs = nowMs;   // the wait was not silence
    st.roundWait = null;   // the resume told clients the room runs: a round wait still in force is announced again
    return [{ kind: 'send', to: 'all', msg: { t: 'resume' } }];
  }
  if (want && st.status === 'stalled' && (st.stall?.reason !== want.reason || st.stall.seat !== want.seat)) {
    st.stall = want;
    return [{ kind: 'send', to: 'all', msg: stallMsg(st, want) }];
  }
  return [];
}

/** Text 4 is told again each time a replay loads this many more percent: at most 20 messages a replay. */
export const REPLAY_TOLD_STEP = 5;

/** How far a rejoining seat has loaded the match again, in whole percent of the ticks from where it loads to where it
 *  rejoined. */
export function replayPct(st: RoomState, seat: Seat): number {
  const to = st.replayTo[seat];
  if (to === null) return 100;
  const from = st.replayFrom[seat];
  if (to <= from) return 100;
  return Math.max(0, Math.min(100, Math.floor((100 * (st.replayAt[seat] + 1 - from)) / (to - from))));
}

/** A stall as the seats are told it: on a seat loading the match again, with how far it has got (text 4). One on its first
 *  load, a dropped socket's return during it included, loads nothing again: it is told as `loading`, with no percent. One whose
 *  socket is gone is told as gone. */
function stallMsg(st: RoomState, want: { reason: 'behind' | 'gone'; seat: Seat }): ServerMsg {
  if (!st.loaded[want.seat] && want.reason === 'behind') return { t: 'stall', reason: want.reason, seat: want.seat, loading: true };
  if (st.replayTo[want.seat] === null || !st.loaded[want.seat]) return { t: 'stall', reason: want.reason, seat: want.seat };
  const pct = replayPct(st, want.seat);
  st.replayTold[want.seat] = pct;
  return { t: 'stall', reason: want.reason, seat: want.seat, replay: pct };
}

/** What the DO persists the state for: the lifecycle, never the per-tick
 *  traffic (tick, pending commands, acks, hashes, last-seen times). The state
 *  is written only when this changes, which keeps a running match inside
 *  Workers Free's write budget (task 8b, R34). A stall is NOT lifecycle
 *  (R37): 'stalled' reads as 'running' and the stall itself is left out,
 *  because a seat a little slower than 20 Hz flaps behind-stall/resume on
 *  every ack, and `revive` re-derives a behind or silent stall anyway. A
 *  gone seat (socket closed) still persists, through the seat's `connected`. */
export function persistKey(st: RoomState): string {
  const seats = st.seats.map((s) => (s ? [s.player, s.callsign, s.connected, s.ready] : null));
  const status = st.status === 'stalled' ? 'running' : st.status;
  // The `over` reports and the armed close (L-1): two reports and one arming, each written once,
  // so the deadline survives an eviction; the two minutes' wait itself writes nothing.
  // L5 (GH-2958 part 2): the stall count, in `STALL_WRITE_STEP_MS` steps up to the limit, so an eviction loses at most one
  // step of it; past the limit the seat has forfeited (or, under a window, the steps stop and the count rides other writes).
  const steps = st.stalledMs.map((ms) => Math.min(Math.floor(ms / STALL_WRITE_STEP_MS), Math.floor(STALL_LIMIT_MS / STALL_WRITE_STEP_MS)));
  // ...and the replay allowance spent (H1), in the same steps up to the allowance, so an eviction gives back at most one.
  const replaySteps = st.replayUsedMs.map((ms) => Math.min(Math.floor(ms / STALL_WRITE_STEP_MS), Math.floor(REPLAY_ALLOWANCE_MS / STALL_WRITE_STEP_MS)));
  return JSON.stringify([status, st.endedReason, st.config !== null, seats, st.pausesLeft, st.pause?.seat ?? null, st.surrendered, st.over, st.closeAtMs !== null, st.overResults, st.startedMs, st.recorded, steps, replaySteps]);
}

/** The state as storage gave it back after an eviction, made live again.
 *  `tick` is where the persisted frames end: the room continues there. What
 *  only memory held is re-earned rather than restored: a seat's ack is taken
 *  as caught up and its silence restarts now (the persisted ones date from
 *  the last lifecycle write, and would stall the room at once), and pending
 *  commands persisted with an older tick were already stamped into a frame,
 *  so they are dropped rather than stamped twice.
 *
 *  So a persisted behind or silent stall is un-stalled at the next clock
 *  tick: a seat that really is behind gets a fresh allowance of
 *  `STALL_BEHIND_TICKS` before it stalls the room again, which costs nothing
 *  but time -- the stall only paces the room, and both clients run the same
 *  frames either way, so no desync. A 'gone' stall stands, since `connected`
 *  is persisted. Left stale on purpose, all harmless: `nextSeq` only orders
 *  a seat's commands WITHIN one frame (`canonicalOrder`), so restarting it
 *  from an older value repeats no order inside any frame; `hashes` and
 *  `lastHashTick` can only be older than the truth, so a hash the clients
 *  already compared arrives as a replay or completes no pair, a half pair
 *  waits for its partner as before, and any leftover is pruned when the next
 *  pair completes. */
export function revive(st: RoomState, tick: number, nowMs: number): void {
  // A room persisted before N1b has none of the newer fields; `undefined !== null`
  // would read as a pause in force, and `pausesLeft[seat]` would throw.
  const stored: Partial<RoomState> = st;
  st.pause = stored.pause ?? null;
  st.pausesLeft = stored.pausesLeft ?? [PAUSES_PER_SEAT, PAUSES_PER_SEAT];
  st.lastChatMs = stored.lastChatMs ?? [-1, -1];
  st.surrendered = stored.surrendered ?? null;
  st.map = stored.map ?? '';
  st.factions = stored.factions ?? ['kdf', 'kdf'];
  st.over = stored.over ?? [-1, -1];
  st.overResults = stored.overResults ?? [null, null];
  st.startedMs = stored.startedMs ?? (st.status === 'lobby' ? null : st.createdMs);
  st.recorded = stored.recorded ?? false;
  st.closeAtMs = stored.closeAtMs ?? null;
  st.cmdTokens = stored.cmdTokens ?? [CMD_BUDGET.burst, CMD_BUDGET.burst];
  st.cmdTokensAtMs = [nowMs, nowMs];
  st.cmdChars = stored.cmdChars ?? 0;
  st.frameTokens = [FRAME_BUDGET.burst, FRAME_BUDGET.burst];
  st.sustainTokens = stored.sustainTokens ?? [FRAME_SUSTAIN.burst, FRAME_SUSTAIN.burst];
  // An ended room persisted before the date was kept is wiped from this wake.
  st.endedAtMs = stored.endedAtMs ?? (st.status === 'ended' ? nowMs : null);
  if (tick > st.tick) {
    st.tick = tick;
    st.pending = [];
  }
  // Paced rounds are memory only. A woken room releases the round at once rather
  // than waiting a full `roundWallMs` for a `done` it lost.
  const pace = pacedOf(st);
  const lastClosed = pace === null ? -1 : Math.floor(st.tick / pace.roundTicks) - 1;
  st.doneRound = [lastClosed, lastClosed];
  st.roundWait = null;
  st.roundClosedAtMs = null;
  // GH-2958 part 2: the count as last written; a room stored before it starts at nothing. The clock's last charge is
  // memory: a wake charges nothing for the time the room was asleep.
  st.stalledMs = stored.stalledMs ?? [0, 0];
  st.stallBuckets = stored.stallBuckets ?? [[], []];
  st.stallChargedAtMs = null;
  st.forfeitCause = stored.forfeitCause ?? null;
  st.replayUsedMs = stored.replayUsedMs ?? [0, 0];
  // Every seat wakes caught up, below, so no replay goes on; a first load does. The room mints at most `STALL_BEHIND_TICKS`
  // past a seat that has acked nothing, so past that both are taken as loaded, whatever the last write said.
  const past = tick > STALL_BEHIND_TICKS;
  st.loaded = [past || (stored.loaded?.[0] ?? true), past || (stored.loaded?.[1] ?? true)];
  const loading = (seat: Seat): 0 | null => (st.seats[seat]?.connected === true && !st.loaded[seat] ? 0 : null);
  st.replayTo = [loading(0), loading(1)];
  st.slotHeld = [];
  st.slotReplaying = [false, false];
  st.slotHeldMs = [0, 0];
  st.lastClockMs = null;
  st.waitSinceMs = [null, null];   // a woken room waits on nobody (every seat caught up, below); a drop's break is `goneAtMs`
  st.breakTold = [false, false];
  st.replayFrom = [0, 0];
  st.replayAt = [-1, -1];
  st.replayTold = [-1, -1];
  const asked = (stored.wokeAt ?? null) !== null;
  for (const s of st.seats) {
    if (!s) continue;
    // GH-2595: caught up, exactly. A stored lastAck is never honestly past st.tick - 1, so `max` only ever kept a value
    // forged before the ack clamp (the whole state is persisted, and a deploy revives every live room).
    s.lastAck = st.tick - 1;
    s.lastSeenMs = nowMs;
    // The drop's date is persisted with `connected`; a seat persisted gone
    // before the forfeit existed starts its clock at this wake.
    const goneAt = (s as Partial<RoomSeat>).goneAtMs;
    s.goneAtMs = s.connected ? null : goneAt ?? nowMs;
  }
  st.wokeAt = asked || ranOn(st, nowMs) ? st.tick : null;
}

/** Whether a room just revived may have minted past its last write: the match ran, unpaused, waited on no missing seat, and
 *  was not settled. A pause and a missing seat are both written as they happen, and no frame is minted under either; once
 *  both results are in (`closeAtMs`) nobody runs another. */
function ranOn(st: RoomState, nowMs: number): boolean {
  return (st.status === 'running' || st.status === 'stalled') && st.pause === null && st.closeAtMs === null && stallFor(st, nowMs) === null;
}

/** GH-2958: a player back after a restart says it lacks frame `from`. Every frame sent and not saved was EMPTY (R36), so the
 *  room mints them again, empty, up to the newest any player had: an order is stamped only into a frame nobody has run, and
 *  the log is what the players ran. Believed only until the first new frame, and only within `maxAhead` ticks of where the
 *  room woke, the most it can have sent unsaved; any other `from` moves nothing. The seat is taken as caught up to what it
 *  named (its acks of those frames went to the room that is gone), or a long stretch would hold it `behind` with no frame left to ack. */
export function fillTo(st: RoomState, seat: Seat, from: number, maxAhead: number): Effect[] {
  if (st.wokeAt === null || st.config === null || (st.status !== 'running' && st.status !== 'stalled')) return [];
  if (from > st.wokeAt + maxAhead || from > roomEndTick(st.config)) return [];
  const out: Effect[] = [];
  while (st.tick < from) {
    refillFrames(st);
    const frame: Frame = { tick: st.tick++, cmds: [] };
    out.push({ kind: 'frame', frame }, { kind: 'send', to: 'all', msg: { t: 'frame', tick: frame.tick, cmds: frame.cmds } });
  }
  const pace = pacedOf(st);
  if (pace !== null) {
    // As a wake does: a round these frames closed is released at once.
    const closed = Math.floor(st.tick / pace.roundTicks) - 1;
    st.doneRound = [Math.max(st.doneRound[0], closed), Math.max(st.doneRound[1], closed)];
  }
  const s = st.seats[seat];
  if (s !== null && from - 1 > s.lastAck) s.lastAck = from - 1;
  return out;
}

/** The room's hard end (`roomDeadlineMs`), in any status but ended: a lobby ends `expired`, a started match `void`. The DO
 *  runs it at the start of EVERY handler as well as on the clock, and aims the alarm at it (`alarmFor`), because a lobby or
 *  an abandoned room has no clock running. */
export function expire(st: RoomState, nowMs: number, clock: RoomClock = DEPLOYED_CLOCK): Effect[] {
  if (st.status === 'ended' || nowMs <= roomDeadlineMs(st, clock)) return [];
  if (st.status === 'lobby' || st.config === null || st.closeAtMs !== null) {
    endRoom(st, 'expired', nowMs);
    return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'expired' } }];
  }
  endRoom(st, 'void', nowMs);
  st.stall = null;
  st.pause = null;
  st.pending = [];
  return [{ kind: 'send', to: 'all', msg: { t: 'ended', reason: 'void' } }, { kind: 'shut', seat: 0 }, { kind: 'shut', seat: 1 }];
}

/** GH-3004: the pacing grid refills each seat's frame budget at tick `st.tick`; a seat with no token leaves its commands waiting. */
function refillFrames(st: RoomState): void {
  if (st.tick % FRAME_BUDGET.everyTicks === 0) for (const seat of [0, 1] as const) st.frameTokens[seat] = Math.min(FRAME_BUDGET.burst, st.frameTokens[seat] + 1);
  if (st.tick % FRAME_SUSTAIN.everyTicks === 0) for (const seat of [0, 1] as const) st.sustainTokens[seat] = Math.min(FRAME_SUSTAIN.burst, st.sustainTokens[seat] + 1);
}

/** Every 50 ms while the match lives. One frame per call when running. `rule` is the stall limit (tests pass a window). */
export function clockTick(st: RoomState, nowMs: number, rule: StallRule = STALL_RULE, clock: RoomClock = DEPLOYED_CLOCK): Effect[] {
  if (st.status === 'ended') return [];
  const expired = expire(st, nowMs, clock);
  if (expired.length > 0) return expired;
  if (st.status === 'lobby') return [];
  const closed = closeIfDue(st, nowMs);
  if (closed.length > 0) return closed;
  // Before the pause: a pause must not shelter a dropped seat.
  const forfeited = forfeitIfDue(st, nowMs);
  if (forfeited.length > 0) return forfeited;
  // GH-2958 part 2: the time since the last tick goes to whoever held the match through it, then the limit is read.
  chargeStalls(st, nowMs, rule);
  chargeSlot(st, nowMs, rule);
  const held = stallForfeitIfDue(st, nowMs, rule);
  if (held.length > 0) return held;
  const out: Effect[] = trackBreaks(st, nowMs, rule);
  if (st.pause !== null) {
    if (nowMs < st.pause.untilMs) return out;
    out.push(...endPause(st, nowMs));   // the deadline: resume, and run this tick's frame
  }
  out.push(...recheckStall(st, nowMs));
  // This tick's frame is not minted while the room stalls: the slot to the next tick is the held seats'.
  if (st.status === 'stalled') {
    st.slotHeld = heldBy(st);
    st.slotReplaying = [st.replayTo[0] !== null, st.replayTo[1] !== null];
  }
  if (st.status !== 'running') return out;
  // Paced: at a round boundary, wait for the bot seat(s) -- never a human.
  const waitOn = roundGate(st, nowMs);
  if (waitOn !== null) {
    if (st.roundWait === null) { st.roundWait = waitOn; out.push({ kind: 'send', to: 'all', msg: { t: 'stall', reason: 'round', seat: waitOn } }); }
    return out;
  }
  if (st.roundWait !== null) {
    st.roundWait = null;
    // The wait was not silence: no seat acked a frame that was not minted.
    for (const seatState of st.seats) if (seatState) seatState.lastSeenMs = nowMs;
    out.push({ kind: 'send', to: 'all', msg: { t: 'resume' } });
  }
  // GH-3004: the match is past its cap and nobody has settled it: the room ends as the TTL ends it. An armed close (a settled
  // result) is left to `closeIfDue`, above.
  if (st.config !== null && st.closeAtMs === null && st.tick >= roomEndTick(st.config)) {
    endRoom(st, 'expired', nowMs);
    st.stall = null;
    st.pending = [];
    return [...out, { kind: 'send', to: 'all', msg: { t: 'ended', reason: 'expired' } }];
  }
  st.wokeAt = null;   // GH-2958: from this frame on the players have what this room mints, and nothing else is believed
  refillFrames(st);
  const may = [st.frameTokens[0] >= 1 && st.sustainTokens[0] >= 1, st.frameTokens[1] >= 1 && st.sustainTokens[1] >= 1];
  // At most MAX_CMDS_PER_SEAT_PER_FRAME of each seat's commands (#559 F2); the
  // rest wait, in arrival order, for the next frames. GH-3004: a frame a seat
  // stamps on its LAST sustained token (it is paced to one a second) carries
  // everything it has waiting, up to MAX_PENDING_CMDS_PER_SEAT, so the pacing
  // never leaves orders to the pending cap that the grid would have served.
  const per = [0, 1].map((seat) => (st.sustainTokens[seat] < 2 ? MAX_PENDING_CMDS_PER_SEAT : MAX_CMDS_PER_SEAT_PER_FRAME));
  const take: Stamped[] = [];
  const wait: Stamped[] = [];
  const taken = [0, 0];
  for (const p of st.pending) (may[p.seat] && taken[p.seat]++ < per[p.seat] ? take : wait).push(p);
  const chars = take.reduce((n, p) => n + JSON.stringify(p.cmd).length, 0);
  if (st.cmdChars + chars > logCmdCharsOf(st)) {
    // #559 H-1: the room stores no more; the match is void.
    endRoom(st, 'void', nowMs);
    st.stall = null;
    st.pending = [];
    return [...out, { kind: 'send', to: 'all', msg: { t: 'ended', reason: 'void' } }];
  }
  st.cmdChars += chars;
  for (const seat of [0, 1] as const) if (taken[seat] > 0) { st.frameTokens[seat] -= 1; st.sustainTokens[seat] -= 1; }
  const frame: Frame = { tick: st.tick, cmds: canonicalOrder(take) };
  st.pending = wait;
  st.tick++;
  const paced = pacedOf(st);
  if (paced !== null && (frame.tick + 1) % paced.roundTicks === 0) st.roundClosedAtMs = nowMs;
  out.push({ kind: 'frame', frame });
  out.push({ kind: 'send', to: 'all', msg: { t: 'frame', tick: frame.tick, cmds: frame.cmds } });
  return out;
}

/** GH-2958 part 2 (the manager, 23 Dec): what each seat used of the match's two minutes (`waitedS`) and of its loading
 *  allowance, its first load and its reloads together (`reloadS`), as numbers alone, so the first weeks after the release show whether real players come near either. Logged once, when a
 *  versus match that started ends; no code, player, callsign or member goes with it. Null for any other room. */
export function waitsAtEnd(st: RoomState): { waitedS: [number, number]; reloadS: [number, number]; limitS: number; reason: EndedReason | null; minutes: number } | null {
  if (st.status !== 'ended' || st.config?.mode !== 'versus' || st.startedMs === null) return null;
  const s = (ms: number): number => Math.round(ms / 100) / 10;
  return {
    waitedS: [s(st.stalledMs[0]), s(st.stalledMs[1])],
    reloadS: [s(st.replayUsedMs[0]), s(st.replayUsedMs[1])],
    limitS: STALL_LIMIT_MS / 1000,
    reason: st.endedReason,
    minutes: Math.round(((st.endedAtMs ?? st.startedMs) - st.startedMs) / 6_000) / 10,
  };
}

/** What a finished match writes to the accounts database (GH-1075 A3). */
export interface RecordDraft { startedAt: number; endedAt: number; reason: RecordReason; winnerSeat: Seat | null; ticks: number; agreed: boolean }

const sameResult = (a: OverResult | null, b: OverResult | null): boolean => a !== null && b !== null && a.winner === b.winner && a.by === b.by;

/** The one rule for a record (A3, §0). Pure: no effect, no I/O; the room calls it once it has ended.
 *  Agreed means both seats reported the same result on the same tick (and the hash rule holds), or the
 *  room itself decided it with no settled report before it. */
export function recordOf(st: RoomState): RecordDraft | null {
  if (st.status !== 'ended' || st.config?.mode !== 'versus' || st.startedMs === null || st.recorded) return null;
  // GH-2958 part 2 (the ruling of 23 Dec): a seat that calls itself a bot opposite a human records no result, so the human
  // can leave without a loss, and the room's uncharged wait for a bot (`roundGate`) wins nobody anything. A seat's kind is
  // the client's own claim (GH-954 W1); the public queue refuses a bot outright.
  const kinds = st.config.seats.map((x) => x.kind);
  if (kinds.includes('bot') && kinds.includes('human')) return null;
  if (st.endedReason === 'void' || st.endedReason === 'expired') return null;
  const startedAt = st.startedMs;
  const endedAt = st.endedAtMs ?? st.startedMs;
  const reported = ([0, 1] as const).filter((s) => st.over[s] >= 0);
  if (reported.length === 2) {
    const [t0, t1] = [st.over[0], st.over[1]];
    const [r0, r1] = [st.overResults[0], st.overResults[1]];
    if (t0 !== t1 || !sameResult(r0, r1) || r0 === null) return null;
    // No compared hash at all (lastHashTick -1) is never fresh: an `over` before the first checkpoint
    // would otherwise pass the window below with nothing to check it against (GH-1075 A3, spec §A3 rule).
    if (st.lastHashTick < 0 || st.lastHashTick < t0 - st.config.hashEveryTicks) return null;
    return { startedAt, endedAt, reason: r0.by, winnerSeat: r0.winner, ticks: t0, agreed: true };
  }
  const reason = st.endedReason;
  const gaveUp = (reason === 'surrender' || reason === 'forfeit' || reason === 'left') && st.surrendered !== null;
  if (reported.length === 1) {
    const s = reported[0];
    const r = st.overResults[s];
    // The reporter's own exit by `surrender` is its loss (agreed, below); its own `left` or `forfeit` is
    // not: a silent loser could otherwise collect the winner's agreed loss, so it stays unconfirmed.
    const lone = r !== null && (reason === 'over' || (gaveUp && (st.surrendered !== s || reason !== 'surrender')));
    if (lone) return { startedAt, endedAt, reason: r.by, winnerSeat: r.winner, ticks: st.over[s], agreed: false };
  }
  if (gaveUp && st.surrendered !== null) {
    return { startedAt, endedAt, reason, winnerSeat: st.surrendered === 0 ? 1 : 0, ticks: st.tick, agreed: true };
  }
  return null;
}
