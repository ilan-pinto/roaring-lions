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
 * Presentation only: nothing here touches a command, a frame or the sim (invariant 4), and the room still relays and rate-limits every
 * line. The persistent block and reporting are later slices.
 */
import type { Seat } from '@lions/net';
import type { ChatFilterView } from './chat-filter';
import { chatFilterNow, loadChatFilter } from './chat-filter-gate';

export type ChatVerdict = 'show' | 'closed' | 'off' | 'muted';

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

  isEnabled(): boolean {
    return this.enabled();
  }

  /** GH-2719: whether the room said chat is closed. */
  roomClosed(): boolean {
    return this.closedByRoom;
  }

  /** GH-2719: what the room's last lobby said (`chat: false` is closed, absent is open). Tells the chats when it changes. */
  setRoomClosed(closed: boolean): void {
    if (closed === this.closedByRoom) return;
    this.closedByRoom = closed;
    for (const fn of [...this.listeners]) fn();
  }

  verdict(seat: Seat): ChatVerdict {
    if (this.closedByRoom) return 'closed';
    if (!this.enabled()) return 'off';
    return this.muted.has(seat) ? 'muted' : 'show';
  }

  /** Hands `text` to `show` if, and only if, this seat's line may be drawn, with its masked words replaced unless it is this player's
   *  own line echoed back (a `hide` word hides it all the same). The only way a sink learns a received line. */
  deliver(seat: Seat, text: string, show: (text: string) => void): void {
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

  /** Keeps a line until the filter loads, then hands each held line back through `deliver` (so chat-off and mutes are read again). A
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
      for (const l of lines) this.deliver(l.seat, l.text, l.show);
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

  isMuted(seat: Seat): boolean {
    return this.muted.has(seat);
  }

  setMuted(seat: Seat, on: boolean): void {
    if (on === this.muted.has(seat)) return;
    if (on) this.muted.add(seat);
    else this.muted.delete(seat);
    for (const fn of [...this.listeners]) fn();
  }

  toggleMuted(seat: Seat): boolean {
    this.setMuted(seat, !this.muted.has(seat));
    return this.muted.has(seat);
  }

  /** Calls `fn` when a mute or the room's closed state changes; returns the unsubscribe. */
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
export function inboxOf(transport: object, enabled: () => boolean, mask: () => boolean = () => true, own: Seat | null = null): ChatInbox {
  let inbox = INBOXES.get(transport);
  if (inbox === undefined) {
    inbox = new ChatInbox(enabled, mask, undefined, undefined, own);
    INBOXES.set(transport, inbox);
  } else inbox.useEnabled(enabled, mask, own);
  return inbox;
}
