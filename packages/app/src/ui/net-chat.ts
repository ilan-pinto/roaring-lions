// packages/app/src/ui/net-chat.ts
/**
 * Text chat between the two seats of a room (N1b task 9): in the lobby, a
 * docked log and an input that is always there; in the match, an input that
 * Enter opens (`main.ts`'s keydown listener, rooms only -- no keymap action,
 * so single-player's Controls and F1 card are untouched) and whose incoming
 * lines go to the HUD feed through `chatFeedLine`.
 *
 * Everything here is typed by players: the text AND the callsign are
 * untrusted. The log builds its lines with `textContent` only, and
 * `chatFeedLine` -- the one path into the HUD feed, which sets `innerHTML` --
 * escapes both values before they meet the catalogue line.
 *
 * The room is the authority on what a line may be (trimmed, control
 * characters stripped, 280 characters, one line per seat per 500 ms) and it
 * echoes every line to both seats, the sender's own included: nothing is
 * drawn here until the room says it.
 *
 * A public room drops typed lines (GH-687), so its chat has no input at all
 * (`quickOnly`, GH-2948): the quick menu takes the input's place in the row.
 *
 * While the input has focus the game's keys must not fire. Its keydown
 * listener stops propagation, so the battlefield's window listener never
 * sees a key typed here (it also returns early for any text field,
 * `isTextEntry`); keyup is left alone, so a pan key held across opening the
 * chat is still released.
 */
import type { ReportState } from '../feedback/report-once';
import type { Seat } from '@lions/net';
import { QUICK_CHAT_IDS, quickChatText, type QuickChatId } from './quick-chat';
import { t } from '../i18n/t';
import { escapeHtml } from './escape-html';
import type { ChatInbox } from './chat-inbox';

/** The room's own cap (`room-core.ts`'s `CHAT_MAX_CHARS`). */
export const CHAT_MAX_CHARS = 280;
/** Lines the docked log keeps; older ones are dropped. */
export const CHAT_LOG_LINES = 50;

export interface ChatDeps {
  send(text: string): void;
  nameOf(seat: Seat): string;
  /** GH-1417 S1: the room's inbox and the OTHER seat. With both, the chat shows a button that mutes that seat for the rest of the room,
   *  and when the inbox says chat is off the chat shows a line saying so and offers no input. The lines themselves reach `receive`
   *  only through the inbox (`chat-inbox.ts`); this class never decides what is shown. GH-2719: when the room says chat is closed
   *  (the operator's kill switch), the same: one line saying so, and no input, no quick chat and no mute. */
  inbox?: ChatInbox;
  peer?: Seat;
  /** GH-1417 S1b: with it, the chat shows a "Quick chat" menu of preset phrases. It sends an id, never text. */
  sendQuick?(id: QuickChatId): void;
  /** GH-2948: a public room, where the room drops typed `chat` (GH-687): no text input is built. Quick chat, Mute, Block and Report
   *  work as before. */
  quickOnly?: boolean;
  /** GH-2249 (GH-1417 S3): opens the report dialog for the OTHER seat with the room's last lines. Absent (no report is offered here: not
   *  a public match, a guest, a build that does not send): no Report button. The button shows once that seat has said something, because
   *  a report needs something to point at. */
  report?: () => void;
  /** GH-2249 (GH-2920 part 2): one report per match. While one is on its way the Report button is disabled; once sent it says so, live. */
  reportState?: ReportState;
}

export interface ChatOptions {
  /** The lobby's form: the input is always shown and stays after a send, and
   *  Escape only clears it. Without it (the match), the input is hidden until
   *  `open()`, and a send, Escape or a click away closes it again. */
  docked?: boolean;
}

export class NetChat {
  private readonly root: HTMLElement;
  private readonly log: HTMLOListElement;
  private readonly entry: HTMLElement;
  private readonly input: HTMLInputElement | null = null;
  private readonly docked: boolean;
  private readonly off: HTMLElement;
  /** GH-1417 S2: why the last line was not sent (the filter would hide it on the other screen). Cleared by the next key. */
  private readonly refused: HTMLElement;
  private readonly muteBtn: HTMLButtonElement | null = null;
  /** GH-2249: the persistent block (a member only, by public id) and the chat's Report (once the other seat has spoken). */
  private readonly blockBtn: HTMLButtonElement | null = null;
  private readonly reportBtn: HTMLButtonElement | null = null;
  private readonly quick: HTMLSelectElement | null = null;
  /** GH-2948: whether the quick menu has been used since `open()` (a key or a click), so its list may be open. */
  private quickTouched = false;
  /** GH-2948 (GH-2968: every room): a key other than Enter has been pressed on the menu since it was last clicked, so a `change` may be the
   *  browser stepping the CLOSED menu (some do, on every arrow or letter) and not a pick. It is held until Enter. */
  private quickBrowsed = false;
  private readonly unsub: (() => void) | null = null;
  private readonly unwatchReport: (() => void) | null = null;

  constructor(parent: HTMLElement, private readonly deps: ChatDeps, opts: ChatOptions = {}) {
    this.docked = opts.docked === true;
    this.root = document.createElement('div');
    this.root.className = this.docked ? 'rl-chat rl-chat--docked' : 'rl-chat rl-chat--float';
    this.log = document.createElement('ol');
    this.log.className = 'rl-chat__log';
    this.log.setAttribute('role', 'log');
    this.log.setAttribute('aria-live', 'polite');
    this.entry = document.createElement('div');
    this.entry.className = 'rl-chat__entry';
    if (this.docked) this.entry.addEventListener('focusout', this.onRowLeft);
    if (deps.quickOnly !== true) {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'rl-chat__input';
      input.maxLength = CHAT_MAX_CHARS;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = t('net.chat.placeholder');
      input.setAttribute('aria-label', t('net.chat.placeholder'));
      this.input = input;
      this.entry.appendChild(input);
    }
    this.off = document.createElement('p');
    this.off.className = 'rl-chat__off';
    this.off.textContent = t('net.chat.off');
    this.off.hidden = true;
    this.refused = document.createElement('p');
    this.refused.className = 'rl-chat__refused';
    this.refused.setAttribute('role', 'status');
    this.refused.textContent = t('net.chat.refused');
    this.refused.hidden = true;
    const { inbox, peer } = deps;
    if (inbox !== undefined && peer !== undefined) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rl-chat__mute';
      // A click must not take focus from the input first: that blur would close the match's input before the click lands.
      btn.addEventListener('mousedown', (ev) => ev.preventDefault());
      btn.addEventListener('click', () => {
        inbox.toggleMuted(peer);
      });
      this.muteBtn = this.wireAction(btn);
      this.entry.appendChild(btn);
      const block = document.createElement('button');
      block.type = 'button';
      block.className = 'rl-chat__block';
      block.addEventListener('mousedown', (ev) => ev.preventDefault());
      block.addEventListener('click', () => {
        inbox.toggleBlocked(peer);
      });
      this.blockBtn = this.wireAction(block);
      this.entry.appendChild(block);
      if (deps.report !== undefined) {
        const rep = document.createElement('button');
        rep.type = 'button';
        rep.className = 'rl-chat__report';
        rep.addEventListener('mousedown', (ev) => ev.preventDefault());
        rep.addEventListener('click', () => {
          if (deps.reportState?.busy() === true) return;
          // In the match the chat closes first, so the modal owns the keys; the lobby's docked input keeps what was typed.
          if (!this.docked) this.close();
          deps.report?.();
        });
        this.reportBtn = this.wireAction(rep);
        this.entry.appendChild(rep);
      }
      this.paintMute();
    }
    // A mute, and (GH-2719) the room closing or reopening chat, repaint the chat; so does this match's report being sent (GH-2249).
    if (inbox !== undefined) this.unsub = inbox.onChange(() => { this.paintMute(); this.applyEnabled(); });
    this.unwatchReport = deps.reportState?.onChange(() => this.paintMute()) ?? null;
    if (deps.sendQuick !== undefined) {
      // A native select: keyboard and screen-reader complete for free, and it keeps focus inside the chat row.
      const sel = document.createElement('select');
      sel.className = 'rl-chat__quick';
      sel.setAttribute('aria-label', t('net.quick.label'));
      const head = document.createElement('option');
      head.value = '';
      head.textContent = t('net.quick.prompt');
      sel.appendChild(head);
      for (const id of QUICK_CHAT_IDS) {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = quickChatText(id);
        sel.appendChild(opt);
      }
      sel.addEventListener('change', this.onQuickChange);
      sel.addEventListener('keydown', this.onQuickKey);
      sel.addEventListener('mousedown', this.onQuickUsed);
      if (!this.docked) sel.addEventListener('blur', this.onMuteBlur);
      this.quick = sel;
      // With no input the menu takes its place, first in the row: open() focuses it and Tab goes on to Mute, Block and Report.
      if (this.input === null) this.entry.prepend(sel);
      else this.entry.appendChild(sel);
    }
    this.entry.hidden = !this.docked;
    this.root.append(this.off, this.log, this.refused, this.entry);
    this.applyEnabled();
    this.input?.addEventListener('keydown', this.onKey);
    if (!this.docked) this.input?.addEventListener('blur', this.onBlur);
    parent.appendChild(this.root);
  }

  /** Whether the inbox lets chat show: the room has not closed it (GH-2719) and the setting is on; true when this chat has no inbox. */
  private get on(): boolean {
    const inbox = this.deps.inbox;
    return inbox === undefined || (!inbox.roomClosed() && inbox.isEnabled());
  }

  /** Shows or hides the input, the log and the one "chat is off" line to match the room and the setting, read now. The room's close
   *  (GH-2719) wins: its line says the switch is off for everyone, where the setting's says how to turn it on. */
  private applyEnabled(): void {
    const on = this.on;
    this.off.textContent = t(this.deps.inbox?.roomClosed() === true ? 'net.chat.closed' : 'net.chat.off');
    this.off.hidden = on;
    this.log.hidden = !on;
    if (!on) this.entry.hidden = true;
    else if (this.docked) this.entry.hidden = false;
  }

  /** A control beside the input keeps the game's keys out (it may hold focus while the match runs), lets Escape close the chat, and in
   *  the match closes the chat when focus leaves the row. Its click must not take focus from the input first (the caller stops mousedown). */
  private wireAction(btn: HTMLButtonElement): HTMLButtonElement {
    btn.addEventListener('keydown', this.onMuteKey);
    if (!this.docked) btn.addEventListener('blur', this.onMuteBlur);
    return btn;
  }

  private get actions(): HTMLButtonElement[] {
    return [this.muteBtn, this.blockBtn, this.reportBtn].filter((b): b is HTMLButtonElement => b !== null);
  }

  private paintMute(): void {
    const { inbox, peer } = this.deps;
    if (this.muteBtn === null || inbox === undefined || peer === undefined) return;
    const name = this.deps.nameOf(peer);
    const muted = inbox.isMuted(peer);
    this.muteBtn.textContent = t(muted ? 'net.chat.unmute' : 'net.chat.mute', { name });
    this.muteBtn.setAttribute('aria-pressed', String(muted));
    if (this.blockBtn !== null) {
      // Only a member can be blocked (D5): a guest has no id to recognise next match, so a guest is muted, not blocked.
      const blocked = inbox.isBlocked(peer);
      this.blockBtn.hidden = !inbox.canBlock(peer);
      this.blockBtn.textContent = t(blocked ? 'net.chat.unblock' : 'net.chat.block', { name });
      this.blockBtn.setAttribute('aria-pressed', String(blocked));
    }
    if (this.reportBtn !== null) {
      this.reportBtn.hidden = !inbox.hasHeard(peer);
      this.reportBtn.textContent = this.deps.reportState?.sent() === true ? t('report.done') : t('net.chat.report', { name });
      this.reportBtn.disabled = this.deps.reportState?.busy() === true;
    }
  }

  /** True while the input is shown and has focus; with no input (`quickOnly`), while the row is shown and holds focus. */
  get isOpen(): boolean {
    if (this.entry.hidden) return false;
    return this.input === null ? this.entry.contains(document.activeElement) : document.activeElement === this.input;
  }

  /** Shows the row and focuses the input, or the quick menu where there is none. */
  open(): void {
    this.applyEnabled();
    if (!this.on) return;
    this.entry.hidden = false;
    this.paintMute();
    this.quickTouched = false;
    this.quickBrowsed = false;
    (this.input ?? this.quick)?.focus();
  }

  /** Hides the input (the docked one stays) and gives the keys back to the game. */
  close(): void {
    if (this.input !== null) this.input.value = '';
    if (this.quick !== null) this.quick.value = '';
    this.refused.hidden = true;
    if (!this.docked) this.entry.hidden = true;
    const active = document.activeElement;
    if (active !== null && this.entry.contains(active)) (active as HTMLElement).blur();
  }

  /** Appends one line to this chat's own log (the lobby's). */
  receive(seat: Seat, text: string): void {
    const li = document.createElement('li');
    li.className = 'rl-chat__line';
    li.textContent = t('net.chat.line', { name: this.deps.nameOf(seat), text });
    this.log.appendChild(li);
    while (this.log.childElementCount > CHAT_LOG_LINES) this.log.firstElementChild?.remove();
    this.log.scrollTop = this.log.scrollHeight;
  }

  dispose(): void {
    this.entry.removeEventListener('focusout', this.onRowLeft);
    this.input?.removeEventListener('keydown', this.onKey);
    this.input?.removeEventListener('blur', this.onBlur);
    for (const b of this.actions) {
      b.removeEventListener('keydown', this.onMuteKey);
      b.removeEventListener('blur', this.onMuteBlur);
    }
    this.quick?.removeEventListener('change', this.onQuickChange);
    this.quick?.removeEventListener('keydown', this.onQuickKey);
    this.quick?.removeEventListener('mousedown', this.onQuickUsed);
    this.quick?.removeEventListener('blur', this.onMuteBlur);
    this.unsub?.();
    this.unwatchReport?.();
    this.root.remove();
  }

  /** The mute button, like the input, keeps the game's keys out (it may hold focus while the match runs) and lets Escape close the chat. */
  private readonly onMuteKey = (ev: KeyboardEvent): void => {
    ev.stopPropagation();
    if (ev.key === 'Escape') {
      ev.preventDefault();
      this.close();
    }
  };

  /** GH-2948, GH-2968: the quick menu's keys. A phrase goes out only on a deliberate pick: a click in the list (its `change`, below) or
   *  Enter with the phrase showing. With the prompt showing, Enter closes the chat only where there is no input and only as the first
   *  thing done on the menu: after any other key or a click the list may be open, and a browser that hands the list's Enter to the menu
   *  would close the chat and lose the pick. Beside an input it never closes, which would drop what was typed. A held Enter counts for
   *  nothing, so the one that opened the chat cannot close it again. */
  private readonly onQuickKey = (ev: KeyboardEvent): void => {
    this.onMuteKey(ev);
    if (ev.key === 'Escape') return;
    // Before the repeat check: a key still held from the match (a pan arrow) steps the menu too.
    if (ev.key !== 'Enter') this.quickBrowsed = true;
    if (ev.repeat) return;
    const first = !this.quickTouched;
    this.quickTouched = true;
    if (ev.key !== 'Enter') return;
    if (this.quick !== null && this.quick.value !== '') {
      ev.preventDefault();
      this.sendPicked();
    } else if (first && this.input === null) {
      ev.preventDefault();
      this.close();
    }
  };

  /** A click on the menu: what follows in the list is a pick. The prompt comes back first, so clicking a held phrase still changes it. */
  private readonly onQuickUsed = (): void => {
    this.quickTouched = true;
    this.quickBrowsed = false;
    if (this.quick !== null) this.quick.value = '';
  };

  private readonly onKey = (ev: KeyboardEvent): void => {
    if (this.input === null) return;
    ev.stopPropagation();
    // An input method still composing owns its own Enter.
    if (ev.isComposing) return;
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const text = this.input.value.trim();
      // The nudge (design 3.3): a line the filter would hide is not sent, and the text stays so the player can change it. The
      // control is still the receiver's inbox; this only spares a well-meaning player a line that would vanish.
      if (text !== '' && this.deps.inbox?.refuses(text) === true) {
        this.refused.hidden = false;
        return;
      }
      this.refused.hidden = true;
      if (text !== '') this.deps.send(text);
      this.input.value = '';
      if (!this.docked) this.close();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      this.close();
    }
  };

  /** The menu's value changed: a pick, unless it followed a key and is held until Enter (GH-2948, GH-2968). */
  private readonly onQuickChange = (): void => {
    if (this.quickBrowsed) return;
    this.sendPicked();
  };

  /** A phrase chosen from the quick menu is sent by id and the menu goes back to its prompt; in the match the chat then closes, as a send does. */
  private readonly sendPicked = (): void => {
    const sel = this.quick;
    if (sel === null) return;
    const id = QUICK_CHAT_IDS.find((x) => x === sel.value);
    sel.value = '';
    if (id === undefined) return;
    this.deps.sendQuick?.(id);
    if (!this.docked) this.close();
  };

  /** GH-2968: the docked row never closes, so leaving it is what drops a held phrase there, as closing does in the match. */
  private readonly onRowLeft = (ev: FocusEvent): void => {
    const to = ev.relatedTarget;
    if (to instanceof Node && this.entry.contains(to)) return;
    if (this.quick !== null) this.quick.value = '';
  };

  /** Focus leaving the mute button or the quick menu for anywhere else in the chat row keeps the chat open; anywhere else closes it. */
  private readonly onMuteBlur = (ev: FocusEvent): void => {
    const to = ev.relatedTarget;
    if (to instanceof Node && this.entry.contains(to)) return;
    if (!this.entry.hidden) this.close();
  };

  private readonly onBlur = (ev: FocusEvent): void => {
    // Focus moving to one of the row's controls (mute, block, report, the quick menu) is still the chat.
    const to = ev.relatedTarget;
    if (to instanceof Node && this.entry.contains(to) && to !== this.input) return;
    if (!this.entry.hidden) this.close();
  };
}

/** Whether a keydown on the battlefield opens the match's chat: a bare Enter,
 *  in a room only, with no dialog and no pause menu up. Not a keymap action
 *  (R-B12), so single-player's Controls list and F1 card never show it. */
export function chatOpens(
  ev: Pick<KeyboardEvent, 'key' | 'repeat' | 'ctrlKey' | 'metaKey' | 'altKey'>,
  ctx: { inRoom: boolean; modalOpen: boolean },
): boolean {
  return ctx.inRoom && !ctx.modalOpen && ev.key === 'Enter' && !ev.repeat && !ev.ctrlKey && !ev.metaKey && !ev.altKey;
}

/** What a battlefield keydown does about Enter in a room: open the chat or
 *  nothing. Extracted from `main.ts`'s listener so the decision is testable.
 *  Enter NEVER accepts an advisor's proposal (N4a, the coordinator's ruling: a
 *  player reaching for chat would accept by accident) -- accepting is the
 *  panel's Accept button or the 2 s deadline. `advisor` is taken, and never
 *  called, so a test can hand it a live `accept` and see it left alone. */
export function roomEnterAction(
  ev: Pick<KeyboardEvent, 'key' | 'repeat' | 'ctrlKey' | 'metaKey' | 'altKey'>,
  ctx: { inRoom: boolean; modalOpen: boolean },
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- see above: deliberately ignored
  _advisor: { accept(): boolean } | null,
): 'chat' | null {
  return chatOpens(ev, ctx) ? 'chat' : null;
}

/** One feed line for the battlefield's HUD, which sets `innerHTML`: both
 *  values escaped, then the catalogue's line. */
export function chatFeedLine(name: string, text: string): string {
  return t('net.chat.line', { name: escapeHtml(name), text: escapeHtml(text) });
}
