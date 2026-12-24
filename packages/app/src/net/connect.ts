/**
 * Resolves the battlefield's transport BEFORE the sim exists (spec §3.3): a
 * `LocalTransport` with no `?net`, else a room. In order:
 *
 *  1. a transport the lobby handed over for this code (`handoff.ts`) is
 *     returned -- it has already seen the room's `start` -- after the
 *     battlefield's hooks replace the lobby's (`setHooks`): from here the
 *     battlefield owns it and closes it on leave;
 *  2. a ticket this tab stored for this code (`ticket-store.ts`) rejoins its
 *     own seat: a socket with that ticket and no request, which the room
 *     answers with its `log` (or its lobby, before the start). That is the
 *     reload path (R-B6), with or without `seat` on the URL. Before that
 *     socket opens, ONE `GET /snapshot` asks the room for its latest snapshot
 *     (snapshot S4, `prepareRejoin`): a snapshot that passes every check made
 *     without the room's config makes the `hello` carry `from`, and anything
 *     else leaves it exactly as it was. The room's config arrives only with the
 *     `log`, so a sandbox room's reload asks too and is answered 204;
 *  3. `seat` on the URL with no stored ticket is refused (`RELOAD_REFUSED`);
 *  4. otherwise `?net=new` creates a room and rewrites the URL to
 *     `?net=<code>&seat=0` and stores its ticket; a bare `?net=<code>` does
 *     NOT join: it throws `JoinNeedsConfirmation` (review 559 F8) and the battlefield
 *     redirects to the `/versus/<code>` Join confirmation, which seats and
 *     readies only on the player's own click.
 *
 * The returned promise resolves at the room's `start` (or `log`), which
 * carries the seed and the map both machines run.
 *
 * Nothing here reads a Vite define: the `build` string is the caller's
 * (`main.ts` composes it from `__APP_BUILD__` and `__APP_COMMIT__`), so this
 * module runs under vitest, where those defines do not exist.
 */
import { playerId } from './player-id';
import { takeHanded } from './handoff';
import { OfflineMatchGone, isOfflineCode, takeOffline } from './offline-slot';
import type { SeatLabel } from './seat-label';
import { reportTargetOf } from './report-target';
import { forgetSeat, loadSeat, saveSeat } from './ticket-store';
import { shippedContentDigest } from './content-digest';
import { prepareRejoin, snapshotLink, type Prepared, type SnapshotLink } from './snapshot-link';
import type { StorageLike } from '../telemetry/identity';
import { LocalTransport, WsTransport, callsignOrDefault, type AdvisorScope, type Faction, type LobbyKit, type Matchup, type MatchConfig, type MatchTransport, type Seat, type SeatState, type SocketLike, type WinMode } from '@lions/net';

export interface ConnectDeps {
  fetch: typeof fetch;
  origin: string;
  openSocket: (url: string) => SocketLike;
  replaceUrl: (code: string, seat: Seat) => void;
  note: (text: string) => void;
  /** Where the anonymous player id lives (`player-id.ts`); null when storage is blocked. */
  store: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** Where this tab keeps its seat tickets (`sessionStorage`, `ticket-store.ts`);
   *  absent or null when storage is blocked, and then a reload cannot rejoin. */
  session?: StorageLike | null;
  /** The battlefield's own `req.signal`: a player who leaves while the room
   *  waits for the other seat must not leave a socket behind (the disposer
   *  contract), and the boot must not resolve into a screen already gone. */
  signal?: AbortSignal;
}

export interface Connected {
  transport: MatchTransport;
  seat: Seat | null;
  config: MatchConfig | null;
  /** The lobby's seat labels, present only on the handed-over path (GH-1075 A3, §0.14). */
  labels?: [SeatLabel | null, SeatLabel | null];
  /** What the reload's snapshot GET found, made BEFORE the `hello` (snapshot S4). Present on the
   *  stored-ticket path only; `settleRejoin` takes it as it is. A `path: 'snapshot'` result means the
   *  transport was opened with `from`, and the battlefield owes it the post-hello restore. */
  rejoin?: Prepared;
  /** The seat's upload link, for the snapshot producer. Present whenever this tab knows the seat's
   *  ticket (a handed-over, reloaded, created or joined seat); absent for a `LocalTransport`. */
  snapshots?: SnapshotLink;
  /** GH-2719 (GH-1417 S4): the last lobby this seat waited in before the start said chat is closed (the operator's kill switch).
   *  Set on the stored-ticket path, which waits in its own lobby; a handed-over seat's inbox already heard the lobby's. */
  chatClosed?: true;
  /** GH-2948: the room is a PUBLIC one (the casual queue's), where the room drops typed `chat` (GH-687), so the chat offers no text
   *  input. From the lobby's hand-over, or from the stored seat on a reload or rejoin. Absent everywhere else. */
  publicRoom?: true;
  /** GH-2911: the other seat's member public id, present only when this seat is in a PUBLIC room (its stored seat says so, the casual
   *  queue's) and that seat is a member (`reportTargetOf`). Absent everywhere else, and then no Report is offered. Set on the
   *  handed-over path from the lobby's labels, and on a reload from the id the hand-over kept with the stored seat (GH-2919,
   *  `ticket-store.ts`'s `peer`): a reload of a running match is told no lobby, so it knows no labels (as its seat names show). */
  reportTarget?: string;
}

/** Thrown for a URL that carries `seat` when this tab holds no ticket for
 *  that room (N0 final review M1): a /join from it would take the other seat
 *  of the room this URL already sits in. */
export const RELOAD_REFUSED = 'this tab holds no seat in that room, so a reload cannot rejoin it; open a new room (?net=new)';

/** `?net=<code>` with nothing to join WITH: no transport handed over by the
 *  lobby and no ticket this tab already holds (security review review 559, F8).
 *  A link must not seat whoever follows it in somebody's room and ready them,
 *  so `connectMatch` refuses before any request and the battlefield sends the
 *  visitor to `/versus/<code>`, where a callsign and an explicit Join come
 *  first. The URL form keeps working; it just arrives at the confirmation. */
export class JoinNeedsConfirmation extends Error {
  constructor(readonly code: string) {
    super(`joining room ${code} needs the Join confirmation`);
    this.name = 'JoinNeedsConfirmation';
  }
}

const aborted = (): DOMException => new DOMException('left while connecting to the room', 'AbortError');

/** The seat's snapshot link. The ticket goes into `Authorization` and nowhere else (`snapshot-link.ts`). */
const linkFor = (code: string, ticket: string, deps: ConnectDeps): SnapshotLink =>
  snapshotLink({ fetch: deps.fetch, origin: deps.origin, code, ticket, ...(deps.signal ? { signal: deps.signal } : {}) });

export async function connectMatch(query: URLSearchParams, mapId: string, build: string, deps: ConnectDeps): Promise<Connected> {
  const net = query.get('net');
  if (net === null) return { transport: new LocalTransport(), seat: null, config: null };
  // GH-1388: an OFFLINE match against the computer seat. The lobby armed it in this realm; nothing is asked of any server. A page that
  // is reloaded or opened afresh finds nothing armed and says so (`OfflineMatchGone`) instead of looking for a room that never existed.
  if (isOfflineCode(net)) {
    const armed = takeOffline();
    if (deps.signal?.aborted) {
      armed?.transport.close();
      throw aborted();
    }
    if (armed === null) throw new OfflineMatchGone();
    return armed;
  }
  const creating = net === 'new';
  // Room codes are upper case; a code typed or pasted in lower case is the same room.
  const joinCode = net.toUpperCase();
  // A screen already left when this runs must take nothing: no socket is
  // opened and no request made. A handed transport is LEFT (M-5): `close()`,
  // a `bye`, exactly what the battlefield's own disposer sends for the same
  // intent -- the player navigated away from a started match. A detach (no
  // bye) left the other seat in an endless 'gone' stall whose only way out
  // was its own surrender.
  if (deps.signal?.aborted) {
    if (!creating) takeHanded(joinCode)?.transport.close();
    throw aborted();
  }
  if (!creating) {
    const handed = takeHanded(joinCode);
    if (handed !== null) {
      // The lobby's hooks come off and the battlefield's go on, in one call.
      // The match has started, so only what can still arrive matters: a
      // desync and an end are noted as `awaitStart` notes them; nothing can
      // fail the boot any more, and the lobby's screen is gone. An `ended`
      // or a `paused` that landed while nobody but the lobby was listening
      // is not lost (M-2): `setHooks` replays what is in force to every hook
      // it installs -- this note, and the battlefield's own `onEnded` and
      // `onPaused`, set right after this returns.
      handed.transport.setHooks({
        onLobby: undefined,
        onChat: undefined,
        onPaused: undefined,
        onStart: () => {},
        onError: () => {},
        onDesync: (tick) => deps.note(`DESYNC at tick ${tick}`),
        onEnded: (reason) => deps.note(`match ended: ${reason}`),
      });
      // The lobby stored the seat's ticket when it opened the room: the producer's link uses it.
      const held = loadSeat(deps.session ?? null, joinCode);
      const heldTicket = held?.ticket;
      // GH-2911: a public room's other seat, as the lobby's labels named it.
      const target = reportTargetOf(held?.public === true, handed.seat, [handed.labels?.[0]?.publicId, handed.labels?.[1]?.publicId]);
      // GH-2919: kept with the stored seat, so a reload of this running match (told no lobby) can still offer Report for that player.
      if (held !== null && held.public === true) saveSeat(deps.session ?? null, joinCode, { ticket: held.ticket, seat: held.seat, public: true, ...(target === null ? {} : { peer: target }) });
      const withTarget: Connected = target === null ? handed : { ...handed, reportTarget: target };
      return heldTicket === undefined ? withTarget : { ...withTarget, snapshots: linkFor(joinCode, heldTicket, deps) };
    }
    const stored = loadSeat(deps.session ?? null, joinCode);
    if (stored !== null) {
      deps.note(`Room ${joinCode} · seat ${stored.seat} · rejoining`);
      const link = linkFor(joinCode, stored.ticket, deps);
      // The one request a reload makes before its `hello`. It never throws: any failure is `path: 'full'`,
      // and the `hello` is then today's.
      const rejoin = await prepareRejoin(link, { code: joinCode, build, contentDigest: shippedContentDigest() });
      // `prepareRejoin` reads a caller's abort as `fetch_failed`. A page left during the GET opens no socket
      // (the disposer contract), exactly as one left during the socket wait does.
      if (deps.signal?.aborted) throw aborted();
      // GH-2919: the room tells a reloaded seat no lobby, so the other seat's public id is the one the hand-over stored.
      const target = reportTargetOf(stored.public === true, stored.seat, stored.seat === 0 ? [undefined, stored.peer] : [stored.peer, undefined]);
      const started = await awaitStart(joinCode, stored.seat, stored.ticket, build, deps, link, rejoin, stored.public === true);
      // A lobby this reload waited in (a reload before the start) may have named the other seat when nothing was stored; a room's two
      // seats never change, so a stored id and a lobby's are the same player.
      // GH-2948: a public room stays public across a reload, a guest opposite or not.
      const room: Connected = stored.public === true ? { ...started, publicRoom: true } : started;
      return target === null ? room : { ...room, reportTarget: target };
    }
  }
  // `?net=new` rewrites the URL to `?net=<code>&seat=0`, so `seat` on the URL
  // means this page has been here before. With no ticket stored for it (a
  // new tab, blocked storage), a /join would take seat 1 of the host's OWN
  // room, leave seat 0 empty in the lobby, and answer the real guest 409 --
  // a wedged room with a blank stage. Say so instead.
  if (query.has('seat')) throw new Error(RELOAD_REFUSED);
  // Reaching here with a code means a LINK, not the lobby's hand-over and not
  // a reload of this tab's own seat (both returned above): confirm first.
  if (!creating) throw new JoinNeedsConfirmation(joinCode);
  const callsign = callsignOrDefault(query.get('callsign'));
  // The room's mode is fixed at create; a joiner takes whatever the room is.
  const mode = query.get('mode') === 'versus' ? 'versus' : 'sandbox';
  const url = creating ? `${deps.origin}/api/match` : `${deps.origin}/api/match/${encodeURIComponent(joinCode)}/join`;
  const res = await deps.fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ player: playerId(deps.store), callsign, map: mapId, build, ...(creating ? { mode } : {}) }),
    ...(deps.signal ? { signal: deps.signal } : {}),
  });
  if (res.status !== 201 && res.status !== 200) throw new Error(`match ${creating ? 'create' : 'join'} failed: HTTP ${res.status}`);
  const { code, seat, ticket } = (await res.json()) as { code: string; seat: Seat; ticket: string };
  if (deps.signal?.aborted) throw aborted();
  // Stored before the URL names the room, so a reload of the rewritten URL finds it.
  saveSeat(deps.session ?? null, code, { ticket, seat });
  if (creating) deps.replaceUrl(code, seat);
  deps.note(`Room ${code} · seat ${seat} · waiting for the other seat`);
  return awaitStart(code, seat, ticket, build, deps, linkFor(code, ticket, deps));
}

/** GH-2919: keeps the other seat's member public id with this PUBLIC seat's stored record (`ticket-store.ts`'s `peer`), and returns it;
 *  null, writing nothing, when that seat names no well-formed public id (a guest, not yet in). Only ever called for a public seat. */
function keepPeer(session: StorageLike | null, code: string, ticket: string, seat: Seat, seats: readonly SeatState[]): string | null {
  const id = (n: Seat): string | undefined => seats.find((x) => x.seat === n)?.member?.publicId;
  const target = reportTargetOf(true, seat, [id(0), id(1)]);
  if (target !== null) saveSeat(session, code, { ticket, seat, public: true, peer: target });
  return target;
}

/** Opens the room's socket with `ticket` and resolves at the room's `start`
 *  (a `log` on a rejoin becomes one: `WsTransport` begins from its config).
 *  A `rejoin` that found a snapshot makes the `hello` carry `from` (the frame after the snapshot's), and
 *  the transport's clock begin there; any other `rejoin`, or none, opens it as it always was. */
function awaitStart(code: string, seat: Seat, ticket: string, build: string, deps: ConnectDeps, snapshots: SnapshotLink, rejoin?: Prepared, pub = false): Promise<Connected> {
  const from = rejoin?.path === 'snapshot' ? rejoin.verified.frameTick + 1 : undefined;
  const wsUrl = `${deps.origin.replace(/^http/, 'ws')}/api/match/${encodeURIComponent(code)}/ws`;
  return new Promise<Connected>((resolve, reject) => {
    let settled = false;
    const fail = (err: Error): void => {
      if (settled) return;
      settled = true;
      deps.signal?.removeEventListener('abort', onAbort);
      transport.close();
      reject(err);
    };
    // A room that refuses this ticket or has ended will refuse it again: the
    // next reload must fall to a fresh join rather than loop on it (R-B19). A
    // build mismatch keeps it -- the room is alive and the seat still ours.
    const failStale = (err: Error): void => {
      if (!settled) forgetSeat(deps.session ?? null, code);
      fail(err);
    };
    const onAbort = (): void => fail(aborted());
    // GH-2719: what the last lobby said of chat (silence is open), carried into the match.
    let chatClosed = false;
    // GH-2919: a public seat that waits in a lobby here (a battlefield loaded before the start) learns the other seat from it.
    let peer: string | null = null;
    const transport: WsTransport = new WsTransport(() => deps.openSocket(wsUrl), ticket, build, {
      // Ready only once BOTH seats are in: the room starts at the second ready.
      onLobby: (seats, _you, _map, _factions, _kit, _winMode, _fieldWorks, chat) => {
        chatClosed = chat === false;
        if (pub) peer = keepPeer(deps.session ?? null, code, ticket, seat, seats) ?? peer;
        if (seats.length === 2 && seats.every((s) => s.connected)) transport.ready();
      },
      onStart: (config) => {
        if (settled) return;
        settled = true;
        deps.signal?.removeEventListener('abort', onAbort);
        resolve({ transport, seat, config, snapshots, ...(rejoin ? { rejoin } : {}), ...(chatClosed ? { chatClosed: true as const } : {}), ...(peer === null ? {} : { reportTarget: peer }) });
      },
      onError: (c) => {
        if (c === 'bad_ticket') failStale(new Error(`room refused: ${c}`));
        else if (c === 'build_mismatch') fail(new Error(`room refused: ${c}`));
      },
      onDesync: (tick) => deps.note(`DESYNC at tick ${tick}`),
      onEnded: (reason) => {
        deps.note(`match ended: ${reason}`);
        // Before the start an ended room can never start: fail the boot rather
        // than wait on it forever.
        failStale(new Error(`room ended before the start: ${reason}`));
      },
    }, undefined, 'seat', from !== undefined ? { from } : {});
    deps.signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// --- the lobby's half (N1b task 6, R-B8) -----------------------------------
// `connectMatch` cannot serve the lobby: it says `ready` by itself once both
// seats are in and resolves only at the start. The lobby needs the opposite --
// an open, NOT-yet-started transport whose Ready is the player's click -- so
// this is its own path, beside that one and sharing only the ticket store.

/** What the `/versus` screens ask for. */
export type RoomRequest =
  /** `matchup`: the host's pick -- KDF or Sarim for itself, or the mirror.
   *  `winMode` (GH-976 P2): the host's win mode; absent is annihilation and the body says nothing of it.
   *  `fieldWorks` (versus field works): the host's toggle, offered for an annihilation KDF-v-KDF room only; absent is off. */
  | { kind: 'create'; map: string; callsign: string; matchup?: Matchup; winMode?: WinMode; fieldWorks?: true }
  | { kind: 'join'; code: string; callsign: string }
  /** GH-2250: a PUBLIC room the casual queue made (`matched`): the seat and its ticket are the queue's, so no request is made.
   *  The ticket is stored like any seat's (the battlefield's reload rejoins with it) and the socket says only `hello`. */
  | { kind: 'ticket'; code: string; seat: Seat; ticket: string };

/** The room as its first `lobby` message described it. */
export interface LobbyState {
  seats: SeatState[];
  map: string;
  /** Each seat's faction, by seat; the KDF mirror for a room that names none. */
  factions: [Faction, Faction];
  /** The room's kit rule: always `matched` (GH-2045); a lobby that names another never reaches here. */
  kit: LobbyKit;
  /** The room's win mode when the lobby names one (GH-976 P2); absent is annihilation. */
  winMode?: WinMode;
  /** Versus field works: the host opened the room with them; absent is off. */
  fieldWorks?: true;
  /** GH-2719 (GH-1417 S4): the operator's chat kill switch is on (the room drops every chat line); absent is open. */
  chat?: false;
}

/** An open room: its code, this tab's seat, the live transport (nothing said
 *  but `hello`), and the lobby it first answered with. */
export interface OpenedRoom {
  code: string; seat: Seat; transport: WsTransport; lobby: LobbyState;
  /** GH-2250: a PUBLIC room (the casual queue's): opened by its ticket, or rejoined from a seat stored as public. */
  public?: true;
}

export type OpenDeps = Pick<ConnectDeps, 'fetch' | 'origin' | 'openSocket' | 'store' | 'session' | 'signal'>;

/** How long the room's create or join POST may take, answer body included (GH-2517). Past it the request is aborted
 *  and the open is a `failed` refusal, which the lobby words with its existing failed line. */
export const ROOM_POST_DEADLINE_MS = 10_000;
/** How long the room's socket may take to answer with its first `lobby` (GH-2517). The transport reconnects every
 *  second for as long as the socket cannot open (a proxy that blocks upgrades, a room object that is down), so
 *  without this the lobby screen waits forever with its buttons disabled. Past it the transport is closed and the
 *  open is a `failed` refusal. */
export const LOBBY_DEADLINE_MS = 15_000;

/** Why a room could not be opened, as the lobby words it: no such room, a
 *  full one, a different build, or anything else (offline, a 5xx, a room
 *  that ended before it answered). GH-3004: a create the day refuses is
 *  `rooms_mine` (a member's own rooms for the day, with the server's `limit`)
 *  `rooms_full` (the day's rooms) or `rooms_guests` (the guests' share, where
 *  signing in would open one), each with `until`, when it ends. */
export type RefusedReason = 'not_found' | 'full' | 'build' | 'failed' | 'rooms_mine' | 'rooms_full' | 'rooms_guests';

/** GH-3004: a create's 503 that names the day's limit (`{ refused: 'mine', limit }`, `{ refused: 'day' }` or `{ refused: 'guests' }`, with
 *  `Retry-After`), or null for any other answer, which stays `failed`. */
async function dayRefusal(res: Response): Promise<{ reason: 'rooms_mine' | 'rooms_full' | 'rooms_guests'; until: number; limit?: number } | null> {
  const secs = Number(res.headers.get('retry-after'));
  if (!Number.isFinite(secs) || secs <= 0) return null;
  const body = (await res.json().catch(() => null)) as { refused?: unknown; limit?: unknown } | null;
  const until = Date.now() + secs * 1000;
  if (body?.refused === 'day') return { reason: 'rooms_full', until };
  if (body?.refused === 'guests') return { reason: 'rooms_guests', until };
  if (body?.refused === 'mine' && typeof body.limit === 'number' && Number.isInteger(body.limit) && body.limit > 0) return { reason: 'rooms_mine', until, limit: body.limit };
  return null;
}

export class RoomRefused extends Error {
  /** `stale`: the room refused THIS TICKET (`bad_ticket`) or has ended -- the
   *  only refusals after which a fresh join is worth trying. */
  readonly limit: number | undefined;
  readonly until: number | undefined;
  constructor(readonly reason: RefusedReason, detail: string, readonly stale = false, more: { limit?: number; until?: number } = {}) {
    super(detail);
    this.name = 'RoomRefused';
    this.limit = more.limit;
    this.until = more.until;
  }
}

/** The room this tab holds a seat in has ALREADY STARTED (a lobby reloaded
 *  after the start, Task 7 review (g)). Still a `failed` refusal to anything
 *  that only knows `RoomRefused`; the lobby reads `map` and goes to the match
 *  (`routes.sandbox(map)?net=<code>`), where `connectMatch` rejoins with the
 *  stored ticket this refusal leaves in place. */
export class RoomStarted extends RoomRefused {
  constructor(readonly map: string, readonly code: string) {
    super('failed', `room ${code} already started on ${map}`);
    this.name = 'RoomStarted';
  }
}

/**
 * Creates (`mode: 'versus'`, the chosen map) or joins a room and opens its
 * socket, resolving at the room's FIRST `lobby` message with no `ready` sent.
 * The ticket is stored (`ticket-store.ts`) as soon as it is known, so the
 * battlefield's reload path finds it. A join for a code this tab already
 * holds a seat in rejoins that seat with the stored ticket (a reload of the
 * lobby); if the room refuses it, the ticket is forgotten and the join goes
 * on as a fresh request.
 */
export async function openRoom(req: RoomRequest, build: string, deps: OpenDeps): Promise<OpenedRoom> {
  const session = deps.session ?? null;
  if (req.kind === 'ticket') {
    const code = req.code.toUpperCase();
    if (deps.signal?.aborted) throw aborted();
    saveSeat(session, code, { ticket: req.ticket, seat: req.seat, public: true });
    return awaitLobby(code, req.seat, req.ticket, build, deps, true);
  }
  if (req.kind === 'join') {
    const code = req.code.toUpperCase();
    const stored = loadSeat(session, code);
    if (stored !== null) {
      try {
        return await awaitLobby(code, stored.seat, stored.ticket, build, deps, stored.public === true);
      } catch (err) {
        // Only a ticket the room no longer honours (or a room that ended) is
        // forgotten and falls through to a fresh join. A build mismatch, a
        // match already running (the battlefield's rejoin needs this ticket)
        // and anything else are the caller's to show.
        if (!(err instanceof RoomRefused && err.stale)) throw err;
        forgetSeat(session, code);
        // GH-2250: a public room takes only the queue's ticket, so there is no fresh join to fall to: the room is gone.
        if (stored.public === true) throw err;
      }
    }
  }
  const creating = req.kind === 'create';
  const url = creating ? `${deps.origin}/api/match` : `${deps.origin}/api/match/${encodeURIComponent(req.code.toUpperCase())}/join`;
  const player = playerId(deps.store);
  const body = creating
    ? { player, callsign: callsignOrDefault(req.callsign), map: req.map, build, mode: 'versus', matchup: req.matchup ?? 'mirror', ...(req.winMode === undefined ? {} : { winMode: req.winMode }), ...(req.fieldWorks === true ? { fieldWorks: true } : {}) }
    : { player, callsign: callsignOrDefault(req.callsign), build };
  // GH-2517: the POST and its answer body race a deadline. The request carries its own signal, aborted by the
  // caller's (leaving the screen) or by the deadline; only the caller's is `aborted()`, the deadline is `failed`.
  const ctl = new AbortController();
  const onOuter = (): void => ctl.abort();
  if (deps.signal?.aborted === true) ctl.abort();
  deps.signal?.addEventListener('abort', onOuter, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Rejected BEFORE the abort: an aborting fetch rejects at once, and the race must be won by the deadline.
      reject(new RoomRefused('failed', `match ${req.kind} failed: no answer within ${ROOM_POST_DEADLINE_MS} ms`));
      ctl.abort();
    }, ROOM_POST_DEADLINE_MS);
  });
  let answer: { code: string; seat: Seat; ticket: string };
  try {
    let res: Response;
    try {
      res = await Promise.race([deps.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctl.signal,
      }), deadline]);
    } catch (err) {
      if (deps.signal?.aborted) throw aborted();
      if (err instanceof RoomRefused) throw err;
      throw new RoomRefused('failed', `match ${req.kind} failed: ${String(err)}`);
    }
    if (res.status !== 201 && res.status !== 200) {
      if (creating && res.status === 503) {
        const day = await Promise.race([dayRefusal(res), deadline]);
        if (day !== null) throw new RoomRefused(day.reason, `match create refused: ${day.reason}`, false, day);
      }
      // A malformed code is answered 400 by the route: to a player that is no such room.
      const reason: RefusedReason = creating ? 'failed' : res.status === 404 || res.status === 400 ? 'not_found' : res.status === 409 ? 'full' : 'failed';
      throw new RoomRefused(reason, `match ${req.kind} failed: HTTP ${res.status}`);
    }
    answer = (await Promise.race([res.json(), deadline])) as { code: string; seat: Seat; ticket: string };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onOuter);
  }
  const { code, seat, ticket } = answer;
  if (deps.signal?.aborted) throw aborted();
  saveSeat(session, code, { ticket, seat });
  return awaitLobby(code, seat, ticket, build, deps);
}

/** Opens the room's socket with `ticket` and resolves at its first `lobby`.
 *  The transport's hooks here only settle this promise: the lobby screen
 *  replaces them (`setHooks`) as soon as it holds the transport.
 *
 *  A `start` (or a `log`, which a rejoin into a running match is answered
 *  with) before any lobby means the match is already under way: the lobby has
 *  nothing to show. The transport is let go with `detach` -- no `bye`, which
 *  would end a live match for the other seat -- and the stored ticket stays
 *  for the battlefield's own rejoin, which the rejection (`RoomStarted`,
 *  naming the started config's map) sends the lobby to. */
function awaitLobby(code: string, seat: Seat, ticket: string, build: string, deps: OpenDeps, pub = false): Promise<OpenedRoom> {
  const wsUrl = `${deps.origin.replace(/^http/, 'ws')}/api/match/${encodeURIComponent(code)}/ws`;
  return new Promise<OpenedRoom>((resolve, reject) => {
    let settled = false;
    const fail = (err: Error, bye = true): void => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      deps.signal?.removeEventListener('abort', onAbort);
      if (bye) transport.close(); else transport.detach();
      reject(err);
    };
    const onAbort = (): void => fail(aborted());
    const transport: WsTransport = new WsTransport(() => deps.openSocket(wsUrl), ticket, build, {
      onLobby: (seats, _you, map, factions, kit, winMode, fieldWorks, chat) => {
        if (settled) return;
        settled = true;
        // GH-2919: the face-off's first lobby names the other seat; kept now, so a reload as the room starts (`RoomStarted`, which
        // sends the player to the battlefield with no hand-over) still has it.
        if (pub) keepPeer(deps.session ?? null, code, ticket, seat, seats);
        clearTimeout(deadline);
        deps.signal?.removeEventListener('abort', onAbort);
        resolve({ code, seat, transport, lobby: { seats, map, factions: factions ?? ['kdf', 'kdf'], kit: kit ?? 'matched', ...(winMode === undefined ? {} : { winMode }), ...(fieldWorks === true ? { fieldWorks } : {}), ...(chat === false ? { chat } : {}) }, ...(pub ? { public: true as const } : {}) });
      },
      onStart: (config) => fail(new RoomStarted(config.map, code), false),
      onError: (c) => {
        if (c === 'build_mismatch') fail(new RoomRefused('build', `room refused: ${c}`));
        else if (c === 'bad_ticket') fail(new RoomRefused('failed', `room refused: ${c}`, true));
        else if (c === 'full') fail(new RoomRefused('full', `room refused: ${c}`));
      },
      onEnded: (reason) => fail(new RoomRefused('failed', `room ended before the lobby: ${reason}`, true)),
    });
    // GH-2517: a socket that never answers is given up at the deadline (`fail` closes the transport, and with it
    // the reconnect timer). Armed once the transport exists, like `transport` itself, which `fail` and the hooks
    // read only after construction: an `openSocket` that throws leaves no timer behind.
    const deadline = setTimeout(() => fail(new RoomRefused('failed', `no lobby from room ${code} within ${LOBBY_DEADLINE_MS} ms`)), LOBBY_DEADLINE_MS);
    deps.signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// --- the advisor's ticket (N4a Task 9, decision D1) ----------------------------

/** The room's answer to an advisor-ticket request was not a ticket: `status` is
 *  the HTTP status, 0 for a request that never got one (offline) or an answer
 *  with no ticket in it. The lobby words every one of them the same way. */
export class AdvisorRefused extends Error {
  constructor(readonly status: number) {
    super(`advisor ticket refused: HTTP ${status}`);
    this.name = 'AdvisorRefused';
  }
}

/**
 * Trades this seat's ticket for an advisor ticket on the same seat
 * (`POST /api/match/:code/advisor`). Like the rest of this module the ticket
 * travels in the body only: a URL is logged and remembered, a body is not.
 * An advisor ticket cannot be traded for another (the Worker refuses it).
 */
export async function requestAdvisorTicket(
  code: string,
  seatTicket: string,
  scope: AdvisorScope,
  deps: Pick<ConnectDeps, 'fetch' | 'origin' | 'signal'>,
): Promise<string> {
  let res: Response;
  try {
    res = await deps.fetch(`${deps.origin}/api/match/${encodeURIComponent(code.toUpperCase())}/advisor`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket: seatTicket, scope }),
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
  } catch {
    throw new AdvisorRefused(0);
  }
  if (res.status !== 200 && res.status !== 201) throw new AdvisorRefused(res.status);
  let body: unknown;
  try { body = await res.json(); } catch { throw new AdvisorRefused(0); }
  const ticket = typeof body === 'object' && body !== null ? (body as { ticket?: unknown }).ticket : undefined;
  if (typeof ticket !== 'string' || ticket === '') throw new AdvisorRefused(0);
  return ticket;
}

/** The lobby's call: the seat ticket this tab stored for `code` (`ticket-store.ts`)
 *  is what is traded. A tab that holds no seat in the room has nothing to trade. */
export async function inviteAdvisor(
  code: string,
  scope: AdvisorScope,
  deps: Pick<ConnectDeps, 'fetch' | 'origin' | 'session' | 'signal'>,
): Promise<string> {
  const stored = loadSeat(deps.session ?? null, code);
  if (stored === null) throw new AdvisorRefused(0);
  return requestAdvisorTicket(code, stored.ticket, scope, deps);
}
