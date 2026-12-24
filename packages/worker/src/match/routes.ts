/** `/api/match*` (spec §3.2.1): create, join, the advisor ticket, the snapshot, the local-only watch ticket and the
 *  socket upgrade. GH-954 W1: a seat's `kind` ('bot' or 'human') is ASSERTED BY THE CLIENT at create and join, so in
 *  production nothing proves a room is a bot match: `/watch`'s "both seats are bots" check is a local sanity check,
 *  and the real guards are its 404 (no `ARENA_WATCH`, set only by the local relay) and the HMAC ticket. Never weaken
 *  the 404 on the strength of the bots check. Origin
 *  is REQUIRED (the `/api/feedback` rule, `../origin.ts`), on the upgrade too.
 *  ROOM_LIMIT counts create, join and the advisor ticket only: a client reconnecting once a
 *  second would trip a six-a-minute limit on the upgrade (R20). The upgrade
 *  has its own, WS_LIMIT, at 60 a minute (#559 M-1). The snapshot has its own too, SNAP_LIMIT,
 *  at 12 a minute (snapshot S3, Ruling 12). */
import { admitRoom, refundRoom, ROOM_DAY_MEMBER_CAP, secondsToReset } from './room-budget';
import type { DurableObjectNamespaceLike, Env, RateLimiter } from '../d1';
import { originAllowed } from '../origin';
import { readCapped } from '../read-capped';
import { isInst, mintInst, signTicket, verifyTicket } from './ticket';
import { mintCode, isCode } from './code';
import { botModelField, ADVISOR_SCOPES, SNAPSHOT_MAX_COMPRESSED_BYTES, fieldWorksRequest, matchupAllowed, matchupField, versusMapAllowed, winModeRequest, type AdvisorScope } from '@lions/net';
import { accountsOpen } from '../account/member';
import { seatMemberOf } from '../account/seat-member';
import { callsignField, kitClaimRefusal, mapField, paceField, seatKindField, textField } from './room-fields';
import { errorSummary } from './error-summary';
import { ipBudgetAddress } from '../rate-day';
import { roomCreationOpen, ROOMS_CLOSED_TEXT } from './room-switch';

/** A size bound on the request bodies of create, join and the advisor ticket (hardening). */
// largest legitimate body measured 661 bytes (GH-2045: no kit claim travels any more, so it is the free-text fields at their widest; it was 2724 with a full brigade claim); cap ≈ 2.3× (lowered from 4096)
export const MATCH_BODY_MAX_BYTES = 1536;
const TICKET_MS = 6 * 3600 * 1000;
const CODE_ATTEMPTS = 5;

interface CreateBody { player?: unknown; callsign?: unknown; map?: unknown; build?: unknown; mode?: unknown; matchup?: unknown; kind?: unknown; pace?: unknown; kit?: unknown; tiers?: unknown; picks?: unknown; specials?: unknown; winMode?: unknown; fieldWorks?: unknown; ticket?: unknown; scope?: unknown; botModel?: unknown }

/** The JSON body, `{}` when it is unreadable, or null when it is over `MATCH_BODY_MAX_BYTES`
 *  (the caller answers 413). An oversize body is refused before it is read or parsed: a
 *  declared length over the cap at once, and an undeclared or understated one after at
 *  most cap + 1 bytes (`readCapped`). */
async function readBody(req: Request): Promise<CreateBody | null> {
  const declared = req.headers.get('content-length');
  if (declared !== null && Number(declared) > MATCH_BODY_MAX_BYTES) return null;
  const raw = await readCapped(req, MATCH_BODY_MAX_BYTES);
  if (raw === null) return null;
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(raw));
    return typeof v === 'object' && v !== null ? (v as CreateBody) : {};
  } catch {
    return {};
  }
}
const tooLarge = (): Response => new Response('too large', { status: 413 });
/** The anonymous player id the ticket carries (network design §4); the
 *  callsign is a label and travels separately. Empty means no id: refused. */
const playerOf = (b: CreateBody): string => textField(b.player, '');

async function limited(req: Request, limiter: RateLimiter | undefined): Promise<boolean> {
  if (!limiter) return false;
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  const { success } = await limiter.limit({ key: ipBudgetAddress(ip) }); // the /64 of an IPv6 address (GH-2906)
  return !success;
}

/**
 * The one request that passes the Origin rule without an Origin (snapshot S4, Ruling 3, the lead's approval of
 * 27 Oct): `GET /api/match/:code/snapshot` with `Sec-Fetch-Site: same-origin`. The Fetch standard adds an
 * `Origin` header to a request only when it is cross-origin, a WebSocket, or a method other than GET or HEAD, so
 * the page's own same-origin GET carries none and `originAllowed` would refuse every rejoin. The seat ticket in
 * `Authorization` is still required (a cross-site page cannot send that header without a preflight, and no
 * preflight is answered). Anything else keeps the strict rule: a present `Origin` is judged as before, a POST
 * always carries one, and `same-site`, `cross-site`, `none` or an absent `Sec-Fetch-Site` are refused.
 */
function sameOriginSnapshotGet(req: Request): boolean {
  return req.method === 'GET'
    && req.headers.get('origin') === null
    && req.headers.get('sec-fetch-site') === 'same-origin'
    && /^\/api\/match\/[^/]+\/snapshot$/.test(new URL(req.url).pathname);
}

/**
 * GH-1397 (design §4, D-R4): the ONE reader of `env.ROOMS` and `env.ROOMS_LEGACY`, and so the one place a room's
 * namespace is chosen. `ROOMS_NEW === '0'` with `ROOMS_LEGACY` bound returns the legacy namespace (the game
 * Worker's own class: the no-deploy rollback after the cut); anything else returns `ROOMS`, which is the relay's
 * from the cut on and the game Worker's own before it. The switch never yields `undefined` while `ROOMS` is bound:
 * `'0'` with the lever unbound is `ROOMS`. A code is looked up in this one namespace only; there is no probe of
 * the other, so a flip moves only NEW requests: a room still open in the namespace it leaves plays on with its
 * connected seats, and its reconnects, joins and watches now find no such room (docs/agent-notes/relay-split.md,
 * "What the flip does to a live relay room").
 * `rooms-of.test.ts` pins it (F5 to F7) and holds today's routes to the byte with the lever unbound.
 */
export function roomsOf(env: Env): DurableObjectNamespaceLike | undefined {
  if (env.ROOMS_NEW === '0' && env.ROOMS_LEGACY !== undefined) return env.ROOMS_LEGACY;
  return env.ROOMS;
}

const NO_STORE = { 'cache-control': 'no-store' } as const;

/** GH-2458: a 405 names the methods the route accepts (RFC 9110), as every other route's does. */
function notAllowed(allow: string): Response {
  return new Response('method', { status: 405, headers: { allow } });
}

/** GH-2458: an answer that carries a ticket is never stored; the session cookie, when there is one, rides with it. */
function ticketHeaders(setCookie: string | null | undefined): Record<string, string> {
  return setCookie ? { ...NO_STORE, 'set-cookie': setCookie } : { ...NO_STORE };
}

export async function handleMatch(req: Request, env: Env, now: number): Promise<Response> {
  if (!originAllowed(req, env) && !sameOriginSnapshotGet(req)) return new Response('origin', { status: 403 });
  const secret = env.TICKET_SECRET;
  const rooms = roomsOf(env);
  if (!secret || !rooms) return new Response('matches are not configured', { status: 503 });
  const m = new URL(req.url).pathname.match(/^\/api\/match(?:\/([^/]+)\/(join|ws|advisor|snapshot|watch))?$/);
  if (!m) return new Response('not found', { status: 404 });
  const [, rawCode, action] = m;
  // Codes are minted upper case; a lower-case one typed into a URL is the same room.
  const code = rawCode?.toUpperCase();

  if (code === undefined) {
    if (req.method !== 'POST') return notAllowed('POST');
    if (await limited(req, env.ROOM_LIMIT)) return new Response('slow down', { status: 429 });
    const body = await readBody(req);
    if (body === null) return tooLarge();
    // The room checks every hello's build against this one; empty would switch that check off.
    const build = textField(body.build, '');
    if (build === '') return new Response('build required', { status: 400 });
    const map = mapField(body.map);
    if (map === null) return new Response('unknown map', { status: 400 });
    const player = playerOf(body);
    if (player === '') return new Response('player required', { status: 400 });
    const mode = body.mode === 'versus' ? 'versus' : 'sandbox';
    // A versus room is offered only on the maps measured fair (#561, the lead, 2026-10-14);
    // the room checks it again. A sandbox room is no contest and is not limited.
    if (mode === 'versus' && !versusMapAllowed(map)) return new Response('map not offered for versus', { status: 400 });
    // KDF vs Sarim plays only on FACTION_MATCHUP_MAPS (the lead, 2026-10-14); a sandbox room ignores the matchup.
    const matchup = matchupField(body.matchup);
    if (mode === 'versus' && !matchupAllowed(matchup, map)) return new Response('matchup not offered on this map', { status: 400 });
    // GH-976 P2: a win mode other than annihilation, only one read fair on this map, in the mirror (the room asks again).
    const winMode = winModeRequest(body.winMode, { mode, map, matchup });
    if (winMode.refused !== undefined) return new Response(winMode.refused, { status: 400 });
    // Versus field works (the lead, 18 Nov 2026): only an annihilation KDF-v-KDF room may carry it (the room asks again).
    const fieldWorks = fieldWorksRequest(body.fieldWorks, { mode, matchup, ...(winMode.mode === undefined ? {} : { winMode: winMode.mode }) });
    if (fieldWorks.refused !== undefined) return new Response(fieldWorks.refused, { status: 400 });
    const callsign = callsignField(body.callsign);
    // N4a: the host's seat kind and the pace, cleaned and clamped (D5) here and again by the room.
    const kind = seatKindField(body.kind);
    const pace = paceField(body.pace);
    // GH-2045: standard-kit rooms only. A body that names the brigade kit, or carries a bought-kit claim (tiers, picks, Store
    // specials), is refused here with nothing written and nothing counted: before the room limit's day count, a code or any room.
    const kitRefused = kitClaimRefusal(body);
    if (kitRefused !== null) return new Response(kitRefused, { status: 400 });
    // GH-1075 A3: the declared bot model is refused before any room is reached; the seat's member comes from the cookie only.
    const declared = botModelField(body.botModel);
    if (!declared.ok) return new Response('botModel', { status: 400 });
    // GH-3004: the room-creation switch, after every check that needs no database and before the session read and the room count:
    // `ROOMS_CLOSED` costs no statement, the `flags` row one. Rooms already made, their joins and sockets, are untouched by it.
    if (!(await roomCreationOpen(env))) return new Response(ROOMS_CLOSED_TEXT, { status: 503, headers: NO_STORE });
    const seated = await seatMemberOf(req, env, now);
    const member = seated?.member ?? null;
    const botModel = kind === 'bot' && member === null && declared.model !== null ? declared.model : null;
    // GH-687 P0: after every check that can refuse the request, so a refused one counts nothing: a day's rooms are counted and the cap is a 503, before a code is minted or a Durable Object reached.
    // A sandbox room costs the day's storage as a versus room does, so it is counted the same way, in the same kinds and under the same caps
    // (GH-3004). Every room a person makes is a friend room; the queue mints the public ones.
    // GH-2879: a member's friend room is refused by the day's total alone, never by the places guests and the queue share; the
    // member is the cookie's (`seated`, above), never a field of this body.
    const counted = await admitRoom(env, member === null ? 'guest' : 'member', now, req.headers.get('cf-connecting-ip') ?? undefined, member === null ? {} : { member: member.memberId });
    if (!counted.ok) {
      // GH-3004: which limit refused it, for the player's message (the member's own carries the limit, from the one constant);
      // any other refusal keeps today's answer.
      const retry = { 'retry-after': String(secondsToReset(now)) };
      if (counted.refused === 'mine') return Response.json({ refused: 'mine', limit: ROOM_DAY_MEMBER_CAP }, { status: 503, headers: retry });
      // A guest refused by the guests' share while the day has room is told so only when signing in is possible (the accounts
      // switch, one read on this path alone); otherwise, and for the whole day full, the general answer.
      if (counted.refused === 'share' && member === null && env.ACCOUNTS !== undefined && (await accountsOpen(env.ACCOUNTS).catch(() => false))) return Response.json({ refused: 'guests' }, { status: 503, headers: retry });
      if (counted.refused === 'day' || counted.refused === 'share') return Response.json({ refused: 'day' }, { status: 503, headers: retry });
      return new Response('rooms are full for today', { status: 503, headers: retry });
    }
    for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
      const c = mintCode();
      // GH-1797: the room's instance id, independent of the code; the room keeps it and every ticket for it carries it.
      const inst = mintInst();
      const res = await (async () => rooms.get(rooms.idFromName(c)).fetch(new Request('https://room/create', {
        method: 'POST', body: JSON.stringify({ code: c, matchId: c, inst, map, build, mode, player, callsign, matchup, kind, pace, member, ...(botModel === null ? {} : { botModel }), ...(winMode.mode === undefined ? {} : { winMode: winMode.mode }), ...(fieldWorks.on === true ? { fieldWorks: true } : {}) }),
      })))().catch((e: unknown): null => {
        // GH-2514: an object that throws (overloaded, reset; a synchronous throw too, through the async wrapper) gave no room
        // we can hand out, so it takes the error answer's path. It may have written something before it threw: refunding is
        // still right, at worst one place under-counted per event, never one over.
        console.error('match create: the room did not answer', errorSummary(e));
        return null;
      });
      if (res !== null && res.status === 409) continue;   // that code is taken
      if (res === null || !res.ok) {
        await refundRoom(env, counted.ticket, now);   // GH-687 P0: a room that was never made gives its place back
        return new Response('room', { status: 502 });
      }
      const ticket = await signTicket(secret, { matchId: c, inst, seat: 0, player, exp: now + TICKET_MS });
      return Response.json({ code: c, seat: 0, ticket }, { status: 201, headers: ticketHeaders(seated?.setCookie) });
    }
    await refundRoom(env, counted.ticket, now);
    return new Response('no free code', { status: 503 });
  }

  if (!isCode(code)) return new Response('bad code', { status: 400 });
  if (action === 'advisor') return advisorTicket(req, env, secret, code, now);
  if (action === 'snapshot') return noStore(await snapshot(req, env, secret, rooms, code, now));
  if (action === 'watch') return watchTicket(req, env, secret, rooms, code, now);
  const stub = rooms.get(rooms.idFromName(code));
  if (action === 'join') {
    if (req.method !== 'POST') return notAllowed('POST');
    if (await limited(req, env.ROOM_LIMIT)) return new Response('slow down', { status: 429 });
    const body = await readBody(req);
    if (body === null) return tooLarge();
    const player = playerOf(body);
    if (player === '') return new Response('player required', { status: 400 });
    const declared = botModelField(body.botModel);
    if (!declared.ok) return new Response('botModel', { status: 400 });
    // GH-2045: a kit claim never takes a seat (the room asks again), and is refused before the accounts database is read,
    // as create does: a crafted claim costs no D1 read.
    const kitRefused = kitClaimRefusal(body);
    if (kitRefused !== null) return new Response(kitRefused, { status: 400 });
    const seated = await seatMemberOf(req, env, now);
    const member = seated?.member ?? null;
    const kind = seatKindField(body.kind);
    const botModel = kind === 'bot' && member === null && declared.model !== null ? declared.model : null;
    const res = await stub.fetch(new Request('https://room/join', { method: 'POST', body: JSON.stringify({ player, callsign: callsignField(body.callsign), kind, member, ...(botModel === null ? {} : { botModel }), ...(textField(body.build, '') === '' ? {} : { build: textField(body.build, '') }) }) }));
    // 412: the joiner named a build the room does not run; the room's answer names its own (see /join in match-room).
    if (res.status === 412) return new Response(await res.text(), { status: 412, headers: { 'content-type': 'application/json' } });
    if (res.status !== 200) return new Response('', { status: res.status });
    const { seat, inst } = (await res.json()) as { seat: 0 | 1; inst?: unknown };
    // GH-1797: the room names its own instance; a room made before the field answers none and its tickets carry none.
    const ticket = await signTicket(secret, { matchId: code, ...(isInst(inst) ? { inst } : {}), seat, player, exp: now + TICKET_MS });
    return Response.json({ code, seat, ticket }, { headers: ticketHeaders(seated?.setCookie) });
  }
  // action === 'ws': the room answers the upgrade itself; the ticket rides in the first message.
  if (req.method !== 'GET') return notAllowed('GET');
  // #559 M-1: its own per-IP limit, before any Durable Object is reached.
  if (await limited(req, env.WS_LIMIT)) return new Response('slow down', { status: 429 });
  return stub.fetch(new Request('https://room/ws', req));
}

/**
 * `POST /api/match/:code/advisor` (N4a, decision D1): a seat invites its OWN
 * advisor by trading its seat ticket for an advisor ticket on the same seat,
 * expiring when the seat ticket does. Only a seat ticket for this code is
 * accepted, so an advisor ticket can never mint another. The room is not
 * asked and nothing is written: the ticket is the whole grant, and the room
 * checks it at the advisor's hello like any other.
 */
async function advisorTicket(req: Request, env: Env, secret: string, code: string, now: number): Promise<Response> {
  if (req.method !== 'POST') return notAllowed('POST');
  if (await limited(req, env.ROOM_LIMIT)) return new Response('slow down', { status: 429 });
  const body = await readBody(req);
  if (body === null) return tooLarge();
  if (!(ADVISOR_SCOPES as readonly unknown[]).includes(body.scope)) return new Response('bad scope', { status: 400 });
  const scope = body.scope as AdvisorScope;
  const seat = typeof body.ticket === 'string' ? await verifyTicket(secret, body.ticket, now) : null;
  if (seat === null || seat.role !== 'seat' || seat.matchId !== code) return new Response('bad ticket', { status: 403 });
  const ticket = await signTicket(secret, { matchId: code, ...(seat.inst === undefined ? {} : { inst: seat.inst }), seat: seat.seat, player: 'advisor', exp: seat.exp, role: 'advisor', scope });
  return Response.json({ ticket }, { headers: NO_STORE });
}

/**
 * `POST /api/match/:code/watch` (GH-954 W1, decisions D-W1 and D-W2): a seat trades its own seat ticket for a
 * SPECTATOR ticket, `{role:'watch', seat:0, player:'watch'}`, expiring when the seat ticket does. The route does
 * not exist unless `env.ARENA_WATCH === '1'`, which only the local relay sets: in production, and anywhere the
 * flag is absent, it answers 404 before it reads anything, so the Worker cannot be watched. A room is
 * watchable only when BOTH seats are bots (`kind: 'bot'` at create and join): a human's match is never offered
 * to a spectator, and a room whose second seat has not joined yet reads as human. The room is asked, and
 * nothing is written. Only a seat ticket for this code is accepted, so a watch (or advisor) ticket mints nothing.
 */
async function watchTicket(req: Request, env: Env, secret: string, rooms: DurableObjectNamespaceLike, code: string, now: number): Promise<Response> {
  if (env.ARENA_WATCH !== '1') return new Response('not found', { status: 404 });
  if (req.method !== 'POST') return notAllowed('POST');
  if (await limited(req, env.ROOM_LIMIT)) return new Response('slow down', { status: 429 });
  const body = await readBody(req);
  if (body === null) return tooLarge();
  const seat = typeof body.ticket === 'string' ? await verifyTicket(secret, body.ticket, now) : null;
  if (seat === null || seat.role !== 'seat' || seat.matchId !== code) return new Response('bad ticket', { status: 403 });
  const res = await rooms.get(rooms.idFromName(code)).fetch(new Request('https://room/kinds'));
  if (res.status === 404) return new Response('no such room', { status: 404 });
  if (!res.ok) return new Response('room', { status: 502 });
  const { kinds } = (await res.json()) as { kinds?: unknown };
  if (!Array.isArray(kinds) || kinds.length !== 2 || !kinds.every((k) => k === 'bot')) return new Response('not a bot match', { status: 403 });
  const ticket = await signTicket(secret, { matchId: code, ...(seat.inst === undefined ? {} : { inst: seat.inst }), seat: 0, player: 'watch', exp: seat.exp, role: 'watch' });
  return Response.json({ ticket }, { headers: NO_STORE });
}

/**
 * GH-2481: every answer `snapshot()` gives says `cache-control: no-store`, its own refusals and the room's answer alike: a GET
 * success is a seat's game state, authorised by its Bearer ticket. Set here, once, on the way out, so no branch can miss it.
 * The room's answer comes from a stub's `fetch`, whose headers may be immutable, so it is copied first.
 */
function noStore(r: Response): Response {
  const out = new Response(r.body, r);
  out.headers.set('cache-control', 'no-store');
  return out;
}

/**
 * `POST` and `GET /api/match/:code/snapshot` (snapshot S3). A public write endpoint, so every
 * refusal that needs no room happens here, before any stub is made: Origin (the caller), the
 * method, the per-IP `SNAP_LIMIT`, then a SEAT ticket for this code in `Authorization: Bearer`.
 * The ticket is read from that header only, never from the query string, and an advisor ticket
 * or another code's ticket is refused. A POST body is held to `SNAPSHOT_MAX_COMPRESSED_BYTES`
 * twice: a declared length over it at once, and the actual bytes through `readCapped`, so a
 * wrong or absent length is not the only bound. The room is sent the bytes read here, not the
 * original stream, and checks the ticket, the tick and the body again itself.
 */
async function snapshot(req: Request, env: Env, secret: string, rooms: DurableObjectNamespaceLike, code: string, now: number): Promise<Response> {
  if (req.method !== 'POST' && req.method !== 'GET') return notAllowed('GET, POST');
  if (await limited(req, env.SNAP_LIMIT)) return new Response('slow down', { status: 429 });
  const auth = req.headers.get('authorization');
  if (auth === null || !auth.startsWith('Bearer ')) return new Response('unauthorized', { status: 401 });
  const ticket = await verifyTicket(secret, auth.slice('Bearer '.length), now);
  if (ticket === null || ticket.role !== 'seat' || ticket.matchId !== code) return new Response('forbidden', { status: 403 });
  const headers = new Headers({ authorization: auth });
  const tick = req.headers.get('x-snapshot-tick');
  if (tick !== null) headers.set('x-snapshot-tick', tick);
  let body: Uint8Array<ArrayBuffer> | undefined;
  if (req.method === 'POST') {
    const declared = req.headers.get('content-length');
    if (declared !== null && !(Number(declared) <= SNAPSHOT_MAX_COMPRESSED_BYTES)) return tooLarge();
    const raw = await readCapped(req, SNAPSHOT_MAX_COMPRESSED_BYTES);
    if (raw === null) return tooLarge();
    body = raw;
  }
  return rooms.get(rooms.idFromName(code)).fetch(new Request('https://room/snapshot', { method: req.method, headers, body }));
}
