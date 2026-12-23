// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Seat } from '@lions/net';
import { NetChat, chatFeedLine, chatOpens, roomEnterAction, type ChatDeps } from './net-chat';
import { ChatInbox } from './chat-inbox';
import { createBlockList } from '../chat/block-list';
import { reportOnce } from '../feedback/report-once';
import { t } from '../i18n/t';
import { compileFilter, viewOf } from './chat-filter';
import { QUICK_CHAT_IDS, quickChatText } from './quick-chat';

const NAMES: Record<Seat, string> = { 0: 'A', 1: 'B' };

function mount(opts?: { docked?: boolean }) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const send = vi.fn<(text: string) => void>();
  const deps: ChatDeps = { send, nameOf: (seat) => NAMES[seat] };
  const chat = new NetChat(parent, deps, opts);
  const input = parent.querySelector<HTMLInputElement>('.rl-chat__input')!;
  return { parent, send, chat, input };
}

const key = (el: EventTarget, k: string): KeyboardEvent => {
  const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  el.dispatchEvent(ev);
  return ev;
};

afterEach(() => {
  document.body.replaceChildren();
});

describe('NetChat', () => {
  it('starts with its input hidden; open() shows it and focuses it, with the placeholder and the room\'s 280 cap', () => {
    const { input, chat } = mount();
    expect(input.closest<HTMLElement>('.rl-chat__entry')!.hidden).toBe(true);
    chat.open();
    expect(input.closest<HTMLElement>('.rl-chat__entry')!.hidden).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(input.placeholder).toBe('Say something (Enter to send)');
    expect(input.maxLength).toBe(280);
  });

  it('Enter in the input sends the trimmed text and clears it', () => {
    const { input, chat, send } = mount();
    chat.open();
    input.value = '   hello there  ';
    key(input, 'Enter');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('hello there');
    expect(input.value).toBe('');
  });

  it('an empty (or blank) input sends nothing', () => {
    const { input, chat, send } = mount();
    chat.open();
    input.value = '';
    key(input, 'Enter');
    chat.open();
    input.value = '    ';
    key(input, 'Enter');
    expect(send).not.toHaveBeenCalled();
  });

  it('Escape closes without sending', () => {
    const { input, chat, send } = mount();
    chat.open();
    input.value = 'not this';
    key(input, 'Escape');
    expect(send).not.toHaveBeenCalled();
    expect(input.closest<HTMLElement>('.rl-chat__entry')!.hidden).toBe(true);
    expect(input.value).toBe('');
    expect(document.activeElement).not.toBe(input);
  });

  it('keys typed into the input never reach the game\'s window listener', () => {
    const { input, chat } = mount();
    const game = vi.fn();
    window.addEventListener('keydown', game);
    try {
      chat.open();
      for (const k of ['h', 'w', 'Escape', 'Enter', '1']) key(input, k);
      expect(game).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', game);
    }
  });

  it('receive(1, \'<b>x</b>\') adds a line that reads "B: <b>x</b>" as TEXT, with no <b> element', () => {
    const { parent, chat } = mount();
    chat.receive(1, '<b>x</b>');
    const lines = parent.querySelectorAll('.rl-chat__line');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toBe('B: <b>x</b>');
    expect(parent.querySelector('b')).toBeNull();
  });

  it('a hostile callsign is text too', () => {
    const parent = document.createElement('div');
    const chat = new NetChat(parent, { send: () => {}, nameOf: () => '<img src=x onerror=alert(1)>' });
    chat.receive(0, 'hi');
    expect(parent.querySelector('img')).toBeNull();
    expect(parent.querySelector('.rl-chat__line')!.textContent).toBe('<img src=x onerror=alert(1)>: hi');
  });

  it('keeps the last 50 lines', () => {
    const { parent, chat } = mount();
    for (let i = 0; i < 60; i++) chat.receive(0, `m${i}`);
    const lines = [...parent.querySelectorAll('.rl-chat__line')].map((l) => l.textContent);
    expect(lines).toHaveLength(50);
    expect(lines[0]).toBe('A: m10');
    expect(lines.at(-1)).toBe('A: m59');
  });

  it('docked (the lobby): the input is always shown, Enter sends and the field stays', () => {
    const { input, chat, send } = mount({ docked: true });
    const entry = input.closest<HTMLElement>('.rl-chat__entry')!;
    expect(entry.hidden).toBe(false);
    input.focus();
    input.value = 'ready?';
    key(input, 'Enter');
    expect(send).toHaveBeenCalledWith('ready?');
    expect(entry.hidden).toBe(false);
    key(input, 'Escape');
    expect(entry.hidden).toBe(false);
    chat.dispose();
  });

  it('dispose removes everything it mounted', () => {
    const { parent, chat } = mount();
    chat.dispose();
    expect(parent.childElementCount).toBe(0);
  });
});

describe('chatFeedLine (the battlefield\'s HUD line, which goes to innerHTML)', () => {
  it('escapes both the name and the text: no "<" survives that is not "&lt;"', () => {
    const line = chatFeedLine('<i>', '<img src=x>');
    expect(line.replace(/&lt;/g, '')).not.toContain('<');
    expect(line).toBe('&lt;i&gt;: &lt;img src=x&gt;');
  });

  it('renders as the plain text when set as innerHTML', () => {
    const el = document.createElement('div');
    el.innerHTML = chatFeedLine('Bo "the" \'Lion\' & co', '<script>alert(1)</script>');
    expect(el.childElementCount).toBe(0);
    expect(el.textContent).toBe('Bo "the" \'Lion\' & co: <script>alert(1)</script>');
  });
});

describe('chatOpens (the battlefield\'s Enter, R-B12: no keymap action)', () => {
  const enter = { key: 'Enter', repeat: false, ctrlKey: false, metaKey: false, altKey: false };
  const free = { inRoom: true, modalOpen: false };
  it('Enter in a room with nothing open opens the chat', () => {
    expect(chatOpens(enter, free)).toBe(true);
  });
  it('never in single-player', () => {
    expect(chatOpens(enter, { inRoom: false, modalOpen: false })).toBe(false);
  });
  it('never over a dialog or the pause menu', () => {
    expect(chatOpens(enter, { inRoom: true, modalOpen: true })).toBe(false);
  });
  it('not on a held repeat, a modified Enter, or any other key', () => {
    expect(chatOpens({ ...enter, repeat: true }, free)).toBe(false);
    expect(chatOpens({ ...enter, ctrlKey: true }, free)).toBe(false);
    expect(chatOpens({ ...enter, metaKey: true }, free)).toBe(false);
    expect(chatOpens({ ...enter, altKey: true }, free)).toBe(false);
    expect(chatOpens({ ...enter, key: 'h' }, free)).toBe(false);
  });
});

describe('roomEnterAction (Enter never accepts an advisor proposal)', () => {
  const enter = { key: 'Enter', repeat: false, ctrlKey: false, metaKey: false, altKey: false };
  const free = { inRoom: true, modalOpen: false };
  it('with a proposal showing, Enter does not call accept and still opens the chat', () => {
    const accept = vi.fn(() => true);
    expect(roomEnterAction(enter, free, { accept })).toBe('chat');
    expect(accept).not.toHaveBeenCalled();
  });
  it('with no advisor, or nothing showing, Enter opens the chat', () => {
    expect(roomEnterAction(enter, free, null)).toBe('chat');
    expect(roomEnterAction(enter, free, { accept: () => false })).toBe('chat');
  });
  it('over a dialog, in single-player, or on another key, nothing', () => {
    const accept = vi.fn(() => true);
    expect(roomEnterAction(enter, { inRoom: true, modalOpen: true }, { accept })).toBeNull();
    expect(roomEnterAction(enter, { inRoom: false, modalOpen: false }, { accept })).toBeNull();
    expect(roomEnterAction({ ...enter, key: 'x' }, free, { accept })).toBeNull();
    expect(accept).not.toHaveBeenCalled();
  });
});

// GH-1417 S1: the mute button and the chat-off state. The lines themselves come through the inbox (`chat-inbox.test.ts`).
describe('NetChat with an inbox', () => {
  function mountWithInbox(opts?: { docked?: boolean }, enabled: { on: boolean } = { on: true }) {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const inbox = new ChatInbox(() => enabled.on);
    const deps: ChatDeps = { send: vi.fn(), nameOf: (seat) => NAMES[seat], inbox, peer: 1 };
    const chat = new NetChat(parent, deps, opts);
    const q = <T extends HTMLElement>(sel: string): T => parent.querySelector<T>(sel)!;
    return { parent, inbox, chat, q, enabled };
  }

  it('shows a mute button naming the other seat, and a click toggles the inbox, the label and aria-pressed', () => {
    const { inbox, q } = mountWithInbox({ docked: true });
    const btn = q<HTMLButtonElement>('.rl-chat__mute');
    expect(btn.textContent).toBe('Mute B');
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(btn.type).toBe('button');
    btn.click();
    expect(inbox.isMuted(1)).toBe(true);
    expect(inbox.isMuted(0)).toBe(false);
    expect(btn.textContent).toBe('Unmute B');
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    btn.click();
    expect(inbox.isMuted(1)).toBe(false);
    expect(btn.textContent).toBe('Mute B');
  });

  it('repaints the label when the mute changes elsewhere (the lobby\'s mute seen in the match chat)', () => {
    const { inbox, q } = mountWithInbox({ docked: true });
    inbox.setMuted(1, true);
    expect(q('.rl-chat__mute').textContent).toBe('Unmute B');
  });

  it('has no mute button without an inbox and a peer', () => {
    const { parent } = mount({ docked: true });
    expect(parent.querySelector('.rl-chat__mute')).toBeNull();
  });

  it('in the match, focus moving from the input to the mute button keeps the chat open; focus going anywhere else closes it', () => {
    const { q, chat } = mountWithInbox();
    const entry = q('.rl-chat__entry');
    const input = q<HTMLInputElement>('.rl-chat__input');
    const btn = q<HTMLButtonElement>('.rl-chat__mute');
    chat.open();
    input.dispatchEvent(new FocusEvent('blur', { relatedTarget: btn }));
    expect(entry.hidden).toBe(false);
    btn.dispatchEvent(new FocusEvent('blur', { relatedTarget: input }));
    expect(entry.hidden).toBe(false);
    btn.dispatchEvent(new FocusEvent('blur', { relatedTarget: null }));
    expect(entry.hidden).toBe(true);
    chat.open();
    input.dispatchEvent(new FocusEvent('blur', { relatedTarget: null }));
    expect(entry.hidden).toBe(true);
  });

  it('a mousedown on the button is default-prevented, so the click cannot first blur the input shut', () => {
    const { q } = mountWithInbox();
    const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    q('.rl-chat__mute').dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('keys typed on the button never reach the game, and Escape closes the match chat', () => {
    const { q, chat } = mountWithInbox();
    const seen = vi.fn();
    window.addEventListener('keydown', seen);
    chat.open();
    const btn = q<HTMLButtonElement>('.rl-chat__mute');
    key(btn, 'w');
    expect(seen).not.toHaveBeenCalled();
    const esc = key(btn, 'Escape');
    expect(esc.defaultPrevented).toBe(true);
    expect(q('.rl-chat__entry').hidden).toBe(true);
    window.removeEventListener('keydown', seen);
  });

  it('chat off: the lobby shows the line that says so and no input, and the match\'s open() does nothing', () => {
    const lobby = mountWithInbox({ docked: true }, { on: false });
    expect(lobby.q('.rl-chat__off').hidden).toBe(false);
    expect(lobby.q('.rl-chat__off').textContent).toBe('Chat is off. Turn it on in Settings.');
    expect(lobby.q('.rl-chat__entry').hidden).toBe(true);
    expect(lobby.q('.rl-chat__log').hidden).toBe(true);
    document.body.replaceChildren();
    const match = mountWithInbox(undefined, { on: false });
    match.chat.open();
    expect(match.q('.rl-chat__entry').hidden).toBe(true);
    expect(match.chat.isOpen).toBe(false);
    // turned back on over a running match: the next open works and the line goes
    match.enabled.on = true;
    match.chat.open();
    expect(match.q('.rl-chat__entry').hidden).toBe(false);
    expect(match.q('.rl-chat__off').hidden).toBe(true);
    expect(match.q('.rl-chat__log').hidden).toBe(false);
  });

  it('chat on: no off line, the log shows, and the docked input is there', () => {
    const { q } = mountWithInbox({ docked: true });
    expect(q('.rl-chat__off').hidden).toBe(true);
    expect(q('.rl-chat__log').hidden).toBe(false);
    expect(q('.rl-chat__entry').hidden).toBe(false);
  });

  it('dispose releases the inbox subscription and the button\'s listeners', () => {
    const inbox = new ChatInbox(() => true);
    const unsub = vi.fn();
    vi.spyOn(inbox, 'onChange').mockReturnValue(unsub);
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const chat = new NetChat(parent, { send: vi.fn(), nameOf: (seat) => NAMES[seat], inbox, peer: 1 });
    chat.dispose();
    expect(unsub).toHaveBeenCalledTimes(1);
    expect(parent.querySelector('.rl-chat')).toBeNull();
  });
});

// GH-2249 (GH-1417 S3): Block (members only) and Report (once the other seat has spoken, where a report is offered).
describe('NetChat block and report', () => {
  const MEMBER = 'ABCDEFG1';
  const build = (o: { member: boolean; report?: boolean; docked?: boolean }) => {
    const blocks = createBlockList(null);
    const inbox = new ChatInbox(() => true);
    inbox.useWho({ blocks, publicIdOf: (seat) => (o.member && seat === 1 ? MEMBER : null) });
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const report = vi.fn();
    const chat = new NetChat(parent, { send: vi.fn(), nameOf: (seat) => NAMES[seat], inbox, peer: 1, ...(o.report === false ? {} : { report }) }, { docked: o.docked === true });
    const q = <T extends HTMLElement>(sel: string): T => {
      const el = parent.querySelector<T>(sel);
      if (el === null) throw new Error(`no ${sel}`);
      return el;
    };
    return { chat, inbox, blocks, report, q, parent };
  };

  it('shows Block for a member and hides it for a guest (a guest can only be muted)', () => {
    expect(build({ member: true }).q('.rl-chat__block').hidden).toBe(false);
    expect(build({ member: false }).q('.rl-chat__block').hidden).toBe(true);
  });

  it('Block blocks the member on the list, flips to Unblock with aria-pressed, and hides their later lines', () => {
    const { q, inbox, blocks } = build({ member: true });
    expect(q('.rl-chat__block').textContent).toBe(t('net.chat.block', { name: 'B' }));
    expect(q('.rl-chat__block').getAttribute('aria-pressed')).toBe('false');
    q<HTMLButtonElement>('.rl-chat__block').click();
    expect(blocks.has(MEMBER)).toBe(true);
    expect(q('.rl-chat__block').textContent).toBe(t('net.chat.unblock', { name: 'B' }));
    expect(q('.rl-chat__block').getAttribute('aria-pressed')).toBe('true');
    const shown: string[] = [];
    inbox.deliver(1, 'hello', (x) => shown.push(x));
    expect(shown).toEqual([]);
    q<HTMLButtonElement>('.rl-chat__block').click();
    expect(blocks.has(MEMBER)).toBe(false);
  });

  it('Report is hidden until the other seat has spoken, then appears; this player\'s own line does not show it', () => {
    const { q, inbox } = build({ member: true });
    expect(q('.rl-chat__report').hidden).toBe(true);
    inbox.deliver(0, 'my own line', () => undefined);
    expect(q('.rl-chat__report').hidden).toBe(true);
    inbox.deliver(1, 'theirs', () => undefined);
    expect(q('.rl-chat__report').hidden).toBe(false);
    expect(q('.rl-chat__report').textContent).toBe(t('net.chat.report', { name: 'B' }));
  });

  it('a guest who spoke can be reported (the report names the seat\'s id where a report is offered at all)', () => {
    const { q, inbox } = build({ member: false });
    inbox.deliver(1, 'theirs', () => undefined);
    expect(q('.rl-chat__report').hidden).toBe(false);
  });

  it('has no Report button at all where reports are not offered', () => {
    const { parent } = build({ member: true, report: false });
    expect(parent.querySelector('.rl-chat__report')).toBeNull();
  });

  it('Report opens the dialog; in the match the chat closes first, in the lobby the typed text is kept', () => {
    const match = build({ member: true });
    match.chat.open();
    match.inbox.deliver(1, 'x', () => undefined);
    match.q<HTMLInputElement>('.rl-chat__input').value = 'half typed';
    match.q<HTMLButtonElement>('.rl-chat__report').click();
    expect(match.report).toHaveBeenCalledTimes(1);
    expect(match.q('.rl-chat__entry').hidden).toBe(true);

    const lobby = build({ member: true, docked: true });
    lobby.inbox.deliver(1, 'x', () => undefined);
    lobby.q<HTMLInputElement>('.rl-chat__input').value = 'half typed';
    lobby.q<HTMLButtonElement>('.rl-chat__report').click();
    expect(lobby.report).toHaveBeenCalledTimes(1);
    expect(lobby.q<HTMLInputElement>('.rl-chat__input').value).toBe('half typed');
  });

  it('a press on Block or Report does not take focus from the input (the match would close it)', () => {
    const { q } = build({ member: true });
    for (const sel of ['.rl-chat__block', '.rl-chat__report']) {
      const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      q(sel).dispatchEvent(ev);
      expect(ev.defaultPrevented, sel).toBe(true);
    }
  });

  it('the new buttons keep the game\'s keys out and Escape closes the match chat, as the mute button does', () => {
    const { q, chat } = build({ member: true });
    chat.open();
    for (const sel of ['.rl-chat__block', '.rl-chat__report']) {
      const seen = vi.fn();
      document.addEventListener('keydown', seen);
      key(q(sel), 'w');
      expect(seen, sel).not.toHaveBeenCalled();
      document.removeEventListener('keydown', seen);
    }
    key(q('.rl-chat__block'), 'Escape');
    expect(q('.rl-chat__entry').hidden).toBe(true);
  });

  it('focus moving from the input to Block keeps the match chat open', () => {
    const { q, chat } = build({ member: true });
    chat.open();
    const input = q<HTMLInputElement>('.rl-chat__input');
    input.dispatchEvent(new FocusEvent('blur', { relatedTarget: q('.rl-chat__block') }));
    expect(q('.rl-chat__entry').hidden).toBe(false);
  });

  // GH-2249 (GH-2920 part 2): one report per match, here as in the pause menu and the end panel.
  it('the chat\'s Report is disabled while a report is on its way and says sent once stored; dispose releases the listener', () => {
    const blocks = createBlockList(null);
    const inbox = new ChatInbox(() => true);
    inbox.useWho({ blocks, publicIdOf: () => null });
    const state = reportOnce();
    const unwatch = vi.fn();
    const real = state.onChange.bind(state);
    vi.spyOn(state, 'onChange').mockImplementation((fn) => {
      const off = real(fn);
      return () => {
        unwatch();
        off();
      };
    });
    const report = vi.fn();
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const chat = new NetChat(parent, { send: vi.fn(), nameOf: (seat) => NAMES[seat], inbox, peer: 1, report, reportState: state }, { docked: true });
    inbox.deliver(1, 'x', () => undefined);
    const btn = parent.querySelector<HTMLButtonElement>('.rl-chat__report');
    expect(btn?.disabled).toBe(false);
    // Sent while this player had already muted them: no inbox change, so the chat repaints from the report state itself.
    inbox.setMuted(1, true);
    state.begin();
    expect(btn?.disabled).toBe(true);
    state.settle(true);
    expect([btn?.disabled, btn?.textContent]).toEqual([true, t('report.done')]);
    btn?.dispatchEvent(new MouseEvent('click'));
    expect(report).not.toHaveBeenCalled();
    expect(unwatch).not.toHaveBeenCalled();
    chat.dispose();
    expect(unwatch).toHaveBeenCalledTimes(1);
  });

  it('dispose removes the whole chat', () => {
    const { chat, parent } = build({ member: true });
    chat.dispose();
    expect(parent.querySelector('.rl-chat')).toBeNull();
  });
});

// GH-1417 S2: the nudge. A line the filter would hide on the other screen is not sent, and the player is told why.
describe('NetChat and the word filter', () => {
  const fixture = viewOf(compileFilter([{ lang: 'en', hide: ['zorgon'], mask: ['blarg'], allow: [] }], () => true));
  function mountFiltered(opts?: { docked?: boolean }) {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const send = vi.fn<(text: string) => void>();
    const inbox = new ChatInbox(() => true, () => true, () => fixture);
    const chat = new NetChat(parent, { send, nameOf: (seat) => NAMES[seat], inbox, peer: 1 }, opts);
    const input = parent.querySelector<HTMLInputElement>('.rl-chat__input')!;
    const note = parent.querySelector<HTMLElement>('.rl-chat__refused')!;
    return { parent, send, chat, input, note };
  }

  it('does not send a line the filter would hide, keeps the text and the match input open, and says why', () => {
    const { chat, input, send, note } = mountFiltered();
    expect(note.hidden).toBe(true);
    chat.open();
    input.value = 'you z o r g o n';
    key(input, 'Enter');
    expect(send).not.toHaveBeenCalled();
    expect(input.value).toBe('you z o r g o n');
    expect(input.closest<HTMLElement>('.rl-chat__entry')!.hidden).toBe(false);
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe("Not sent: the other player's filter would hide that message.");
    expect(note.getAttribute('role')).toBe('status');
  });

  it('sends a masked-word line as typed (the other screen masks it), and a clean send clears the note', () => {
    const { chat, input, send, note } = mountFiltered({ docked: true });
    chat.open();
    input.value = 'zorgon';
    key(input, 'Enter');
    expect(note.hidden).toBe(false);
    input.value = 'well blarg';
    key(input, 'Enter');
    expect(send).toHaveBeenCalledWith('well blarg');
    expect(note.hidden).toBe(true);
  });
});

// GH-1417 S1b: the quick-chat menu. It sends an id, never text.
describe('NetChat quick chat', () => {
  function mountQuick(opts?: { docked?: boolean }) {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const inbox = new ChatInbox(() => true);
    const sendQuick = vi.fn<(id: string) => void>();
    const send = vi.fn<(text: string) => void>();
    const chat = new NetChat(parent, { send, sendQuick, nameOf: (seat) => NAMES[seat], inbox, peer: 1 }, opts);
    const sel = parent.querySelector<HTMLSelectElement>('.rl-chat__quick')!;
    const pick = (value: string): void => {
      sel.value = value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    };
    return { parent, chat, sel, send, sendQuick, pick };
  }

  it('is a labelled select: a prompt and the twelve phrases in the catalogue\'s words, and only when sendQuick is given', () => {
    const { sel } = mountQuick({ docked: true });
    expect(sel.getAttribute('aria-label')).toBe('Quick chat');
    const opts = [...sel.options];
    expect(opts[0].value).toBe('');
    expect(opts[0].textContent).toBe('Say a phrase...');
    expect(opts.slice(1).map((o) => o.value)).toEqual([...QUICK_CHAT_IDS]);
    expect(opts.slice(1).map((o) => o.textContent)).toEqual(QUICK_CHAT_IDS.map((id) => quickChatText(id)));
    expect(opts.slice(1).map((o) => o.textContent)).toContain('Good game.');
    const plain = mount({ docked: true });
    expect(plain.parent.querySelector('.rl-chat__quick')).toBeNull();
  });

  it('choosing a phrase sends its ID through sendQuick, never text through send, and the menu goes back to its prompt', () => {
    const { sel, pick, sendQuick, send } = mountQuick({ docked: true });
    pick('wp');
    expect(sendQuick).toHaveBeenCalledTimes(1);
    expect(sendQuick).toHaveBeenCalledWith('wp');
    expect(send).not.toHaveBeenCalled();
    expect(sel.value).toBe('');
  });

  it('ignores the prompt and a value that is not a phrase id', () => {
    const { pick, sendQuick } = mountQuick({ docked: true });
    pick('');
    pick('not-a-phrase');
    expect(sendQuick).not.toHaveBeenCalled();
  });

  it('in the match, a choice closes the chat, as a send does; the lobby\'s docked chat stays', () => {
    const match = mountQuick();
    match.chat.open();
    const entry = match.parent.querySelector<HTMLElement>('.rl-chat__entry')!;
    expect(entry.hidden).toBe(false);
    match.pick('gl');
    expect(entry.hidden).toBe(true);
    const lobby = mountQuick({ docked: true });
    lobby.pick('gl');
    expect(lobby.parent.querySelector<HTMLElement>('.rl-chat__entry')!.hidden).toBe(false);
  });

  it('in the match, focus moving between the input, the mute button and the menu keeps the chat open; focus leaving the row closes it', () => {
    const { parent, chat, sel } = mountQuick();
    const entry = parent.querySelector<HTMLElement>('.rl-chat__entry')!;
    const input = parent.querySelector<HTMLInputElement>('.rl-chat__input')!;
    const btn = parent.querySelector<HTMLButtonElement>('.rl-chat__mute')!;
    chat.open();
    input.dispatchEvent(new FocusEvent('blur', { relatedTarget: sel }));
    expect(entry.hidden).toBe(false);
    sel.dispatchEvent(new FocusEvent('blur', { relatedTarget: btn }));
    expect(entry.hidden).toBe(false);
    sel.dispatchEvent(new FocusEvent('blur', { relatedTarget: input }));
    expect(entry.hidden).toBe(false);
    sel.dispatchEvent(new FocusEvent('blur', { relatedTarget: null }));
    expect(entry.hidden).toBe(true);
  });

  it('keys typed on the menu never reach the game, and Escape closes the match chat', () => {
    const { chat, sel, parent } = mountQuick();
    const seen = vi.fn();
    window.addEventListener('keydown', seen);
    chat.open();
    key(sel, 'a');
    expect(seen).not.toHaveBeenCalled();
    const esc = key(sel, 'Escape');
    expect(esc.defaultPrevented).toBe(true);
    expect(parent.querySelector<HTMLElement>('.rl-chat__entry')!.hidden).toBe(true);
    window.removeEventListener('keydown', seen);
  });

  it('is hidden with the rest of the input while chat is off', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const inbox = new ChatInbox(() => false);
    const chat = new NetChat(parent, { send: vi.fn(), sendQuick: vi.fn(), nameOf: (seat) => NAMES[seat], inbox, peer: 1 }, { docked: true });
    expect(parent.querySelector<HTMLElement>('.rl-chat__entry')!.hidden).toBe(true);
    chat.open();
    expect(parent.querySelector<HTMLElement>('.rl-chat__entry')!.hidden).toBe(true);
  });

  it('dispose releases the menu\'s listeners (a change after dispose sends nothing)', () => {
    const { chat, sel, pick, sendQuick } = mountQuick({ docked: true });
    chat.dispose();
    pick('gg');
    expect(sel.isConnected).toBe(false);
    expect(sendQuick).not.toHaveBeenCalled();
  });
});

// GH-2719 (GH-1417 S4): the room says chat is closed. One line says so; no input, no quick chat, no mute.
describe('NetChat when the room closes chat', () => {
  function mountClosed(opts?: { docked?: boolean }, settingOn = true) {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const inbox = new ChatInbox(() => settingOn);
    const deps: ChatDeps = { send: vi.fn(), sendQuick: vi.fn(), nameOf: (seat) => NAMES[seat], inbox, peer: 1 };
    inbox.setRoomClosed(true);
    const chat = new NetChat(parent, deps, opts);
    const q = <T extends HTMLElement>(sel: string): T => parent.querySelector<T>(sel)!;
    return { parent, inbox, chat, q };
  }

  it('the lobby\'s docked chat draws the one closed line, and hides the input, the quick-chat menu and the mute button', () => {
    const { q } = mountClosed({ docked: true });
    expect(q('.rl-chat__off').hidden).toBe(false);
    expect(q('.rl-chat__off').textContent).toBe('Chat is switched off for now.');
    const entry = q('.rl-chat__entry');
    expect(entry.hidden).toBe(true);
    // the three controls all live in the entry row
    for (const sel of ['.rl-chat__input', '.rl-chat__quick', '.rl-chat__mute']) expect(entry.contains(q(sel)), sel).toBe(true);
    expect(q('.rl-chat__log').hidden).toBe(true);
  });

  it('the match chat\'s open() shows nothing while closed, and the setting-off line is not the one drawn', () => {
    const { q, chat } = mountClosed({}, false);
    chat.open();
    expect(q('.rl-chat__entry').hidden).toBe(true);
    expect(chat.isOpen).toBe(false);
    expect(q('.rl-chat__off').textContent).toBe('Chat is switched off for now.');
  });

  it('a reopen from the room brings the input back in the lobby, and a later close takes it away again', () => {
    const { q, inbox } = mountClosed({ docked: true });
    inbox.setRoomClosed(false);
    expect(q('.rl-chat__entry').hidden).toBe(false);
    expect(q('.rl-chat__off').hidden).toBe(true);
    inbox.setRoomClosed(true);
    expect(q('.rl-chat__entry').hidden).toBe(true);
    expect(q('.rl-chat__off').hidden).toBe(false);
  });

  it('with the room open, the setting-off line is still the Settings one (control)', () => {
    const parent = document.createElement('div');
    const inbox = new ChatInbox(() => false);
    new NetChat(parent, { send: vi.fn(), nameOf: (seat) => NAMES[seat], inbox, peer: 1 }, { docked: true });
    expect(parent.querySelector('.rl-chat__off')!.textContent).toBe('Chat is off. Turn it on in Settings.');
  });
});

// GH-2948 (GH-687): a public room drops typed `chat` (`match-room.ts`), so its chat offers no text input. Quick chat, Mute, Block and
// Report stay, by keyboard too. jsdom walks no Tab order and opens no `<select>`: the keyboard is asserted as where focus lands, the DOM
// order after it, what a blur keeps open, and each control's Escape.
describe('NetChat in a public match (quickOnly, GH-2948)', () => {
  const MEMBER = 'K7Q2M4XA';
  function mountPublic(extra: Partial<ChatDeps> = {}, opts: { docked?: boolean } = {}) {
    const inbox = new ChatInbox(() => true);
    inbox.useWho({ blocks: createBlockList(null), publicIdOf: (seat) => (seat === 1 ? MEMBER : null) });
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const send = vi.fn<(text: string) => void>();
    const sendQuick = vi.fn();
    const report = vi.fn();
    const chat = new NetChat(parent, { send, sendQuick, report, nameOf: (seat) => NAMES[seat], inbox, peer: 1, quickOnly: true, ...extra }, opts);
    const q = <T extends HTMLElement>(sel: string): T => parent.querySelector<T>(sel)!;
    const entry = q('.rl-chat__entry');
    const sel = q<HTMLSelectElement>('.rl-chat__quick');
    const pick = (value: string): void => {
      sel.value = value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    };
    return { parent, inbox, chat, send, sendQuick, report, q, entry, sel, pick };
  }

  it('has no text input of any kind, open or closed', () => {
    const { parent, chat } = mountPublic();
    const typing = 'input, textarea, [contenteditable]';
    expect(parent.querySelector(typing)).toBeNull();
    chat.open();
    expect(parent.querySelector(typing)).toBeNull();
  });

  it('open() focuses the quick menu, and a chosen phrase is sent by id and closes the chat; no text is ever sent', () => {
    const { chat, sel, entry, pick, send, sendQuick } = mountPublic();
    expect(entry.hidden).toBe(true);
    chat.open();
    expect(entry.hidden).toBe(false);
    expect(document.activeElement).toBe(sel);
    expect(chat.isOpen).toBe(true);
    pick('gg');
    expect(sendQuick).toHaveBeenCalledWith('gg');
    expect(send).not.toHaveBeenCalled();
    expect(entry.hidden).toBe(true);
    expect(chat.isOpen).toBe(false);
  });

  it('Mute, Block and Report follow the menu in the row, keep the chat open when focus reaches them, and work', () => {
    const { chat, inbox, sel, entry, q, report } = mountPublic();
    inbox.deliver(1, 'glhf', () => undefined);
    chat.open();
    expect([...entry.children].map((c) => c.className)).toEqual(['rl-chat__quick', 'rl-chat__mute', 'rl-chat__block', 'rl-chat__report']);
    const mute = q<HTMLButtonElement>('.rl-chat__mute');
    const block = q<HTMLButtonElement>('.rl-chat__block');
    const rep = q<HTMLButtonElement>('.rl-chat__report');
    sel.dispatchEvent(new FocusEvent('blur', { relatedTarget: mute }));
    expect(entry.hidden).toBe(false);
    mute.click();
    expect(inbox.isMuted(1)).toBe(true);
    expect(block.hidden).toBe(false);
    block.click();
    expect(inbox.isBlocked(1)).toBe(true);
    expect(rep.hidden).toBe(false);
    rep.click();
    expect(report).toHaveBeenCalledTimes(1);
    expect(entry.hidden).toBe(true);
  });

  it('Escape on the menu or on any button closes the chat, and no key on them reaches the game', () => {
    const { chat, inbox, entry, q } = mountPublic();
    inbox.deliver(1, 'glhf', () => undefined);
    const game = vi.fn();
    window.addEventListener('keydown', game);
    for (const cls of ['.rl-chat__quick', '.rl-chat__mute', '.rl-chat__block', '.rl-chat__report']) {
      chat.open();
      q(cls).focus();
      key(q(cls), 'w');
      expect(key(q(cls), 'Escape').defaultPrevented, cls).toBe(true);
      expect(entry.hidden, cls).toBe(true);
      expect(entry.contains(document.activeElement), cls).toBe(false);
    }
    expect(game).not.toHaveBeenCalled();
    window.removeEventListener('keydown', game);
  });

  it('Enter as the first thing done on the menu closes the chat, as Enter on an empty input does; a held key neither closes nor counts', () => {
    const { chat, sel, entry, sendQuick } = mountPublic();
    chat.open();
    sel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }));
    expect(entry.hidden).toBe(false);
    expect(key(sel, 'Enter').defaultPrevented).toBe(true);
    expect(entry.hidden).toBe(true);
    expect(sendQuick).not.toHaveBeenCalled();
  });

  // The list may be open after any of these, and some browsers could hand its Enter to the menu: closing then would lose the pick.
  it('after an arrow, Space or a click on the menu, Enter is left to the browser; the next open() starts over', () => {
    const { chat, sel, entry } = mountPublic();
    const uses: [string, () => void][] = [
      ['ArrowDown', () => key(sel, 'ArrowDown')],
      ['Space', () => key(sel, ' ')],
      ['click', () => sel.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))],
    ];
    for (const [name, use] of uses) {
      chat.open();
      use();
      expect(key(sel, 'Enter').defaultPrevented, name).toBe(false);
      expect(entry.hidden, name).toBe(false);
      chat.close();
    }
    chat.open();
    expect(key(sel, 'Enter').defaultPrevented).toBe(true);
    expect(entry.hidden).toBe(true);
  });

  // Some browsers fire `change` on every key that steps a CLOSED menu, and the menu is what `open()` focuses: a phrase goes out only on a
  // deliberate pick. `pick` is that browser's event, a `change` with the new value.
  it('a phrase stepped to with a key is held, not sent, until Enter sends it once', () => {
    for (const k of ['ArrowDown', 'Home', 'PageDown', 'g']) {
      const { chat, sel, entry, pick, sendQuick } = mountPublic();
      chat.open();
      key(sel, k);
      pick('gg');
      expect(sendQuick, k).not.toHaveBeenCalled();
      expect(entry.hidden, k).toBe(false);
      expect(sel.value, k).toBe('gg');
      expect(key(sel, 'Enter').defaultPrevented, k).toBe(true);
      expect(sendQuick.mock.calls, k).toEqual([['gg']]);
      expect(entry.hidden, k).toBe(true);
      chat.dispose();
    }
  });

  it('a key held down from before the chat opened steps the menu without sending', () => {
    const { chat, sel, pick, sendQuick } = mountPublic();
    chat.open();
    sel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', repeat: true, bubbles: true, cancelable: true }));
    pick('gg');
    expect(sendQuick).not.toHaveBeenCalled();
  });

  it('a click in the list sends at once, also after keys held another phrase', () => {
    const { chat, sel, pick, sendQuick } = mountPublic();
    chat.open();
    key(sel, 'ArrowDown');
    pick('gg');
    sel.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    // The list opens on the prompt, so a click on the very phrase that was held still changes the value.
    expect(sel.value).toBe('');
    pick('gg');
    expect(sendQuick.mock.calls).toEqual([['gg']]);
  });

  it('Escape or leaving the chat drops a held phrase: the next open starts on the prompt and Enter sends nothing', () => {
    const { chat, sel, entry, pick, sendQuick } = mountPublic();
    for (const leave of [() => key(sel, 'Escape'), () => sel.dispatchEvent(new FocusEvent('blur', { relatedTarget: null }))]) {
      chat.open();
      key(sel, 'ArrowDown');
      pick('gg');
      leave();
      expect(entry.hidden).toBe(true);
      chat.open();
      expect(sel.value).toBe('');
      key(sel, 'Enter');
      expect(entry.hidden).toBe(true);
      expect(sendQuick).not.toHaveBeenCalled();
    }
  });

  // GH-2968: a friend room's menu sends on the same deliberate pick a public one does.
  it('a friend room\'s menu holds a change that followed a key until Enter', () => {
    const { chat, sel, entry, pick, sendQuick } = mountPublic({ quickOnly: false });
    chat.open();
    for (const k of ['ArrowDown', 'g']) {
      key(sel, k);
      pick('gg');
    }
    expect(sendQuick).not.toHaveBeenCalled();
    expect(entry.hidden).toBe(false);
    key(sel, 'Enter');
    expect(sendQuick.mock.calls).toEqual([['gg']]);
  });

  it('a friend room\'s menu still sends a click\'s pick at once, after keys too', () => {
    const { chat, sel, pick, sendQuick } = mountPublic({ quickOnly: false });
    chat.open();
    key(sel, 'ArrowDown');
    pick('gg');
    sel.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    pick('gg');
    expect(sendQuick.mock.calls).toEqual([['gg']]);
  });

  it('Enter on a friend room\'s prompt leaves the chat open and the typed text in place', () => {
    const { chat, sel, entry, q } = mountPublic({ quickOnly: false });
    chat.open();
    const input = q<HTMLInputElement>('.rl-chat__input');
    input.value = 'half a sent';
    sel.focus();
    key(sel, 'Enter');
    expect(entry.hidden).toBe(false);
    expect(input.value).toBe('half a sent');
  });

  // GH-2968: the lobby's docked chat takes the same rule, and its row never closes.
  it('in the lobby too a keyed change waits for Enter, and the row and the typed text stay', () => {
    const { sel, entry, q, pick, sendQuick } = mountPublic({ quickOnly: false }, { docked: true });
    const input = q<HTMLInputElement>('.rl-chat__input');
    input.value = 'half a sent';
    key(sel, 'ArrowDown');
    pick('gg');
    expect(sendQuick).not.toHaveBeenCalled();
    key(sel, 'Enter');
    expect(sendQuick.mock.calls).toEqual([['gg']]);
    expect(entry.hidden).toBe(false);
    expect(input.value).toBe('half a sent');
  });

  it('leaving the lobby\'s chat row drops a held phrase, from any control; moving inside the row keeps it', () => {
    const { sel, q, pick, sendQuick } = mountPublic({ quickOnly: false }, { docked: true });
    const out = (from: HTMLElement, to: HTMLElement | null): void => {
      from.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: to }));
    };
    const [input, mute] = [q<HTMLInputElement>('.rl-chat__input'), q('.rl-chat__mute')];
    for (const last of [sel, mute, input]) {
      key(sel, 'ArrowDown');
      pick('gg');
      out(sel, mute);
      expect(sel.value).toBe('gg');
      out(last, null);
      expect(sel.value).toBe('');
      key(sel, 'Enter');
    }
    expect(sendQuick).not.toHaveBeenCalled();
  });

  it('the room closing chat takes the row away, open() then does nothing, and dispose still works', () => {
    const { chat, inbox, entry, parent } = mountPublic();
    chat.open();
    inbox.setRoomClosed(true);
    expect(entry.hidden).toBe(true);
    chat.open();
    expect(entry.hidden).toBe(true);
    chat.close();
    chat.dispose();
    expect(parent.childElementCount).toBe(0);
  });

  it('a friend room keeps the input first in the row and still sends typed text', () => {
    const { chat, entry, q, send } = mountPublic({ quickOnly: false });
    const input = q<HTMLInputElement>('.rl-chat__input');
    expect(entry.firstElementChild).toBe(input);
    chat.open();
    expect(document.activeElement).toBe(input);
    input.value = 'hello';
    key(input, 'Enter');
    expect(send).toHaveBeenCalledWith('hello');
  });
});
