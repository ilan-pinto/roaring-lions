// packages/app/src/ui/chat-inbox.ts
/**
 * The one door a received chat line goes through (GH-1417, `docs/superpowers/specs/2026-11-16-versus-chat-safety-design.md`
 * section 3.1, slice S1).
 *
 * A line reaches the screen in two places: the lobby log (`ui/versus.ts`, `NetChat.receive`) and the match's HUD feed (`main.ts`,
 * `chatFeedLine`). Both are fed by the transport's `onChat`, and BOTH call `inbox.deliver` and nothing else, so what a player has
 * turned off or muted can never be drawn by one sink while the other hides it. `chat-inbox-guard.test.ts` reads the source and fails
 * when a third place reads a raw line, or when either sink stops going through here.
 *
 * What the inbox decides, in order:
 *  0. **Closed by the room** (GH-2719, GH-1417 S4, the lead's D8): the operator's kill switch is on and the lobby said `chat: false`
 *     (`setRoomClosed`). Every line is hidden, and both chats show one line saying so and offer no input and no quick chat. The room
 *     drops every line anyway; this is the client's half, so a line that still arrives (a room that has not caught up yet) is not drawn.
 *     The state lives with the room's inbox, so a close the lobby learned holds in the match.
 *  1. **Chat off** (Settings, Chat): every line is hidden. The room is told nothing.
 *  2. **A muted seat**: that seat's lines are hidden for the rest of the room. Muting is per ROOM, not persistent: the lobby and the
 *     match are one room and share one transport, so the inbox lives with the transport (`inboxOf`) and a mute made in the lobby holds
 *     in the match. A guest cannot be recognised in a later room by design (per-match seat tokens), so nothing here is stored.
 *  3. **The word filter** (GH-1417 S2, `chat-filter.ts`): a line with a `hide` word is hidden whole, always; a `mask` word is replaced
 *     with *** unless the player turned masking off (Settings, Chat: `mask`, read at every line). There is no switch for `hide`.
 *     The mask is for OTHER players' lines (the Settings hint says so): the room echoes this seat's own line back, and that echo is
 *     shown as typed, while a `hide` word hides it from its own author too, so a player sees what the other seat cannot.
 *     The same filter answers `refuses` (the input's nudge: a line the other seat would hide is not sent). Callsigns go through the
 *     same lists where every seat name is made, `net/seat-label.ts`, so the score, the status line and a spectator's strip are covered
 *     too, not only the chat.
 *
 * The filter loads on demand (`chat-filter-gate.ts`, off the entry chunk). A line that arrives before it has loaded is HELD (at most
 * `HELD_MAX`, the oldest dropped first) and delivered through the filter once it is in, with chat-off and mutes read again then; if
 * the load fails, the held lines are dropped. A line is never shown unfiltered.
 *
 *  4. **A blocked member** (GH-1417 S3, the lead's D5; GH-2249): a member the player blocked on this device (`chat/block-list.ts`, by
 *     public id) is hidden in this room and every later one. A guest has no id to block, so a guest is only ever muted.
 *
 * The inbox also keeps the reporter's own copy of the room's last `REPORT_LINES_MAX` lines (D6 v1), which is all a report carries as
 * evidence. It keeps them while the chat is shown at all (not closed by the room, not off), muted and blocked seats included: muting
 * someone and then reporting them is the ordinary order.
 *
 * Presentation only: nothing here touches a command, a frame or the sim (invariant 4), and the room still relays and rate-limits every
 * line.
 */
import type { Seat } from '@lions/net';
import type { BlockList } from '../chat/block-list';
import { REPORT_LINES_MAX, type RecordedLine } from '../feedback/report';
import type { ChatFilterView } from './chat-filter';
import { chatFilterNow, loadChatFilter } from './chat-filter-gate';

export type ChatVerdict = 'show' | 'closed' | 'off' | 'blocked' | 'muted';

/** Who a seat is, for the persistent block (GH-1417 S3): the list to consult and each seat's member public id (null for a guest or a bot,
 *  or when no id is known yet). */
export interface InboxWho {
  blocks: BlockList;
  publicIdOf(seat: Seat): string | null;
}

/** The lines a report dialog is opened on, taken ONCE: the dialog shows them, and every send and retry sends exactly them. */
export interface ReportSnapshot {
  /** The raw lines, oldest first: the evidence. */
  lines: RecordedLine[];
  /** How each may be shown to the reporter, same length; null where the player's own filter hid it (the raw line is still sent). */
  shown: (string | null)[];
}

/** How many received lines an inbox holds while the filter loads; past it the oldest is dropped (hidden, never shown raw). */
export const HELD_MAX = 50;

interface HeldLine {
  seat: Seat;
  text: string;
  show: (text: string) => void;
}

export class ChatInbox {
  private readonly muted = new Set<Seat>();
  private readonly listeners = new Set<() => void>();
  /** Lines that arrived before the filter loaded, in arrival order. */
  private readonly held: HeldLine[] = [];
  private waiting = false;
  /** GH-2719: the room said chat is closed (the lobby's `chat: false`). */
  private closedByRoom = false;
  /** The reporter's own copy of the room's recent lines, oldest first (D6 v1). */
  private readonly ring: RecordedLine[] = [];
  /** The seats that have said anything in this room, kept after their lines leave the ring: the chat's Report stays offered. */
  private readonly heard = new Set<Seat>();
  private who: InboxWho | null = null;
  private unwatchBlocks: (() => void) | null = null;

  /** `enabled` and `mask` are read at every line, so a setting changed over a running match applies to the next line. `filter` is the
   *  shipped lists for the active UI language, null until they have loaded (`chat-filter-gate.ts`), and `load` asks for them; a test
   *  hands in its own. `own` is this player's seat, whose echoed lines are never masked (null: no seat of its own, every line is). */
  constructor(
    private enabled: () => boolean,
    private mask: () => boolean = () => true,
    private readonly filter: () => ChatFilterView | null = () => chatFilterNow(),
    private readonly load: () => Promise<boolean> = () => loadChatFilter(),
    private own: Seat | null = null,
  ) {}

  /** The settings source and this player's seat, replaced by whichever screen asks for the inbox last (the lobby, then the
   *  battlefield). */
  useEnabled(enabled: () => boolean, mask: () => boolean = () => true, own: Seat | null = null): void {
    this.enabled = enabled;
    this.mask = mask;
    this.own = own;
  }

  /** The block list and the seats' public ids, replaced by whichever screen asks last (the lobby, then the battlefield). */
  useWho(who: InboxWho): void {
    if (this.who?.blocks !== who.blocks) {
      this.unwatchBlocks?.();
      this.unwatchBlocks = who.blocks.onChange(() => this.notify());
    }
    this.who = who;
  }

  isEnabled(): boolean {
    return this.enabled();
  }

  /** The member public id of this seat, or null (a guest, a bot, or no identity known yet). */
  publicIdOf(seat: Seat): string | null {
    return this.who?.publicIdOf(seat) ?? null;
  }

  /** True when the player has blocked the member in this seat. Never true for a guest: there is nothing to recognise. */
  isBlocked(seat: Seat): boolean {
    // This player's own seat is never blocked: a browser that once blocked a member who later signs in here must still show that member
    // their own lines (review, GH-2249).
    if (seat === this.own) return false;
    const id = this.publicIdOf(seat);
    return id !== null && this.who !== null && this.who.blocks.has(id);
  }

  /** Whether this seat can be blocked at all: only a member has a public id (D5). */
  canBlock(seat: Seat): boolean {
    return this.publicIdOf(seat) !== null;
  }

  /** Blocks (or unblocks) the member in `seat` on this device. False when the seat is not a member. */
  setBlocked(seat: Seat, on: boolean): boolean {
    const id = this.publicIdOf(seat);
    if (id === null || this.who === null) return false;
    if (on) return this.who.blocks.add(id);
    this.who.blocks.remove(id);
    return true;
  }

  toggleBlocked(seat: Seat): boolean {
    this.setBlocked(seat, !this.isBlocked(seat));
    return this.isBlocked(seat);
  }

  /** GH-2719: whether the room said chat is closed. */
  roomClosed(): boolean {
    return this.closedByRoom;
  }

  /** GH-2719: what the room's last lobby said (`chat: false` is closed, absent is open). Tells the chats when it changes. */
  setRoomClosed(closed: boolean): void {
    if (closed === this.closedByRoom) return;
    this.closedByRoom = closed;
    this.notify();
  }

  verdict(seat: Seat): ChatVerdict {
    if (this.closedByRoom) return 'closed';
    if (!this.enabled()) return 'off';
    if (this.isBlocked(seat)) return 'blocked';
    return this.muted.has(seat) ? 'muted' : 'show';
  }

  /** Hands `text` to `show` if, and only if, this seat's line may be drawn, with its masked words replaced unless it is this player's
   *  own line echoed back (a `hide` word hides it all the same). The only way a sink learns a received line. */
  deliver(seat: Seat, text: string, show: (text: string) => void): void {
    // The reporter's copy: kept while the chat is shown at all, a muted or blocked seat's lines included. With the chat closed by the
    // room or turned off nothing is kept, because nothing was shown.
    if (!this.closedByRoom && this.enabled()) this.record(seat, text);
    this.present(seat, text, show);
  }

  /** The verdict, then the filter (or the wait for it). Held lines come back here, not to `deliver`, so the reporter's copy, taken on
   *  arrival, never takes a line twice. */
  private present(seat: Seat, text: string, show: (text: string) => void): void {
    if (this.verdict(seat) !== 'show') return;
    const f = this.filter();
    if (f === null) {
      this.hold({ seat, text, show });
      return;
    }
    const v = f.line(text, { mask: seat !== this.own && this.mask() });
    if (v.kind === 'show') show(v.text);
  }

  /** How many lines wait for the filter. */
  heldCount(): number {
    return this.held.length;
  }

  /** Keeps a line until the filter loads, then hands each held line back through `present` (so chat-off, blocks and mutes are read again). A
   *  failed load drops them: hidden, never shown raw. The next line that arrives asks again. */
  private hold(line: HeldLine): void {
    if (this.held.length >= HELD_MAX) this.held.shift();
    this.held.push(line);
    if (this.waiting) return;
    this.waiting = true;
    void this.load().then((ok) => {
      this.waiting = false;
      const lines = this.held.splice(0);
      // Still no filter (a failed load, or a loader that resolved without one): the lines are dropped, never shown.
      if (!ok || this.filter() === null) return;
      for (const l of lines) this.present(l.seat, l.text, l.show);
    });
  }

  /** Whether the filter would hide `text` whole: the input's nudge (design 3.3), so a well-meaning player learns before sending. The
   *  receiver's inbox is still the control: a hand-built client skips this and its line is hidden on arrival all the same, so before
   *  the filter has loaded nothing is refused (and the load is asked for). */
  refuses(text: string): boolean {
    const f = this.filter();
    if (f === null) {
      void this.load();
      return false;
    }
    return f.line(text, { mask: true }).kind === 'hide';
  }

  private record(seat: Seat, text: string): void {
    const first = !this.heard.has(seat);
    this.heard.add(seat);
    this.ring.push({ seat, text });
    while (this.ring.length > REPORT_LINES_MAX) this.ring.shift();
    // A chat's Report shows once the other seat has said something: tell the chats when that first happens.
    if (first) this.notify();
  }

  /** Whether `seat` has said anything in this room while the chat was shown: a chat's Report needs something to point at. It holds after
   *  that seat's lines have left the reporter's copy (ten of this player's own would push them out), so the button never vanishes. */
  hasHeard(seat: Seat): boolean {
    return this.heard.has(seat);
  }

  /** The last lines received, oldest first, with how each may be shown to the reporter, taken at one instant. A report dialog takes this
   *  once and never asks again. Shown is what the chat itself would draw (masked unless it is this seat's own echo) and null where the
   *  filter hides the line or has not loaded: a line is never shown unfiltered. Blocks and mutes are not read here: the report is about
   *  exactly those lines. */
  snapshot(): ReportSnapshot {
    const lines = this.ring.map((l) => ({ ...l }));
    const f = this.filter();
    const shown = lines.map((l) => {
      if (f === null) return null;
      const v = f.line(l.text, { mask: l.seat !== this.own && this.mask() });
      return v.kind === 'show' ? v.text : null;
    });
    return { lines, shown };
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }

  isMuted(seat: Seat): boolean {
    return this.muted.has(seat);
  }

  setMuted(seat: Seat, on: boolean): void {
    if (on === this.muted.has(seat)) return;
    if (on) this.muted.add(seat);
    else this.muted.delete(seat);
    this.notify();
  }

  toggleMuted(seat: Seat): boolean {
    this.setMuted(seat, !this.muted.has(seat));
    return this.muted.has(seat);
  }

  /** Calls `fn` when a mute, a block, the room's closed state or whether a seat has spoken changes; returns the unsubscribe. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

const INBOXES = new WeakMap<object, ChatInbox>();

/**
 * The inbox of one room, keyed by its transport: the lobby screen and the battlefield are different modules holding the same transport
 * (`handOver`), so both get the same inbox and a mute carries from one to the other. A transport that is gone takes its inbox with it.
 * `own` is the seat this player holds in the room, whose echoed lines the mask leaves alone.
 */
export function inboxOf(
  transport: object,
  enabled: () => boolean,
  mask: () => boolean = () => true,
  own: Seat | null = null,
  who: InboxWho | null = null,
): ChatInbox {
  let inbox = INBOXES.get(transport);
  if (inbox === undefined) {
    inbox = new ChatInbox(enabled, mask, undefined, undefined, own);
    INBOXES.set(transport, inbox);
  } else inbox.useEnabled(enabled, mask, own);
  if (who !== null) inbox.useWho(who);
  return inbox;
}
