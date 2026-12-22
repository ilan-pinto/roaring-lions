// GH-1417 S1: the source guard for the chat inbox. Every received line reaches the screen through `ChatInbox.deliver`, in the lobby log
// and in the match's HUD feed; a third place that reads a raw line, or a sink that stops going through the inbox, fails here. It reads the
// app's source (not the built bundle), so a new sink is caught the day it is written.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');
const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });

interface Hit { file: string; line: number; text: string }
function scan(re: RegExp): Hit[] {
  const out: Hit[] = [];
  for (const p of sources(SRC)) {
    const lines = readFileSync(p, 'utf8').split('\n');
    lines.forEach((text, i) => {
      // comments and doc blocks may name these; code may not
      const code = text.replace(/\/\/.*$/, '');
      if (/^\s*\*/.test(text) || /^\s*\/\*/.test(text)) return;
      if (re.test(code)) out.push({ file: relative(SRC, p), line: i + 1, text: code.trim() });
    });
  }
  return out;
}

describe('the chat inbox is the only door (GH-1417 S1)', () => {
  it('the transport\'s onChat hook is set in exactly the lobby and the battlefield, and each goes through `.deliver(`', () => {
    const hits = scan(/\bonChat\b/);
    const files = [...new Set(hits.map((h) => h.file))].sort();
    // connect.ts only clears the hook; net-chat.ts names it in prose already filtered; nothing else may read a raw line
    expect(files).toEqual(['main.ts', 'net/connect.ts', 'ui/versus.ts']);
    for (const h of hits.filter((x) => x.file !== 'net/connect.ts')) expect(h.text, `${h.file}:${h.line}`).toContain('.deliver(');
    for (const h of hits.filter((x) => x.file === 'net/connect.ts')) expect(h.text, `${h.file}:${h.line}`).toMatch(/onChat:\s*undefined/);
    // not vacuous: both sinks were found
    expect(hits.some((h) => h.file === 'main.ts')).toBe(true);
    expect(hits.some((h) => h.file === 'ui/versus.ts')).toBe(true);
  });

  it('the quick-chat hook `onQuick` is set in exactly the same two places, each through `.deliver(` (GH-1417 S1b)', () => {
    const hits = scan(/\bonQuick\b/);
    expect([...new Set(hits.map((h) => h.file))].sort()).toEqual(['main.ts', 'ui/versus.ts']);
    for (const h of hits) expect(h.text, `${h.file}:${h.line}`).toContain('.deliver(');
  });

  it('`chatFeedLine` and `NetChat.receive` are called only from inside a `.deliver(` callback', () => {
    const feed = scan(/\bchatFeedLine\(/).filter((h) => !/export function chatFeedLine/.test(h.text));
    expect(feed.length, 'the feed sink exists').toBeGreaterThan(0);
    for (const h of feed) expect(h.text, `${h.file}:${h.line}`).toContain('.deliver(');
    const receive = scan(/[cC]hat\??\.receive\(/);
    expect(receive.length, 'the lobby sink exists').toBeGreaterThan(0);
    for (const h of receive) expect(h.text, `${h.file}:${h.line}`).toContain('.deliver(');
  });

  it('both sinks take their inbox from `inboxOf` on the room\'s transport, so a lobby mute holds in the match', () => {
    const versus = readFileSync(join(SRC, 'ui/versus.ts'), 'utf8');
    const main = readFileSync(join(SRC, 'main.ts'), 'utf8');
    expect(versus).toMatch(/inboxOf\(room\.transport,/);
    expect(versus).toMatch(/inboxOf\(r\.transport,/);
    expect(main).toMatch(/inboxOf\(room,/);
  });

  // GH-2948: the battlefield builds its chat without a text input in a public room, on the room's own fact, not on a report target
  // (which is null against a guest). `main.ts` cannot be mounted here, so the source is read.
  it('the battlefield chat is quick-only in a public room', () => {
    const main = readFileSync(join(SRC, 'main.ts'), 'utf8');
    expect(main).toContain('...(match.publicRoom === true ? { quickOnly: true } : {}),');
  });

  it('nothing but the settings module reads or writes `lions.settings`, and the chat setting is read through the settings object', () => {
    const hits = scan(/lions\.settings/).map((h) => h.file);
    expect(new Set(hits)).toEqual(new Set(['settings.ts']));
    const main = readFileSync(join(SRC, 'main.ts'), 'utf8');
    expect(main).toContain('settingsDeps.get().chat.enabled');
    expect(main).toContain('req.settings.get().chat.enabled');
  });

  // GH-2249 (GH-1417 S3): the block list has one door, a report's lines have one source, and both screens share one list.
  it('nothing but chat/block-list.ts names `lions.chat.blocked`', () => {
    expect(new Set(scan(/lions\.chat\.blocked/).map((h) => h.file))).toEqual(new Set(['chat/block-list.ts']));
  });

  it('a chat report takes ONE snapshot of the inbox as its dialog opens, and the send carries those fitted lines, never a second read', () => {
    const main = readFileSync(join(SRC, 'main.ts'), 'utf8');
    expect(main.match(/chatInbox\.snapshot\(\)/g)?.length).toBe(1);
    expect(main).toContain('const fit = snap === null ? null : fitReportLines(snap.lines, peer, snap.shown);');
    expect(main).toContain('lines: lines.lines.map((z) => z.line)');
    // A stored report mutes the reported seat for the rest of the room, from every entry (the chat, the pause menu, the end panel).
    expect(main).toContain('onSent: () => chatInbox?.setMuted(peer, true),');
    // One report per match (GH-2920 part 2): nothing opens while a report is on its way or once one was stored; the send itself waits
    // (begin, then settle on ANY answer, stored or not, in a finally); and every entry reads the same state.
    expect(main).toContain('if (reportSent.busy()) return;');
    expect(main).toContain("if (!reportSent.begin()) return { kind: 'aborted' };");
    expect(main).toMatch(/stored = r\.kind === 'sent';\n\s+return r;\n\s+\} finally \{\n\s+reportSent\.settle\(stored\);/);
    expect(main.match(/reportState: reportSent/g)?.length, 'the chat, the pause menu and the end panel').toBe(3);
    // One report path and one dialog (GH-2911's): nothing else builds or opens one.
    expect(new Set(scan(/\breportDialog\(/).filter((h) => !/export function/.test(h.text)).map((h) => h.file))).toEqual(new Set(['main.ts']));
  });

  it('both screens hand the inbox the browser\'s one block list, so a block made in the lobby holds in the match', () => {
    const versus = readFileSync(join(SRC, 'ui/versus.ts'), 'utf8');
    const main = readFileSync(join(SRC, 'main.ts'), 'utf8');
    expect(versus).toContain('blocks: deps.blocks ?? browserBlockList(),');
    expect(main).toContain('blocks: rk().browserBlockList(),');
    // The match's ids: the hand-over's labels, else the public match's report target (GH-2919's reload path keeps it); no store of its own.
    expect(main).toContain('match.labels?.[seat]?.publicId ?? (reportOffer !== null && seat === reportOffer.peer ? reportOffer.target : null);');
    expect(main).toContain('publicIdOf: seatPublicId,');
  });

  it('GH-1417 S2: both sinks hand the inbox the mask setting, read through the settings object, and this player\'s seat (CR4: its own echo is not masked); nothing names a hide setting', () => {
    const versus = readFileSync(join(SRC, 'ui/versus.ts'), 'utf8');
    const main = readFileSync(join(SRC, 'main.ts'), 'utf8');
    expect(main).toContain('inboxOf(room, () => req.settings.get().chat.enabled, () => req.settings.get().chat.mask, netSeat, {');
    expect(main).toContain('chatMask: () => settingsDeps.get().chat.mask');
    // The lobby's typed lines and its preset phrases (S1b's onQuick), and its NetChat.
    // GH-2719 adds one of each to the lobby: the room's first lobby (`o.transport`) and every later one tell the inbox of chat: false.
    // GH-2249: every one hands the inbox who sits where too, so a block made in the lobby holds in it whichever line arrives first.
    expect(versus.match(/inboxOf\(room\.transport, deps\.chatEnabled \?\? \(\(\) => true\), deps\.chatMask, room\.seat, whoOf\(\(\) => room\.labels, deps\)\)/g)?.length).toBe(3);
    expect(versus.match(/inboxOf\(r\.transport, deps\.chatEnabled \?\? \(\(\) => true\), deps\.chatMask, r\.seat, whoOf\(\(\) => r\.labels, deps\)\)/g)?.length).toBe(1);
    expect(versus.match(/inboxOf\(o\.transport, deps\.chatEnabled \?\? \(\(\) => true\), deps\.chatMask, o\.seat, whoOf\(\(\) => room\.labels, deps\)\)/g)?.length).toBe(1);
    // every call names a seat: one left without it would mask this player's own lines on whichever screen asked last
    expect(versus.match(/inboxOf\(/g)?.length).toBe(5);
    expect(main.match(/inboxOf\(/g)?.length).toBe(1);
    expect(scan(/chat\.hide\b/)).toEqual([]);
  });

  it('GH-1417 S2: the filter builds no regular expression, and every seat name is made through it in seat-label.ts', () => {
    const filter = readFileSync(join(SRC, 'ui/chat-filter.ts'), 'utf8')
      .split('\n')
      .filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l))
      .join('\n');
    expect(filter).not.toMatch(/RegExp|\.replace\(|\.match\(|\.matchAll\(|\.test\(|\.search\(|\.split\(/);
    const label = readFileSync(join(SRC, 'net/seat-label.ts'), 'utf8');
    expect(label).toContain('const shown = (raw: string): string => shownName(raw);');
    expect(label).toContain("import { shownName } from '../ui/chat-filter-gate';");
    expect(label.match(/shown\(/g)?.length, 'the model, member, bot, guest and fallback names').toBe(5);
  });

  it('GH-2719: the room\'s chat: false reaches the inbox from both lobbies and the reload path, and nowhere decides it but the inbox', () => {
    const versus = readFileSync(join(SRC, 'ui/versus.ts'), 'utf8');
    const main = readFileSync(join(SRC, 'main.ts'), 'utf8');
    expect(versus).toContain('.setRoomClosed(o.lobby.chat === false);');
    expect(versus).toContain('.setRoomClosed(!open),');
    expect(main).toContain('if (chatInbox !== null && match.chatClosed === true) chatInbox.setRoomClosed(true);');
    // the closed state is set in exactly those three places, and read only by the inbox and the chat it draws
    expect(scan(/\.setRoomClosed\(/).map((h) => h.file).sort()).toEqual(['main.ts', 'main.ts', 'ui/versus.ts', 'ui/versus.ts']);
    // GH-2736: the match takes every chatState after the start
    expect(main).toContain('onChatState: (open) => chatInbox.setRoomClosed(!open),');
    expect([...new Set(scan(/\broomClosed\(\)/).map((h) => h.file))].sort()).toEqual(['ui/chat-inbox.ts', 'ui/net-chat.ts']);
  });
});

