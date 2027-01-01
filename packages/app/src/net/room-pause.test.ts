import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PAUSES_PER_SEAT, WsTransport, type MatchConfig, type SocketLike } from '@lions/net';
import { applyIntent, type CommandSink, type PlayerIntent } from '../input/intents';
import type { Command } from '@lions/sim';
import type { TransportStatus } from '@lions/net';
import { t } from '../i18n/t';
import { leaveCopy } from '../ui/leave-copy';
import { routes } from '../shell/links';
import { BLOCKED_CUE_GAP_MS, blockedOrderNotes, dockHeld, escapeOpensPause, hudExit, matchLeaveCopy, ordersWait, pauseEndClosesMenu, quitHref, roomExitCopy, roomOrderSink, roomPauseCall, surrenderOffered, withoutFormation } from './room-pause';
import { formationsOpenIn } from './versus-formations';

// N1b task 8, R-B17: the room silently ignores a pause it refuses, so the
// client decides from its own count (the last `paused` it saw) whether to ask
// at all, and whether to say there is nothing left to ask for.
describe('roomPauseCall', () => {
  it('a running room with pauses left: ask for one, no note', () => {
    expect(roomPauseCall({ kind: 'live', behind: 0 }, PAUSES_PER_SEAT)).toEqual({ send: true, note: false });
    expect(roomPauseCall({ kind: 'stalled', reason: 'behind', seat: 1 }, 1)).toEqual({ send: true, note: false });
  });
  it('a running room with none left: do not ask, and say the match keeps running', () => {
    expect(roomPauseCall({ kind: 'live', behind: 0 }, 0)).toEqual({ send: false, note: true });
  });
  it('a room already paused (either seat): just the menu, no pause spent, no note', () => {
    expect(roomPauseCall({ kind: 'paused', seat: 1, untilMs: 5 }, 2)).toEqual({ send: false, note: false });
    expect(roomPauseCall({ kind: 'paused', seat: 0, untilMs: 5 }, 0)).toEqual({ send: false, note: false });
  });
  it('a room that is not running (waiting, closed, desync): nothing to pause, nothing to say', () => {
    expect(roomPauseCall({ kind: 'waiting' }, 3)).toEqual({ send: false, note: false });
    expect(roomPauseCall({ kind: 'closed', reason: 'surrender' }, 0)).toEqual({ send: false, note: false });
    expect(roomPauseCall({ kind: 'desync', tick: 9 }, 3)).toEqual({ send: false, note: false });
  });
});

// N1b task 10 (R-B11): once a match is over, nothing offers to pause it or to
// give it up.
describe('surrenderOffered', () => {
  it('a running or paused match can be surrendered', () => {
    expect(surrenderOffered({ kind: 'live', behind: 0 })).toBe(true);
    expect(surrenderOffered({ kind: 'stalled', reason: 'gone', seat: 1 })).toBe(true);
    expect(surrenderOffered({ kind: 'paused', seat: 0, untilMs: 5 })).toBe(true);
  });
  it('an ended room (left, surrender, void, expired) or a desync offers Quit instead', () => {
    expect(surrenderOffered({ kind: 'closed', reason: 'surrender' })).toBe(false);
    expect(surrenderOffered({ kind: 'closed', reason: 'left' })).toBe(false);
    expect(surrenderOffered({ kind: 'desync', tick: 9 })).toBe(false);
    expect(surrenderOffered({ kind: 'waiting' })).toBe(false);
  });
});

describe('escapeOpensPause', () => {
  const s = { paused: false, missionEnded: false, matchOver: false };
  it('opens the menu while nothing has ended and it is not already open', () => {
    expect(escapeOpensPause(s)).toBe(true);
  });
  it('not over the match-over panel, nor the mission end screen, nor an open menu', () => {
    expect(escapeOpensPause({ ...s, matchOver: true })).toBe(false);
    expect(escapeOpensPause({ ...s, missionEnded: true })).toBe(false);
    expect(escapeOpensPause({ ...s, paused: true })).toBe(false);
  });
});

// N1b final fix wave (T8 follow-up): the pauser's menu stayed open after the
// room's 90 s auto-resume, and the match ran on under the modal.
describe('pauseEndClosesMenu', () => {
  const mine = { kind: 'paused' as const, seat: 1 as const, untilMs: 90000 };
  const theirs = { kind: 'paused' as const, seat: 0 as const, untilMs: 90000 };
  it('this seat\'s own pause ended by itself and the match runs again: the open menu closes', () => {
    expect(pauseEndClosesMenu(mine, { kind: 'live', behind: 2 }, 1, true)).toBe(true);
    expect(pauseEndClosesMenu(mine, { kind: 'stalled', reason: 'behind', seat: 0 }, 1, true)).toBe(true);
  });
  it('the other seat\'s pause ending leaves a menu this seat opened for itself (its settings) open', () => {
    expect(pauseEndClosesMenu(theirs, { kind: 'live', behind: 2 }, 1, true)).toBe(false);
  });
  it('no menu open, or the pause still in force, or no pause to end: nothing to close', () => {
    expect(pauseEndClosesMenu(mine, { kind: 'live', behind: 2 }, 1, false)).toBe(false);
    expect(pauseEndClosesMenu(mine, mine, 1, true)).toBe(false);
    expect(pauseEndClosesMenu({ kind: 'live', behind: 0 }, { kind: 'live', behind: 0 }, 1, true)).toBe(false);
    expect(pauseEndClosesMenu({ kind: 'stalled', reason: 'behind', seat: 1 }, { kind: 'live', behind: 0 }, 1, true)).toBe(false);
  });
  it('a pause that ends in the match ending is not "running again": the end panel or the desync line takes over', () => {
    expect(pauseEndClosesMenu(mine, { kind: 'closed', reason: 'left' }, 1, true)).toBe(false);
    expect(pauseEndClosesMenu(mine, { kind: 'desync', tick: 40 }, 1, true)).toBe(false);
  });
});

// N1b final fix wave (M-1): in a room the HUD's exit was the sandbox's
// unconfirmed-by-the-room "leave free play". It now asks what the pause menu
// asks.
describe('hudExit', () => {
  it('single-player keeps the HUD\'s own leave confirm, whatever the status', () => {
    expect(hudExit(false, { kind: 'local' })).toBe('hud');
    expect(hudExit(false, { kind: 'live', behind: 0 })).toBe('hud');
  });
  it('a room whose match can still be given up: the confirmed Surrender', () => {
    expect(hudExit(true, { kind: 'live', behind: 0 })).toBe('surrender');
    expect(hudExit(true, { kind: 'stalled', reason: 'gone', seat: 0 })).toBe('surrender');
    expect(hudExit(true, { kind: 'paused', seat: 1, untilMs: 5 })).toBe('surrender');
  });
  it('a room already over (ended, voided, waiting): the pause menu\'s Quit, never the HUD\'s free-play leave', () => {
    expect(hudExit(true, { kind: 'closed', reason: 'surrender' })).toBe('quit');
    expect(hudExit(true, { kind: 'desync', tick: 40 })).toBe('quit');
    expect(hudExit(true, { kind: 'waiting' })).toBe('quit');
  });
});

// L-3 (lead ruling): what a room's exit SAYS. Mid-match it is the surrender
// copy, once the match is over it is the leave-the-match copy, and no status of
// a room ever yields the free-play sandbox's wording. The tooltip and the
// dialog come from the one decision, so they cannot disagree (R-B24).
describe('roomExitCopy', () => {
  const RUNNING: TransportStatus[] = [
    { kind: 'live', behind: 0 },
    { kind: 'stalled', reason: 'gone', seat: 0 },
    { kind: 'paused', seat: 1, untilMs: 5 },
  ];
  const OVER: TransportStatus[] = [
    { kind: 'closed', reason: 'surrender' },
    { kind: 'desync', tick: 40 },
  ];
  const ALL: TransportStatus[] = [...RUNNING, ...OVER, { kind: 'waiting' }, { kind: 'local' }];

  it('a running match: the surrender wording, tooltip and dialog together', () => {
    for (const s of RUNNING) {
      expect(roomExitCopy(s), s.kind).toEqual({
        tip: 'surrender the match',
        title: 'Surrender the match?',
        body: 'Leaving now counts as a loss: your opponent wins.',
        confirm: 'Surrender',
      });
    }
  });

  // The lead's ruling (2026-10-13): leaving a running match is a surrender, and
  // every dialog that leaves one says so BEFORE the player confirms -- the
  // HUD's leave and the menu's Surrender (`surrenderCopy`) and the Quit dialog
  // (`matchLeaveCopy`), should one ever be reached while the match runs.
  it('every dialog that can leave a running match says it counts as a loss', () => {
    for (const s of RUNNING) {
      expect(roomExitCopy(s).body, s.kind).toBe('Leaving now counts as a loss: your opponent wins.');
      expect(matchLeaveCopy(s).body, s.kind).toBe('Leaving now counts as a loss: your opponent wins.');
    }
    for (const s of [...OVER, { kind: 'waiting' } as const]) {
      expect(matchLeaveCopy(s).body, s.kind).not.toMatch(/loss/);
    }
  });

  it('a match that is over: leave the match, tooltip and dialog together', () => {
    for (const s of OVER) {
      expect(roomExitCopy(s), s.kind).toEqual({
        tip: 'leave the match',
        title: 'Leave the match?',
        body: 'The match is over.',
        confirm: 'Leave',
      });
    }
  });

  it('a room not yet started does not claim the match is over', () => {
    expect(roomExitCopy({ kind: 'waiting' })).toEqual({
      tip: 'leave the match',
      title: 'Leave the match?',
      body: 'You will leave this room.',
      confirm: 'Leave',
    });
  });

  it('the copy follows hudExit: surrender exactly when the HUD exit surrenders', () => {
    for (const s of ALL) {
      const surrenders = hudExit(true, s) === 'surrender';
      expect(roomExitCopy(s).title === 'Surrender the match?', s.kind).toBe(surrenders);
    }
  });

  it('no room state ever says free play, mission or campaign', () => {
    for (const s of ALL) {
      const c = roomExitCopy(s);
      const said = [c.tip, c.title, c.body, c.confirm].join(' | ');
      expect(said, s.kind).not.toMatch(/free play|mission|campaign/i);
    }
  });

  // L-3 fix: where a confirmed Leave lands. A room's players go to Play with a
  // friend, as the match-end panel's own button does -- not the free-play picker.
  it('quitHref: a room leaves to Play with a friend; single-player is leaveHref as before', () => {
    expect(quitHref(true, false)).toBe(routes.versus());
    expect(quitHref(true, true)).toBe(routes.versus());
    expect(quitHref(false, true)).toBe(routes.freePlay());
    expect(quitHref(false, false)).toBe(routes.campaign());
  });

  it('single-player copy is untouched', () => {
    expect(leaveCopy(true).title).toBe('Leave free play?');
    expect(leaveCopy(true).tip).toBe('leave free play');
    expect(leaveCopy(false).title).toBe('Leave the mission?');
    expect(t('hud.leave.link')).toBe('leave');
  });

  it('GH-1393: leaving a resumed mission says the saved game stays; a free-play run and a fresh mission do not change', () => {
    expect(leaveCopy(false, true).body).toBe('Progress since you resumed is lost. Your saved game stays on the campaign map, and the campaign keeps everything from before it.');
    expect(leaveCopy(false, true).title).toBe(leaveCopy(false).title);
    expect(leaveCopy(false).body).toBe('This attempt is lost. The campaign keeps everything from before it.');
    expect(leaveCopy(true, true)).toEqual(leaveCopy(true));
  });
});

// L-3: the wiring, read from main.ts's source like L-2's below (the battlefield
// is not mounted in a unit test): the HUD's tooltip is the SAME decision as its
// dialog, read live; a room's Quit wears the match wording; the surrender
// dialog takes its words from the one copy.
describe('main.ts wires a room\'s exit copy', () => {
  const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  it('the HUD exit tooltip is read from roomExitCopy(room.status()) per hover, not frozen at build', () => {
    const exit = main.slice(main.indexOf('exit: {', main.indexOf('A room\'s exit is the pause menu\'s')), main.indexOf('openObjectives,'));
    expect(exit).toContain('tip: () => roomExitCopy(room.status()).tip,');
    expect(exit).not.toContain("t('versus.exit.tip')");
  });
  it('confirmQuit says matchLeaveCopy in a room and leaveCopy only outside one', () => {
    const quit = main.slice(main.indexOf('const confirmQuit = (): void => {'), main.indexOf('const confirmSurrender'));
    expect(quit).toContain('const leaveText = room !== null ? matchLeaveCopy(room.status()) : leaveCopy(!mission, resumed !== null);');
  });
  it('confirmQuit navigates through quitHref, so a room lands on Play with a friend', () => {
    const quit = main.slice(main.indexOf('const confirmQuit = (): void => {'), main.indexOf('const confirmSurrender'));
    expect(quit).toContain('req.navigate(quitHref(room !== null, !mission))');
    expect(quit).not.toContain('leaveHref');
  });
  it('the pause menu\'s Quit is labelled for the match in a room, and only there', () => {
    const deps = main.slice(main.indexOf('const pauseMenuDeps = (): PauseDeps'), main.indexOf('onQuit: () => confirmQuit(),'));
    expect(deps).toContain("...(room !== null ? { quitLabel: t('pause.quit.match') } : {}),");
  });
  // GH-2061: the three seams `main.ts` owns, pinned where the flow tests cannot reach (main.ts is not importable).
  it('the desync Report is the extracted handler, its form is `desyncFeedback` sending the anonymous note, and the line is fed the seat\'s own outage', () => {
    const report = main.slice(main.indexOf('const reportDesync = ('), main.indexOf('const resume = (): void'));
    expect(report).toContain('rk().desyncReporter({');
    const room = main.slice(main.indexOf('const roomPause = ('), main.indexOf('const reportDesync = ('));
    expect(room).toContain('rk().desyncFeedback(menu.feedback, (sub, signal) => fb.send(rk().desyncNote(sub, fbWhere()), { signal }))');
    // the ordinary menu's own send is untouched: it sends the contact the player typed
    const deps = main.slice(main.indexOf('const pauseMenuDeps = (): PauseDeps'), main.indexOf('const pause = (): void =>'));
    expect(deps).toContain('...(sub.contact === undefined ? {} : { contact: sub.contact }),');
    expect(deps).not.toContain('desyncNote');
    expect(main).toContain('versusRoom ? room?.outageSince() ?? null : null');
  });
  it('confirmSurrender takes its words from surrenderCopy', () => {
    const sur = main.slice(main.indexOf('const confirmSurrender'), main.indexOf('const pauseMenuDeps'));
    expect(sur).toContain('const copy = surrenderCopy();');
    expect(sur).not.toContain("t('versus.surrender.confirm");
  });
});

// L-2 (lead ruling M-4, R-B27): the room refuses a cmd under a pause, for both
// seats; the client does not send one either, and says why. Driven through a
// real WsTransport on a fake socket, so "does not reach send" is the wire.
describe('orders wait while the room is paused', () => {
  const CONFIG: MatchConfig = {
    matchId: 'm', code: 'ABCDEF', seed: 1, map: 'x', mode: 'sandbox',
    seats: [
      { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'a', callsign: 'A', kind: 'human' },
      { seat: 1, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'b', callsign: 'B', kind: 'human' },
    ],
    pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0,
  };
  const MAP = { width: 48, height: 48 };
  function room(): { t: WsTransport; cmds: () => unknown[]; recv(msg: unknown): void } {
    const sent: string[] = [];
    const sock: SocketLike & { open(): void } = {
      onopen: null, onmessage: null, onclose: null,
      send: (d) => { sent.push(d); },
      close: () => {},
      open: () => { sock.onopen?.({}); },
    };
    const t = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
    sock.open();
    const recv = (msg: unknown): void => { sock.onmessage?.({ data: JSON.stringify(msg) }); };
    recv({ t: 'start', config: CONFIG });
    return { t, cmds: () => sent.map((x) => JSON.parse(x) as { t: string }).filter((m) => m.t === 'cmd'), recv };
  }

  it('ordersWait is true for a paused room (either seat\'s pause) and for nothing else', () => {
    expect(ordersWait({ kind: 'paused', seat: 0, untilMs: 5 })).toBe(true);
    expect(ordersWait({ kind: 'paused', seat: 1, untilMs: 5 })).toBe(true);
    expect(ordersWait({ kind: 'live', behind: 0 })).toBe(false);
    expect(ordersWait({ kind: 'stalled', reason: 'gone', seat: 1 })).toBe(false);
    expect(ordersWait({ kind: 'waiting' })).toBe(false);
    expect(ordersWait({ kind: 'local' })).toBe(false);
  });

  it('a command attempt under a pause never reaches transport.send, and notes the reason; after the resume commands flow', () => {
    const { t, cmds, recv } = room();
    let blocked = 0;
    const sink = roomOrderSink(() => t.status(), t, () => { blocked++; }, 'versus');
    const order: PlayerIntent = { kind: 'order', verb: 'move', ids: [3], x: 5, y: 6, append: false };

    applyIntent(sink, order, MAP);
    expect(cmds()).toHaveLength(1);
    expect(blocked).toBe(0);

    // The other seat pauses: this seat's orders wait too.
    recv({ t: 'paused', seat: 0, remainingMs: 90000, pausesLeft: [2, 3] });
    expect(t.status().kind).toBe('paused');
    applyIntent(sink, order, MAP);
    applyIntent(sink, { kind: 'halt', ids: [3] }, MAP);
    expect(cmds()).toHaveLength(1);
    expect(blocked).toBe(2);

    // Nothing was buffered to go out at the resume.
    recv({ t: 'resume' });
    expect(t.status().kind).toBe('live');
    expect(cmds()).toHaveLength(1);
    applyIntent(sink, { kind: 'halt', ids: [3] }, MAP);
    expect(cmds()).toHaveLength(2);
    expect(blocked).toBe(2);
  });

  it('an intent that makes no command (a selection) is not an order, and says nothing', () => {
    const { t, recv } = room();
    recv({ t: 'paused', seat: 1, remainingMs: 90000, pausesLeft: [3, 2] });
    let blocked = 0;
    applyIntent(roomOrderSink(() => t.status(), t, () => { blocked++; }, 'versus'), { kind: 'select', ids: [1], via: 'click' }, MAP);
    expect(blocked).toBe(0);
  });

  it('main.ts routes every room intent through it: the dispatch applies to roomOrderSink, and the field marker waits too', () => {
    const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
    const dispatch = main.slice(main.indexOf('const dispatch = (intent: PlayerIntent)'), main.indexOf('intentListeners.push((intent) => voice.observe'));
    expect(dispatch).toContain('roomOrderSink(() => room.status(), transport');
    expect(dispatch).toContain('netConfig?.mode');
    expect(dispatch).toContain('blockedNotes?.blocked()');
    expect(dispatch).toContain('if (refused)');
    expect(dispatch).toContain('for (const fn of intentListeners)');
    expect(dispatch.indexOf('if (refused)')).toBeLessThan(dispatch.indexOf('for (const fn of intentListeners)'));
    expect(main).toContain('marker: orderMarker,');
    expect(main).toContain('if (room === null || !ordersWait(room.status())) renderer.addOrderMarker(x, y);');
  });
});

// N1b follow-up: an order already in flight when a pause starts reaches the
// room after it began and is refused there. The room says so (`cmdRefused`);
// the client says why, once per pause and not once per order.
describe('blockedOrderNotes', () => {
  const PAUSE_A: TransportStatus = { kind: 'paused', seat: 0, untilMs: 91_000 };
  const PAUSE_B: TransportStatus = { kind: 'paused', seat: 1, untilMs: 300_000 };
  function make(initial: TransportStatus) {
    let status = initial;
    let notes = 0;
    let cues = 0;
    let at = 0;
    const n = blockedOrderNotes(() => status, () => { notes++; }, () => { cues++; }, () => at);
    return { n, notes: () => notes, cues: () => cues, set: (s: TransportStatus) => { status = s; }, advance: (ms: number) => { at += ms; } };
  }

  it('a burst of refusals inside one pause notes once', () => {
    const m = make(PAUSE_A);
    m.n.refused(); m.n.refused(); m.n.refused();
    expect(m.notes()).toBe(1);
  });
  it('the next pause notes again, once', () => {
    const m = make(PAUSE_A);
    m.n.refused(); m.n.refused();
    m.set({ kind: 'live', behind: 0 });
    m.set(PAUSE_B);
    m.n.refused(); m.n.refused();
    expect(m.notes()).toBe(2);
  });
  it('a note already made for this pause by a withheld order covers the refusals that follow it', () => {
    const m = make(PAUSE_A);
    m.n.blocked();
    m.n.refused();
    expect(m.notes()).toBe(1);
  });
  it('a withheld order always notes (the feed merges identical lines)', () => {
    const m = make(PAUSE_A);
    m.n.blocked(); m.n.blocked();
    expect(m.notes()).toBe(2);
  });
  it('a refusal that lands after the resume still says it, once', () => {
    const m = make({ kind: 'live', behind: 0 });
    m.n.refused(); m.n.refused();
    expect(m.notes()).toBe(1);
  });

  it('a blocked order sounds the deny cue, and a burst of them sounds it once a second at most', () => {
    const m = make(PAUSE_A);
    m.n.blocked(); m.n.blocked(); m.n.blocked();
    expect(m.cues()).toBe(1);
    m.advance(BLOCKED_CUE_GAP_MS - 1);
    m.n.blocked();
    expect(m.cues()).toBe(1);
    m.advance(1);
    m.n.blocked();
    expect(m.cues()).toBe(2);
  });
  it('a refused order sounds it too, once per second across both paths, even when its note is the pause\'s second', () => {
    const m = make(PAUSE_A);
    m.n.blocked();
    m.advance(300);
    m.n.refused();   // within the second of the cue above
    expect(m.cues()).toBe(1);
    expect(m.notes()).toBe(1);
    m.advance(BLOCKED_CUE_GAP_MS);
    m.n.refused();   // no new note for this pause, but a new second
    expect(m.cues()).toBe(2);
    expect(m.notes()).toBe(1);
  });

  it('wired: the room\'s cmdRefused reaches onCmdRefused, and main.ts hooks it to the notes', () => {
    const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
    expect(main).toContain('room.setHooks({ onCmdRefused: () => blockedNotes.refused() })');
    // ... and the cue it sounds is the one a refused ground order plays.
    const wired = main.slice(main.indexOf('? blockedOrderNotes('), main.indexOf('if (room !== null && blockedNotes !== null)'));
    expect(wired).toContain('audio.playCue(CRITICAL_CUES.uiDeny)');
  });
});

// N3 Task 4 (spec §11b.4 follow-up): a room now runs a runtime, so its dock buys -- and in a
// paused room the dock's pre-check holds the buy before `canBuild`, saying why, rather than
// noting "building" for a command the order sink then drops.
describe('dockHeld', () => {
  it('holds (and notes the pause) only while orders wait; the status is read per click', () => {
    let status: TransportStatus = { kind: 'live', behind: 0 };
    let blocked = 0;
    const held = dockHeld(() => status, () => { blocked++; });
    expect([held(), blocked]).toEqual([false, 0]);
    status = { kind: 'paused', seat: 1, untilMs: 5 };
    expect([held(), blocked]).toEqual([true, 1]);
    status = { kind: 'paused', seat: 0, untilMs: 5 };
    expect([held(), blocked]).toEqual([true, 2]);
    for (const s of [{ kind: 'stalled', reason: 'behind', seat: 1 }, { kind: 'waiting' }] as TransportStatus[]) {
      status = s;
      expect([held(), blocked]).toEqual([false, 2]);
    }
  });
});

// GH-859 P1a (the lead's ruling, 29 Oct): formations are off in versus rooms until P1b. The sender half: a versus room's
// orders leave as plain orders. W1 = the strip bites; W2 = single-player and an open gate leave the field alone.
describe('roomOrderSink: formations in versus rooms (GH-859 P1a)', () => {
  const LIVE = (): TransportStatus => ({ kind: 'live', behind: 0 });
  const collect = (): { sink: CommandSink; got: Command[] } => {
    const got: Command[] = [];
    return { got, sink: { queueCommand: (c) => { got.push(c); } } };
  };
  const move = (): Command => ({ kind: 'move', ids: [3, 4], x: 1 << 16, y: 2 << 16, formation: 'column', append: true });
  const attackMove = (): Command => ({ kind: 'attackMove', ids: [3], x: 5 << 16, y: 6 << 16, formation: 'attack' });

  it('W1: a versus room delivers move and attackMove with NO formation key, and every other field intact', () => {
    const { sink, got } = collect();
    const out = roomOrderSink(LIVE, sink, () => {}, 'versus', false); // the gate injected closed: it ships open since GH-859's S4 (1 Nov)
    // the orders DID carry a formation going in, so the strip is not vacuous
    expect('formation' in move() && 'formation' in attackMove()).toBe(true);
    out.queueCommand(move());
    out.queueCommand(attackMove());
    expect(got).toHaveLength(2);
    for (const c of got) expect('formation' in c).toBe(false);
    expect(got[0]).toEqual({ kind: 'move', ids: [3, 4], x: 1 << 16, y: 2 << 16, append: true });
    expect(got[1]).toEqual({ kind: 'attackMove', ids: [3], x: 5 << 16, y: 6 << 16 });
  });

  it('W1: the caller\'s command object is not mutated, and any other command passes through as the same object', () => {
    const { sink, got } = collect();
    const out = roomOrderSink(LIVE, sink, () => {}, 'versus', false);
    const mv = move();
    out.queueCommand(mv);
    expect(mv).toEqual(move());
    expect(got[0]).not.toBe(mv);
    const halt: Command = { kind: 'halt', ids: [3] };
    const plain: Command = { kind: 'move', ids: [3], x: 0, y: 0 };
    out.queueCommand(halt);
    out.queueCommand(plain);
    expect(got[1]).toBe(halt);
    expect(got[2]).toBe(plain);
    expect(withoutFormation(mv)).toEqual({ kind: 'move', ids: [3, 4], x: 1 << 16, y: 2 << 16, append: true });
  });

  it('W1: a paused versus room still drops the order and says so (the strip does not change the pause)', () => {
    const { sink, got } = collect();
    let blocked = 0;
    const out = roomOrderSink(() => ({ kind: 'paused', seat: 0, untilMs: 5 }), sink, () => { blocked++; }, 'versus');
    out.queueCommand(move());
    expect([got.length, blocked]).toEqual([0, 1]);
  });

  it('W2: a sandbox room, and a versus room with the gate opened (P1b\'s path), deliver the formation unchanged', () => {
    const sandbox = collect();
    roomOrderSink(LIVE, sandbox.sink, () => {}, 'sandbox').queueCommand(move());
    expect(sandbox.got[0]).toEqual(move());
    const open = collect();
    const o = roomOrderSink(LIVE, open.sink, () => {}, 'versus', true);
    o.queueCommand(move());
    o.queueCommand(attackMove());
    expect(open.got).toEqual([move(), attackMove()]);
  });

  it('GH-859 (7 Nov): with the gate open a Wadi Tarfan (large) room delivers the formation (the sender), like Rujm Sawda and Milh Flats (large) since 3 Nov; with the gate shut it strips it', () => {
    const shut = collect();
    roomOrderSink(LIVE, shut.sink, () => {}, 'versus', false, 'wadi_tarfan_l').queueCommand(move());
    expect(shut.got).toEqual([{ kind: 'move', ids: [3, 4], x: 1 << 16, y: 2 << 16, append: true }]);
    for (const map of ['rujm_sawda', 'milh_flats_l', 'wadi_tarfan_l']) {
      const open = collect();
      roomOrderSink(LIVE, open.sink, () => {}, 'versus', true, map).queueCommand(move());
      expect(open.got, map).toEqual([move()]);
    }
    const tel = collect();
    roomOrderSink(LIVE, tel.sink, () => {}, 'versus', true, 'tel_marum').queueCommand(move());
    expect(tel.got).toEqual([move()]);
  });
  it('GH-859 (5 Nov), GH-2226 (14 Dec): a Tel Marum ECONOMY or PLACED room strips the formation (the sender); a Tel Marum mirror room and a Wadi Tarfan economy or placed room deliver it', () => {
    for (const kind of ['economy', 'placed'] as const) {
      const strip = collect();
      roomOrderSink(LIVE, strip.sink, () => {}, 'versus', true, 'tel_marum', kind).queueCommand(move());
      roomOrderSink(LIVE, strip.sink, () => {}, 'versus', undefined, 'tel_marum', kind).queueCommand(attackMove());
      expect(strip.got, kind).toEqual([
        { kind: 'move', ids: [3, 4], x: 1 << 16, y: 2 << 16, append: true },
        { kind: 'attackMove', ids: [3], x: 5 << 16, y: 6 << 16 },
      ]);
    }
    for (const [map, kind] of [['tel_marum', 'mirror'], ['wadi_tarfan', 'economy'], ['wadi_tarfan', 'placed']] as const) {
      const open = collect();
      roomOrderSink(LIVE, open.sink, () => {}, 'versus', true, map, kind).queueCommand(move());
      expect(open.got, `${map} ${kind}`).toEqual([move()]);
    }
  });
  it('GH-945: with the gate open a Wadi Tarfan room delivers the formation (it was stripped from 1 Nov until its Sarim lean was settled)', () => {
    const wadi = collect();
    roomOrderSink(LIVE, wadi.sink, () => {}, 'versus', true, 'wadi_tarfan').queueCommand(move());
    expect(wadi.got).toEqual([move()]);
  });

  it('GH-913 L8: every main.ts consumer of the predicate passes the room\'s map (a call that drops it would open a room its map closes)', () => {
    const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
    // GH-859 (5 Nov): and the room's KIND (`roomKindOf`), which a map's rules file may close (Tel Marum economy). A call that drops it opens that room.
    expect(main).toContain('formationsOpenIn(netConfig?.mode, undefined, netConfig?.map, roomKindOf(netConfig))');
    expect(main.match(/netConfig\??\.mode, undefined, netConfig\??\.map, roomKindOf\(netConfig\)\)/g)).toHaveLength(4);
    expect(main.match(/formationsOpenIn\(/g)).toHaveLength(1); // the one call (the import line has no paren)
  });

  it('W2: single-player has no room, so its sink is the transport itself and the order carries the formation', () => {
    const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
    expect(main).toContain('room === null ? transport : roomOrderSink(');
    expect(main).toContain(': roomOrderSink(() => room.status(), transport');
    // The unwrapped path: main.ts hands the transport itself to the intent layer, so a formation order reaches it whole.
    const { sink, got } = collect();
    sink.queueCommand(attackMove());
    expect(got[0]).toEqual({ kind: 'attackMove', ids: [3], x: 5 << 16, y: 6 << 16, formation: 'attack' });
    expect('formation' in got[0]).toBe(true);
    expect(formationsOpenIn(undefined)).toBe(true);
    expect(formationsOpenIn(null)).toBe(true);
    expect(formationsOpenIn('sandbox')).toBe(true);
  });
});

// GH-3031 slice 2. Mutations: the drop removed (the breach is sent); the drop replaced by a strip of `mode` (a plain demolition is
// sent, which levels the building); the test on `mode` widened to every `demolish` (a plain demolition is swallowed).
describe('roomOrderSink: the breach in versus rooms (GH-3031)', () => {
  const LIVE = (): TransportStatus => ({ kind: 'live', behind: 0 });
  const collect = (): { sink: CommandSink; got: Command[] } => {
    const got: Command[] = [];
    return { got, sink: { queueCommand: (c) => { got.push(c); } } };
  };
  const breach = (): Command => ({ kind: 'demolish', ids: [3, 4], structure: 7, mode: 'breach' });
  const demolish = (): Command => ({ kind: 'demolish', ids: [3, 4], structure: 7 });

  it('a versus room sends NOTHING for a breach: not the order, and not the order without its mode', () => {
    const { sink, got } = collect();
    let blocked = 0;
    const out = roomOrderSink(LIVE, sink, () => { blocked++; }, 'versus');
    out.queueCommand(breach());
    expect(got).toEqual([]);
    // Quietly: the pause note is not the reason, and slice 4's HUD is what says the breach is not offered in a room.
    expect(blocked).toBe(0);
  });
  it('a plain demolition in the same room is sent as the same object, and so is every other order', () => {
    const { sink, got } = collect();
    const out = roomOrderSink(LIVE, sink, () => {}, 'versus');
    const d = demolish();
    const halt: Command = { kind: 'halt', ids: [3] };
    out.queueCommand(d);
    out.queueCommand(halt);
    expect(got).toHaveLength(2);
    expect(got[0]).toBe(d);
    expect(got[1]).toBe(halt);
  });
  it('a sandbox room, and a versus room with the gate injected open, send the breach WITH its mode', () => {
    const sandbox = collect();
    roomOrderSink(LIVE, sandbox.sink, () => {}, 'sandbox').queueCommand(breach());
    expect(sandbox.got).toEqual([{ kind: 'demolish', ids: [3, 4], structure: 7, mode: 'breach' }]);
    const open = collect();
    const b = breach();
    roomOrderSink(LIVE, open.sink, () => {}, 'versus', undefined, undefined, undefined, true).queueCommand(b);
    expect(open.got).toHaveLength(1);
    expect(open.got[0]).toBe(b);
    const shut = collect();
    roomOrderSink(LIVE, shut.sink, () => {}, 'versus', undefined, undefined, undefined, false).queueCommand(breach());
    expect(shut.got).toEqual([]);
  });
  it('a paused room says so for a breach as for any order (the pause is asked first)', () => {
    const { sink, got } = collect();
    let blocked = 0;
    const out = roomOrderSink(() => ({ kind: 'paused', seat: 0, untilMs: 5 }), sink, () => { blocked++; }, 'versus');
    out.queueCommand(breach());
    expect(got).toEqual([]);
    expect(blocked).toBe(1);
  });
});
