/**
 * Every message between a client and a `MatchRoom`, and the parser that is
 * the ONLY way bytes become one. Spec §3.2.3. The room never learns a
 * position: the only battle facts here are `Command`s and hashes.
 */
import { AMBUSH_RADIUS_MAX, FIRE_SUPPORT, MAX_PATROL_WAYPOINTS, FIRE_SUPPORT_KINDS, MAX_LINE_QUEUE, MAX_PRODUCTION_LINES, type Command } from '@lions/sim';
import { isFactionPair, validateConfig, winModeField, type Faction, type MatchConfig, type Seat, type WinMode } from './config';
import type { Frame, Stamped } from './frames';
import { botModelField, type BotModel } from './bot-model';
import { ADVISOR_SCOPES, cleanAdvisorMsg, type AdvisorMsg, type AdvisorScope } from './advisor';

export const MAX_MESSAGE_BYTES = 4096;
/** The most characters of frames one `log` message carries (#559 H-1): a long
 *  match's log goes in parts, never as one message megabytes long. */
export const LOG_PART_CHARS = 256 * 1024;
/** How many of one seat's commands a frame carries (#559 F2: was 32); the
 *  room holds the rest for the frames after (`room-core.ts`). */
export const MAX_CMDS_PER_SEAT_PER_FRAME = 4;
/** A chat line, in UTF-16 code units (what `String.length` counts). */
export const CHAT_MAX_CHARS = 280;
/**
 * Quick chat (GH-1417 S1b, the lead's D12): a fixed menu of preset phrases, sent by ID, never as text. The room relays the id and each
 * client draws its own language's phrase (`net.quick.<id>` in en.json), so there is no free text to filter and the room can check a
 * line against this list: the only chat a future public room would allow. Append-only in spirit: an id the other build lacks is
 * refused by `parseServerMsg` (builds must match to share a room anyway).
 */
export const QUICK_CHAT_IDS = ['gl', 'gg', 'wp', 'ty', 'sorry', 'ready', 'wait', 'attack', 'defend', 'help', 'nice', 'rematch'] as const;
export type QuickChatId = (typeof QUICK_CHAT_IDS)[number];
/** Whether `v` is one of the preset phrase ids. */
export function isQuickChatId(v: unknown): v is QuickChatId {
  return typeof v === 'string' && (QUICK_CHAT_IDS as readonly string[]).includes(v);
}
/** How long one pause lasts before the room ends it by itself. */
export const PAUSE_MS = 90_000;
/** Pauses each seat may call in one match. */
export const PAUSES_PER_SEAT = 3;
/** How long after the result a room closes itself (L-1, R-B26): both seats
 *  have reported the same `over` tick, or one has and the other is gone. */
export const OVER_CLOSE_MS = 120_000;
/** How long a versus seat may stay disconnected before it forfeits (the lead's
 *  ruling, 2026-10-13: the player who drops loses). Wall time, kept by the
 *  room; a reconnect inside it cancels it completely, and a pause does not
 *  stop it. */
export const FORFEIT_MS = 60_000;
/** GH-2958 part 2 (the lead's ruling, 23 Dec 2026): a seat's reloads in one match share one allowance of this much wall
 *  time, for the room's wait while the seat loads the match again. The room spends it (`room-core.ts`); the battlefield
 *  names it (text 5). Sized from a measured worst reload: see the room's comment.
 *  A seat's first load of the battlefield spends it too: that is our reading of the rule, not part of the ruling. */
export const REPLAY_ALLOWANCE_MS = 120_000;

/** `Command['kind']` as a value, so a wire command can be checked at runtime. */
export const COMMAND_KINDS = [
  'move', 'attackMove', 'halt', 'setStance', 'garrison', 'load', 'unload', 'reveal', 'callStrike', 'smoke', 'demolish', 'chargeTunnel', 'attack', 'rescue', 'tend', 'repair',
  'defuse', // GH-7 S3: appended, so no existing kind moves
  'build', 'support', 'cancelBuild', 'setRally', 'clearRally',
  'construct', 'cancelConstruct', 'raiseWorks', 'cancelWorks',
  'enterTunnel', 'vent',
  'rally', 'assaultOrder', 'digIn', 'priorityCall', // GH-298 (officers S5, S6): rebuilt here, refused in every room by `validateCommand`
  'setupReady', 'fortify', 'unfortify', // GH-976 v2: the set-up commands, open on the wire since WP4 (a set-up room only: `validateCommand`)
] as const satisfies readonly Command['kind'][];

/** The other half of the pin (N2 prerequisite P1): `satisfies` above catches a
 *  kind that is not a `Command`, this catches a `Command` kind missing from the
 *  list. Add a kind to the sim's `Command` and forget the whitelist, and
 *  `cleanCommand` would silently drop it off the wire; now it is a compile
 *  error that names the kind. */
type MissingCommandKind = Exclude<Command['kind'], (typeof COMMAND_KINDS)[number]>;
const COMMAND_KINDS_COMPLETE: [MissingCommandKind] extends [never] ? true : { missingFromCOMMAND_KINDS: MissingCommandKind } = true;
void COMMAND_KINDS_COMPLETE;

/** A member seat's label, in the lobby only (GH-1075 A3, §0.14): never in `MatchConfig`. `record` is present only when
 *  that member shows it. */
export interface SeatMember { name: string; publicId: string; record?: { won: number; lost: number; drawn: number } }
/** `member`, `kind` and `botModel` are lobby-only labels (A3); `kind` absent reads human. */
export interface SeatState { seat: Seat; callsign: string; connected: boolean; ready: boolean; member?: SeatMember; kind?: 'human' | 'bot'; botModel?: BotModel }

export type ClientMsg =
  /** `from` (snapshot S3, D6): the first frame tick this client lacks; the
   *  room answers the log from it. Absent is the whole log, as before. */
  | { t: 'hello'; ticket: string; build: string; from?: number }
  | { t: 'ready' }
  | { t: 'cmd'; seq: number; cmd: Command }
  | { t: 'ack'; tick: number }
  | { t: 'hash'; tick: number; h: number }
  | { t: 'bye' }
  | { t: 'pause' }
  | { t: 'resume' }
  | { t: 'surrender' }
  | { t: 'chat'; text: string }
  /** Quick chat (GH-1417 S1b): a preset phrase by id. */
  | { t: 'quick'; id: QuickChatId }
  /** This seat's sim decided the match on `tick` (L-1): sent once, so the room can close itself. `result` is what
   *  it decided, by SEAT (GH-1075 A3); absent from a client built before it, whose report never agrees with anything. */
  | { t: 'over'; tick: number; result?: OverResult }
  /** An advisor's (or its human's) message for the OTHER half of one seat's pair (N4a): the room relays it, stores nothing. */
  | { t: 'advisor'; a: AdvisorMsg }
  /** This seat has finished `round` of a paced room (N4a): a bot seat's turn is over. */
  | { t: 'done'; round: number };

export const ERROR_CODES = ['bad_message', 'bad_ticket', 'build_mismatch', 'full', 'not_running', 'origin'] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** A room's kit rule, as the lobby names it (`SeatConfig['kit']`). */
export type LobbyKit = 'matched';

/** `round`: a paced room is waiting for a bot seat's `done` (N4a). */
export type StallReason = 'behind' | 'gone' | 'round';
/** Why a room ended. `over`: it closed itself `OVER_CLOSE_MS` after the result both seats reached (L-1).
 *  `forfeit`: a versus seat stayed disconnected for `FORFEIT_MS`; `seat` names it, and it lost. */
/** The sim's own endings (what `outcomeOf` can say). */
export const RESULT_BYS = ['annihilation', 'objective', 'stalemate', 'time', 'mutual'] as const;
export type ResultBy = (typeof RESULT_BYS)[number];
/** Why a match was recorded: a sim ending, or one the room itself called. */
export const RECORD_REASONS = [...RESULT_BYS, 'surrender', 'forfeit', 'left'] as const;
export type RecordReason = (typeof RECORD_REASONS)[number];
/** What one seat's sim decided, by SEAT, never by side (GH-1075 A3 §0.8). `winner: null` is a draw. */
export interface OverResult { winner: Seat | null; by: ResultBy }

export const ENDED_REASONS = ['left', 'void', 'expired', 'surrender', 'over', 'forfeit'] as const;
export type EndedReason = (typeof ENDED_REASONS)[number];

export type ServerMsg =
  /** `factions`, by seat: what the host picked (KDF vs Sarim, or the mirror).
   *  Absent from a room made before it existed, which is the mirror.
   *  `kit` (GH-2045): only ever `matched` now; the room names none, and a message that names another is refused.
   *  `winMode` (GH-976 P2): the win mode the host picked; the room names it only when there is one, so absent is
   *  annihilation, which every older room was.
   *  `fieldWorks` (versus field works, the lead's ruling 18 Nov 2026): the host opened the room with field works on; named
   *  only when true, so absent is off, which every older room was. Both seats and every spectator are told it.
   *  `chat` (GH-2718, GH-1417 S4, the lead's D8): `false` when the operator's chat kill switch is on, and the room then drops
   *  every chat and quick-chat line; named only when closed, so absent is open, which every older room was. */
  | { t: 'lobby'; config: MatchConfig | null; seats: SeatState[]; you: Seat; map: string; factions?: [Faction, Faction]; kit?: LobbyKit; winMode?: WinMode; fieldWorks?: true; chat?: false }
  | { t: 'start'; config: MatchConfig }
  /** GH-2736 (GH-1417 S4): the chat kill switch changed, or a seat rejoined a started room while it is closed. `chat: false` is
   *  closed (the room drops every chat and quick-chat line), `true` reopened. Its own message, never a field of `log`, `start`
   *  or a config: an older client's parser answers null for a type it does not know and its transport ignores it, so it parses
   *  every other message exactly as before. Sent to the two seats only. */
  | { t: 'chatState'; chat: boolean }
  | { t: 'frame'; tick: number; cmds: Stamped[] }
  /** `replay` (GH-2958 part 2): the seat is loading the match again after a rejoin, this far (0-100, whole percent).
   *  Absent otherwise, and from an older room. */
  | { t: 'stall'; reason: StallReason; seat: Seat; replay?: number; loading?: true }
  | { t: 'resume' }
  | { t: 'hashOk'; tick: number }
  | { t: 'desync'; tick: number; hashes: [number, number] }
  /** A rejoin's log, in `parts` messages of at most `LOG_PART_CHARS` (#559
   *  H-1): `part` counts from 0. Each part carries the config and a run of
   *  frames that continues the last; a client is live again after the last
   *  part. Absent `part`/`parts` is a whole log in one message (pre-#559). */
  | { t: 'log'; config: MatchConfig; frames: Frame[]; part?: number; parts?: number;
      /** Echo of the hello's `from` (snapshot S3): present on every part of a
       *  log the room trimmed to start there; absent on a whole log. */
      from?: number }
  | { t: 'paused'; seat: Seat; remainingMs: number; pausesLeft: [number, number] }
  /** The room dropped this seat's `cmd` because a pause is in force (L-2). Sent
   *  per refused cmd, to that seat only; it carries nothing the seat does not
   *  know, and the client says why once per pause. */
  | { t: 'cmdRefused' }
  | { t: 'chat'; seat: Seat; text: string }
  | { t: 'quick'; seat: Seat; id: QuickChatId }
  /** A versus seat's socket went mid-match: it forfeits in `remainingMs`
   *  unless it comes back (`FORFEIT_MS`). Sent to both seats when it goes, and
   *  to a seat that rejoins while the other is still gone. */
  | { t: 'dropped'; seat: Seat; remainingMs: number }
  /** The dropped seat came back: its forfeit clock is cancelled. */
  | { t: 'back'; seat: Seat }
  /** `seat`: who lost by the ending -- surrendered, left (`bye`) or forfeited. `cause: 'held'` (GH-2958 part 2) on a
   *  `forfeit` only: the seat held the match stalled for the limit, rather than staying disconnected for it. */
  | { t: 'ended'; reason: EndedReason; seat?: Seat; cause?: 'held' }
  /** What a seat's advisor (or its human) said, to that seat's pair only; never to the other seat. */
  | { t: 'advisor'; from: 'human' | 'advisor'; a: AdvisorMsg }
  /** Which advisor scope each seat has seated, or null: the badge both seats see (decision D1). */
  | { t: 'advisors'; present: [AdvisorScope | null, AdvisorScope | null] }
  /** `build`: on a `build_mismatch`, the build the ROOM runs, so a refused client can name it (GH-954).
   *  Sent only after the hello's ticket verified, and the string is the one the client bundle already carries. */
  | { t: 'error'; code: ErrorCode; build?: string };

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
/** A frame tick on the wire: an integer in 0..0x7fffffff. A `hello`'s and a `log`'s `from`, and an `ack`'s or `hash`'s
 *  `tick`, are held to it (GH-2595). The shape alone does not bound an ack by the match: the room clamps it to the last
 *  minted tick (room-core's `ack`), which is what keeps a seat that acks far ahead inside the behind stall. The transport
 *  applies the same rule to its own `from` option. */
export const isFromTick = (v: unknown): v is number => isInt(v) && v >= 0 && v <= 0x7fffffff;
const isStr = (v: unknown): v is string => typeof v === 'string';
const isSeat = (v: unknown): v is Seat => v === 0 || v === 1;
const isPausesLeft = (v: unknown): v is number => isInt(v) && v >= 0 && v <= PAUSES_PER_SEAT;
/** The most distinct unit ids one command may name (#559 F2). A seat fields a
 *  few dozen units in versus; this bounds what one message can make both
 *  sims chew on, and what the room stores, far above any real selection. */
export const MAX_CMD_IDS = 256;

/** `ids`, deduplicated in first-seen order, or null if it is not an array of
 *  integers or names more than `MAX_CMD_IDS` distinct ids. A repeated id
 *  orders nothing a single one does not, so dropping repeats changes no
 *  honest order. */
function cleanIds(v: unknown): number[] | null {
  if (!Array.isArray(v) || !v.every(isInt)) return null;
  const out = [...new Set(v as number[])];
  return out.length <= MAX_CMD_IDS ? out : null;
}
const optBool = (v: unknown): boolean => v === undefined || typeof v === 'boolean';
/** A unit id on the wire (N2 `build`). The same pattern as `@lions/data`'s
 *  `UNIT_ID_PATTERN`, which `@lions/net` cannot import; `tools/src/unit-id-pattern.test.ts`
 *  pins the two together against every shipped unit id. */
const UNIT_ID = /^[a-z0-9_]{1,32}$/;
/** A combat formation id on the wire (GH-859 P1a): the schema's `id` pattern, at most 32 characters.
 *  `@lions/net` cannot import `@lions/data`, so it is mirrored here;
 *  `tools/src/formation-id-pattern.test.ts` pins the two against every shipped formation id. */
export const FORMATION_ID = /^[a-z][a-z0-9_]{0,31}$/;
/** A production line index on the wire: 0 <= line < MAX_PRODUCTION_LINES (F4). */
const isLine = (v: unknown): v is number => isInt(v) && v >= 0 && v < MAX_PRODUCTION_LINES;
const isSupportKind = (v: unknown): v is (typeof FIRE_SUPPORT_KINDS)[number] =>
  isStr(v) && (FIRE_SUPPORT_KINDS as readonly string[]).includes(v);

/**
 * A wire command REBUILT from the fields its kind declares, each with the
 * type it declares, or null (#559 H-1). Nothing a client adds rides through:
 * before this the parsed object was returned as it came, so an unknown field
 * (a 4 KB `pad`) was stamped into every frame, persisted in the room's log and
 * sent to both seats. A field the union gains later must be added here, or
 * the room drops it -- loudly, since the order then fails to do what it says.
 * Ownership and existence are the client's job (`ownership.ts`). The switch's
 * `never` default makes `tsc` fail when the sim's `Command` union gains a kind
 * this function does not handle.
 */
export function cleanCommand(v: unknown): Command | null {
  if (typeof v !== 'object' || v === null) return null;
  const c = v as Record<string, unknown>;
  if (!isStr(c.kind) || !(COMMAND_KINDS as readonly string[]).includes(c.kind)) return null;
  const kind = c.kind as Command['kind'];
  const ids = c.ids === undefined ? null : cleanIds(c.ids);
  switch (kind) {
    case 'move':
    case 'attackMove': {
      if (ids === null || !isInt(c.x) || !isInt(c.y) || !optBool(c.append) || !optBool(c.exact)) return null;
      if (kind === 'attackMove' && !optBool(c.sweep)) return null;
      // GH-859 P1a: a formation id is a string of the schema's pattern or absent; anything else voids the order.
      if (c.formation !== undefined && !(isStr(c.formation) && FORMATION_ID.test(c.formation))) return null;
      const out: Record<string, unknown> = { kind, ids, x: c.x, y: c.y };
      if (c.append !== undefined) out.append = c.append;
      if (c.exact !== undefined) out.exact = c.exact;
      if (c.formation !== undefined) out.formation = c.formation;
      if (kind === 'attackMove' && c.sweep !== undefined) out.sweep = c.sweep;
      return out as Command;
    }
    case 'halt':
      return ids === null ? null : { kind, ids };
    case 'unload':
      // GH-698 unload-at-point: `x` and `y` (Q16.16) ride together or not at all; one without the
      // other, or a non-integer, voids the order rather than becoming a plain unload on one machine.
      if (ids === null) return null;
      if (c.x === undefined && c.y === undefined) return { kind, ids };
      return isInt(c.x) && isInt(c.y) ? { kind, ids, x: c.x, y: c.y } : null;
    case 'demolish':
      // GH-3031: `mode` rides the wire as the one word `breach`, or not at all. Any other value (null, '', another word, a
      // number) voids the order WHOLE: dropping the field alone would turn it into a plain demolition, which levels the
      // building the sender meant to leave standing. Whether a room takes a breach is `ownership.ts`'s (`breachAllowed`).
      if (ids === null || !isInt(c.structure)) return null;
      if (c.mode === undefined) return { kind, ids, structure: c.structure };
      return c.mode === 'breach' ? { kind, ids, structure: c.structure, mode: 'breach' } : null;
    case 'garrison':
      // GH-972: `spread` rides the wire, or a versus seat's group order would be a plain one on every machine
      // but the sender's. A non-boolean voids the order, as `append` does.
      if (ids === null || !isInt(c.structure) || !optBool(c.spread)) return null;
      return c.spread === undefined ? { kind, ids, structure: c.structure } : { kind, ids, structure: c.structure, spread: c.spread as boolean };
    case 'load': {
      if (ids === null || !isInt(c.carrier)) return null;
      if (c.carriers === undefined) return { kind, ids, carrier: c.carrier };
      // GH-972: the other carriers of a group load, cleaned as ids are.
      const carriers = cleanIds(c.carriers);
      return carriers === null ? null : { kind, ids, carrier: c.carrier, carriers };
    }
    case 'chargeTunnel':
    case 'enterTunnel':
      return ids === null || !isInt(c.tunnel) ? null : { kind, ids, tunnel: c.tunnel };
    case 'defuse':
      // GH-7 S3: the device is an index into the sim's table; whether it exists is `ownership.ts`'s.
      return ids === null || !isInt(c.device) ? null : { kind, ids, device: c.device };
    case 'vent':
      // GH-681: the mode is one of the two words, never a default -- an order
      // that does not say whether its units come back down is refused.
      return ids === null || (c.mode !== 'raid' && c.mode !== 'exit') ? null : { kind, ids, mode: c.mode };
    case 'attack':
    case 'rescue':
    case 'tend': // GH-1946: the medic's tend order, the same shape as a rescue
    case 'repair': // GH-10 S3: the ordered repair, the same shape: the repairers and the hull. Whether a room takes it is `validateCommand`'s.
      return ids === null || !isInt(c.target) ? null : { kind, ids, target: c.target };
    case 'reveal':
      return isInt(c.side) && isInt(c.x) && isInt(c.y) ? { kind, side: c.side, x: c.x, y: c.y } : null;
    case 'callStrike':
      if (!isInt(c.caller) || !isInt(c.x) || !isInt(c.y)) return null;
      // F-R5: `profile` is optional (absent = the air strike) but, when present,
      // must index the FIRE_SUPPORT table -- anything else is refused, never
      // silently turned into an air strike on one machine and not another.
      if (c.profile === undefined) return { kind, caller: c.caller, x: c.x, y: c.y };
      return isInt(c.profile) && c.profile >= 0 && c.profile < FIRE_SUPPORT.length
        ? { kind, caller: c.caller, x: c.x, y: c.y, profile: c.profile }
        : null;
    case 'smoke':
      return ids === null || !isInt(c.x) || !isInt(c.y) ? null : { kind, ids, x: c.x, y: c.y };
    case 'rally':
    case 'digIn':
      // GH-298 (officers S5): the officer rides in its own field, never `ids`; an `ids` sent with it is dropped.
      return isInt(c.officer) ? { kind, officer: c.officer } : null;
    case 'assaultOrder': {
      if (!isInt(c.officer)) return null;
      const squads = cleanIds(c.squads);
      return squads === null ? null : { kind, officer: c.officer, squads };
    }
    case 'setStance': {
      if (ids === null) return null;
      if (c.stance === 'patrol') {
        // N3 Task 9 (Q6): 2 to MAX_PATROL_WAYPOINTS points, each a pair of
        // integers (Q16.16), rebuilt pair by pair; no radius. On the map is
        // `validateCommand`'s, which knows the map.
        if (c.radius !== undefined || !Array.isArray(c.waypoints)) return null;
        const wps = c.waypoints as unknown[];
        if (wps.length < 2 || wps.length > MAX_PATROL_WAYPOINTS) return null;
        const waypoints: [number, number][] = [];
        for (const w of wps) {
          if (!Array.isArray(w) || w.length !== 2 || !isInt(w[0]) || !isInt(w[1])) return null;
          waypoints.push([w[0], w[1]]);
        }
        return { kind, ids, stance: 'patrol', waypoints };
      }
      if (c.waypoints !== undefined || (c.stance !== 'hold' && c.stance !== 'ambush')) return null;
      if (c.stance === 'hold') return c.radius === undefined ? { kind, ids, stance: 'hold' } : null;
      if (c.radius === undefined) return { kind, ids, stance: 'ambush' };
      return isInt(c.radius) && c.radius > 0 && c.radius <= AMBUSH_RADIUS_MAX ? { kind, ids, stance: 'ambush', radius: c.radius } : null;
    }
    case 'build':
      if (!isInt(c.side) || !isStr(c.unit) || !UNIT_ID.test(c.unit)) return null;
      if (c.line === undefined) return { kind, side: c.side, unit: c.unit };
      return isLine(c.line) ? { kind, side: c.side, unit: c.unit, line: c.line } : null;
    case 'cancelBuild':
      return isInt(c.side) && isLine(c.line) && isInt(c.index) && c.index >= -1 && c.index < MAX_LINE_QUEUE
        ? { kind, side: c.side, line: c.line, index: c.index }
        : null;
    case 'setRally':
      return isInt(c.side) && isLine(c.line) && isInt(c.x) && isInt(c.y)
        ? { kind, side: c.side, line: c.line, x: c.x, y: c.y }
        : null;
    case 'clearRally':
      return isInt(c.side) && isLine(c.line) ? { kind, side: c.side, line: c.line } : null;
    case 'support':
      return isInt(c.side) && isSupportKind(c.support) && isInt(c.x) && isInt(c.y)
        ? { kind, side: c.side, support: c.support, x: c.x, y: c.y }
        : null;
    case 'priorityCall':
      // GH-298 (officers S6): the fires officer's call, a `support` with no kind to name.
      return isInt(c.side) && isInt(c.x) && isInt(c.y) ? { kind, side: c.side, x: c.x, y: c.y } : null;
    case 'construct':
    case 'cancelConstruct':
      // The sim's own field-works orders (GH-277) never travel: a client sends
      // `raiseWorks`/`cancelWorks`, which the mission runtime prices and turns
      // into these. A raw `construct` on the wire would raise works unpaid, so
      // it is refused here and vanishes the same way on both machines.
      return null;
    case 'raiseWorks':
      // The player's field-works request, shaped like `build`; a versus room
      // drops it in `validateCommand` (no runtime prices it there).
      // GH-73 (B1): a run's `dir` and `len` travel when present and integers, and are left off when absent, so a footprint
      // work's request is the bytes it always was. A present field that is not an integer refuses the command.
      if (ids === null || !isInt(c.side) || !isStr(c.works) || !UNIT_ID.test(c.works) || !isInt(c.x) || !isInt(c.y)) return null;
      if ((c.dir !== undefined && !isInt(c.dir)) || (c.len !== undefined && !isInt(c.len))) return null;
      return {
        kind,
        side: c.side,
        works: c.works,
        x: c.x,
        y: c.y,
        ids,
        ...(c.dir !== undefined ? { dir: c.dir } : {}),
        ...(c.len !== undefined ? { len: c.len } : {}),
      };
    case 'cancelWorks':
      return isInt(c.side) && isInt(c.site) ? { kind, side: c.side, site: c.site } : null;
    case 'setupReady':
      // GH-976 v2: rebuilt from `side` alone. Whether the room plays a set-up and whose side it is are `validateCommand`'s.
      return isInt(c.side) ? { kind, side: c.side } : null;
    case 'fortify':
      // `kit` is a slot of `Sim.setSetupKit` and (x, y) an integer TILE, not Q16.16; their ranges are `validateCommand`'s (it knows the map).
      return isInt(c.side) && isInt(c.kit) && isInt(c.x) && isInt(c.y) ? { kind, side: c.side, kit: c.kit, x: c.x, y: c.y } : null;
    case 'unfortify':
      return isInt(c.side) && isInt(c.x) && isInt(c.y) ? { kind, side: c.side, x: c.x, y: c.y } : null;
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

/** Shape check only, by the same rules as `cleanCommand`. */
export function isCommand(v: unknown): v is Command {
  return cleanCommand(v) !== null;
}

export function isStamped(v: unknown): v is Stamped {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return isSeat(s.seat) && isInt(s.seq) && isCommand(s.cmd);
}

function parseJson(raw: string): Record<string, unknown> | null {
  if (raw.length > MAX_MESSAGE_BYTES) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function parseClientMsg(raw: string): ClientMsg | null {
  const m = parseJson(raw);
  if (m === null) return null;
  switch (m.t) {
    case 'hello': {
      if (!isStr(m.ticket) || !isStr(m.build)) return null;
      if (m.from === undefined) return { t: 'hello', ticket: m.ticket, build: m.build };
      return isFromTick(m.from) ? { t: 'hello', ticket: m.ticket, build: m.build, from: m.from } : null;
    }
    case 'ready': return { t: 'ready' };
    case 'cmd': {
      const cmd = isInt(m.seq) ? cleanCommand(m.cmd) : null;
      return cmd !== null && isInt(m.seq) ? { t: 'cmd', seq: m.seq, cmd } : null;
    }
    case 'ack': return isFromTick(m.tick) ? { t: 'ack', tick: m.tick } : null;
    case 'hash': return isFromTick(m.tick) && isInt(m.h) ? { t: 'hash', tick: m.tick, h: m.h } : null;
    case 'bye': return { t: 'bye' };
    case 'pause': return { t: 'pause' };
    case 'resume': return { t: 'resume' };
    case 'surrender': return { t: 'surrender' };
    case 'chat': return isStr(m.text) && m.text.length <= CHAT_MAX_CHARS ? { t: 'chat', text: m.text } : null;
    case 'quick': return isQuickChatId(m.id) ? { t: 'quick', id: m.id } : null;
    case 'over': {
      if (!isInt(m.tick) || m.tick < 0) return null;
      if (m.result === undefined) return { t: 'over', tick: m.tick };
      const result = cleanOverResult(m.result);
      return result === null ? null : { t: 'over', tick: m.tick, result };
    }
    case 'advisor': { const a = cleanAdvisorMsg(m.a); return a === null ? null : { t: 'advisor', a }; }
    case 'done': return isInt(m.round) && m.round >= 0 ? { t: 'done', round: m.round } : null;
    default: return null;
  }
}

/** A well-formed `OverResult`, rebuilt field by field, or null: a malformed one voids the whole message. */
function cleanOverResult(v: unknown): OverResult | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  const winner = r.winner;
  if (winner !== 0 && winner !== 1 && winner !== null) return null;
  const by = RESULT_BYS.find((b) => b === r.by);
  return by === undefined ? null : { winner, by };
}

function isFrame(v: unknown): v is Frame {
  if (typeof v !== 'object' || v === null) return false;
  const f = v as Record<string, unknown>;
  return isInt(f.tick) && Array.isArray(f.cmds) && f.cmds.every(isStamped);
}

function isSeatState(v: unknown): v is SeatState {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return isSeat(s.seat) && isStr(s.callsign) && typeof s.connected === 'boolean' && typeof s.ready === 'boolean';
}

const PUBLIC_ID_RE = /^[0-9A-HJKMNP-TV-Z]{8}$/;
const MEMBER_NAME_MAX = 20;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
function cleanSeatMember(v: unknown): SeatMember | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  if (!isStr(o.name) || !isStr(o.publicId) || !PUBLIC_ID_RE.test(o.publicId)) return null;
  const n = Array.from(o.name).length;
  if (n < 1 || n > MEMBER_NAME_MAX) return null;
  const base = { name: o.name, publicId: o.publicId };
  if (o.record === undefined) return base;
  const r = o.record as Record<string, unknown> | null;
  if (typeof r !== 'object' || r === null || !isCount(r.won) || !isCount(r.lost) || !isCount(r.drawn)) return null;
  return { ...base, record: { won: r.won, lost: r.lost, drawn: r.drawn } };
}
/** A lobby seat as the client keeps it: the A3 labels are each dropped when malformed, so a bad label never loses the lobby. */
function cleanLobbySeat(s: SeatState): SeatState {
  // GH-2045: a `specials` list (the retired brigade lobby line) is dropped, whatever a room sends.
  const { member, kind, botModel, ...rest } = s as SeatState & Record<string, unknown>;
  delete rest.specials;
  const m = cleanSeatMember(member);
  const b = botModel === undefined ? null : botModelField(botModel);
  return { ...rest, ...(m !== null ? { member: m } : {}), ...(kind === 'human' || kind === 'bot' ? { kind } : {}), ...(b !== null && b.ok && b.model !== null ? { botModel: b.model } : {}) } as SeatState;
}

/** `log` and `lobby` are the two messages that can exceed the client cap (a
 *  20-minute log is ~24,000 frames, sent in parts of `LOG_PART_CHARS`), so
 *  the size cap applies to CLIENT messages only; a server message is trusted
 *  to come from the room. */
/** Who lost by a room's own ending, or null when it names nobody: a
 *  surrender, a leave (`bye`) and a forfeit name the seat that gave the match
 *  up. A `left` from a room older than this names nobody (`seat` absent): the
 *  seat that hears it stayed. One rule for every client, so both seats of a
 *  match read the same loser from the same message. */
export function endingLoser(reason: string, seat: Seat | undefined): Seat | null {
  if (seat === undefined) return null;
  return reason === 'surrender' || reason === 'left' || reason === 'forfeit' ? seat : null;
}

export function parseServerMsg(raw: string): ServerMsg | null {
  let m: Record<string, unknown>;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return null;
    m = v as Record<string, unknown>;
  } catch {
    return null;
  }
  switch (m.t) {
    case 'lobby': {
      // A lobby has no config until the host has set one; a config that is present must be valid.
      const c = m.config === null || m.config === undefined ? null : validateConfig(m.config);
      if (c === null && m.config !== null && m.config !== undefined) return null;
      if (m.factions !== undefined && !isFactionPair(m.factions)) return null;
      if (m.kit !== undefined && m.kit !== 'matched') return null;
      if (m.winMode !== undefined && winModeField(m.winMode) === undefined) return null;
      const winMode = winModeField(m.winMode);
      if (m.fieldWorks !== undefined && m.fieldWorks !== true) return null;
      // GH-2718 (GH-1417 S4): the chat kill switch is on; absent while chat is open. Stricter than the type on purpose: a
      // lobby naming `chat: true` is refused WHOLE, so a room must never send `true` (an older client would drop the lobby).
      if (m.chat !== undefined && m.chat !== false) return null;
      return Array.isArray(m.seats) && m.seats.every(isSeatState) && isSeat(m.you) && isStr(m.map)
        ? { t: 'lobby', config: c, seats: m.seats.map(cleanLobbySeat), you: m.you, map: m.map, ...(m.factions !== undefined ? { factions: m.factions } : {}), ...(m.kit !== undefined ? { kit: m.kit } : {}), ...(winMode !== undefined ? { winMode } : {}), ...(m.fieldWorks === true ? { fieldWorks: true as const } : {}), ...(m.chat === false ? { chat: false as const } : {}) } : null;
    }
    case 'start': { const c = validateConfig(m.config); return c ? { t: 'start', config: c } : null; }
    case 'chatState': return typeof m.chat === 'boolean' ? { t: 'chatState', chat: m.chat } : null;
    case 'frame': return isInt(m.tick) && Array.isArray(m.cmds) && m.cmds.every(isStamped) ? { t: 'frame', tick: m.tick, cmds: m.cmds } : null;
    case 'stall': {
      if (!((m.reason === 'behind' || m.reason === 'gone' || m.reason === 'round') && isSeat(m.seat))) return null;
      if (m.replay === undefined) return { t: 'stall', reason: m.reason, seat: m.seat, ...(m.loading === true ? { loading: true as const } : {}) };
      return isInt(m.replay) && m.replay >= 0 && m.replay <= 100 ? { t: 'stall', reason: m.reason, seat: m.seat, replay: m.replay } : null;
    }
    case 'resume': return { t: 'resume' };
    case 'hashOk': return isInt(m.tick) ? { t: 'hashOk', tick: m.tick } : null;
    case 'desync': return isInt(m.tick) && Array.isArray(m.hashes) && m.hashes.length === 2 && m.hashes.every(isInt)
      ? { t: 'desync', tick: m.tick, hashes: [m.hashes[0], m.hashes[1]] } : null;
    case 'log': {
      const c = validateConfig(m.config);
      if (!c || !Array.isArray(m.frames) || !m.frames.every(isFrame)) return null;
      if (m.from !== undefined && !isFromTick(m.from)) return null;
      const from = m.from === undefined ? {} : { from: m.from };
      if (m.part === undefined && m.parts === undefined) return { t: 'log', config: c, frames: m.frames, ...from };
      return isInt(m.part) && isInt(m.parts) && m.part >= 0 && m.part < m.parts
        ? { t: 'log', config: c, frames: m.frames, part: m.part, parts: m.parts, ...from } : null;
    }
    // GH-2595: bounded as `dropped` is: the room clamps both figures (`pausedMsg`), so nothing it sends is refused.
    case 'paused': return isSeat(m.seat) && isInt(m.remainingMs) && m.remainingMs >= 0 && Array.isArray(m.pausesLeft) && m.pausesLeft.length === 2 && m.pausesLeft.every(isPausesLeft)
      ? { t: 'paused', seat: m.seat, remainingMs: m.remainingMs, pausesLeft: [m.pausesLeft[0], m.pausesLeft[1]] } : null;
    case 'cmdRefused': return { t: 'cmdRefused' };
    case 'chat': return isSeat(m.seat) && isStr(m.text) ? { t: 'chat', seat: m.seat, text: m.text } : null;
    case 'quick': return isSeat(m.seat) && isQuickChatId(m.id) ? { t: 'quick', seat: m.seat, id: m.id } : null;
    case 'dropped': return isSeat(m.seat) && isInt(m.remainingMs) && m.remainingMs >= 0 ? { t: 'dropped', seat: m.seat, remainingMs: m.remainingMs } : null;
    case 'back': return isSeat(m.seat) ? { t: 'back', seat: m.seat } : null;
    case 'ended': {
      if (!(ENDED_REASONS as readonly unknown[]).includes(m.reason)) return null;
      const reason = m.reason as EndedReason;
      if (m.seat === undefined) return { t: 'ended', reason };
      if (!isSeat(m.seat)) return null;
      // A cause is read on a forfeit only; anything else in it is dropped, never trusted.
      return reason === 'forfeit' && m.cause === 'held' ? { t: 'ended', reason, seat: m.seat, cause: 'held' } : { t: 'ended', reason, seat: m.seat };
    }
    case 'advisor': {
      const a = cleanAdvisorMsg(m.a);
      return a !== null && (m.from === 'human' || m.from === 'advisor') ? { t: 'advisor', from: m.from, a } : null;
    }
    case 'advisors': {
      const p = m.present;
      const ok = (v: unknown): v is AdvisorScope | null => v === null || (ADVISOR_SCOPES as readonly unknown[]).includes(v);
      return Array.isArray(p) && p.length === 2 && ok(p[0]) && ok(p[1]) ? { t: 'advisors', present: [p[0], p[1]] } : null;
    }
    case 'error': {
      if (!(ERROR_CODES as readonly unknown[]).includes(m.code)) return null;
      const code = m.code as ErrorCode;
      // A build is a short printable string; anything else is dropped, never trusted.
      return typeof m.build === 'string' && /^[\x20-\x7e]{1,80}$/.test(m.build) ? { t: 'error', code, build: m.build } : { t: 'error', code };
    }
    default: return null;
  }
}
