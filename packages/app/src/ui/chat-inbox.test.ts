// GH-1417 S1: the one door a received chat line goes through.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createBlockList } from '../chat/block-list';
import { ChatInbox, HELD_MAX, inboxOf, type InboxWho } from './chat-inbox';
import { compileFilter, viewOf, type ChatFilterView } from './chat-filter';
import { loadChatFilter } from './chat-filter-gate';

const lines = (inbox: ChatInbox, feed: [0 | 1, string][]): string[] => {
  const shown: string[] = [];
  for (const [seat, text] of feed) inbox.deliver(seat, text, (t) => shown.push(`${seat}:${t}`));
  return shown;
};

// The shipped filter loads on demand (`chat-filter-gate.ts`). These suites read lines synchronously, so it is loaded first; the
// lines that arrive BEFORE it has loaded are the last suite's.
beforeAll(async () => {
  expect(await loadChatFilter()).toBe(true);
});

describe('ChatInbox', () => {
  it('shows every line while chat is on and nothing is muted', () => {
    expect(lines(new ChatInbox(() => true), [[0, 'a'], [1, 'b']])).toEqual(['0:a', '1:b']);
  });

  it('hides a muted seat and only that seat, and shows it again after an unmute', () => {
    const inbox = new ChatInbox(() => true);
    inbox.setMuted(1, true);
    expect(lines(inbox, [[0, 'mine'], [1, 'theirs'], [0, 'mine 2']])).toEqual(['0:mine', '0:mine 2']);
    expect(inbox.isMuted(1)).toBe(true);
    expect(inbox.isMuted(0)).toBe(false);
    inbox.setMuted(1, false);
    expect(lines(inbox, [[1, 'back']])).toEqual(['1:back']);
  });

  it('chat off hides every line, the sender\'s own echo included, and reads the setting at each line', () => {
    let on = true;
    const inbox = new ChatInbox(() => on);
    expect(lines(inbox, [[0, 'x']])).toEqual(['0:x']);
    on = false;
    expect(lines(inbox, [[0, 'x'], [1, 'y']])).toEqual([]);
    expect(inbox.verdict(1)).toBe('off');
    on = true;
    expect(lines(inbox, [[1, 'y']])).toEqual(['1:y']);
  });

  it('off wins over muted in the verdict, and a mute made while chat is off holds when it comes back on', () => {
    let on = false;
    const inbox = new ChatInbox(() => on);
    inbox.setMuted(1, true);
    expect(inbox.verdict(1)).toBe('off');
    on = true;
    expect(inbox.verdict(1)).toBe('muted');
  });

  it('notifies a listener on a real change only, and the unsubscribe stops it', () => {
    const inbox = new ChatInbox(() => true);
    const fn = vi.fn();
    const off = inbox.onChange(fn);
    inbox.setMuted(1, true);
    inbox.setMuted(1, true);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(inbox.toggleMuted(1)).toBe(false);
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    inbox.setMuted(1, true);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('inboxOf', () => {
  it('gives the lobby and the match the SAME inbox for one transport, so a mute carries over, and another transport its own', () => {
    const transport = {};
    const lobby = inboxOf(transport, () => true);
    lobby.setMuted(1, true);
    const match = inboxOf(transport, () => true);
    expect(match).toBe(lobby);
    expect(match.isMuted(1)).toBe(true);
    expect(inboxOf({}, () => true).isMuted(1)).toBe(false);
  });

  it('takes the latest settings source: the battlefield\'s replaces the lobby\'s', () => {
    const transport = {};
    const inbox = inboxOf(transport, () => true);
    expect(inbox.isEnabled()).toBe(true);
    inboxOf(transport, () => false);
    expect(inbox.isEnabled()).toBe(false);
  });
});

// GH-2249 (GH-1417 S3): the persistent block (members, by public id), the per-room mute for guests, and the reporter's copy.
const MEMBER = 'ABCDEFG1';
const store = () => {
  const d: Record<string, string> = {};
  return { getItem: (k: string) => d[k] ?? null, setItem: (k: string, v: string) => void (d[k] = v), removeItem: (k: string) => void delete d[k] };
};
const whoWith = (ids: [string | null, string | null], blocks = createBlockList(store())): InboxWho => ({ blocks, publicIdOf: (seat) => ids[seat] });
const texts = (inbox: ChatInbox): string[] => inbox.snapshot().lines.map((l) => `${l.seat}:${l.text}`);

describe('ChatInbox block (D5, GH-2249)', () => {
  it('hides a blocked member and only that member, and shows them again after an unblock', () => {
    const inbox = new ChatInbox(() => true);
    inbox.useWho(whoWith([null, MEMBER]));
    expect(inbox.setBlocked(1, true)).toBe(true);
    expect(inbox.verdict(1)).toBe('blocked');
    expect(lines(inbox, [[0, 'mine'], [1, 'theirs']])).toEqual(['0:mine']);
    inbox.setBlocked(1, false);
    expect(lines(inbox, [[1, 'back']])).toEqual(['1:back']);
  });

  it('a guest cannot be blocked: no id, nothing stored, and the guest is muted instead', () => {
    const blocks = createBlockList(store());
    const inbox = new ChatInbox(() => true);
    inbox.useWho(whoWith([null, null], blocks));
    expect(inbox.canBlock(1)).toBe(false);
    expect(inbox.setBlocked(1, true)).toBe(false);
    expect(blocks.all()).toEqual([]);
    expect(lines(inbox, [[1, 'hi']])).toEqual(['1:hi']);
    inbox.setMuted(1, true);
    expect(lines(inbox, [[1, 'hi']])).toEqual([]);
  });

  it('a block outlives the room, and is the person, not the seat', () => {
    const blocks = createBlockList(store());
    const first = new ChatInbox(() => true);
    first.useWho(whoWith([null, MEMBER], blocks));
    first.setBlocked(1, true);
    const later = new ChatInbox(() => true);
    later.useWho(whoWith([null, MEMBER], blocks));
    expect(later.verdict(1)).toBe('blocked');
    const swapped = new ChatInbox(() => true);
    swapped.useWho(whoWith([MEMBER, null], blocks));
    expect(swapped.verdict(0)).toBe('blocked');
    expect(swapped.verdict(1)).toBe('show');
  });

  it('a room\'s close and the setting win over blocked, and blocked wins over muted', () => {
    let on = false;
    const inbox = new ChatInbox(() => on);
    inbox.useWho(whoWith([null, MEMBER]));
    inbox.setBlocked(1, true);
    inbox.setMuted(1, true);
    expect(inbox.verdict(1)).toBe('off');
    on = true;
    expect(inbox.verdict(1)).toBe('blocked');
    inbox.setRoomClosed(true);
    expect(inbox.verdict(1)).toBe('closed');
  });

  it('a change to the block list made elsewhere (another tab) reaches this inbox\'s listeners', () => {
    const blocks = createBlockList(store());
    const inbox = new ChatInbox(() => true);
    inbox.useWho(whoWith([null, MEMBER], blocks));
    const fn = vi.fn();
    inbox.onChange(fn);
    blocks.add(MEMBER);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(inbox.isBlocked(1)).toBe(true);
  });

  it('replacing the list does not leave a listener on the old one, and the same list again adds none', () => {
    const a = createBlockList(store());
    const b = createBlockList(store());
    const inbox = new ChatInbox(() => true);
    inbox.useWho(whoWith([null, MEMBER], a));
    inbox.useWho(whoWith([null, MEMBER], b));
    inbox.useWho(whoWith([null, MEMBER], b));
    const fn = vi.fn();
    inbox.onChange(fn);
    a.add(MEMBER);
    expect(fn).not.toHaveBeenCalled();
    b.add(MEMBER);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('this player\'s own seat is never blocked, even when this browser once blocked the member now signed in here', () => {
    const blocks = createBlockList(store());
    blocks.add(MEMBER);
    const inbox = new ChatInbox(() => true, undefined, undefined, undefined, 0);
    inbox.useWho(whoWith([MEMBER, null], blocks));
    expect(inbox.isBlocked(0)).toBe(false);
    expect(inbox.verdict(0)).toBe('show');
    expect(lines(inbox, [[0, 'my own']])).toEqual(['0:my own']);
  });

  it('inboxOf wires the list once and keeps it across the lobby-to-match handover', () => {
    const transport = {};
    const lobby = inboxOf(transport, () => true, undefined, null, whoWith([null, MEMBER]));
    lobby.setBlocked(1, true);
    const match = inboxOf(transport, () => true);
    expect(match).toBe(lobby);
    expect(match.isBlocked(1)).toBe(true);
  });
});

describe('ChatInbox reporter\'s copy (D6, GH-2249)', () => {
  it('keeps the last ten lines received, oldest first, both seats', () => {
    const inbox = new ChatInbox(() => true);
    for (let i = 0; i < 14; i++) inbox.deliver((i % 2) as 0 | 1, `n${i}`, () => undefined);
    const r = inbox.snapshot().lines;
    expect(r).toHaveLength(10);
    expect(r[0]).toEqual({ seat: 0, text: 'n4' });
    expect(r[9]).toEqual({ seat: 1, text: 'n13' });
  });

  it('keeps a muted or blocked seat\'s line (mute, then report, is the ordinary order), but nothing while chat is off or closed', () => {
    let on = true;
    const inbox = new ChatInbox(() => on);
    inbox.useWho(whoWith([null, MEMBER]));
    inbox.setMuted(1, true);
    inbox.deliver(1, 'muted line', () => undefined);
    inbox.setBlocked(1, true);
    inbox.deliver(1, 'blocked line', () => undefined);
    on = false;
    inbox.deliver(1, 'chat off line', () => undefined);
    on = true;
    inbox.setRoomClosed(true);
    inbox.deliver(1, 'closed line', () => undefined);
    expect(texts(inbox)).toEqual(['1:muted line', '1:blocked line']);
  });

  it('a snapshot is a copy taken at one instant: later lines and edits to it do not reach the inbox', () => {
    const inbox = new ChatInbox(() => true);
    inbox.deliver(1, 'first', () => undefined);
    const snap = inbox.snapshot();
    inbox.deliver(1, 'second', () => undefined);
    const l0 = snap.lines[0];
    if (l0 !== undefined) l0.text = 'forged';
    expect(snap.lines.map((l) => l.text)).toEqual(['forged']);
    expect(texts(inbox)).toEqual(['1:first', '1:second']);
  });

  it('tells a listener when a seat first speaks (the Report button appears), not on every line, and keeps it after the ring moves on', () => {
    const inbox = new ChatInbox(() => true);
    const fn = vi.fn();
    inbox.onChange(fn);
    expect(inbox.hasHeard(1)).toBe(false);
    inbox.deliver(1, 'a', () => undefined);
    inbox.deliver(1, 'b', () => undefined);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(inbox.hasHeard(1)).toBe(true);
    expect(inbox.hasHeard(0)).toBe(false);
    // Ten of this player's own push the other seat's lines out of the copy; the Report stays offered.
    for (let i = 0; i < 10; i++) inbox.deliver(0, `mine ${i}`, () => undefined);
    expect(inbox.snapshot().lines.every((l) => l.seat === 0)).toBe(true);
    expect(inbox.hasHeard(1)).toBe(true);
  });

  it('a line held for the filter is recorded once, on arrival, not again on release', async () => {
    let filter: ChatFilterView | null = null;
    let settle: () => void = () => undefined;
    const fixture = viewOf(compileFilter([{ lang: 'en', hide: ['zorgon'], mask: ['blarg'], allow: [] }], () => true));
    const load = () => new Promise<boolean>((resolve) => { settle = () => { filter = fixture; resolve(true); }; });
    const inbox = new ChatInbox(() => true, () => true, () => filter, load);
    inbox.deliver(1, 'hello', () => undefined);
    expect(inbox.snapshot().shown).toEqual([null]);
    settle();
    await new Promise((r) => setTimeout(r, 0));
    expect(texts(inbox)).toEqual(['1:hello']);
    expect(inbox.snapshot().shown).toEqual(['hello']);
  });
});

describe('ChatInbox.snapshot and the word filter (GH-2249)', () => {
  // Invented words, so the oracle is the literal fixture and not the shipped list.
  const fixture = viewOf(compileFilter([{ lang: 'en', hide: ['zorgon'], mask: ['blarg'], allow: [] }], () => true));

  it('keeps the raw line as evidence; shows a hide-word line as null, a mask word masked, and this seat\'s own echo as typed', () => {
    const inbox = new ChatInbox(() => true, () => true, () => fixture, undefined, 0);
    inbox.deliver(1, 'you zorgon', () => undefined);
    inbox.deliver(1, 'you blarg', () => undefined);
    inbox.deliver(0, 'oh blarg', () => undefined);
    const snap = inbox.snapshot();
    expect(snap.lines.map((l) => l.text)).toEqual(['you zorgon', 'you blarg', 'oh blarg']);
    expect(snap.shown).toEqual([null, 'you ***', 'oh blarg']);
  });

  it('mask off shows the mask word as typed and still never the hide word', () => {
    const inbox = new ChatInbox(() => true, () => false, () => fixture);
    inbox.deliver(1, 'you zorgon', () => undefined);
    inbox.deliver(1, 'you blarg', () => undefined);
    expect(inbox.snapshot().shown).toEqual([null, 'you blarg']);
  });
});

describe('ChatInbox and the word filter (GH-1417 S2)', () => {
  // Invented words, so the oracle is the literal fixture and not the shipped list.
  const fixture = viewOf(compileFilter([{ lang: 'en', hide: ['zorgon'], mask: ['blarg'], allow: [] }], () => true));

  it('hides a hide-word line from every sink, masks a mask word, and passes a clean line untouched', () => {
    const inbox = new ChatInbox(() => true, () => true, () => fixture);
    expect(lines(inbox, [[1, 'you zorgon'], [1, 'you blarg'], [0, 'gg']])).toEqual(['1:you ***', '0:gg']);
  });

  it('mask off shows the mask word as typed, and NEVER the hide word; the setting is read at every line', () => {
    let mask = true;
    const inbox = new ChatInbox(() => true, () => mask, () => fixture);
    expect(lines(inbox, [[1, 'blarg']])).toEqual(['1:***']);
    mask = false;
    expect(lines(inbox, [[1, 'blarg'], [1, 'zorgon'], [1, 'Z O R G O N']])).toEqual(['1:blarg']);
  });

  it('the filter runs after chat-off and mute: a muted seat\'s clean line stays hidden', () => {
    const inbox = new ChatInbox(() => true, () => true, () => fixture);
    inbox.setMuted(1, true);
    expect(lines(inbox, [[1, 'gg']])).toEqual([]);
  });

  it('refuses (the input\'s nudge) only a line the filter would hide, mask setting or not', () => {
    const inbox = new ChatInbox(() => true, () => false, () => fixture);
    expect(inbox.refuses('ok zorgon')).toBe(true);
    expect(inbox.refuses('ok blarg')).toBe(false);
    expect(inbox.refuses('ok')).toBe(false);
  });

  it('inboxOf carries the mask source, and the battlefield\'s replaces the lobby\'s', () => {
    const transport = {};
    const inbox = inboxOf(transport, () => true, () => true);
    expect(lines(inbox, [[1, 'well shit']])).toEqual(['1:well ***']);
    inboxOf(transport, () => true, () => false);
    expect(lines(inbox, [[1, 'well shit']])).toEqual(['1:well shit']);
  });

  it('the mask is for the other seat\'s lines: this player\'s own echo shows as typed, and a hide word still hides it (CR4)', () => {
    const inbox = new ChatInbox(() => true, () => true, () => fixture, undefined, 0);
    expect(lines(inbox, [[0, 'oh blarg'], [1, 'oh blarg']])).toEqual(['0:oh blarg', '1:oh ***']);
    expect(lines(inbox, [[0, 'you zorgon'], [1, 'you zorgon']])).toEqual([]);
    // with no seat of its own (null), every line is masked
    const none = new ChatInbox(() => true, () => true, () => fixture);
    expect(lines(none, [[0, 'oh blarg']])).toEqual(['0:oh ***']);
  });

  it('inboxOf carries the local seat, and the battlefield\'s call replaces the lobby\'s (CR4)', () => {
    const transport = {};
    const inbox = inboxOf(transport, () => true, () => true, 1);
    expect(lines(inbox, [[0, 'well shit'], [1, 'well shit']])).toEqual(['0:well ***', '1:well shit']);
    inboxOf(transport, () => true, () => true, 0);
    expect(lines(inbox, [[0, 'well shit'], [1, 'well shit']])).toEqual(['0:well shit', '1:well ***']);
  });

  it('with no filter handed in, the shipped English list applies', () => {
    const inbox = new ChatInbox(() => true);
    expect(lines(inbox, [[1, 'oh shit'], [1, 'hold the parapet']])).toEqual(['1:oh ***', '1:hold the parapet']);
  });
});

// GH-1417 S2, the safe fallback: the filter is a lazy chunk, and a line that arrives before it is in is HELD, never shown raw.
describe('ChatInbox before the word filter has loaded', () => {
  const fixture = viewOf(compileFilter([{ lang: 'en', hide: ['zorgon'], mask: ['blarg'], allow: [] }], () => true));
  /** A filter that is not in until `settle(true)`, or fails with `settle(false)`. */
  function pending() {
    let filter: ChatFilterView | null = null;
    let settle: (ok: boolean) => void = () => undefined;
    const load = vi.fn(() => new Promise<boolean>((resolve) => {
      settle = (ok) => {
        if (ok) filter = fixture;
        resolve(ok);
      };
    }));
    return { filter: () => filter, load, settle: (ok: boolean) => settle(ok) };
  }
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  it('holds every line, shows none of them raw, and asks for the filter once', () => {
    const p = pending();
    const inbox = new ChatInbox(() => true, () => true, p.filter, p.load);
    expect(lines(inbox, [[1, 'you zorgon'], [1, 'you blarg'], [0, 'gg']])).toEqual([]);
    expect(inbox.heldCount()).toBe(3);
    expect(p.load).toHaveBeenCalledTimes(1);
  });

  it('delivers the held lines, filtered and in order, once the filter is in; chat-off and mutes are read again then', async () => {
    const p = pending();
    let on = true;
    const inbox = new ChatInbox(() => on, () => true, p.filter, p.load);
    const shown: string[] = [];
    for (const [seat, text] of [[1, 'you zorgon'], [1, 'you blarg'], [0, 'gg'], [1, 'late']] as [0 | 1, string][]) {
      inbox.deliver(seat, text, (t) => shown.push(`${seat}:${t}`));
    }
    expect(shown).toEqual([]);
    inbox.setMuted(0, true);
    p.settle(true);
    await flush();
    expect(shown).toEqual(['1:you ***', '1:late']);
    expect(inbox.heldCount()).toBe(0);
    on = false;
    expect(lines(inbox, [[1, 'x']])).toEqual([]);
  });

  it('chat switched off while the filter loads: the held line is never shown, and the queue is emptied (CR8)', async () => {
    const p = pending();
    let on = true;
    const inbox = new ChatInbox(() => on, () => true, p.filter, p.load);
    const shown: string[] = [];
    inbox.deliver(1, 'good game', (t) => shown.push(t));
    expect(inbox.heldCount()).toBe(1);
    on = false;
    p.settle(true);
    await flush();
    expect(shown).toEqual([]);
    expect(inbox.heldCount()).toBe(0);
  });

  it('a failed load drops the held lines (hidden, never shown), and the next line asks again', async () => {
    const p = pending();
    const inbox = new ChatInbox(() => true, () => true, p.filter, p.load);
    const shown: string[] = [];
    inbox.deliver(1, 'hello', (t) => shown.push(t));
    p.settle(false);
    await flush();
    expect(shown).toEqual([]);
    expect(inbox.heldCount()).toBe(0);
    inbox.deliver(1, 'again', (t) => shown.push(t));
    expect(p.load).toHaveBeenCalledTimes(2);
    p.settle(true);
    await flush();
    expect(shown).toEqual(['again']);
  });

  it(`holds at most ${HELD_MAX} lines, dropping the oldest`, async () => {
    const p = pending();
    const inbox = new ChatInbox(() => true, () => true, p.filter, p.load);
    const shown: string[] = [];
    for (let i = 0; i < HELD_MAX + 5; i++) inbox.deliver(1, `l${i}`, (t) => shown.push(t));
    expect(inbox.heldCount()).toBe(HELD_MAX);
    p.settle(true);
    await flush();
    expect(shown.length).toBe(HELD_MAX);
    expect(shown[0]).toBe('l5');
  });

  it('refuses nothing before the filter is in (the receiver is the control), and asks for it', () => {
    const p = pending();
    const inbox = new ChatInbox(() => true, () => true, p.filter, p.load);
    expect(inbox.refuses('ok zorgon')).toBe(false);
    expect(p.load).toHaveBeenCalledTimes(1);
  });
});

// GH-2719 (GH-1417 S4): the room's chat kill switch, heard in the lobby, held by the room's inbox.
describe('ChatInbox: chat closed by the room', () => {
  it('hides every line, both seats\' and the own echo, while closed, and shows them again once the room reopens it', () => {
    const inbox = new ChatInbox(() => true, () => true, undefined, undefined, 0);
    expect(inbox.roomClosed()).toBe(false);
    inbox.setRoomClosed(true);
    expect(inbox.roomClosed()).toBe(true);
    expect(inbox.verdict(0)).toBe('closed');
    expect(inbox.verdict(1)).toBe('closed');
    expect(lines(inbox, [[0, 'mine'], [1, 'theirs']])).toEqual([]);
    inbox.setRoomClosed(false);
    expect(lines(inbox, [[0, 'mine'], [1, 'theirs']])).toEqual(['0:mine', '1:theirs']);
  });

  it('wins over the setting and a mute in the verdict', () => {
    const inbox = new ChatInbox(() => false);
    inbox.setMuted(1, true);
    inbox.setRoomClosed(true);
    expect([inbox.verdict(0), inbox.verdict(1)]).toEqual(['closed', 'closed']);
  });

  it('tells a listener on a real change only', () => {
    const inbox = new ChatInbox(() => true);
    const fn = vi.fn();
    inbox.onChange(fn);
    inbox.setRoomClosed(false);
    expect(fn).not.toHaveBeenCalled();
    inbox.setRoomClosed(true);
    inbox.setRoomClosed(true);
    expect(fn).toHaveBeenCalledTimes(1);
    inbox.setRoomClosed(false);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('a line held for the filter is never shown if the room closes chat before the filter is in', async () => {
    let filter: ChatFilterView | null = null;
    let settle: () => void = () => undefined;
    const load = vi.fn(() => new Promise<boolean>((resolve) => { settle = () => { filter = viewOf(compileFilter([{ lang: 'en', hide: [], mask: [], allow: [] }], () => true)); resolve(true); }; }));
    const inbox = new ChatInbox(() => true, () => true, () => filter, load);
    const shown: string[] = [];
    inbox.deliver(1, 'gg', (t) => shown.push(t));
    inbox.setRoomClosed(true);
    settle();
    await new Promise((r) => setTimeout(r, 0));
    expect(shown).toEqual([]);
    expect(inbox.heldCount()).toBe(0);
  });

  it('inboxOf keeps the closed state across the lobby and the match (one inbox per transport)', () => {
    const transport = {};
    inboxOf(transport, () => true).setRoomClosed(true);
    expect(inboxOf(transport, () => true, () => true, 1).roomClosed()).toBe(true);
    expect(inboxOf({}, () => true).roomClosed()).toBe(false);
  });
});
