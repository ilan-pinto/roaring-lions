/**
 * The casual queue's Durable Object, `mm:casual` (GH-687 slice 1; casual queue design sections 3, 5.3 and 6). One object, one
 * class, bound as `QUEUE` (the lead's production step); ranked will be `mm:ranked` of the same class.
 *
 * WHAT LIVES WHERE
 *  - An ENTRY lives in its socket's attachment (at most 2 KiB) and NEVER in storage: nothing is written when a player joins, waits,
 *    leaves, is offered a match or accepts it. An eviction keeps the sockets and their attachments.
 *  - The object's SQLite (`store.ts`) holds only what must outlive a socket: the started count, the cooldown, a minted room (which
 *    is also `busy`) and the requeue nonces spent. Rows are keyed by `memberHash`, never a member id.
 *
 * FLOW: the Worker upgrades (`upgrade.ts`) and hands the identity in a header; the client sends `join`; pairing runs (`pairing.ts`)
 * and both players get `found` (a blind 15 s offer); when both `accept` the object re-reads `flags.casual`, re-checks both members
 * in ONE query, spends ONE place (`mint.ts`), makes the room, sends each player `matched` (the room's code, their seat, a ticket,
 * a requeue token) and closes both queue sockets. The room is NEVER made before both accept.
 *
 * WAKES. A wake is a settle: it lapses offers, closes searches past the ceiling, pairs, and mints at most `mintsPerWake` rooms; a
 * ninth ready pair waits for the next alarm, which is set at once. Near-term moments (an offer's 15 s, a newcomer's release at 30 s)
 * are in-memory timers, not alarms: an alarm is a row written, and the design's bound is one alarm a pairing. The ALARM is the
 * backstop (the search ceiling, the sweep, the overflow) and follows the lazy rule: a pending alarm no later than the wanted moment
 * is left alone. An offer in flight at a deploy is lost, and nobody is penalised for it (the design's section 3.1).
 */
import type { Env } from '../d1';
import type { DurableStateLike, HibernatingSocket, UpgradeInit } from '../do-types';
import { dayOf, DAY_MS } from '../rate-day';
import { QUEUE_COUNT_CAP, type Matchup } from '@lions/net';
import { roomsOf } from '../match/routes';
import { publicRoomState, type PublicRoomState } from './state';
import { decodeHead, HEAD_HEADER, type QueueHead } from './entry';
import { isWaitingToken, memberHash, randomHex, signRequeue, signWaiting, verifyRequeue, verifyWaiting } from './keys';
import { readCasualMode, type CasualMode } from './casual-mode';
import { cryptoRandom, mintCode } from '../match/code';
import { mintRoom, MINT_CALLS } from './mint';
import { IO_TIMEOUT_MS, withTimeout } from './timeout';
import { nextClockChange, pickPair, type Cand, sameNet } from './pairing';
import { parseClientMsg, QUEUE_LIMITS, type ClientMsg, type ClosedReason, type ServerMsg, type Side } from './protocol';
import { QueueStore, type OfferRow } from './store';
import { PUBLIC_FACEOFF_MS, PUBLIC_NO_SHOW_MS } from './contract';
import { refundPublicPlace } from './public-place';
import type { CasualMap } from './contract';
import { errorSummary } from '../match/error-summary';

/** A socket with no `join` this long after its upgrade is closed. */
export const JOIN_TIMEOUT_MS = 30_000;
/** The sweep's period while the object holds rows. */
export const SWEEP_EVERY_MS = 3_600_000;
/** A finished or never-begun room's row stays this long, for the rematch hold. */
export const KEEP_ENDED_MS = 10 * 60_000;
/** The check after a mint: `PUBLIC_NO_SHOW_MS` + `PUBLIC_FACEOFF_MS` + 5 s of margin (contract.ts). */
export const POLL_AFTER_MS = PUBLIC_NO_SHOW_MS + PUBLIC_FACEOFF_MS + 5000;
export const RETRY_AFTER_MS = 30_000;
/** One wake's wall-clock budget (GH-2234 N3). A mint starts only when its worst case (`MINT_CALLS` calls of `IO_TIMEOUT_MS` each, 20 s) still fits, a
 *  post-mint check only when one more call does; what does not fit waits for the next wake, whose alarm is set at once. */
export const WAKE_MS = 45_000;
/** The most outside calls (D1 statements and relay requests) one wake makes: under Workers Free's 50 subrequests, with slack. */
export const WAKE_CALLS = 45;
const POLICY_CLOSE = 1008;
/** `offer.outcome`: how a polled room ended. */
const ROOM_STARTED = 1;
const ROOM_NOT_STARTED = 2;

interface Queued { build: string; sides: Side[]; maps: CasualMap[]; at: number; newcomer: boolean; last?: string; stage: number;
  /** The count of other searchers this entry was last told (`tellCounts`). */
  told?: number;
  /** Its page can read the reason `missed` (the join's own word). */
  missed?: true }
/** An open offer. `map`, `matchup` and `seat` are the draw (pairing's), kept so the mint reads them back and draws nothing. */
interface Offered { id: string; deadline: number; accepted: boolean; map: CasualMap; matchup: Matchup; seat: 0 | 1 }
/** A socket's attachment: the whole of an entry. */
export interface Att {
  head: QueueHead;
  /** `memberHash` of the member. */
  h: string;
  born: number;
  msgs: number;
  tokens: number;
  tokenAt: number;
  q?: Queued;
  offer?: Offered;
}

export interface MatchmakerOptions {
  now?: () => number;
  /** Elapsed-time clock for a wake's own deadline (GH-2234 N3); default `Date.now`. `now` is the logical time the wake reasons in. */
  wall?: () => number;
  random?: () => number;
  /** Where an in-memory wake is armed; default `setTimeout`. Tests collect the calls and fire them by hand. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Signs a requeue token; tests inject a failing one. */
  signRequeue?: typeof signRequeue;
}

interface Entry { ws: HibernatingSocket; att: Att }
/** The entry's connection, as `sameNet` compares it. */
const netOf = (e: Entry): Pick<Cand, 'net' | 'netPrev'> => ({ net: e.att.head.netKey, ...(e.att.head.netPrev === undefined ? {} : { netPrev: e.att.head.netPrev }) });
/** One wake's allowance: when it must be over and how many outside calls it has made. */
/** One wake's bounds, and the switch's reading this wake (GH-2877: `open` and `testers` re-check a mint differently). */
interface Wake { end: number; calls: number; mode: CasualMode }

/** The mint's re-check (GH-2877), ONE statement for both members: ?1 and ?2 the member ids, ?3 1 under `open`, ?4 the clock, ?5 and ?6 each
 *  member's lock keys as a JSON array. A missing row is a deleted member. */
export const MINT_RECHECK_SQL = `SELECT m.id AS id,
  (?3 = 1 OR EXISTS (SELECT 1 FROM queue_tester t WHERE t.member_id = m.id)) AS allowed,
  (EXISTS (SELECT 1 FROM queue_lock l WHERE l.until > ?4 AND l.lock_key IN (SELECT value FROM json_each(CASE WHEN m.id = ?1 THEN ?5 ELSE ?6 END)))
   OR EXISTS (SELECT 1 FROM admin_action a WHERE (a.member_id = m.id AND a.action = 'lock' AND a.mode = 'lock' AND a.after > ?4 AND a.id = (SELECT MAX(b.id) FROM admin_action b WHERE b.member_id = m.id AND b.action = 'lock')))) AS locked
FROM member m WHERE m.id IN (?1, ?2)`;

const send = (ws: WebSocket, msg: ServerMsg): void => { try { ws.send(JSON.stringify(msg)); } catch { /* already gone */ } };
function attachmentOf(ws: WebSocket): Att | null {
  try {
    const v = (ws as HibernatingSocket).deserializeAttachment() as Att | null;
    return v !== null && typeof v === 'object' && typeof v.h === 'string' ? v : null;
  } catch { return null; }
}
/** Disowns the socket (its attachment is cleared, so it is nobody's entry), then closes it. */
function shut(ws: WebSocket, code: number, reason: string): void {
  try { (ws as HibernatingSocket).serializeAttachment(null); } catch { /* gone */ }
  try { ws.close(code, reason); } catch { /* already closed */ }
}
const nextMidnight = (now: number): number => (dayOf(now) + 1) * DAY_MS;

export class Matchmaker {
  private readonly store: QueueStore;
  private readonly nowFn: () => number;
  private readonly wall: () => number;
  private readonly random: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly sign: typeof signRequeue;
  private timer: { at: number; handle: unknown } | null = null;
  private chain: Promise<void> = Promise.resolve();
  /** Members (by `memberHash`) whose room is being made right now: `busy` in memory, since no row exists until `matched` is sent (GH-2234 N1). */
  private readonly minting = new Set<string>();
  /** GH-2892: the UTC days of public rooms the check found ended WITHOUT starting, whose place is yet to be given back. A room is claimed once
   *  (`finishOffer`), so a place is queued once; `refundOwed` pays them out where the caller can await a D1 statement. */
  private readonly owed: number[] = [];

  constructor(private readonly ctx: DurableStateLike, private readonly env: Env, options: MatchmakerOptions = {}) {
    this.store = new QueueStore(ctx.storage);
    this.nowFn = options.now ?? Date.now;
    this.wall = options.wall ?? Date.now;
    this.random = options.random ?? cryptoRandom;
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.sign = options.signRequeue ?? signRequeue;
    this.clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  // --- HTTP -------------------------------------------------------------------------------------------------------

  async fetch(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname === '/ws') {
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('expected websocket', { status: 426 });
      const head = decodeHead(req.headers.get(HEAD_HEADER));
      const secret = this.env.TICKET_SECRET;
      if (head === null || !secret) return new Response('bad entry', { status: 400 });
      const pair = new WebSocketPair();
      this.acceptSocket(pair[1] as HibernatingSocket, head, await memberHash(secret, head.memberId));
      return new Response(null, { status: 101, webSocket: pair[0] } as UpgradeInit);
    }
    return new Response('not found', { status: 404 });
  }

  /** The upgrade's second half: hand the server end to the Hibernation API. Public because a `WebSocketPair` exists only in workerd. */
  acceptSocket(ws: HibernatingSocket, head: QueueHead, h: string): void {
    const now = this.nowFn();
    for (const e of this.entries()) if (e.att.q === undefined && now - e.att.born >= JOIN_TIMEOUT_MS) shut(e.ws, POLICY_CLOSE, 'no join');
    this.ctx.acceptWebSocket(ws);
    const att: Att = { head, h, born: now, msgs: 0, tokens: QUEUE_LIMITS.burst, tokenAt: now };
    ws.serializeAttachment(att);
  }

  // --- sockets ----------------------------------------------------------------------------------------------------

  private entries(): Entry[] {
    const out: Entry[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = attachmentOf(ws);
      if (att !== null) out.push({ ws: ws as HibernatingSocket, att });
    }
    return out;
  }
  private save(e: Entry): void { try { e.ws.serializeAttachment(e.att); } catch { /* gone */ } }
  /** GH-2668: an entry the CLIENT took away while it held an open offer (a close, an error, a `leave`, a socket over its budget or
   *  sending junk) dodged the offer. It gets no wait back: `at` is now, which voids every waiting token issued before. The first
   *  dodge takes no cooldown; one within an hour of the member's previous dodge takes the decline cooldown (GH-2763, the lead,
   *  19 Dec: so 20 dodge cycles do not cost 20 free offers to the partners they were paired with), and its end is returned, as a
   *  lapse's is. A socket the object closed itself was disowned first (`shut`), so it is not here.
   *  The partner is released HERE, as a decline releases it, not at the next settle: that one can wait behind a mint, and a partner
   *  who dropped meanwhile would still hold the offer and be counted a dodger (the final read).
   *  Two cases are not a dodge (GH-2713). Past the deadline the offer has lapsed, whether or not a settle has run yet: this is that
   *  settle's lapse, early (an entry that did not accept has missed it, `QueueStore.miss`; one that did is requeued with its wait):
   *  `'missed'` for the day's first miss, which is free, else the cooldown's end. And an offer no other entry holds (the partner dropped with no close callback, as a deploy drops it)
   *  leaves nothing to dodge: the wait is kept, as the settle keeps it. Returns `'dodge'` when the wait was voided and the dodge was
   *  free, and the cooldown's end when it was not.
   *  A room being minted for this member is never a lapse, whatever the clock says (the settle that lapses offers has already run,
   *  and both seats accepted): closing then is a dodge (the steward's Opus read of PR 2716, F1). */
  private dodged(att: Att | null, ws: WebSocket, now: number): 'none' | 'dodge' | 'missed' | number {
    const o = att?.offer;
    if (att === null || o === undefined) return 'none';
    const rest = this.entries().filter((p) => p.ws !== ws);
    if (o.deadline <= now && !this.minting.has(att.h)) {
      this.lapseOffer(o.id, now, rest);
      if (o.accepted) return 'none';
      const missed = this.store.miss(att.h, now);
      return missed > 0 ? missed : 'missed';
    }
    if (!rest.some((p) => p.att.offer?.id === o.id)) return 'none';
    const until = this.store.dodge(att.h, now);
    this.cancelOffer(o.id, ws);
    return until > 0 ? until : 'dodge';
  }
  /** The lapse of one offer, over `among`: an entry that accepted is requeued with its wait kept; one that did not is closed: its
   *  day's first miss is free (`missed`, GH-2250), any other takes the decline cooldown. */
  private lapseOffer(id: string, now: number, among: Entry[]): void {
    for (const p of among) {
      if (p.att.offer?.id !== id) continue;
      if (p.att.offer.accepted) { delete p.att.offer; this.save(p); send(p.ws, { t: 'requeued' }); } else {
        const until = this.store.miss(p.att.h, now);
        if (until > 0) this.closeWith(p, 'cooldown', until); else this.closeWith(p, 'missed');
      }
    }
  }
  /** Closes an entry for `reason`, unless `dodged` just lapsed its offer: then the client is told so, and the cooldown it took. */
  private closeAfter(e: Entry, d: ReturnType<Matchmaker['dodged']>, reason: ClosedReason): void {
    if (typeof d === 'number') this.closeWith(e, 'cooldown', d); else this.closeWith(e, d === 'missed' ? 'missed' : reason);
  }
  private closeWith(e: Entry, why: ClosedReason, until?: number): void {
    // An older page takes a reason it does not know for a lost connection: a free miss is told to it as a cooldown that is already over.
    const reason = why === 'missed' && e.att.q?.missed !== true ? 'cooldown' : why;
    const ms = reason === 'cooldown' && until !== undefined ? { ms: Math.max(0, until - this.nowFn()) } : {};
    send(e.ws, { t: 'closed', reason, ...(until === undefined ? {} : { until }), ...ms });
    shut(e.ws, 1000, reason);
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const att = attachmentOf(ws);
    const e: Entry | null = att === null ? null : { ws: ws as HibernatingSocket, att };
    if (e === null) { shut(ws, 1000, 'gone'); return; }
    const now = this.nowFn();
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    // Rate, size and lifetime first: nothing is parsed for a socket that is over its budget.
    e.att.tokens = Math.min(QUEUE_LIMITS.burst, e.att.tokens + (now - e.att.tokenAt) / QUEUE_LIMITS.refillMs);
    e.att.tokenAt = now;
    e.att.msgs++;
    if (e.att.tokens < 1 || e.att.msgs > QUEUE_LIMITS.maxMessages) { this.closeAfter(e, this.dodged(e.att, e.ws, now), 'rate'); await this.settleSoon(); return; }
    e.att.tokens -= 1;
    this.save(e);
    if (typeof message !== 'string' ? message.byteLength > QUEUE_LIMITS.maxMessageBytes : new TextEncoder().encode(text).length > QUEUE_LIMITS.maxMessageBytes) { this.closeAfter(e, this.dodged(e.att, e.ws, now), 'bad'); await this.settleSoon(); return; }
    const msg = parseClientMsg(text);
    if (msg === null) { this.closeAfter(e, this.dodged(e.att, e.ws, now), 'bad'); await this.settleSoon(); return; }
    switch (msg.t) {
      case 'join': await this.join(e, msg, now); return;
      case 'accept':
        if (e.att.offer !== undefined && now <= e.att.offer.deadline) { e.att.offer.accepted = true; this.save(e); }
        await this.settleSoon();
        return;
      case 'decline': await this.decline(e, now); return;
      case 'leave': {
        const d = this.dodged(e.att, e.ws, now);
        if (typeof d === 'number') this.closeWith(e, 'cooldown', d); else if (d === 'missed') this.closeWith(e, 'missed'); else shut(e.ws, 1000, 'left');
        await this.settleSoon();
        return;
      }
    }
  }
  async webSocketClose(ws: WebSocket): Promise<void> {
    this.dodged(attachmentOf(ws), ws, this.nowFn());
    shut(ws, 1000, 'closed');
    await this.settleSoon();
  }
  async webSocketError(ws: WebSocket): Promise<void> {
    this.dodged(attachmentOf(ws), ws, this.nowFn());
    shut(ws, 1011, 'error');
    await this.settleSoon();
  }

  private async join(e: Entry, msg: Extract<ClientMsg, { t: 'join' }>, now: number): Promise<void> {
    if (e.att.offer !== undefined) return;   // an offer is open: a join says nothing
    const secret = this.env.TICKET_SECRET ?? '';
    // The member is in a live public room (from the mint until its end). Asking the room can END it, and ending it can WRITE a
    // cooldown (a face-off leaver, a no-show): so the standing is read AFTER that, never before (review F1).
    if (this.minting.has(e.att.h)) { this.closeWith(e, 'busy'); return; }   // a room is being made for this member (review F5)
    const live = this.store.busyOffer(e.att.h, now);
    if (live !== null && !(await this.roomIsOver(live, now))) { this.closeWith(e, 'busy'); return; }
    const { started, cooldownUntil, at: memberAt } = this.store.standing(e.att.h);
    if (cooldownUntil > now) { this.closeWith(e, 'cooldown', cooldownUntil); return; }
    // The token: a MATCHED one (bound to its room and seat, S2) or a WAITING one (bound to no room, GH-2234 6c), by its offer field.
    const waitingTok = msg.requeue !== undefined && isWaitingToken(msg.requeue) ? await verifyWaiting(secret, e.att.head.memberId, msg.requeue, now) : null;
    const tok = msg.requeue === undefined || isWaitingToken(msg.requeue) ? null : await verifyRequeue(secret, e.att.head.memberId, msg.requeue, now);
    const lastRow = this.store.lastRoom(e.att.h, now);
    // GH-2715: a kept row that does not read back is a room all the same: neither token restores a wait past it.
    const lastRoom = lastRow === 'unreadable' ? null : lastRow;
    let at = now;
    // A valid token for THIS member restores the enqueue time, once (its nonce is spent as it is read). A MATCHED one only when it was
    // issued for the room the member LAST shared (its offer id is in the MAC and must equal that room's), that room ended WITHOUT
    // starting, and the member was not one of the seats that failed it (a no-show or a face-off leaver never gets its wait back; S2).
    // After a match that was PLAYED the wait starts again at now, so the rematch hold, the newcomer pool and the band clocks hold (F3).
    // A WAITING one only when the member has shared no room the object still keeps: a room since the token was issued would keep its
    // row past the token's 10 minutes, so a waiting token can never be spent to jump a match.
    // The decision is made here, from reads; the matched token's nonce is SPENT after the re-read below, so a join refused after its
    // awaits (`full`, a socket closed meanwhile) does not burn it. A waiting token spends nothing: replaying it only returns the same `at`,
    // which the chain of tokens already allows, so it costs no row. It is void once the member's row was written after it was issued
    // (a decline, a lapse or a started match sets `at` to then): a decliner or a lapser does not get the wait back.
    const matchedOk = tok !== null && lastRoom !== null && lastRoom.id === tok.offerId && lastRoom.outcome === ROOM_NOT_STARTED && !lastRoom.mineAbsent && !this.store.nonceSpent(tok.nonce) && memberAt < tok.exp - QUEUE_LIMITS.tokenMs;   // GH-2668: void once the member's row is written after it (a dodge since)
    const waitingOk = !matchedOk && waitingTok !== null && lastRow === null && memberAt < waitingTok.exp - QUEUE_LIMITS.tokenMs;   // strictly before: a row written in the token's own millisecond voids it (GH-2668)
    if (matchedOk) at = Math.min(tok.at, now);
    else if (waitingOk) at = Math.min(waitingTok.at, now);
    // The waiting token for the entry about to be written, signed here (an await) so that nothing awaits after the re-read below.
    let waitToken: string | undefined;
    try { waitToken = await signWaiting(secret, e.att.head.memberId, at, now, QUEUE_LIMITS.tokenMs); } catch (err) { console.error('matchmaker: a waiting token could not be signed', errorSummary(err)); }
    // Everything above AWAITED (the room, the token's MAC, the signing): the socket may have closed, been replaced or joined meanwhile, and the
    // other entries have moved. Read them again NOW, and from here to the end there is no await before the entry is written (S1): `cancelOffer` is synchronous for that reason (GH-2234: it was
    // `async` with no await inside, and every `await` of it was a yield in which this socket could close or be replaced).
    const self = this.entries().find((x) => x.ws === e.ws);
    if (self === undefined || self.att.offer !== undefined) return;
    e.att = self.att;
    const others = this.entries().filter((o) => o.ws !== e.ws);
    if (others.filter((o) => o.att.q !== undefined).length >= QUEUE_LIMITS.queueSize) { this.closeWith(e, 'full'); return; }
    // Hardening (GH-2234 review): a mint for this member may have begun, or a room been recorded, during the awaits above.
    if (this.minting.has(e.att.h) || this.store.busyOffer(e.att.h, now) !== null) { this.closeWith(e, 'busy'); return; }
    // The member's row, read AGAIN (one synchronous storage read): another tab of this member may have declined, lapsed or dodged
    // during the awaits above. A cooldown written meanwhile refuses this join (GH-2703).
    const fresh = this.store.standing(e.att.h);
    if (fresh.cooldownUntil > now) { this.closeWith(e, 'cooldown', fresh.cooldownUntil); return; }
    // GH-2892: 6 public matches a member a day (the object's own rows: no D1). A room that never started was given back.
    if (this.overDaily(e.att, now)) { this.closeWith(e, 'daily', nextMidnight(now)); return; }
    if (matchedOk && !this.store.spendNonce(tok.nonce, tok.exp)) { at = now; waitToken = undefined; }   // a racing join spent it first: the token signed for the restored wait goes too
    // GH-2668 (Opus read): a row written during the awaits (a dodge by another socket, `dodge`) voids a wait either token restored
    // before it: start at now, no token. (`>`, not `!==`: a sweep that deleted the row meanwhile reads 0 and is no write.)
    if ((matchedOk || waitingOk) && fresh.at > memberAt) { at = now; waitToken = undefined; }
    // One live entry per member: a second join replaces the first. Replacing an entry that holds an open offer is a dodge (GH-2668):
    // no wait back for the new entry, and none later from any waiting token issued before now (the one signed above included).
    for (const o of others) {
      if (o.att.h !== e.att.h) continue;
      const d = this.dodged(o.att, o.ws, now);
      // GH-2713: the replaced entry's offer had lapsed unanswered: it is closed as the settle would close it, and this join is refused.
      // GH-2763: so is a replace that is the member's second dodge inside the hour: both entries are told the cooldown it took.
      if (typeof d === 'number') { this.closeWith(o, 'cooldown', d); this.closeWith(e, 'cooldown', d); return; }
      // GH-2250: a free miss is no refusal: this join IS the member searching again, from the back of the queue.
      if (d === 'dodge' || d === 'missed') { at = now; waitToken = undefined; }
      this.closeWith(o, d === 'missed' ? 'missed' : 'replaced');
    }
    const last = lastRoom?.opponent;
    const elsewhere = others.filter((o) => o.att.q !== undefined && o.att.h !== e.att.h && !sameNet(netOf(o), netOf(e)));
    const waiting = elsewhere.length + 1;
    const told = Math.min(elsewhere.length, QUEUE_COUNT_CAP);
    e.att.q = { told, build: msg.build, sides: msg.sides, maps: msg.maps, at, newcomer: e.att.head.newcomer && started < QUEUE_LIMITS.newcomerStarted, stage: 0, ...(last === undefined ? {} : { last }), ...(msg.missed === true ? { missed: true as const } : {}) };
    this.save(e);
    send(e.ws, { t: 'queued', position: waiting < 10 ? 'few' : waiting < 50 ? 'some' : 'many', others: told, ...(waitToken === undefined ? {} : { requeue: waitToken }) });
    await this.settleSoon();
  }

  /** A decline while offered: the decliner's entry closes with the cooldown; the other is requeued with its wait KEPT. */
  private async decline(e: Entry, now: number): Promise<void> {
    if (e.att.offer === undefined) return;
    const until = this.store.setCooldown(e.att.h, now);
    const id = e.att.offer.id;
    this.closeWith(e, 'cooldown', until);
    this.cancelOffer(id, e.ws);
    await this.settleSoon();
  }

  /** Clears an open offer on the OTHER entries holding it (not `except`): each is requeued, its `at` untouched. */
  private cancelOffer(id: string, except: WebSocket | null): void {
    for (const o of this.entries()) {
      if (o.ws === except || o.att.offer?.id !== id) continue;
      delete o.att.offer;
      this.save(o);
      send(o.ws, { t: 'requeued' });
    }
  }

  /** Tells each searcher how many others are in the search, only when its own number changed. A push over the socket it already holds: no
   *  request, no timer and no row. Players on its own connection are left out: it is not matched with them (`sameNet`). The number
   *  stops at `QUEUE_COUNT_CAP`, so a player with that many others is told nothing more. A player with an offer open is still counted
   *  (either may come back) and is told once it does. */
  private tellCounts(): void {
    const searching = this.entries().filter((e) => e.att.q !== undefined);
    const nets = searching.map(netOf);
    /** One count a connection: everyone on it has the same. */
    const counted = new Map<string, number>();
    for (const e of searching) {
      const q = e.att.q;
      if (q === undefined || e.att.offer !== undefined) continue;
      const own = netOf(e);
      const key = `${own.net} ${own.netPrev ?? ''}`;
      let n = counted.get(key);
      if (n === undefined) {
        n = 0;
        for (const net of nets) if (!sameNet(net, own) && ++n === QUEUE_COUNT_CAP) break;
        counted.set(key, n);
      }
      if (q.told === n) continue;
      q.told = n;
      this.save(e);
      send(e.ws, { t: 'count', others: n });
    }
  }

  // --- the wake -----------------------------------------------------------------------------------------------------

  /** Serialises wakes: two accepts that land together must not both mint. */
  private settleSoon(fromAlarm = false): Promise<void> {
    this.chain = this.chain.then(() => this.settle(fromAlarm)).catch((e: unknown) => { console.error('matchmaker: a wake failed', errorSummary(e)); });
    return this.chain;
  }

  private cand(e: Entry): Cand {
    const q = e.att.q as Queued;
    return { id: e.att.h, ...netOf(e), band: e.att.head.band, newcomer: q.newcomer, build: q.build, sides: q.sides, maps: q.maps, at: q.at, ...(q.last === undefined ? {} : { last: q.last }) };
  }

  private async settle(fromAlarm: boolean): Promise<void> {
    const now = this.nowFn();
    const wake: Wake = { end: this.wall() + WAKE_MS, calls: 0, mode: 'closed' };
    let all = this.entries();
    // 1. Offers that lapsed (the unanswered entry is a decline, with the cooldown; one that accepted is requeued, its wait kept).
    //    Searches past the ceiling end `idle`.
    const lapsed = new Set<string>();
    for (const e of all) {
      const o = e.att.offer;
      if (o === undefined || o.deadline > now || lapsed.has(o.id)) continue;
      lapsed.add(o.id);
      this.lapseOffer(o.id, now, all);
    }
    all = this.entries();
    for (const e of all) if (e.att.q !== undefined && e.att.offer === undefined && now - e.att.q.at >= QUEUE_LIMITS.searchMs) this.closeWith(e, 'idle');
    all = this.entries();
    // An offer whose partner is gone (a close that carried no penalty) releases the one left.
    for (const e of all) {
      const o = e.att.offer;
      if (o !== undefined && all.filter((p) => p.att.offer?.id === o.id).length < 2) { delete e.att.offer; this.save(e); send(e.ws, { t: 'requeued' }); }
    }

    // 2. The band stage a waiting entry is in (informational: the screen words it).
    for (const e of all) {
      const q = e.att.q;
      if (q === undefined || e.att.offer !== undefined) continue;
      const w = now - q.at;
      const stage = w < 15_000 ? 0 : w < QUEUE_LIMITS.newcomerReleaseMs ? 1 : w < QUEUE_LIMITS.anyoneMs ? 2 : 3;
      if (stage !== q.stage) { q.stage = stage; this.save(e); send(e.ws, { t: 'band', stage: stage as 0 | 1 | 2 | 3 }); }
    }

    // 3. Pair everyone who can be paired now; each pair gets a blind `found`.
    for (;;) {
      const waiting = all.filter((e) => e.att.q !== undefined && e.att.offer === undefined);
      const pick = pickPair(waiting.map((e) => this.cand(e)), now, this.random);
      if (pick === null) break;
      const id = randomHex(8);
      const deadline = now + QUEUE_LIMITS.acceptMs;
      for (const [i, seat] of pick.seats.entries()) {
        const e = waiting.find((w) => w.att.h === seat.id) as Entry;
        e.att.offer = { id, deadline, accepted: false, map: pick.map, matchup: pick.matchup, seat: i === 0 ? 0 : 1 };
        this.save(e);
        send(e.ws, { t: 'found', deadline });
      }
    }

    // The count, before the mint: a mint may wait on the network, and the players still searching should not.
    this.tellCounts();

    // 4. Mint, at most `mintsPerWake`. The switch is re-read ONCE a wake (uncached); closed, or unreadable, drains the queue.
    const ready = this.readyOffers(all);
    if (ready.length > 0 || (fromAlarm && all.some((e) => e.att.q !== undefined))) {
      const db = this.env.ACCOUNTS;
      // A READ that fails or outlasts its timeout is `unavailable`, never `switch`: the switch is not known to be closed (review F4).
      let open = false;
      let why: 'switch' | 'unavailable' = 'unavailable';
      try {
        wake.calls++;
        if (db !== undefined) { wake.mode = await withTimeout(readCasualMode(db, this.env, now, true)); open = wake.mode !== 'closed'; why = 'switch'; }
      } catch (e) { console.error('matchmaker: the switch could not be read, entries refused', errorSummary(e)); }
      if (!open) {
        for (const e of this.entries()) if (e.att.q !== undefined) this.closeWith(e, why);
        await this.armAlarm(now, false);
        return;
      }
    }
    let minted = 0;
    for (const pair of ready.slice(0, QUEUE_LIMITS.mintsPerWake)) {
      // A mint is started only if its worst case fits what the wake has left, in calls and in time (GH-2234 N3).
      if (wake.calls + MINT_CALLS > WAKE_CALLS || this.wall() + MINT_CALLS * IO_TIMEOUT_MS > wake.end) break;
      minted++;
      await this.mint(pair, now, wake);
    }
    const polledMore = await this.pollDue(now, wake);
    const overflow = ready.length > minted || polledMore;
    if (minted > 0) this.tellCounts();   // a minted pair has left

    if (fromAlarm) this.store.sweep(now);
    await this.arm(now, overflow);
  }

  private readyOffers(all: Entry[]): [Entry, Entry][] {
    const byId = new Map<string, Entry[]>();
    for (const e of all) if (e.att.offer?.accepted === true) byId.set(e.att.offer.id, [...(byId.get(e.att.offer.id) ?? []), e]);
    return [...byId.values()].filter((v) => v.length === 2).map((v) => [v[0], v[1]] as [Entry, Entry]);
  }

  /** One ready pair: re-check both members (one query), spend a place, make the room, tell both, close both sockets. */
  private async mint(pair: [Entry, Entry], now: number, wake: Wake): Promise<void> {
    const secret = this.env.TICKET_SECRET;
    const db = this.env.ACCOUNTS;
    const ids = [pair[0].att.head.memberId, pair[1].att.head.memberId];
    // GH-2877: per member, still there, still allowed by the switch (the allow-list only while it reads `testers`; under `open` it gates no one),
    // and not under an unexpired identity lock on any key the entry carries. ONE statement: the lock keys travel as a JSON array each.
    let rows: { id: string; allowed: number; locked: number }[];
    try {
      if (db === undefined || !secret) throw new Error('unbound');
      wake.calls++;
      rows = (await withTimeout(db.prepare(MINT_RECHECK_SQL).bind(
        ids[0], ids[1], wake.mode === 'open' ? 1 : 0, now, JSON.stringify(pair[0].att.head.lockKeys ?? []), JSON.stringify(pair[1].att.head.lockKeys ?? []),
      ).all<{ id: string; allowed: number; locked: number }>())).results;
    } catch (e) {
      console.error('matchmaker: the mint re-check failed, both refused', errorSummary(e));
      for (const p of pair) this.closeWith(p, 'unavailable');
      return;
    }
    const seen = new Map(rows.map((r) => [r.id, r]));
    const lockedOf = (p: Entry): boolean => seen.get(p.att.head.memberId)?.locked === 1;
    // A locked member is told `locked`; one deleted, or off the list while it is the list that admits, is told `switch` (as before).
    const gone = pair.filter((p) => lockedOf(p) || seen.get(p.att.head.memberId)?.allowed !== 1);
    if (gone.length > 0) {
      for (const p of gone) this.closeWith(p, lockedOf(p) ? 'locked' : 'switch');
      this.requeueRest(pair, gone);
      return;
    }
    // GH-2892: the day's limit again, at the mint: the member's count can have grown since this entry joined (a room recorded for the
    // member meanwhile, from another socket). The object's own rows, read synchronously: no statement. It holds because every mint runs inside the serialised settle chain (`this.chain`): another mint cannot write its row between this read and `putOffer`'s write, though this mint itself awaits the create between them.
    const spent = pair.filter((p) => this.overDaily(p.att, now));
    if (spent.length > 0) {
      for (const p of spent) this.closeWith(p, 'daily', nextMidnight(now));
      this.requeueRest(pair, spent);
      return;
    }
    // The seats, the map and the matchup were drawn when the pair was (pairing.ts); the mint draws nothing.
    const [a, b] = pair;
    const seats: [Entry, Entry] = (a.att.offer as Offered).seat === 0 ? [a, b] : [b, a];
    // Both members are `busy` IN MEMORY for the whole of the mint (review F5): a second socket that arrives during the awaits below
    // meets `busy`, not an open door. NO row is written yet (GH-2234 N1): a row is `busy` AND the check's due moment, so it exists
    // only once `matched` has gone to both seats, in the same synchronous step. A restart mid-mint then leaves no row: an offer
    // whose `matched` never went out can neither penalise a seat that was never told nor hold anyone busy.
    for (const p of seats) this.minting.add(p.att.h);
    try {
      await this.makeAndTell(seats, now, wake);
    } finally {
      for (const p of seats) this.minting.delete(p.att.h);
    }
  }

  /** The members of `pair` that are not in `closed` keep their entry and their wait: the offer is dropped and they are told `requeued`. */
  private requeueRest(pair: [Entry, Entry], closed: Entry[]): void {
    for (const p of pair) if (!closed.includes(p)) { delete p.att.offer; this.save(p); send(p.ws, { t: 'requeued' }); }
  }

  /** Whether this entry's member already has its public matches for today (`QUEUE_LIMITS.publicPerDay`). The member only: no address key is
   *  read or stored for it (the lead's ruling of 21 Dec; the per-address limit is a later slice). */
  private overDaily(a: Att, now: number): boolean {
    return this.store.publicToday(a.h, dayOf(now)) >= QUEUE_LIMITS.publicPerDay;
  }

  private async makeAndTell(seats: [Entry, Entry], now: number, wake: Wake): Promise<void> {
    const secret = this.env.TICKET_SECRET;
    const drawn = seats[0].att.offer as Offered;
    const qa = seats[0].att.q as Queued;
    const offerId = randomHex(16);
    const res = await mintRoom(this.env, now, { offerId, code: mintCode(), map: drawn.map, matchup: drawn.matchup, build: qa.build, seats: [seats[0].att.head.member, seats[1].att.head.member], nets: [seats[0].att.head.netKey, seats[1].att.head.netKey], netsPrev: [seats[0].att.head.netPrev ?? seats[0].att.head.netKey, seats[1].att.head.netPrev ?? seats[1].att.head.netKey], onCall: () => { wake.calls++; } });
    // BOTH tokens are signed before either seat is told (S3): a signing failure then leaves nobody told, and the check below, which
    // reads the sockets again, is followed by synchronous sends only. The tickets were both signed with the room.
    let requeues: string[] = [];
    if (res.ok) {
      try {
        requeues = await Promise.all(seats.map((p) => this.sign(secret ?? '', p.att.head.memberId, (p.att.q as Queued).at, now, QUEUE_LIMITS.tokenMs, offerId)));
      } catch (e) {
        console.error('matchmaker: a requeue token could not be signed, both refused', errorSummary(e));
        await this.giveBackAbandoned(now, wake);   // the room was made and charged, and nobody holds its ticket: it can never start
        for (const p of this.entries().filter((x) => seats.some((s) => s.ws === x.ws) && x.att.offer?.id === drawn.id)) this.closeWith(p, 'unavailable');
        return;
      }
    }
    // Events landed during those awaits (a decline, a close, a replaced socket). Tell nobody `matched` unless BOTH seats still hold
    // THIS offer and have accepted it: otherwise the room is abandoned (it expires by itself) and no row was ever written.
    const mine = seats.map((p) => this.entries().find((e) => e.ws === p.ws));
    const holds = (e: Entry | undefined): e is Entry => e !== undefined && e.att.offer?.id === drawn.id && e.att.offer.accepted;
    if (!res.ok || !mine.every(holds)) {
      if (!res.ok) {
        // GH-2892: a count that could not be taken (D1 threw or timed out) FAILS CLOSED: no room, no place held, and both players are
        // requeued with their wait kept, as a mint that did not happen. A cap closes both with the day's reset; any other failure `unavailable`.
        // GH-2910: a seat whose ADDRESS has had its public matches today is `daily` until the reset; the other is requeued, its wait kept.
        const requeue = (p: Entry): void => { delete p.att.offer; this.save(p); send(p.ws, { t: 'requeued' }); };
        if (res.why === 'daily') { for (const [i, p] of mine.entries()) if (p !== undefined && holds(p)) { if (res.over[i] === true) this.closeWith(p, 'daily', nextMidnight(now)); else requeue(p); } } else
        if (res.why === 'count') { for (const p of mine) if (p !== undefined && holds(p)) requeue(p); } else {
          for (const p of mine) if (p !== undefined && holds(p)) this.closeWith(p, res.why === 'cap' ? 'cap' : 'unavailable', res.why === 'cap' ? nextMidnight(now) : undefined);
        }
      } else await this.giveBackAbandoned(now, wake);   // made and charged, but not both seats still hold it: nobody is told, so it never starts
      return;
    }
    // The row (which IS `busy`, and the check's moment) and the two `matched` are ONE synchronous step: no await between them, so
    // the row exists exactly when both seats were told. The moments are the clock NOW, not the wake's start: a late mint in a batch
    // must not have its check come due before its players can have arrived.
    const told = this.nowFn();
    try {
      this.store.putOffer({ id: offerId, code: res.code, s0: seats[0].att.h, s1: seats[1].att.h, busyUntil: told + QUEUE_LIMITS.busyMs, keepUntil: told + QUEUE_LIMITS.busyMs, pollAt: told + POLL_AFTER_MS, tries: 0, outcome: 0, absent: 0,
        day: dayOf(now) });
    } catch (e) {
      console.error('matchmaker: the room could not be recorded, both refused', errorSummary(e));
      await this.giveBackAbandoned(now, wake);
      for (const p of mine) this.closeWith(p, 'unavailable');
      return;
    }
    for (const [i, p] of seats.entries()) {
      send(p.ws, { t: 'matched', code: res.code, seat: i === 0 ? 0 : 1, ticket: res.tickets[i] as string, requeue: requeues[i] as string });
      shut(p.ws, 1000, 'matched');
    }
  }

  /** GH-2892: a room made and charged whose offer was never announced (a seat left during the awaits, a token that would not sign, a row that would
   *  not write) can never start: its place goes back to the day it was charged to. One statement, inside the mint's own worst case (`MINT_CALLS`
   *  has the give-back's slot), bounded, and best effort (a lost give-back is an over-count, the safe direction). */
  private async giveBackAbandoned(now: number, wake: Wake): Promise<void> {
    this.owed.push(dayOf(now));
    await this.refundOwed(wake);
  }

  /** Gives back the places queued in `owed`, one statement each, bounded (a hung database holds no wake), best effort. */
  private async refundOwed(wake?: Wake): Promise<void> {
    const db = this.env.ACCOUNTS;
    for (const day of this.owed.splice(0)) {
      if (db === undefined || day <= 0) continue;   // day 0 is a row from before the count: it holds no charge to return
      if (wake !== undefined) wake.calls++;
      try { await withTimeout(refundPublicPlace(db, day)); } catch (e) { console.error('matchmaker: a public place could not be given back', errorSummary(e)); }
    }
  }

  // --- timers and the alarm -----------------------------------------------------------------------------------------

  /** Arms the in-memory wake for the next near moment (an offer's deadline, a clock change in pairing), and the alarm backstop. */
  private async arm(now: number, overflow: boolean): Promise<void> {
    const all = this.entries();
    let next: number | null = null;
    const consider = (t: number | null): void => { if (t !== null && t > now && (next === null || t < next)) next = t; };
    for (const e of all) if (e.att.offer !== undefined) consider(e.att.offer.deadline);
    consider(nextClockChange(all.filter((e) => e.att.q !== undefined && e.att.offer === undefined).map((e) => this.cand(e)), now));
    consider(this.store.nextPollAt());   // the post-mint check is a free in-memory timer too; `armAlarm` sets its backstop at the same moment
    if (next !== null) this.armTimer(next, now);
    await this.armAlarm(now, overflow);
  }

  private armTimer(at: number, now: number): void {
    if (this.timer !== null && this.timer.at <= at && this.timer.at > now) return;   // the lazy rule, for a free timer too
    if (this.timer !== null) this.clearTimer(this.timer.handle);
    const handle = this.setTimer(() => { this.timer = null; void this.settleSoon(); }, Math.max(0, at - now));
    this.timer = { at, handle };
  }

  /** The alarm is armed LAZILY: a pending alarm no later than the wanted moment is left alone (waking early costs a request, never a
   *  row). Wanted: now for overflow; else the earliest search ceiling, the earliest pending room check and, while the object holds rows, the next sweep. */
  private async armAlarm(now: number, overflow: boolean): Promise<void> {
    let want: number | null = overflow ? now : null;
    for (const e of this.entries()) if (e.att.q !== undefined) { const t = e.att.q.at + QUEUE_LIMITS.searchMs; if (want === null || t < want) want = t; }
    // The post-mint check's moment too (review F8): the in-memory timer is lost to an eviction, and the room is wiped 120 s after it
    // ends, so the hourly sweep is too late a backstop for a check that must read it. Lazy: a pending alarm no later is left alone.
    const poll = this.store.nextPollAt();
    if (poll !== null && (want === null || poll < want)) want = poll;
    if (this.store.dirty) { const t = now + SWEEP_EVERY_MS; if (want === null || t < want) want = t; }
    // GH-2892: the day's public count is rows (the members' keyed hashes, already on the room's row), kept for the UTC day and no longer: a sweep is wanted just
    // after midnight. Lazy, as the rest: a pending alarm no later than this is left alone, so a busy day writes it once.
    if (this.store.hasDay(dayOf(now))) { const t = nextMidnight(now); if (want === null || t < want) want = t; }
    if (want === null) return;
    const wanted = want;
    const cur = await this.ctx.storage.getAlarm();
    if (cur === null || cur > wanted) await this.ctx.storage.setAlarm(wanted);
  }

  /** Resolves when every wake queued so far has finished (tests, and `alarm`). */
  idle(): Promise<void> { return this.chain; }

  async alarm(): Promise<void> {
    await this.settleSoon(true);
  }

  // --- polling the room (it never calls the object) ---------------------------------------------------------------------

  /** One GET of the room's `/state`: null for no such room (404) or a room that is not this offer's; THROWS when unreachable or odd. */
  private async fetchState(o: OfferRow): Promise<PublicRoomState | null> {
    const rooms = roomsOf(this.env);
    if (!rooms) throw new Error('rooms unbound');
    return withTimeout((async (): Promise<PublicRoomState | null> => {   // bounded (review F4): a hung room is unreachable
      const res = await rooms.get(rooms.idFromName(o.code)).fetch(new Request('https://room/state'));
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`state ${res.status}`);
      const st = publicRoomState(await res.json());
      if (st === null) throw new Error('state shape');
      return st.public?.offerId === o.id ? st : null;
    })());
  }

  /** Applies what the room says (once: `pollAt` 0 is a done check) and answers whether the room is over. A room that is gone counts as over. */
  private applyState(o: OfferRow, st: PublicRoomState | null, now: number, final: boolean): boolean {
    const p = st?.public;
    if (p === undefined) { this.store.finishOffer(o.id, now, KEEP_ENDED_MS, 0, true); return true; }
    const done = p.started || p.over;
    if (done) {
      // The check is claimed in the SAME write that marks it done (`WHERE poll_at > 0`): of a poll and a busy rejoin that race,
      // exactly one is the claimant, and only the claimant credits or penalises (review F7).
      // `absent`: every seat the room names as missing or left, penalised or not: none of them takes a wait back (S2).
      const absent = [...new Set([...p.missing, ...p.left])].reduce<number>((m, seat) => m | (1 << seat), 0);
      const claimed = this.store.finishOffer(o.id, now, KEEP_ENDED_MS, p.started ? ROOM_STARTED : ROOM_NOT_STARTED, p.over, p.started ? 0 : absent);
      if (claimed && p.started) {
        this.store.addStarted(o.s0, now, QUEUE_LIMITS.newcomerStarted);
        this.store.addStarted(o.s1, now, QUEUE_LIMITS.newcomerStarted);
      } else if (claimed) {
        // Over without starting. A seat that LEFT the face-off takes the decline cooldown, and when anyone left, `missing` is ignored:
        // one seat's bye must never put the no-show penalty on a seat that had not arrived yet (review F2). Otherwise the seats that
        // never said hello. The one who stayed takes none, and both are free (busy is cleared by the claim).
        const guilty = p.left.length > 0 ? p.left : p.missing;
        for (const seat of new Set(guilty)) this.store.setCooldown(seat === 0 ? o.s0 : o.s1, now);
        // GH-2892: a room that ended before tick 0 gives its place back (and, by its `outcome`, its two daily matches). Claimed once, so once.
        this.owed.push(o.day);
      }
    }
    if (final && o.pollAt > 0 && !done) this.retryOnce(o, now);
    return p.over;
  }

  /** Unreachable, or not yet begun: one more look at a later wake, then the check is dropped. */
  private retryOnce(o: OfferRow, now: number): void {
    this.store.setPoll(o.id, o.tries === 0 ? now + RETRY_AFTER_MS : 0, 1);
  }

  /** A `busy` member joins: ask the room. Over or gone admits (and clears busy); not over, or unreachable, REFUSES. */
  private async roomIsOver(o: OfferRow, now: number): Promise<boolean> {
    try {
      const over = this.applyState(o, await this.fetchState(o), now, false);
      await this.refundOwed();
      return over;
    } catch { return false; }
  }

  /** The post-mint check, at most `pollsPerWake` rooms a wake; returns whether more are due. */
  private async pollDue(now: number, wake: Wake): Promise<boolean> {
    const { due, more } = this.store.dueOffers(now, QUEUE_LIMITS.pollsPerWake);
    for (const [i, o] of due.entries()) {
      // Out of calls or of time: the rest stay due, and the next wake (set at once) asks about them (GH-2234 N3).
      // A poll can owe a refund, one more call (GH-2892): a poll is started only when both fit.
      if (wake.calls + 2 > WAKE_CALLS || this.wall() + 2 * IO_TIMEOUT_MS > wake.end) return i < due.length || more;
      wake.calls++;
      try { this.applyState(o, await this.fetchState(o), now, true); } catch { this.retryOnce(o, now); }
      await this.refundOwed(wake);
    }
    return more;
  }
}
