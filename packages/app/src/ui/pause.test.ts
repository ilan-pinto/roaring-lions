// @vitest-environment jsdom
import { t } from '../i18n/t';
import { reportOnce } from '../feedback/report-once';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindingsFrom, passesThroughModal, resolveKey, type Bindings } from '../input/keymap';
import { DEFAULT_SETTINGS } from '../settings';
import { LOCALES } from '../i18n/locales';
import { confirmDialog, isDialogOpen } from './confirm';
import { escapeOpensPause } from '../net/room-pause';
import { pauseMenu } from './pause';
import { keymapRows } from './settings-keymap';

function deps() {
  return {
    objectives: () => [
      { id: 'crossroads', text: 'Take the crossroads', primary: true, carries: false, status: 'active' as const },
      { id: 'no_losses', text: 'Lose no one', primary: false, carries: false, status: 'failed' as const },
    ],
    paysCredits: true,
    onResume: vi.fn(),
    onRestart: vi.fn(),
    onQuit: vi.fn(),
    settings: {
      get: () => DEFAULT_SETTINGS,
      set: vi.fn(),
      fullscreen: null,
      audio: null,
      locales: LOCALES,
      keymap: null,
      build: '0.68.0',
      commit: '',
      onChange: () => () => {},
    },
    build: '0.68.0',
    // No test here exercises panning by default -- see the dedicated
    // isPanKey test below, which supplies its own. Typed with the parameter
    // so a test that overwrites it with a real predicate still typechecks.
    isPanKey: ((): boolean => false) as (ev: KeyboardEvent) => boolean,
  };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('pauseMenu', () => {
  it('is a modal that lists the objectives and takes focus', () => {
    const d = deps();
    pauseMenu(document.body, d);
    const dlg = document.querySelector('.rl-pause');
    expect(dlg?.getAttribute('role')).toBe('dialog');
    expect(dlg?.getAttribute('aria-modal')).toBe('true');
    expect(dlg?.textContent).toContain('Take the crossroads');
    expect(document.activeElement?.textContent).toBe('Resume');
    // I10: the status column is catalogue text, not the sim's own enum word.
    // Asserting "not the enum" is what catches a regression to
    // `status.textContent = o.status`; the English spelling alone would not.
    // `.rl-obj__status`, not `.rl-pause__obj-status`, since task 6: the tab
    // mounts the shared `objectives.ts` panel now, which owns this class.
    const words = [...(dlg?.querySelectorAll('.rl-obj__status') ?? [])].map((e) => e.textContent);
    expect(words).toEqual(['In progress', 'Failed']);
    expect(words).not.toContain('active');
    expect(words).not.toContain('failed');
  });
  it('Escape and Resume both resume; nothing else leaks to the game', () => {
    const d = deps();
    pauseMenu(document.body, d);
    const leaked = vi.fn();
    window.addEventListener('keydown', leaked);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' }));
    expect(leaked).not.toHaveBeenCalled();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(d.onResume).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', leaked);
    expect(document.querySelector('.rl-pause')).toBeNull();
  });
  // Found driving the real app (Task 6's brief): "WASD still pans" while the
  // modal is up -- panning is presentation only (`renderer.camera.x/y`), so
  // the capture guard exempts whatever `deps.isPanKey` names alongside
  // Escape/Enter/Tab, unlike a plain confirmDialog which has no reason to.
  // Fix round 1: this used to be a hardcoded WASD/arrow set, wrong the
  // moment a player rebound one of those letters. `isPanKey` is now the
  // live answer `bootBattlefield` builds from its own `bindings` through
  // `resolveKey` -- proved here with a stand-in that maps a DIFFERENT key
  // ('j') to true, so the test cannot pass by coincidentally matching a
  // hardcoded default.
  it('pan keys are read from isPanKey (bindings-driven), not hardcoded -- a bound pan key passes, a non-pan key does not', () => {
    const d = { ...deps(), isPanKey: (ev: KeyboardEvent) => ev.key === 'j' };
    pauseMenu(document.body, d);
    const seen: string[] = [];
    const gameVerbListener = (e: KeyboardEvent): void => {
      seen.push(e.key);
    };
    window.addEventListener('keydown', gameVerbListener);
    try {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
      expect(seen).toEqual(['j']);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
      expect(seen).toEqual(['j']); // 'h' did not reach it
    } finally {
      window.removeEventListener('keydown', gameVerbListener);
    }
  });
  it('the Settings tab mounts the settings table inside the modal, not a navigation', async () => {
    const d = deps();
    pauseMenu(document.body, d);
    (document.querySelector('.rl-pause button[data-tab="settings"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.querySelector('.rl-pause .rl-settings')).not.toBeNull());
  });
  it('Restart and Quit hand off to the caller without closing (the caller confirms)', () => {
    const d = deps();
    pauseMenu(document.body, d);
    (document.querySelector('.rl-pause button[data-act="restart"]') as HTMLButtonElement).click();
    expect(d.onRestart).toHaveBeenCalledTimes(1);
    (document.querySelector('.rl-pause button[data-act="quit"]') as HTMLButtonElement).click();
    expect(d.onQuit).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.rl-pause')).not.toBeNull();
  });
  it('with no onRestart (a net room) there is no Restart button at all', () => {
    const { onRestart: _drop, ...d } = deps();
    void _drop;
    pauseMenu(document.body, d);
    expect(document.querySelector('.rl-pause button[data-act="restart"]')).toBeNull();
    expect(document.querySelector('.rl-pause button[data-act="quit"]')).not.toBeNull();
  });

  // Interaction (a): a confirmDialog opened from the pause menu's own Restart
  // or Quit button (`onRestart`/`onQuit` in main.ts's real wiring) sits ON TOP
  // of the pause modal in the DOM, and must both (1) keep swallowing every
  // game-verb key -- its own capture guard registers AFTER the pause menu's,
  // on the same `window` target, and both guards independently stopPropagation
  // a non-Escape/Enter/Tab key, so late registration is not a problem -- and
  // (2) resolve Escape as ITS OWN cancel, not the pause menu's Resume.
  //
  // (2) is the part a naive mirror of confirm.ts gets wrong: pause's own
  // bubble-phase Escape listener is registered FIRST (at pauseMenu mount) and
  // confirm's is registered SECOND (when the confirm opens); same-node,
  // same-phase listeners run in REGISTRATION order, so without a guard
  // pause's listener would fire before confirm's on every Escape and resume
  // the game out from under a dialog asking "are you sure". `pause.ts`'s own
  // Escape handler checks for a live `.rl-confirm` in the DOM before acting.
  it('a confirmDialog opened from the pause menu stacks above it: game keys are still swallowed, and Escape cancels the confirm, not the pause menu', async () => {
    const d = deps();
    pauseMenu(document.body, d);
    const seen: string[] = [];
    const gameVerbListener = (e: KeyboardEvent): void => {
      seen.push(e.key);
    };
    window.addEventListener('keydown', gameVerbListener);
    try {
      const p = confirmDialog(document.body, { title: 'Restart the mission?', body: 'b', confirm: 'Restart', danger: true }).answer;
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
      expect(seen).toEqual([]);

      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await expect(p).resolves.toBe(false);
      // The confirm is gone; the pause menu underneath is untouched.
      expect(document.querySelector('.rl-confirm')).toBeNull();
      expect(document.querySelector('.rl-pause')).not.toBeNull();
      expect(d.onResume).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', gameVerbListener);
    }
  });

  // Interaction (b): the settings panel (Task 4) is mounted INSIDE the pause
  // modal, and its Controls section (Task 5, settings-keymap.ts) can arm a
  // capture-phase "press a key…" listener that registers LATER than the pause
  // modal's own capture guard and calls stopImmediatePropagation. A captured
  // key must reach neither the game (nothing bubbles) nor resume the pause
  // menu, and Escape while a capture is pending must only cancel the capture,
  // not close the menu.
  it('a pending keymap capture inside the mounted settings panel wins over the pause modal: a captured key neither reaches the game nor resumes, and Escape only cancels the capture', async () => {
    let bindings: Bindings = bindingsFrom({});
    const d = {
      ...deps(),
      settings: {
        get: () => DEFAULT_SETTINGS,
        set: vi.fn(),
        fullscreen: null,
        audio: null,
        locales: LOCALES,
        keymap: keymapRows({
          bindings: () => bindings,
          set: (next) => {
            bindings = next;
          },
        }),
        build: '0.68.0',
        commit: '',
        onChange: () => () => {},
      },
    };
    pauseMenu(document.body, d);
    (document.querySelector('.rl-pause button[data-tab="settings"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.querySelector('.rl-pause .rl-settings')).not.toBeNull());

    const seen: string[] = [];
    const gameVerbListener = (e: KeyboardEvent): void => {
      seen.push(e.key);
    };
    window.addEventListener('keydown', gameVerbListener);
    try {
      const haltRow = [...document.querySelectorAll<HTMLElement>('.rl-settings__row')].find((r) =>
        r.textContent?.includes('Halt')
      );
      if (!haltRow) throw new Error('no Halt row');
      haltRow.querySelector<HTMLButtonElement>('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(haltRow.querySelector('kbd')?.textContent).toBe('press a key…');

      // A captured, unbound key: rebinds, does not leak, does not resume.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }));
      expect(seen).toEqual([]);
      expect(d.onResume).not.toHaveBeenCalled();
      expect(document.querySelector('.rl-pause')).not.toBeNull();
      expect(bindings.halt).toBe('j');

      // Arm a second capture and cancel it with Escape: only the capture is
      // cancelled -- the pause menu stays open and does not resume.
      haltRow.querySelector<HTMLButtonElement>('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(haltRow.querySelector('kbd')?.textContent).toBe('press a key…');
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(haltRow.querySelector('kbd')?.textContent).toBe('J'); // reverted to the rebind above, not re-captured
      expect(seen).toEqual([]);
      expect(d.onResume).not.toHaveBeenCalled();
      expect(document.querySelector('.rl-pause')).not.toBeNull();
    } finally {
      window.removeEventListener('keydown', gameVerbListener);
    }
  });

  // Fix round 1 -- the Escape race. `main.ts`'s real keydown listener is the
  // OLDEST bubble listener on `window` (registered once at boot, long before
  // any dialog exists), so on a bare Escape it used to run BEFORE any
  // dialog's own Escape handler and act on its own idea of what Escape means
  // -- see `isDialogOpen`'s own header in confirm.ts. `gameKeydown` below is
  // a stand-in for the FIXED shape -- `case 'pause'` is reached only when
  // `!isDialogOpen()` (folded into `escapeTarget`), then
  // `if (escapeOpensPause({ paused, missionEnded, matchOver })) pause();`
  // (N1b task 10 added `matchOver`, the versus match-over panel) -- and it
  // calls the real `escapeOpensPause`, registered before the pause menu
  // opens, exactly like the real one.
  //
  // Minor 16 (final review): this stand-in used to carry only the
  // `isDialogOpen()` third of that condition, so it mirrored one clause of
  // three and the comment above overstated it. `paused` and `missionEnded` are
  // real local state here now, and `paused` is driven by the menu's own
  // `onResume` the way `bootBattlefield`'s is -- so an Escape that reaches the
  // game while the menu is already up is refused for the same two reasons the
  // real handler refuses it. Each reason alone is enough, so a mutation that
  // drops one stays green here; dropping both (`isDialogOpen()` and the
  // `paused` input) turns this red. `missionEnded` and `matchOver` are pinned
  // by `escapeOpensPause`'s own tests (`net/room-pause.test.ts`).
  it('the game only OPENS the pause menu: Escape belongs to whichever dialog is open, so cancelling a stacked confirm neither resumes the game nor leaks to it', async () => {
    const d = deps();
    const spy = vi.fn();
    let paused = false;
    const missionEnded = false;
    const matchOver = false;
    d.onResume.mockImplementation(() => {
      paused = false;
    });
    const gameKeydown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !isDialogOpen() && escapeOpensPause({ paused, missionEnded, matchOver })) spy();
    };
    window.addEventListener('keydown', gameKeydown);
    try {
      pauseMenu(document.body, d);
      paused = true;
      (document.querySelector('.rl-pause button[data-act="restart"]') as HTMLButtonElement).click();
      expect(d.onRestart).toHaveBeenCalledTimes(1);
      // main.ts's real onRestart opens exactly this, stacked over the pause modal.
      const p = confirmDialog(document.body, { title: 'Restart the mission?', body: 'b', confirm: 'Restart', danger: true }).answer;

      // Escape cancels the CONFIRM -- the pause menu underneath is untouched,
      // the game never sees it (a dialog was open throughout), and the pause
      // menu does not resume out from under it.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await expect(p).resolves.toBe(false);
      expect(document.querySelector('.rl-confirm')).toBeNull();
      expect(document.querySelector('.rl-pause')).not.toBeNull();
      expect(d.onResume).not.toHaveBeenCalled();
      expect(spy).not.toHaveBeenCalled();

      // Escape again, now that only the pause menu itself is open: THIS one resumes.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(d.onResume).toHaveBeenCalledTimes(1);
      expect(document.querySelector('.rl-pause')).toBeNull();
    } finally {
      window.removeEventListener('keydown', gameKeydown);
    }
  });

  it('a bare confirmDialog (the HUD leave button, no pause menu involved) does not spuriously reach the game handler on Escape', async () => {
    const spy = vi.fn();
    const gameKeydown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !isDialogOpen()) spy();
    };
    window.addEventListener('keydown', gameKeydown);
    try {
      const p = confirmDialog(document.body, { title: 'Leave the mission?', body: 'b', confirm: 'Leave', danger: true }).answer;
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await expect(p).resolves.toBe(false);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', gameKeydown);
    }
  });

  // I1 (final review). Both modals deliberately let Tab through their OWN
  // capture guard -- and `main.ts` binds Tab to `cycleChips`, so before the
  // handler-wide guard a Tab pressed in the pause menu ran
  // `hud.cycleChipFocus()`, moved the lime focus frame along the HUD chips
  // BEHIND the modal, and then `preventDefault()`ed the very focus move the
  // dialog had passed Tab through for.
  //
  // `gameKeydown` mirrors `main.ts`'s handler exactly: `resolveKey`, then the
  // one guard, then the `cycleChips` case -- and it imports
  // `passesThroughModal` rather than restating it, so a mutation of the real
  // predicate turns this red. Both directions were falsified by hand: forcing
  // it to `true` lets Tab through and fails the first half; forcing it to
  // `false` blocks the pan and fails the second.
  //
  // jsdom implements no Tab traversal, so `document.activeElement` cannot say
  // whether focus MOVED by itself. Task 8: it no longer has to -- `focusTrap`
  // is a JS-implemented trap, not a reliance on the browser's own traversal,
  // and it calls `preventDefault()` itself whenever it moves focus (which it
  // always can here: the panel has several focusable controls). So
  // `defaultPrevented` now reads TRUE for the modal's own trap claiming the
  // key, which is a different claimant from the game's `cycleChipFocus` but
  // the same reading this test always took: whichever code preempted the
  // browser's default action.
  it('Tab does not reach the game through the open modal, while a pan key still does', () => {
    const bindings = bindingsFrom({});
    const d = deps();
    d.isPanKey = (ev: KeyboardEvent) => passesThroughModal(resolveKey(bindings, ev));
    const cycleChipFocus = vi.fn(() => true);
    const acted: string[] = [];
    const gameKeydown = (ev: KeyboardEvent): void => {
      const action = resolveKey(bindings, ev);
      if (isDialogOpen() && !passesThroughModal(action)) return;
      if (action === 'cycleChips') {
        if (cycleChipFocus()) ev.preventDefault();
        return;
      }
      if (action !== null) acted.push(action);
    };
    window.addEventListener('keydown', gameKeydown);
    try {
      // Negative control first, with nothing open: Tab IS the game's key.
      const before = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      document.body.dispatchEvent(before);
      expect(cycleChipFocus).toHaveBeenCalledTimes(1);
      expect(before.defaultPrevented).toBe(true);

      pauseMenu(document.body, d);
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      document.body.dispatchEvent(tab);
      expect(cycleChipFocus).toHaveBeenCalledTimes(1); // still 1: the modal's Tab is the modal's
      expect(tab.defaultPrevented).toBe(true); // claimed by focusTrap, not the game
      expect(document.activeElement?.closest('.rl-pause')).not.toBeNull();

      // A game verb the modal passes NOTHING of: blocked twice over.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
      expect(acted).toEqual([]);

      // ...but the camera still pans, which is the pause menu's own deliberate
      // exemption (`isPanKey`) and the only thing `passesThroughModal` allows.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true }));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      expect(acted).toEqual(['panUp', 'panRight']);
    } finally {
      window.removeEventListener('keydown', gameKeydown);
    }
  });

  // D18 (GH-464): the feedback form puts a text field INSIDE this modal, and the
  // pan exemption above let every w/a/s/d typed into it through to the game --
  // measured on the design branch: the textarea got every character and the
  // camera still moved from (4, 23) to (15.2, 12.5). A focused text field now
  // owns every key but Escape and Tab. `gameKeydown` is the same stand-in as
  // above, panning a camera the way `main.ts`'s `keys` set does.
  it('typing in a text field inside the modal never pans the camera (D18)', () => {
    const bindings = bindingsFrom({});
    const d = deps();
    d.isPanKey = (ev: KeyboardEvent) => passesThroughModal(resolveKey(bindings, ev));
    const camera = { x: 4, y: 23 };
    const acted: string[] = [];
    const gameKeydown = (ev: KeyboardEvent): void => {
      const action = resolveKey(bindings, ev);
      if (isDialogOpen() && !passesThroughModal(action)) return;
      if (action === 'panRight') camera.x += 1;
      if (action === 'panLeft') camera.x -= 1;
      if (action === 'panUp') camera.y -= 1;
      if (action === 'panDown') camera.y += 1;
      if (action !== null) acted.push(action);
    };
    window.addEventListener('keydown', gameKeydown);
    try {
      pauseMenu(document.body, d);
      const panel = document.querySelector<HTMLElement>('.rl-pause__panel');
      if (!panel) throw new Error('no panel');
      const field = document.createElement('textarea');
      panel.appendChild(field);
      field.focus();
      for (const key of [...'the squad would not hold the wadi when asked', 'ArrowLeft', 'Enter']) {
        const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        field.dispatchEvent(ev);
        // The field's own default action (the character, the newline, the
        // caret move) is never cancelled.
        expect(ev.defaultPrevented).toBe(false);
      }
      expect(camera).toEqual({ x: 4, y: 23 });
      expect(acted).toEqual([]);
      // Control: the same key from outside a field still pans (the exemption
      // above is untouched).
      document.querySelector<HTMLElement>('.rl-pause [data-act="resume"]')?.focus();
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }));
      expect(camera.x).toBe(5);
      // ...and Escape from inside the field still closes the menu.
      field.focus();
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(d.onResume).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', gameKeydown);
    }
  });

  // Task 8 (M4): a synthetic Tab never moves focus in jsdom by itself, so a
  // test that presses Tab once and asserts "focus is still inside the modal"
  // proves nothing -- that would already be true with no trap at all, since
  // nothing native or scripted moves focus off Resume (focused at mount).
  // The WRAP is the one thing only a real trap can produce: focus the last
  // focusable, Tab, expect the first; Shift+Tab from the first, expect the
  // last.
  it('traps Tab: wraps from the last focusable back to the first, and Shift+Tab the other way', () => {
    const d = deps();
    pauseMenu(document.body, d);
    const dlg = document.querySelector<HTMLElement>('.rl-pause');
    if (!dlg) throw new Error('no .rl-pause');
    const focusables = [
      ...dlg.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ),
    ];
    expect(focusables.length).toBeGreaterThan(1);
    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    last.focus();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(first);

    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    );
    expect(document.activeElement).toBe(last);
  });

  // The same guard, over a bare confirm rather than the pause menu -- where
  // the pan exemption does NOT apply, because `confirm.ts` stops pan keys in
  // the capture phase (a player answering "leave the mission?" is not looking
  // around). Two independent reasons to refuse, and the test proves the outer
  // one by reading the game's own record rather than the dialog's.
  it('a game verb pressed under a bare confirm reaches no action', () => {
    const bindings = bindingsFrom({});
    const acted: string[] = [];
    const gameKeydown = (ev: KeyboardEvent): void => {
      const action = resolveKey(bindings, ev);
      if (isDialogOpen() && !passesThroughModal(action)) return;
      if (action !== null) acted.push(action);
    };
    window.addEventListener('keydown', gameKeydown);
    try {
      void confirmDialog(document.body, { title: 'Leave the mission?', body: 'b', confirm: 'Leave', danger: true });
      for (const key of ['h', 'f', 'o', 'g', 'u', 'b', 'm', 'Tab']) {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      }
      expect(acted).toEqual([]);
    } finally {
      window.removeEventListener('keydown', gameKeydown);
    }
  });

  // Task 6 (R-7: one component, three mounts): the Objectives tab is not this
  // module's own list any more -- it is the SAME `objectivesPanel` the
  // in-mission tracker and the briefing mount, so a reward line and the
  // `.rl-obj` row shape appear here for free rather than needing a second
  // implementation.
  it('the Objectives tab is the shared panel, with rewards on the secondaries', () => {
    pauseMenu(document.body, {
      ...deps(),
      objectives: () => [
        { id: 'a', text: 'Take it', primary: true, carries: false, status: 'active' as const },
        { id: 'd', text: 'Mark the cache', primary: false, carries: true, status: 'active' as const },
      ],
      paysCredits: true,
    });
    expect(document.body.querySelectorAll('.rl-obj')).toHaveLength(2);
    expect(document.body.querySelector('.rl-obj[data-id="d"] .rl-obj__reward')?.textContent).toContain('40');
    expect(document.body.querySelector('.rl-pause__list')).toBeNull(); // the old <ol> is gone
  });
});

describe('pauseMenu feedback tab (GH-464)', () => {
  const fbDeps = () => ({
    who: { tester: 'dana', anonymous: false },
    build: '0.122.0',
    picture: vi.fn(async () => null),
    send: vi.fn(async () => ({ kind: 'dry-run' as const })),
    storage: null,
  });

  it('has no Feedback tab unless the gate passed one', () => {
    pauseMenu(document.body, deps());
    expect(document.querySelector('.rl-pause__tabs [data-tab="feedback"]')).toBeNull();
  });

  it('mounts the form on first open -- taking the picture then, once -- and keeps it', () => {
    const fb = fbDeps();
    pauseMenu(document.body, { ...deps(), feedback: fb });
    const tab = document.querySelector<HTMLButtonElement>('.rl-pause__tabs [data-tab="feedback"]');
    expect(tab?.textContent).toBe('Feedback');
    expect(document.querySelector('.rl-feedback')).toBeNull();
    expect(fb.picture).not.toHaveBeenCalled();
    tab?.click();
    expect(document.querySelector('.rl-feedback')).not.toBeNull();
    expect(tab?.dataset.on).toBe('1');
    expect(document.activeElement?.classList.contains('rl-feedback__kind')).toBe(true);
    document.querySelector<HTMLButtonElement>('.rl-pause__tabs [data-tab="objectives"]')?.click();
    tab?.click();
    expect(fb.picture).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.rl-feedback')).toHaveLength(1);
  });

  it('Cancel goes back to Objectives and leaves the game paused; Back to the game resumes', () => {
    const d = { ...deps(), feedback: fbDeps() };
    pauseMenu(document.body, d);
    document.querySelector<HTMLButtonElement>('.rl-pause__tabs [data-tab="feedback"]')?.click();
    document.querySelector<HTMLButtonElement>('.rl-feedback__cancel')?.click();
    expect(document.querySelector<HTMLElement>('.rl-pause__feedback')?.hidden).toBe(true);
    expect(d.onResume).not.toHaveBeenCalled();
  });

  // N1b task 11 (R-B13): a desync's Report opens the menu ON the Feedback tab.
  // Absent, the menu opens on Objectives exactly as before (the test above).
  it('openOn: feedback opens straight onto the Feedback tab, the form focused', () => {
    const fb = fbDeps();
    pauseMenu(document.body, { ...deps(), feedback: fb, openOn: 'feedback' });
    const tab = document.querySelector<HTMLButtonElement>('.rl-pause__tabs [data-tab="feedback"]');
    expect(tab?.dataset.on).toBe('1');
    expect(document.querySelector<HTMLElement>('.rl-pause__feedback')?.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('.rl-pause .rl-obj-panel')?.hidden).toBe(true);
    expect(document.querySelector('.rl-feedback')).not.toBeNull();
    expect(fb.picture).toHaveBeenCalledTimes(1);
    expect(document.activeElement?.classList.contains('rl-feedback__kind')).toBe(true);
  });

  it('openOn: feedback with no Feedback tab offered opens on Objectives, as without it', () => {
    pauseMenu(document.body, { ...deps(), openOn: 'feedback' });
    expect(document.querySelector('.rl-feedback')).toBeNull();
    expect(document.querySelector<HTMLButtonElement>('.rl-pause__tabs [data-tab="objectives"]')?.dataset.on).toBe('1');
    expect(document.activeElement?.textContent).toBe('Resume');
  });

  it('closing the menu disposes the form: its key listener comes off with it', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const m = pauseMenu(document.body, { ...deps(), feedback: fbDeps() });
    document.querySelector<HTMLButtonElement>('.rl-pause__tabs [data-tab="feedback"]')?.click();
    const keyAdds = add.mock.calls.filter((c) => c[0] === 'keydown');
    m.close();
    for (const [type, fn, opt] of keyAdds) {
      expect(remove.mock.calls.some((c) => c[0] === type && c[1] === fn && c[2] === opt)).toBe(true);
    }
    expect(document.querySelector('.rl-feedback')).toBeNull();
    add.mockRestore();
    remove.mockRestore();
  });
});


// N1b task 8 (spec §3.2.5): in a room there is no local pause and no leaving
// one seat's world -- Quit becomes a confirmed Surrender. Single-player keeps
// main's exact action row, asserted as a LIST so an extra button fails too.
describe('pauseMenu in a room', () => {
  const acts = (): (string | undefined)[] =>
    [...document.querySelectorAll<HTMLElement>('.rl-pause__actions button')].map((b) => b.dataset.act);

  it('without onSurrender the action row is exactly main\'s: resume, restart, settings, quit', () => {
    pauseMenu(document.body, deps());
    expect(acts()).toEqual(['resume', 'restart', 'settings', 'quit']);
    expect(document.querySelector('.rl-pause__note')).toBeNull();
  });

  // L-3 fix: a finished match's Quit (reachable via the desync Report) says what it does.
  it('a quitLabel replaces the Quit button\'s words; absent, it reads "Quit to campaign" as before', () => {
    pauseMenu(document.body, deps());
    const quit = (): HTMLElement => document.querySelector<HTMLElement>('.rl-pause button[data-act="quit"]')!;
    expect(quit().textContent).toBe('Quit to campaign');
    document.body.innerHTML = '';
    pauseMenu(document.body, { ...deps(), quitLabel: 'Leave the match' });
    expect(quit().textContent).toBe('Leave the match');
    expect(document.querySelector('.rl-pause')!.textContent).not.toContain('Quit to campaign');
  });

  it('with onSurrender there is a Surrender button and no Quit; it hands off to the caller and leaves the menu up', () => {
    const { onRestart: _drop, ...rest } = deps();
    void _drop;
    const onSurrender = vi.fn();
    const d = { ...rest, onSurrender };
    pauseMenu(document.body, d);
    expect(acts()).toEqual(['resume', 'settings', 'surrender']);
    const btn = document.querySelector<HTMLButtonElement>('.rl-pause button[data-act="surrender"]');
    expect(btn?.textContent).toBe('Surrender');
    btn?.click();
    expect(onSurrender).toHaveBeenCalledTimes(1);
    expect(d.onQuit).not.toHaveBeenCalled();
    expect(d.onResume).not.toHaveBeenCalled();
    expect(document.querySelector('.rl-pause')).not.toBeNull();
  });

  // GH-2911: Report the other player is drawn only when the caller passes `onReport`, which it does in a PUBLIC match only.
  it('with onReport (a public match) there is a Report button after Surrender, handed to the caller with the menu left up; without it, none', () => {
    const { onRestart: _drop, ...rest } = deps();
    void _drop;
    pauseMenu(document.body, { ...rest, onSurrender: vi.fn() });
    expect(acts()).toEqual(['resume', 'settings', 'surrender']);
    document.body.innerHTML = '';
    const onReport = vi.fn();
    const d = { ...rest, onSurrender: vi.fn(), onReport };
    pauseMenu(document.body, d);
    expect(acts()).toEqual(['resume', 'settings', 'surrender', 'report']);
    const btn = document.querySelector<HTMLButtonElement>('.rl-pause button[data-act="report"]');
    expect(btn?.textContent).toBe('Report player');
    btn?.click();
    expect(onReport).toHaveBeenCalledTimes(1);
    expect(d.onResume).not.toHaveBeenCalled();
    expect(document.querySelector('.rl-pause')).not.toBeNull();
  });

  // GH-2249 (GH-2920 part 2): one report per match. The menu repaints live, and lets go on close.
  it('while a report is on its way Report is disabled, once stored it says sent, live; and it opens nothing then', () => {
    const { onRestart: _drop, ...rest } = deps();
    void _drop;
    const state = reportOnce();
    const onReport = vi.fn();
    pauseMenu(document.body, { ...rest, onSurrender: vi.fn(), onReport, reportState: state });
    const btn = document.querySelector<HTMLButtonElement>('.rl-pause button[data-act="report"]');
    expect([btn?.disabled, btn?.textContent]).toEqual([false, t('report.open')]);
    state.begin();
    expect([btn?.disabled, btn?.textContent]).toEqual([true, t('report.open')]);
    state.settle(false);
    expect(btn?.disabled).toBe(false);
    state.begin();
    state.settle(true);
    expect([btn?.disabled, btn?.textContent]).toEqual([true, t('report.done')]);
    btn?.dispatchEvent(new MouseEvent('click'));
    expect(onReport).not.toHaveBeenCalled();
  });

  it('a menu opened after the report was sent draws Report sent at once, and closing it releases its listener', () => {
    const { onRestart: _drop, ...rest } = deps();
    void _drop;
    const state = reportOnce();
    state.begin();
    state.settle(true);
    const unwatch = vi.fn();
    vi.spyOn(state, 'onChange').mockReturnValue(unwatch);
    const menu = pauseMenu(document.body, { ...rest, onSurrender: vi.fn(), onReport: vi.fn(), reportState: state });
    const btn = document.querySelector<HTMLButtonElement>('.rl-pause button[data-act="report"]');
    expect([btn?.disabled, btn?.textContent]).toEqual([true, t('report.done')]);
    expect(unwatch).not.toHaveBeenCalled();
    menu.close();
    expect(unwatch).toHaveBeenCalledTimes(1);
  });

  it('pauseNote is a line of text under the title, ahead of the tabs', () => {
    pauseMenu(document.body, { ...deps(), pauseNote: 'No pauses left: the match keeps running <b>x</b>' });
    const note = document.querySelector<HTMLElement>('.rl-pause__note');
    expect(note?.textContent).toBe('No pauses left: the match keeps running <b>x</b>');
    expect(note?.querySelector('b')).toBeNull();
    expect(note?.nextElementSibling?.classList.contains('rl-pause__tabs')).toBe(true);
  });
});

// The settings panel's chunk loads on demand. The mock holds the module back
// until a test releases it, which is the only way to act between the click and
// the chunk's arrival.
const gate = vi.hoisted(() => ({
  release: (): void => {},
  wait: Promise.resolve(),
  // Resolves when the held factory has produced the real module: the point after which a mount, if one is coming, can happen.
  loaded: Promise.resolve(),
  markLoaded: (): void => {},
  fail: false,
  loads: 0,
}));

describe('pauseMenu settings panel loads on demand', () => {
  afterEach(() => {
    vi.doUnmock('./settings-panel');
  });
  const held = async (): Promise<typeof import('./pause')> => {
    vi.resetModules();
    vi.doMock('./settings-panel', async (orig: () => Promise<unknown>) => {
      gate.loads += 1;
      await gate.wait;
      if (gate.fail) throw new Error('chunk gone');
      const mod = await orig();
      gate.markLoaded();
      return mod;
    });
    gate.fail = false;
    gate.loads = 0;
    gate.wait = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    gate.loaded = new Promise<void>((resolve) => {
      gate.markLoaded = resolve;
    });
    return import('./pause');
  };
  const settingsBtn = (): HTMLButtonElement =>
    document.querySelector('.rl-pause button[data-act="settings"]') as HTMLButtonElement;
  const flush = async (): Promise<void> => {
    await new Promise<void>((resolve) => setTimeout(resolve, 60));
  };

  it('a menu closed while the chunk loads never mounts the panel', async () => {
    const mod = await held();
    const handle = mod.pauseMenu(document.body, deps());
    const pane = document.querySelector('.rl-pause__settings') as HTMLElement;
    settingsBtn().click();
    handle.close();
    gate.release();
    // Wait for the chunk to FINISH loading, then one macrotask for the import's continuation: a fixed sleep passes the negative
    // check below whenever the load is slower than the sleep, even with the closed guard gone.
    await gate.loaded;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(gate.loads).toBe(1);
    expect(pane.querySelector('.rl-settings')).toBeNull();
    expect(document.querySelector('.rl-pause')).toBeNull();
  });
  it('a double click mounts one panel and asks for one chunk', async () => {
    const mod = await held();
    mod.pauseMenu(document.body, deps());
    settingsBtn().click();
    settingsBtn().click();
    (document.querySelector('.rl-pause button[data-tab="settings"]') as HTMLButtonElement).click();
    gate.release();
    await vi.waitFor(() => expect(document.querySelector('.rl-settings')).not.toBeNull());
    await flush();
    expect(document.querySelectorAll('.rl-pause .rl-settings')).toHaveLength(1);
    expect(gate.loads).toBe(1);
  });
  it('a chunk that fails twice leaves the menu usable and rejects nothing', async () => {
    const mod = await held();
    gate.fail = true;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const d = deps();
    mod.pauseMenu(document.body, d);
    settingsBtn().click();
    gate.release();
    await vi.waitFor(() => expect(err).toHaveBeenCalled(), { timeout: 3000 });
    await flush();
    process.off('unhandledRejection', unhandled);
    err.mockRestore();
    expect(unhandled).not.toHaveBeenCalled();
    expect(document.querySelector('.rl-settings')).toBeNull();
    (document.querySelector('.rl-pause button[data-act="resume"]') as HTMLButtonElement).click();
    expect(d.onResume).toHaveBeenCalledTimes(1);
  });
});

// GH-1393 slice 2: Save and quit.
describe('pauseMenu: Save and quit', () => {
  const saveBtn = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>('[data-act="save"]');
  const msg = (): HTMLElement | null => document.querySelector('.rl-pause__save-msg');
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  it('is offered only when the caller can save: no onSave, no button and no line', () => {
    pauseMenu(document.body, deps());
    expect(saveBtn()).toBeNull();
    expect(msg()).toBeNull();
  });

  it('is labelled by the catalogue and sits between Settings and Quit', () => {
    pauseMenu(document.body, { ...deps(), onSave: vi.fn().mockResolvedValue(null) });
    expect(saveBtn()?.textContent).toBe('Save and quit');
    const order = [...document.querySelectorAll<HTMLElement>('.rl-pause__actions [data-act]')].map((b) => b.dataset.act);
    expect(order).toEqual(['resume', 'restart', 'settings', 'save', 'quit']);
  });

  it('a refused save shows the caller\'s line, leaves the menu open, and re-enables the button', async () => {
    const onSave = vi.fn().mockResolvedValue('This browser would not keep the save.');
    const d = { ...deps(), onSave };
    pauseMenu(document.body, d);
    saveBtn()!.click();
    expect(saveBtn()!.disabled).toBe(true); // busy
    expect(msg()?.textContent).toBe('Saving…');
    await flush();
    expect(msg()?.textContent).toBe('This browser would not keep the save.');
    expect(msg()?.dataset.tone).toBe('bad');
    expect(saveBtn()!.disabled).toBe(false);
    expect(document.querySelector('.rl-pause')).not.toBeNull();
    expect(d.onResume).not.toHaveBeenCalled();
    expect(d.onQuit).not.toHaveBeenCalled();
  });

  it('a save the player declined to make (it would replace another mission\'s) is a plain line, not a failure, and the menu stays', async () => {
    const d = { ...deps(), onSave: vi.fn().mockResolvedValue({ declined: true }) };
    pauseMenu(document.body, d);
    saveBtn()!.click();
    await flush();
    expect(msg()?.textContent).toBe('Not saved. Your earlier saved game is unchanged.');
    expect(msg()?.dataset.tone).toBeUndefined();
    expect(saveBtn()!.disabled).toBe(false);
    expect(document.querySelector('.rl-pause')).not.toBeNull();
    expect(d.onQuit).not.toHaveBeenCalled();
  });

  it('a save that is kept leaves the line empty (the caller is already on its way out)', async () => {
    pauseMenu(document.body, { ...deps(), onSave: vi.fn().mockResolvedValue(null) });
    saveBtn()!.click();
    await flush();
    expect(msg()?.textContent).toBe('');
    expect(msg()?.dataset.tone).toBeUndefined();
  });

  it('a save that throws is worded, not left silent', async () => {
    pauseMenu(document.body, { ...deps(), onSave: vi.fn().mockRejectedValue(new Error('boom')) });
    saveBtn()!.click();
    await flush();
    expect(msg()?.textContent).toBe('The mission could not be saved. It is still running; try again.');
    expect(saveBtn()!.disabled).toBe(false);
  });

  it('a second click while it writes is ignored', async () => {
    let release: (v: string | null) => void = () => {};
    const onSave = vi.fn(() => new Promise<string | null>((r) => { release = r; }));
    pauseMenu(document.body, { ...deps(), onSave });
    saveBtn()!.click();
    saveBtn()!.click();
    expect(onSave).toHaveBeenCalledTimes(1);
    release(null);
    await flush();
  });

  it('the menu closed while it wrote: the late answer touches nothing', async () => {
    let release: (v: string | null) => void = () => {};
    pauseMenu(document.body, { ...deps(), onSave: () => new Promise<string | null>((r) => { release = r; }) });
    const b = saveBtn()!;
    const line = msg()!;
    b.click();
    document.querySelector<HTMLButtonElement>('[data-act="resume"]')!.click(); // finish()
    release('late refusal');
    await flush();
    expect(line.textContent).toBe('Saving…'); // not overwritten: the menu was gone
  });
});

describe('the doctrine you picked (GH-3305)', () => {
  it('is named under the title, in the lead\'s words', () => {
    pauseMenu(document.body, { ...deps(), doctrine: 'Armour' });
    expect(document.querySelector('.rl-pause__doctrine')!.textContent).toBe('Your doctrine Armour');
  });

  it('adds nothing when there is no pick', () => {
    pauseMenu(document.body, deps());
    expect(document.querySelector('.rl-pause__doctrine')).toBeNull();
  });
});
