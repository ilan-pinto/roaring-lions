// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { NetStatusLine, lineOverMatchEnd, netStatusText } from './net-status';

const nameOf = (seat: 0 | 1 | null): string => (seat === null ? 'me' : `seat-${seat}`);

describe('netStatusText', () => {
  it('says nothing in single-player or while live', () => {
    expect(netStatusText({ kind: 'local' }, nameOf)).toBeNull();
    expect(netStatusText({ kind: 'live', behind: 3 }, nameOf)).toBeNull();
  });
  it('a closed room says why (R35)', () => {
    expect(netStatusText({ kind: 'closed', reason: 'left' }, nameOf)).toBe('The other seat left the match');
    expect(netStatusText({ kind: 'closed', reason: 'void' }, nameOf)).toBe('Match void');
    expect(netStatusText({ kind: 'closed', reason: 'expired' }, nameOf)).toBe('The room expired');
    expect(netStatusText({ kind: 'closed', reason: 'replaced' }, nameOf)).toBe('This seat was opened in another tab');
    expect(netStatusText({ kind: 'closed', reason: 'build_mismatch' }, nameOf)).toBe('The two seats run different versions of the game');
    // GH-2061: every ending the room can name reads as a sentence, never the generic fallback.
    expect(netStatusText({ kind: 'closed', reason: 'forfeit' }, nameOf)).toBe('The match ended: a seat disconnected');
    expect(netStatusText({ kind: 'closed', reason: 'held' }, nameOf)).toBe('The match ended: a player kept it waiting too long');
    expect(netStatusText({ kind: 'closed', reason: 'surrender' }, nameOf)).toBe('The match ended: a seat surrendered');
    expect(netStatusText({ kind: 'closed', reason: 'bad_ticket' }, nameOf)).toBe('The link to the room for this seat is no longer valid');
  });
  it('a room that closed itself after the result is neutral: no error, nobody left (L-1)', () => {
    expect(netStatusText({ kind: 'closed', reason: 'over' }, nameOf)).toBe('The match has ended');
  });
  it('names who a stall waits on, and our own seat for our own reconnect', () => {
    expect(netStatusText({ kind: 'waiting' }, nameOf)).toBe('Waiting for the other seat');
    expect(netStatusText({ kind: 'stalled', reason: 'behind', seat: 1 }, nameOf)).toBe('Waiting for seat-1: behind');
    expect(netStatusText({ kind: 'stalled', reason: 'gone', seat: 0 }, nameOf)).toBe('Waiting for seat-0: connection lost');
    expect(netStatusText({ kind: 'stalled', reason: 'connecting', seat: null }, nameOf)).toBe('Waiting for me: connection lost');
  });
  it('GH-2958 part 2, text 5 (the lead, 27 Dec, word for word, with 120): a seat loading the match again sees its reload allowance on its own line', () => {
    const own = (s: Parameters<typeof netStatusText>[0]) => netStatusText(s, nameOf, 0, '', null, null, true);
    expect(own({ kind: 'live', behind: 900 })).toBe('Loading in a match, reloads included, shares one allowance of 120 seconds');
    // The room's stall on this seat's own replay is told as text 5 too, never "Waiting for <me>".
    expect(own({ kind: 'stalled', reason: 'behind', seat: 0, replay: 40 })).toBe('Loading in a match, reloads included, shares one allowance of 120 seconds');
    // The other seat's own trouble still reads as itself, and nothing changes when this seat is not loading.
    expect(own({ kind: 'stalled', reason: 'gone', seat: 1 })).toBe('Waiting for seat-1: connection lost');
    expect(netStatusText({ kind: 'live', behind: 900 }, nameOf)).toBeNull();
  });
  it('GH-2958 part 2, text 5: the battlefield hands the line its room\'s loadingAgain, in a versus room only (the wiring, read from main.ts)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const main = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');
    const paint = main.split('\n').filter((l) => l.includes('netStatus.paint('));
    expect(paint).toHaveLength(1);
    expect(paint[0]).toContain(', versusRoom && (room?.loadingAgain() ?? false));');
  });
  it('GH-2958 part 2, text 4 (the lead, 23 Dec, word for word): a seat loading the match again is named with how far it has got, whatever the stall\'s reason', () => {
    expect(netStatusText({ kind: 'stalled', reason: 'behind', seat: 1, replay: 37 }, nameOf)).toBe('Waiting for seat-1: loading the match again (37%)');
    expect(netStatusText({ kind: 'stalled', reason: 'gone', seat: 0, replay: 0 }, nameOf)).toBe('Waiting for seat-0: loading the match again (0%)');
    // The forfeit countdown still outranks it: the other seat's time left is what matters most.
    expect(netStatusText({ kind: 'stalled', reason: 'behind', seat: 1, replay: 37 }, nameOf, 0, '', { seat: 1, untilMs: 30_000 })).toMatch(/until you win by forfeit/);
  });
  it('a seat on its first load is loading the match, not behind (the lead, 27 Dec, word for word)', () => {
    expect(netStatusText({ kind: 'stalled', reason: 'behind', seat: 1, loading: true }, nameOf)).toBe('Waiting for seat-1: loading the match');
    expect(netStatusText({ kind: 'stalled', reason: 'behind', seat: 1, loading: true }, nameOf, 0, '', { seat: 1, untilMs: 30_000 })).toMatch(/until you win by forfeit/);
  });
  it('a paced room\'s round stall names the seat it waits on, not a lost connection (N4a Task 9, carried from Task 5)', () => {
    expect(netStatusText({ kind: 'stalled', reason: 'round', seat: 1 }, nameOf)).toBe('Waiting for seat-1 to finish its turn');
    expect(netStatusText({ kind: 'stalled', reason: 'round', seat: 0 }, nameOf)).not.toMatch(/connection lost/);
  });
  it('a desync names the match time its window closed at, and the room as the reference (N1b task 11)', () => {
    expect(netStatusText({ kind: 'desync', tick: 39 }, nameOf, 0, 'TESTAB')).toBe('Desync at 0:02 in room TESTAB. The match is void.');
    expect(netStatusText({ kind: 'desync', tick: 1219 }, nameOf, 0, 'QX7K2M')).toBe('Desync at 1:01 in room QX7K2M. The match is void.');
  });
});

// N1b task 8: a room pause is the room's own clock (3 x 90 s a seat), so the
// line says who holds it and how long the room will go on holding it.
describe('a room pause', () => {
  const now = 1_000_000;
  const ab = (seat: 0 | 1 | null): string => (seat === 1 ? 'B' : 'A');
  it('names who paused and the time left as m:ss', () => {
    expect(netStatusText({ kind: 'paused', seat: 1, untilMs: now + 61_000 }, ab, now)).toBe('Paused by B: 1:01');
    expect(netStatusText({ kind: 'paused', seat: 0, untilMs: now + 90_000 }, ab, now)).toBe('Paused by A: 1:30');
  });
  it('counts down to 0:00 and no further, rounding a part second up', () => {
    const s = { kind: 'paused', seat: 1, untilMs: now + 61_000 } as const;
    expect(netStatusText(s, ab, now + 500)).toBe('Paused by B: 1:01');
    expect(netStatusText(s, ab, now + 1_000)).toBe('Paused by B: 1:00');
    expect(netStatusText(s, ab, now + 60_001)).toBe('Paused by B: 0:01');
    expect(netStatusText(s, ab, now + 61_000)).toBe('Paused by B: 0:00');
    expect(netStatusText(s, ab, now + 70_000)).toBe('Paused by B: 0:00');
  });
});

// The lead's ruling (2026-10-13): a seat disconnected for 60 s loses. The
// waiting seat sees the clock, through a stall and through a pause alike.
describe('the forfeit countdown', () => {
  const now = 1_000_000;
  const ab = (seat: 0 | 1 | null): string => (seat === 1 ? 'B' : 'A');
  const clock = { seat: 1, untilMs: now + 42_000 } as const;
  it('replaces the connection-lost line with the time until the waiting seat wins', () => {
    expect(netStatusText({ kind: 'stalled', reason: 'gone', seat: 1 }, ab, now, '', clock)).toBe('Waiting for B — 0:42 until you win by forfeit');
    expect(netStatusText({ kind: 'stalled', reason: 'gone', seat: 1 }, ab, now + 41_500, '', clock)).toBe('Waiting for B — 0:01 until you win by forfeit');
  });
  it('outranks a pause, which does not stop the clock', () => {
    expect(netStatusText({ kind: 'paused', seat: 0, untilMs: now + 80_000 }, ab, now, '', clock)).toBe('Waiting for B — 0:42 until you win by forfeit');
  });
  it('says nothing of it once the room is closed, voided or running again', () => {
    expect(netStatusText({ kind: 'closed', reason: 'forfeit' }, ab, now, '', clock)).not.toMatch(/forfeit/);
    expect(netStatusText({ kind: 'desync', tick: 39 }, ab, now, '', clock)).not.toMatch(/forfeit/);
    expect(netStatusText({ kind: 'live', behind: 0 }, ab, now, '', clock)).toBeNull();
  });
});

// GH-2061 (B5): the seat whose OWN link is down cannot hear the room, so it counts the room's 60 s from its own drop.
describe('the seat that lost its own connection', () => {
  const now = 5_000_000;
  const s = { kind: 'stalled', reason: 'connecting', seat: null } as const;
  it('counts down to the room\'s forfeit limit from its own drop', () => {
    expect(netStatusText(s, nameOf, now + 5_000, '', null, now)).toBe('Connection lost: reconnecting. You forfeit the match in 0:55 unless you are back');
    expect(netStatusText(s, nameOf, now + 30_000, '', null, now)).toBe('Connection lost: reconnecting. You forfeit the match in 0:30 unless you are back');
    expect(netStatusText(s, nameOf, now + 59_500, '', null, now)).toBe('Connection lost: reconnecting. You forfeit the match in 0:01 unless you are back');
  });
  it('past the limit it says the match is probably lost and how to leave, never a clock stuck at 0:00', () => {
    const line = netStatusText(s, nameOf, now + 61_000, '', null, now);
    expect(line).toBe('Connection lost for over a minute. The match has probably been forfeited. Still reconnecting; open the menu to leave.');
    expect(netStatusText(s, nameOf, now + 60_000, '', null, now)).toBe(line);
  });
  it('a room with no forfeit (no lostSince) keeps the plain line, and the other seat\'s clock still outranks', () => {
    expect(netStatusText(s, nameOf, now + 5_000)).toBe('Waiting for me: connection lost');
    expect(netStatusText(s, nameOf, now, '', { seat: 1, untilMs: now + 42_000 }, now)).toBe('Waiting for seat-1 — 0:42 until you win by forfeit');
  });
});

describe('NetStatusLine', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });
  it('GH-2061: paints the cut seat\'s own countdown from the drop it is given, and clears when the link is back', () => {
    const line = new NetStatusLine(document.body, nameOf);
    const el = document.querySelector('.rl-net-status') as HTMLElement;
    const s = { kind: 'stalled', reason: 'connecting', seat: null } as const;
    line.paint(s, 1_000_000 + 12_000, null, 1_000_000);
    expect(el.textContent).toBe('Connection lost: reconnecting. You forfeit the match in 0:48 unless you are back');
    line.paint({ kind: 'live', behind: 0 }, 1_000_000 + 13_000, null, null);
    expect(el.hidden).toBe(true);
  });
  it('repaints a pause as its clock runs down, and hides when the room resumes', () => {
    const line = new NetStatusLine(document.body, (seat) => (seat === 1 ? 'B' : 'A'));
    const el = document.querySelector('.rl-net-status') as HTMLElement;
    const paused = { kind: 'paused', seat: 1, untilMs: 2_000_000 + 90_000 } as const;
    line.paint(paused, 2_000_000);
    expect(el.hidden).toBe(false);
    expect(el.dataset.net).toBe('paused');
    expect(el.textContent).toBe('Paused by B: 1:30');
    line.paint(paused, 2_000_000 + 29_000);
    expect(el.textContent).toBe('Paused by B: 1:01');
    line.paint({ kind: 'live', behind: 0 }, 2_000_000 + 30_000);
    expect(el.hidden).toBe(true);
  });
});

// N1b task 10 fix round 1: once the match-over panel is up, the line goes
// quiet -- except for a desync, which voids the result on the panel. The
// room's verdict on the decision window can arrive after the seat stopped.
describe('the line over a match result', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });
  it('only a desync is said over the match-over panel', () => {
    expect(lineOverMatchEnd({ kind: 'desync', tick: 19 })).toBe(true);
    expect(lineOverMatchEnd({ kind: 'stalled', reason: 'behind', seat: 1 })).toBe(false);
    expect(lineOverMatchEnd({ kind: 'closed', reason: 'left' })).toBe(false);
    expect(lineOverMatchEnd({ kind: 'closed', reason: 'over' })).toBe(false);   // L-1: the panel is up; nothing new
    expect(lineOverMatchEnd({ kind: 'live', behind: 0 })).toBe(false);
    expect(lineOverMatchEnd({ kind: 'paused', seat: 0, untilMs: 5 })).toBe(false);
  });
  it('a hidden line comes back for a desync painted after it', () => {
    const line = new NetStatusLine(document.body, () => 'B', { code: 'TESTAB' });
    const el = document.querySelector('.rl-net-status') as HTMLElement;
    line.paint({ kind: 'stalled', reason: 'behind', seat: 1 });
    expect(el.hidden).toBe(false);
    line.hide();
    expect(el.hidden).toBe(true);
    line.paint({ kind: 'desync', tick: 19 });
    expect(el.hidden).toBe(false);
    expect(el.dataset.net).toBe('desync');
    expect(el.textContent).toBe('Desync at 0:01 in room TESTAB. The match is void.');
    // hide() forgets what was shown: the same line painted again comes back.
    line.hide();
    line.paint({ kind: 'desync', tick: 19 });
    expect(el.hidden).toBe(false);
  });
});

// N1b task 11: a desync is reported by its room code -- the room has already
// written the evidence to D1 (\`match_desync\`) under that code -- and the line
// offers Report, which the battlefield turns into the pause menu's Feedback
// tab, prefilled. The text stays the aria-live line; the button sits beside it.
describe('the desync line reports', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });
  const root = (): HTMLElement => document.querySelector('.rl-net-status') as HTMLElement;
  const text = (): HTMLElement => document.querySelector('.rl-net-status__text') as HTMLElement;
  const report = (): HTMLButtonElement | null => document.querySelector('.rl-net-status button[data-act="report"]');

  it('names the room code and offers Report, which calls onReport once with the desync tick', () => {
    const onReport = vi.fn();
    const line = new NetStatusLine(document.body, () => 'B', { code: 'TESTAB', onReport });
    line.paint({ kind: 'desync', tick: 39 });
    expect(root().hidden).toBe(false);
    expect(text().textContent).toBe('Desync at 0:02 in room TESTAB. The match is void.');
    expect(text().getAttribute('role')).toBe('status');
    expect(text().getAttribute('aria-live')).toBe('polite');
    const b = report();
    expect(b).not.toBeNull();
    expect(b?.hidden).toBe(false);
    expect(b?.textContent).toBe('Report');
    expect(text().contains(b)).toBe(false);
    b?.click();
    expect(onReport).toHaveBeenCalledTimes(1);
    expect(onReport).toHaveBeenCalledWith(39);
  });

  it('shows Report on a desync only, never on a stall or a closed room', () => {
    const line = new NetStatusLine(document.body, () => 'B', { code: 'TESTAB', onReport: vi.fn() });
    line.paint({ kind: 'stalled', reason: 'behind', seat: 1 });
    expect(report()?.hidden).toBe(true);
    line.paint({ kind: 'desync', tick: 19 });
    expect(report()?.hidden).toBe(false);
    line.paint({ kind: 'closed', reason: 'void' });
    expect(report()?.hidden).toBe(true);
  });

  it('has no Report button without onReport (feedback not offered)', () => {
    const line = new NetStatusLine(document.body, () => 'B', { code: 'TESTAB' });
    line.paint({ kind: 'desync', tick: 19 });
    expect(report()).toBeNull();
  });
});
