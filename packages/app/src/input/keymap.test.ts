// @vitest-environment jsdom
//
// jsdom, since `shouldYieldSpace` below is the one helper here that reads the
// DOM. Everything else in this file is pure and does not care.

import { describe, expect, it } from 'vitest';
import en from '../i18n/en.json';
import { pseudo } from '../i18n/pseudo';
import { setCatalogue } from '../i18n/t';
import { ACTIONS, PLAYER_ACTIONS, anyArmed, bindingsFrom, escapeTarget, heldAction, isTextEntry, keyLabel, overridesOf, passesThroughModal, rebind, resolveKey, shouldYieldSpace, supportKeyTarget, unloadPress } from './keymap';
import { SUPPORT, SUPPORT_KINDS } from '../ui/support-kinds';

describe('keymap', () => {
  it('ships the bindings main.ts had hard-coded, in the same letters', () => {
    const b = bindingsFrom({});
    expect(b.halt).toBe('h');
    expect(b.smoke).toBe('f');
    expect(b.load).toBe('g');
    expect(b.unload).toBe('u');
    expect(b.overlay).toBe('o');
    expect(b.production).toBe('b');
    expect(b.mute).toBe('m');
    expect(b.selectAll).toBe('a'); // with ctrl/cmd
    expect(b.cycleChips).toBe('tab');
    expect(b.pause).toBe('escape');
    expect(b.panUp).toBe('w');
  });
  it('resolves a key to its action, honouring the ctrl modifier where the action needs one', () => {
    const b = bindingsFrom({});
    expect(resolveKey(b, { key: 'H', ctrlKey: false, metaKey: false })).toBe('halt');
    expect(resolveKey(b, { key: 'a', ctrlKey: true, metaKey: false })).toBe('selectAll');
    expect(resolveKey(b, { key: 'a', ctrlKey: false, metaKey: true })).toBe('selectAll');
    expect(resolveKey(b, { key: 'a', ctrlKey: false, metaKey: false })).toBe('panLeft');
    expect(resolveKey(b, { key: 'Escape', ctrlKey: false, metaKey: false })).toBe('pause');
    expect(resolveKey(b, { key: 'ArrowUp', ctrlKey: false, metaKey: false })).toBe('panUp');
    expect(resolveKey(b, { key: '5', ctrlKey: false, metaKey: false })).toBeNull(); // groups are not in the table
  });
  it('rebind refuses a key another action holds and names it', () => {
    const b = bindingsFrom({});
    expect(rebind(b, 'halt', 'f')).toEqual({ ok: false, takenBy: 'smoke' });
    const r = rebind(b, 'halt', 'j');
    expect(r.ok && r.bindings.halt).toBe('j');
    expect(r.ok && r.bindings.smoke).toBe('f');
  });
  it('rebind refuses a non-rebindable action and the group digits', () => {
    const b = bindingsFrom({});
    expect(rebind(b, 'pause', 'p').ok).toBe(false);
    expect(rebind(b, 'halt', '3').ok).toBe(false);
  });
  // GH-2570 (PR 2582's review): with `!a.rebindable ||` gone from bindingsFrom every test stayed green. A stored override for a fixed
  // action, onto a key no action holds, must be dropped on load. The key must be FREE: Pause onto P (Patrol's key) is put back by the
  // collision pass, so it passes with the check gone too and proves nothing about it.
  it('bindingsFrom drops an override for a non-rebindable action, as rebind refuses one', () => {
    const b = bindingsFrom({ pause: 'e', cycleChips: 'j' });
    expect(Object.values(bindingsFrom({}))).not.toContain('e');
    expect(Object.values(bindingsFrom({}))).not.toContain('j');
    expect(b.pause).toBe('escape');
    expect(b.cycleChips).toBe('tab');
    expect(b).toEqual(bindingsFrom({}));
  });
  it('rebind refuses an arrow key -- it already has a fixed meaning outside the table', () => {
    const b = bindingsFrom({});
    expect(rebind(b, 'halt', 'ArrowUp').ok).toBe(false);
    expect(rebind(b, 'halt', 'arrowdown').ok).toBe(false);
  });
  // GH-2560: this case used to read `{ halt: 'f', nope: 'x', smoke: 'k' }` and expect halt back on H. That table has no
  // collision (Smoke has moved off F), and it is exactly what the Controls screen stores after Smoke to K, then Halt
  // to F: the old expectation pinned the bug. The collision here is real (Smoke is still on F).
  it('bindingsFrom drops an override that collides or names an unknown action', () => {
    const b = bindingsFrom({ halt: 'f', nope: 'x' });
    expect(b.halt).toBe('h');
    expect(b.smoke).toBe('f');
    expect(Object.keys(b).sort()).toEqual(ACTIONS.map((a) => a.id).sort());
  });
  it('bindingsFrom keeps an override onto a key a LATER action was moved off (GH-2560)', () => {
    const b = bindingsFrom({ halt: 'm', mute: 'k' });
    expect([b.halt, b.mute]).toEqual(['m', 'k']);
    // The same table whichever order the stored object lists them in.
    expect(bindingsFrom({ mute: 'k', halt: 'm' })).toEqual(b);
  });
  it('a table built through rebind round-trips through overridesOf and bindingsFrom (GH-2560)', () => {
    const muted = rebind(bindingsFrom({}), 'mute', 'k');
    if (!muted.ok) throw new Error('Mute to K was refused');
    const halted = rebind(muted.bindings, 'halt', 'm');
    if (!halted.ok) throw new Error('Halt to M was refused');
    expect(overridesOf(halted.bindings)).toEqual({ halt: 'm', mute: 'k' });
    expect(bindingsFrom(overridesOf(halted.bindings))).toEqual(halted.bindings);
  });
  it('two overrides on one key keep exactly the earlier action, in either stored order (GH-2560)', () => {
    for (const stored of [{ halt: 'j', smoke: 'j' }, { smoke: 'j', halt: 'j' }]) {
      const b = bindingsFrom(stored);
      expect([b.halt, b.smoke]).toEqual(['j', 'f']);
    }
  });
  it('a revert that lands on another override is resolved too, until no collision is left (GH-2560)', () => {
    // move and mute both on K: mute (the later) goes back to M, where halt now sits by override, so halt goes back to H.
    const b = bindingsFrom({ halt: 'm', move: 'k', mute: 'k' });
    expect([b.halt, b.move, b.mute]).toEqual(['h', 'k', 'm']);
  });
  it('a collision needs the same modifier: Select all on ctrl+B leaves an unmodified B alone (GH-2560)', () => {
    const b = bindingsFrom({ selectAll: 'b', halt: 'a' });
    expect(b.selectAll).toBe('b');
    expect(b.production).toBe('b');
    // An unmodified A is a pan key, so Halt cannot have it.
    expect(b.halt).toBe('h');
  });
  it('bindingsFrom drops a digit or an arrow-key override, same as rebind does', () => {
    const b = bindingsFrom({ halt: '3', smoke: 'arrowleft' });
    expect(b.halt).toBe('h');
    expect(b.smoke).toBe('f');
  });
  it('overridesOf round-trips through bindingsFrom and is empty at the defaults', () => {
    expect(overridesOf(bindingsFrom({}))).toEqual({});
    const b = bindingsFrom({ halt: 'j' });
    expect(overridesOf(b)).toEqual({ halt: 'j' });
    expect(bindingsFrom(overridesOf(b))).toEqual(b);
  });
  it('labels keys the way a keycap does', () => {
    expect(keyLabel('h')).toBe('H');
    expect(keyLabel('arrowup')).toBe('↑');
    expect(keyLabel(' ')).toBe('Space');
    expect(keyLabel('escape')).toBe('Esc');
    expect(keyLabel('tab')).toBe('Tab');
    expect(keyLabel('enter')).toBe('Enter');
    expect(keyLabel('delete')).toBe('Del');
  });
  it('word keycaps go through the catalogue and glyph keycaps stay glyphs (GH-1079)', () => {
    try {
      setCatalogue('pseudo', en, pseudo);
      for (const k of ['space', ' ', 'escape', 'tab', 'enter', 'delete']) expect(keyLabel(k)).toContain('⟦');
      expect(keyLabel('arrowup')).toBe('↑');
      expect(keyLabel('h')).toBe('H');
    } finally {
      setCatalogue('en', en);
    }
  });
  it('every action in ACTIONS has a distinct default key within its modifier class', () => {
    const plain = ACTIONS.filter((a) => a.modifier === undefined).map((a) => a.key);
    expect(new Set(plain).size).toBe(plain.length);
  });
  // S-F Task 3: Z Q C V in the dock's order (the barrage left x to N4a's veto, D11).
  it('the four support keys resolve to their actions', () => {
    const b = bindingsFrom({});
    const press = (key: string) => resolveKey(b, { key, ctrlKey: false, metaKey: false });
    expect(press('z')).toBe('supportScreen');
    expect(press('q')).toBe('supportBarrage');
    expect(press('x')).toBe('veto');
    expect(press('c')).toBe('supportSweep');
    expect(press('v')).toBe('supportStrike');
    expect(press('Z')).toBe('supportScreen');
    // The keymap and the support table cannot drift: every kind names a real row,
    // and the keys read in the dock's own left-to-right order.
    for (const kind of SUPPORT_KINDS) expect(ACTIONS.find((a) => a.id === SUPPORT[kind].action)).toBeDefined();
    expect(SUPPORT_KINDS.map((k) => b[SUPPORT[k].action])).toEqual(['z', 'q', 'c', 'v']);
  });
  it('the support keys are rebindable and listed to a player', () => {
    for (const kind of SUPPORT_KINDS) {
      const row = ACTIONS.find((a) => a.id === SUPPORT[kind].action);
      expect(row?.rebindable).toBe(true);
      expect(row?.hidden).toBeUndefined();
      expect(row?.modifier).toBeUndefined();
    }
    expect(rebind(bindingsFrom({}), 'supportBarrage', 'z')).toEqual({ ok: false, takenBy: 'supportScreen' });
    expect(rebind(bindingsFrom({}), 'supportBarrage', 'x')).toEqual({ ok: false, takenBy: 'veto' });
    expect(rebind(bindingsFrom({}), 'supportBarrage', 'k')).toMatchObject({ ok: true });
  });
  it('a saved controls object without the support actions gets their defaults', () => {
    const b = bindingsFrom({ halt: 'j' });
    expect(b.supportScreen).toBe('z');
    expect(b.supportStrike).toBe('v');
  });
  it('a support key does nothing while the dock is hidden or on auto-repeat', () => {
    const kindOf = (a: string) => SUPPORT_KINDS.find((k) => SUPPORT[k].action === a);
    expect(supportKeyTarget('supportStrike', true, false, kindOf)).toBe('air_strike');
    expect(supportKeyTarget('supportScreen', true, false, kindOf)).toBe('smoke_screen');
    expect(supportKeyTarget('supportStrike', false, false, kindOf)).toBeNull(); // GH-345: hidden dock
    expect(supportKeyTarget('supportStrike', true, true, kindOf)).toBeNull(); // held key
    expect(supportKeyTarget('halt', true, false, kindOf)).toBeNull();
    expect(supportKeyTarget(null, true, false, kindOf)).toBeNull();
  });
  it('a support key passes no modal; only the pans do', () => {
    expect(passesThroughModal('supportScreen')).toBe(false);
    expect(passesThroughModal('supportBarrage')).toBe(false);
    expect(passesThroughModal('supportSweep')).toBe(false);
    expect(passesThroughModal('supportStrike')).toBe(false);
    expect(passesThroughModal('panUp')).toBe(true);
  });
  it('jumpToAlert is bound, rebindable and free of the existing letters', () => {
    const b = bindingsFrom({});
    expect(b.jumpToAlert).toBe('space');
    expect(resolveKey(b, { key: ' ', ctrlKey: false, metaKey: false })).toBe('jumpToAlert');
    const taken = ACTIONS.filter((a) => a.key === 'space' && a.modifier === undefined);
    expect(taken).toHaveLength(1);
  });
  it('a rebind onto a taken key is still refused, with the new action in the table', () => {
    expect(rebind(bindingsFrom({}), 'jumpToAlert', 'h')).toEqual({ ok: false, takenBy: 'halt' });
  });
  // The space bar is the one key whose physical spelling (`' '`) and its stored
  // spelling (`'space'`) differ, so both have to resolve and both have to
  // label. `norm` lower-cases everything else, which leaves `' '` as `' '` --
  // a binding table written in that spelling would be unreadable in settings
  // and unmatched by `keyLabel`'s own `norm` call.
  it('space resolves and labels under both its spellings', () => {
    const b = bindingsFrom({});
    expect(resolveKey(b, { key: 'space', ctrlKey: false, metaKey: false })).toBe('jumpToAlert');
    expect(keyLabel('space')).toBe('Space');
    expect(keyLabel(' ')).toBe('Space');
  });
  // Space is the jump key AND the activation key of every focused control, so
  // the one case that binds it has to stand down when a control holds focus --
  // the reinforcement dock's `focusFirst()` and a Tab onto a HUD chip both
  // leave a button focused, and a camera that jumped every time the player
  // pressed a button would read as the camera being broken.
  describe('isTextEntry (D18)', () => {
    const make = (html: string): Element => {
      const host = document.createElement('div');
      host.innerHTML = html;
      return host.firstElementChild as Element;
    };
    it('is true for a field the player types into', () => {
      for (const h of ['<textarea></textarea>', '<input>', '<input type="text">', '<input type="search">', '<input type="email">', '<div contenteditable="true"></div>', '<div contenteditable=""></div>']) {
        expect([h, isTextEntry(make(h))]).toEqual([h, true]);
      }
    });
    it('is false for a control a key does not type into', () => {
      for (const h of ['<button>Send</button>', '<input type="checkbox">', '<input type="radio">', '<a href="#">x</a>', '<div contenteditable="false"></div>', '<div></div>']) {
        expect([h, isTextEntry(make(h))]).toEqual([h, false]);
      }
      expect(isTextEntry(null)).toBe(false);
      expect(isTextEntry(window)).toBe(false);
    });
  });

  describe('shouldYieldSpace', () => {
    const el = (html: string): Element => {
      const host = document.createElement('div');
      host.innerHTML = html;
      const first = host.firstElementChild;
      if (!first) throw new Error(`no element in ${html}`);
      return first;
    };
    it('yields to a focused interactive control', () => {
      expect(shouldYieldSpace(el('<button>Buy</button>'))).toBe(true);
      expect(shouldYieldSpace(el('<input type="text">'))).toBe(true);
      expect(shouldYieldSpace(el('<select><option>a</option></select>'))).toBe(true);
      expect(shouldYieldSpace(el('<textarea></textarea>'))).toBe(true);
      expect(shouldYieldSpace(el('<div contenteditable="true"></div>'))).toBe(true);
      expect(shouldYieldSpace(el('<a href="#x">go</a>'))).toBe(true);
    });
    it('does not yield to anything else, nor to nothing at all', () => {
      expect(shouldYieldSpace(el('<div></div>'))).toBe(false);
      expect(shouldYieldSpace(null)).toBe(false);
      // The two near-misses that are NOT controls: an anchor with no href is
      // not focusable, and `contenteditable="false"` is the attribute saying
      // exactly that this element does not take typing.
      expect(shouldYieldSpace(el('<a>go</a>'))).toBe(false);
      expect(shouldYieldSpace(el('<div contenteditable="false"></div>'))).toBe(false);
      // The canvas and the body are where focus sits during play, and both
      // must let the key through -- otherwise the feature never fires at all.
      expect(shouldYieldSpace(el('<canvas></canvas>'))).toBe(false);
      expect(shouldYieldSpace(document.body)).toBe(false);
    });
    it('is case-insensitive about the tag, because a DOM tagName is upper-case', () => {
      // `tagName` reads 'BUTTON', not 'button'. A raw === comparison against
      // the lower-case literal would return false for every real element and
      // the guard would be inert on the one path it exists for.
      expect(el('<button>Buy</button>').tagName).toBe('BUTTON');
      expect(shouldYieldSpace(el('<BUTTON>Buy</BUTTON>'))).toBe(true);
    });
  });

  // Task 8: F1 is free -- h f g u o b m, ctrl+a, tab, space, w s a d and
  // escape are the whole of what was taken -- and `unassignable` only
  // refuses digits, the four arrows and the empty string, so f1 is also a
  // legal REBIND target for something else.
  it('keysOverlay is bound to f1 and rebindable', () => {
    const b = bindingsFrom({});
    expect(b.keysOverlay).toBe('f1');
    expect(resolveKey(b, { key: 'F1', ctrlKey: false, metaKey: false })).toBe('keysOverlay');
    const taken = ACTIONS.filter((a) => a.key === 'f1' && a.modifier === undefined);
    expect(taken).toHaveLength(1);
    expect(rebind(b, 'keysOverlay', 'j').ok).toBe(true);
  });

  // Task 11: i is free -- h f g u o b m, ctrl+a, tab, space, f1, w s a d and
  // escape are the whole of what was taken -- and `unassignable` only refuses
  // digits, the four arrows and the empty string, so i is also a legal
  // REBIND target for something else.
  it('idleNext is bound to i and rebindable', () => {
    const b = bindingsFrom({});
    expect(b.idleNext).toBe('i');
    expect(resolveKey(b, { key: 'I', ctrlKey: false, metaKey: false })).toBe('idleNext');
    const taken = ACTIONS.filter((a) => a.key === 'i' && a.modifier === undefined);
    expect(taken).toHaveLength(1);
    expect(rebind(b, 'idleNext', 'j').ok).toBe(true);
  });

  it('heldAction is true while ANY physical key held resolves to that action', () => {
    const b = bindingsFrom({});
    // W and the physical Up arrow are two different keys that both mean
    // panUp -- releasing one (removing it from the held set) must not stop
    // the other from still counting.
    expect(heldAction(b, ['w', 'arrowup'], 'panUp')).toBe(true);
    expect(heldAction(b, ['arrowup'], 'panUp')).toBe(true); // 'w' released
    expect(heldAction(b, [], 'panUp')).toBe(false); // both released
    expect(heldAction(b, ['w'], 'panDown')).toBe(false); // wrong direction
    // The key that answers is not necessarily the FIRST one held -- an
    // irrelevant key (a Set's insertion order) ahead of the one that matters
    // must not shadow it.
    expect(heldAction(b, ['x', 'w'], 'panUp')).toBe(true);
  });

  // Fix wave I1: `main.ts`'s `case 'pause':` decides between closing the
  // in-mission objectives tracker and opening the pause menu; pulled out
  // here as a pure function because that case lives inside `bootBattlefield`
  // and cannot be driven without booting a whole battlefield.
  //
  // Falsified by hand: deleting the `if (trackerOpen) return 'closeTracker';`
  // branch turns the first case below red (it falls through to 'pause').
  describe('escapeTarget', () => {
    it('closes the tracker first, ahead of everything else', () => {
      expect(escapeTarget(true, false, false)).toBe('closeTracker');
      // Even with a dialog somehow already open, per the rule this is
      // supposed to enforce -- the tracker is not a `.rl-obj-panel--tracker`
      // dialog `isDialogOpen()` recognises, so the two states could coexist,
      // and closing the tracker is still the one thing Escape does.
      expect(escapeTarget(true, true, false)).toBe('closeTracker');
      // Even with something armed, the tracker still wins.
      expect(escapeTarget(true, false, true)).toBe('closeTracker');
    });
    it('opens the pause menu when the tracker is closed and nothing else owns Escape', () => {
      expect(escapeTarget(false, false, false)).toBe('pause');
    });
    it('does nothing when a dialog already owns Escape and the tracker is closed', () => {
      expect(escapeTarget(false, true, false)).toBe('none');
      // A dialog outranks disarming too -- Escape must not reach past a
      // confirm/pause modal just because something is armed.
      expect(escapeTarget(false, true, true)).toBe('none');
    });
    // GH-264, widened: the issue's own premise ("escapeTarget does have rungs
    // for the OTHER armed orders") turned out to be wrong -- nothing armed at
    // all had an Escape rung before this. Once a support call (sweep or
    // strike) was armed from the dock, OR an attack-move/smoke order was
    // armed from the order row, Escape did nothing; only clicking the same
    // control again disarmed it. One rung now covers all three, ranked ahead
    // of 'pause' (disarming an in-progress action takes priority over opening
    // a menu, the same way the tracker does) and behind the tracker/dialog
    // rungs above, which every other rung defers to as well. `escapeTarget`
    // itself takes one boolean, `armed` -- it does not need to know WHICH
    // thing is armed, only that something is, so cancelling an attack-move is
    // not a different rung from cancelling a sweep. `anyArmed` (below) is
    // what turns the three separate armed states into that one boolean, and
    // is tested per-kind precisely so a regression that forgets one of them
    // (e.g. only wiring `armedSupport` and not `armedOrder`) fails on its own
    // line instead of being masked by the other two.
    it('disarms when nothing else owns Escape and something is armed', () => {
      expect(escapeTarget(false, false, true)).toBe('disarm');
    });
    it('still opens the pause menu when nothing is armed', () => {
      expect(escapeTarget(false, false, false)).toBe('pause');
    });
  });

  describe('unloadPress (GH-698 unload-at-point)', () => {
    it('arms only with a loaded air carrier, and a second press while armed unloads where they are', () => {
      expect(unloadPress(false, true)).toBe('arm');
      expect(unloadPress(false, false)).toBe('unloadHere');
      expect(unloadPress(true, true)).toBe('disarmAndUnload');
      expect(unloadPress(true, false)).toBe('disarmAndUnload');
    });
  });

  describe('anyArmed', () => {
    it('is true while a field work is armed (GH-277), and Escape then disarms', () => {
      expect(anyArmed(null, null, null, 'kdf_medic_station')).toBe(true);
      expect(escapeTarget(false, false, anyArmed(null, null, null, 'kdf_medic_station'))).toBe('disarm');
      expect(anyArmed(null, null, null, null)).toBe(false);
      expect(anyArmed(null, null, null)).toBe(false);
    });
    it('is true while an attack-move order is armed', () => {
      expect(anyArmed('attackMove', null, null)).toBe(true);
    });
    it('is true while a smoke order is armed', () => {
      expect(anyArmed('smoke', null, null)).toBe(true);
    });
    it('is true while a sweep call is armed', () => {
      expect(anyArmed(null, 'drone_sweep', null)).toBe(true);
    });
    it('is true while a strike call is armed', () => {
      expect(anyArmed(null, 'air_strike', null)).toBe(true);
    });
    it('is false when nothing is armed', () => {
      expect(anyArmed(null, null, null)).toBe(false);
    });
    it('is true while a combat formation is armed (GH-859 P1a), and Escape then disarms; false without one', () => {
      expect(anyArmed(null, null, null, null, 'attack')).toBe(true);
      expect(escapeTarget(false, false, anyArmed(null, null, null, null, 'ambush'))).toBe('disarm');
      expect(anyArmed(null, null, null, null, null)).toBe(false);
    });
    it('is true while Set rally is armed for any camp (F4) -- line 0 included', () => {
      expect(anyArmed(null, null, 0)).toBe(true);
      expect(anyArmed(null, null, 2)).toBe(true);
    });
  });
});

describe('bindingsFrom rejects non-key-names (security review #559, F3)', () => {
  it('refuses a markup-bearing override and falls back to the default key', () => {
    const b = bindingsFrom({ halt: '<img src=x data-pwn=1>', move: 'j' });
    expect(b.halt).toBe('h');
    expect(b.move).toBe('j');
  });
});

describe('the advisor veto key (N4a, D11)', () => {
  it('X resolves to veto, with no modifier, and is not shown in the player\'s key list', () => {
    const b = bindingsFrom({});
    expect(resolveKey(b, { key: 'x', ctrlKey: false, metaKey: false })).toBe('veto');
    expect(resolveKey(b, { key: 'X', ctrlKey: false, metaKey: false })).toBe('veto');
    expect(resolveKey(b, { key: 'x', ctrlKey: true, metaKey: false })).toBeNull();
    expect(PLAYER_ACTIONS.map((a) => a.id)).not.toContain('veto');
    expect(ACTIONS.filter((a) => a.key === 'x' && a.modifier === undefined).map((a) => a.id)).toEqual(['veto']);
  });
});
