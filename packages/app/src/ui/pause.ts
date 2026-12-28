// packages/app/src/ui/pause.ts
/**
 * Escape's target while a battlefield is running: a modal over a world that
 * keeps drawing while the sim stops (`shell/clock.ts`'s `paused` input is
 * what actually stops it -- this module only decides when that flag is set).
 * Lists the mission's objectives, mounts the settings table (Task 4) inside
 * itself so a rebind or a volume change does not cost the player their
 * attempt, and hands Restart/Quit to the caller rather than acting on them
 * directly -- `bootBattlefield` wraps both in `confirmDialog` before doing
 * anything destructive, exactly as the strip's own "leave" button already
 * does.
 *
 * Mirrors `confirm.ts`'s modal skeleton on purpose: the scrim, `role=dialog`
 * + `aria-modal`, opener focus captured and restored, a bubble-phase
 * `keydown` for Escape and a capture-phase guard that `stopPropagation()`s
 * everything but Escape/Enter/Tab -- plus one exemption confirm.ts has no
 * need for, the pan keys (`deps.isPanKey`, see `onCaptureKey` below). See
 * that file's own header for why the guard is capture-phase (it has to run
 * before `main.ts`'s bubble-phase game listener, which is registered once at
 * boot) and why Escape/Enter/Tab pass through untouched (Escape is this
 * dialog's own cancel, Enter activates a focused button, and Tab is
 * `focusTrap`'s job now, not this guard's -- see the trap installed right
 * after the panel is built, below).
 *
 * Fix round 1: `main.ts`'s bubble-phase game listener is the OLDEST one on
 * `window`, so it used to run BEFORE any dialog's own Escape handler and act
 * on Escape regardless of what was open -- opening this menu under a confirm
 * the HUD's "Leave the mission?" button had raised, or resuming the game
 * (and tearing this menu down) while the player was only cancelling a
 * "Restart the mission?" confirm stacked on top of it. The fix lives in
 * `main.ts`, not here: the game handler now only OPENS this menu, and only
 * when `!isDialogOpen()` (`ui/confirm.ts`) and the mission has not ended --
 * it never resumes. Resuming stays exclusively this module's own job (the
 * bubble `onKey` below and the Resume button), which is what makes it safe
 * for the game handler to stop trying.
 *
 * Two stacking cases fall out of reusing the same `window`-level, capture-vs-
 * bubble pattern everywhere, and both are exercised in `pause.test.ts` rather
 * than assumed:
 *
 * A `confirmDialog` opened from Restart/Quit registers its OWN capture guard
 * and bubble Escape handler AFTER this module's, on the same `window`. A
 * game-verb key is still swallowed either way -- both guards independently
 * `stopPropagation()` it, and calling `stopPropagation()` from an EARLIER
 * capture listener does not stop a LATER one on the same node from also
 * running (only `stopImmediatePropagation()` does that), so late
 * registration is never a problem there. Escape is the case that needs care:
 * this module's own bubble Escape listener is registered FIRST (at mount)
 * and same-node bubble listeners fire in REGISTRATION order, so without a
 * check it would resume the game out from under a confirm still asking "are
 * you sure". The fix is local -- `onKey` below no-ops while a `.rl-confirm`
 * is present, which is exactly as long as a confirm opened on top of this
 * menu is open.
 *
 * The settings table's Controls section (Task 5, `settings-keymap.ts`) arms
 * a ONE-SHOT capture-phase listener on "Change" that is registered LATER
 * still (when the button is clicked) and calls `stopImmediatePropagation()`
 * unconditionally, before it even looks at which key landed. Because capture
 * always finishes before bubble begins in a single dispatch, that listener
 * wins outright: a captured key never reaches this module's own bubble
 * Escape handler (or the game) at all, and Escape while a capture is pending
 * cancels only the capture -- `settings-keymap.ts`'s own `capture` already
 * calls `stopPropagation`/`stopImmediatePropagation` before branching on
 * `ev.key === 'Escape'`, so nothing needed to change there.
 */
import type { ReportState } from '../feedback/report-once';
import { t } from '../i18n/t';
import { isTextEntry } from '../input/keymap';
import type { Disposer } from '../shell/router';
import { feedbackForm, type FeedbackForm, type FeedbackFormDeps } from './feedback-form';
import { focusTrap } from './focus-trap';
import { objectivesPanel, type ObjectiveRow } from './objectives';
import { panel } from './panel';
import { importWithRetry } from '../shell/chunk';
import type { SettingsDeps } from './settings-panel';

/** What Save and quit came to: null (kept, and on its way out), a refusal line, or `{ declined: true }` (the player would not replace another mission's save). */
export type SaveOutcome = string | null | { declined: true };

export interface PauseDeps {
  /** `MissionRuntime.objectiveList`'s own shape -- a structural superset of
   *  `ObjectiveRow`, so it is passed straight through with no adapter. Task 6
   *  widened this from a narrowed `{ text, primary, status }[]`: the tab now
   *  mounts the SAME shared panel `objectives.ts` builds (R-7, one component,
   *  three mounts) rather than its own `<ol>`, and that panel wants `id` (for
   *  its own row keys) and `carries` (to know which secondaries to name a
   *  reward for) too. */
  objectives(): readonly ObjectiveRow[];
  /** Whether this mission pays credits at all -- threaded straight through to
   *  the shared panel's own `paysCredits` (see `objective-reward.ts`'s own
   *  header for why that is a caller-supplied boolean rather than something
   *  this module derives). */
  paysCredits: boolean;
  onResume(): void;
  /** The caller confirms before actually restarting. Absent means there is no
   *  Restart at all: a net room (N0) cannot restart one seat's world, and a
   *  re-navigation would silently open a second room and strand the other
   *  seat. */
  onRestart?: () => void;
  /**
   * GH-1393: Save and quit. Present only for a mission that can be saved (a campaign mission with a ledger, not the tutorial, a sandbox or a
   * match). Resolves to null when the mission was saved AND read back, in which case the caller leaves; to `{ declined: true }` when another
   * mission's save was in the slot and the player would not replace it; otherwise to the line to show: the
   * menu stays open and the mission is not left, so a refused write costs the player nothing. The words are the caller's (`t()` keys), never a
   * reason code.
   */
  onSave?: () => Promise<SaveOutcome>;
  /** The caller confirms before actually leaving. Not offered when
   *  `onSurrender` is: in a room the way out is surrendering. */
  onQuit(): void;
  /** The Quit button's words, when the caller has better than the campaign's
   *  (a finished match, N1b L-3 fix). Absent, `pause.quit` as always. */
  quitLabel?: string;
  /** A match (N1b task 8, spec §3.2.5): present only in a room, where Quit
   *  becomes Surrender -- a `data-act="surrender"` button in Quit's place, and
   *  no Quit at all. The caller confirms before surrendering. Absent, the
   *  menu is exactly single-player's. */
  onSurrender?: () => void;
  /** GH-2911: Report the other player. Present only in a PUBLIC match (`net/report-target.ts`); the caller opens the report dialog
   *  (`report-dialog.ts`) over this menu, which stays open under it. Absent, no Report button is drawn. */
  onReport?: () => void;
  /** GH-2249 (GH-2920 part 2): one report per match. While one is on its way the Report button is disabled; once sent it says so, live. */
  reportState?: ReportState;
  /** A line under the title, as text -- in a room, "No pauses left: the
   *  match keeps running" when this seat's pause was not taken. */
  pauseNote?: string;
  /** GH-3305: the name of the doctrine this seat picked, drawn under the title. Absent in every match without a pick. */
  doctrine?: string;
  settings: SettingsDeps;
  build: string;
  /** Is this physical keydown currently bound to a pan action? Fix round 1:
   *  `bootBattlefield` supplies this from its live `bindings` through
   *  `input/keymap.ts`'s `resolveKey`, so a rebind is honoured immediately --
   *  a hardcoded WASD/arrow set (what this shipped with first) stays wrong
   *  the moment a player moves one of those four letters onto something
   *  else. See `onCaptureKey` below for why panning is exempted from the
   *  capture guard at all. */
  isPanKey(ev: KeyboardEvent): boolean;
  /** The Feedback tab (GH-464), present only when `feedbackShown` said so
   *  (`feedback/gate.ts`). Its Back is Resume and its Cancel returns to
   *  Objectives, so the menu supplies both. */
  feedback?: Omit<FeedbackFormDeps, 'source' | 'onBack' | 'onCancel'>;
  /** Open on the Feedback tab rather than Objectives (N1b task 11: a desync's
   *  Report, whose text is already in the draft). Ignored when there is no
   *  Feedback tab. Absent, the menu opens exactly as it always has. */
  openOn?: 'feedback';
}

type Tab = 'objectives' | 'settings' | 'feedback';

function actionButton(label: string, act: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'rl-btn';
  b.dataset.act = act;
  b.textContent = label;
  return b;
}

/**
 * Mounts the pause modal under `host`. Unlike `confirmDialog`, this does not
 * resolve a promise: Resume and Escape close it and call `deps.onResume()`
 * themselves (so a caller never has to remember to), while Restart/Settings/
 * Quit hand off to the caller and leave the menu open -- the caller decides
 * whether a confirm, a settings mount, or nothing else happens next.
 */
export function pauseMenu(host: HTMLElement, deps: PauseDeps): { close: Disposer } {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const scrim = document.createElement('div');
  scrim.className = 'rl-pause';
  scrim.setAttribute('role', 'dialog');
  scrim.setAttribute('aria-modal', 'true');

  const p = panel({ rank: 'inspect', title: t('pause.title') });
  p.el.classList.add('rl-pause__panel');
  // Installed here, before a single row of body content exists: it queries
  // `p.el` for its own focusable descendants at KEYPRESS time, not now, so
  // the tabs/objectives/settings/actions built below (and the settings
  // panel's own late mount on first "Settings" click) are all covered
  // without this needing to know when they arrive.
  const disposeTrap = focusTrap(p.el);

  // --- the note (a room only): first in the body, so it reads under the title
  if (deps.pauseNote !== undefined) {
    const note = document.createElement('p');
    note.className = 'rl-pause__note';
    note.textContent = deps.pauseNote;
    p.body.appendChild(note);
  }

  if (deps.doctrine !== undefined) {
    const line = document.createElement('p');
    line.className = 'rl-pause__doctrine';
    const name = document.createElement('b');
    name.textContent = deps.doctrine;
    line.append(t('versus.room.doctrine.heading'), ' ', name);
    p.body.appendChild(line);
  }

  // --- tabs: Objectives | Settings ---------------------------------------
  const tabs = document.createElement('div');
  tabs.className = 'rl-pause__tabs';
  const objTabBtn = document.createElement('button');
  objTabBtn.type = 'button';
  objTabBtn.className = 'rl-btn';
  objTabBtn.dataset.tab = 'objectives';
  objTabBtn.textContent = t('pause.tab.objectives');
  const setTabBtn = document.createElement('button');
  setTabBtn.type = 'button';
  setTabBtn.className = 'rl-btn';
  setTabBtn.dataset.tab = 'settings';
  setTabBtn.textContent = t('pause.tab.settings');
  tabs.append(objTabBtn, setTabBtn);
  // The third tab (GH-464): a tab rather than a second modal, because stacked
  // modals and their Escape ordering are this file's whole header.
  let fbTabBtn: HTMLButtonElement | null = null;
  if (deps.feedback) {
    fbTabBtn = document.createElement('button');
    fbTabBtn.type = 'button';
    fbTabBtn.className = 'rl-btn';
    fbTabBtn.dataset.tab = 'feedback';
    fbTabBtn.textContent = t('pause.tab.feedback');
    tabs.appendChild(fbTabBtn);
  }
  p.body.appendChild(tabs);

  // --- objectives pane -----------------------------------------------------
  // The shared panel (R-7: one component, three mounts) rather than this
  // tab's own list -- `deps.objectives` is read fresh on every `refresh()`,
  // but nothing here ever calls it: nothing ticks while paused (that is the
  // whole point of `clock.ts`'s `paused` input), so the one paint the panel
  // does at mount cannot go stale under the player while this menu is up.
  // Appends itself to `p.body` in mount order, exactly where the old `<ol>`
  // used to sit -- between the tabs and the settings pane.
  const objPanel = objectivesPanel(p.body, { rows: deps.objectives, paysCredits: deps.paysCredits });

  // --- settings pane: mounted lazily, on first open, and kept -------------
  const settingsPane = document.createElement('div');
  settingsPane.className = 'rl-pause__settings';
  p.body.appendChild(settingsPane);
  let mountedSettings: { el: HTMLElement; dispose: Disposer } | null = null;

  // --- feedback pane: mounted on first open, and kept --------------------
  // Mounted lazily for the same reason as settings, and for one more: the
  // form takes its picture when it mounts, so the picture is the frame the
  // player paused on when they reached for the tab, not one from boot.
  const feedbackPane = document.createElement('div');
  feedbackPane.className = 'rl-pause__feedback';
  feedbackPane.hidden = true;
  p.body.appendChild(feedbackPane);
  let mountedFeedback: FeedbackForm | null = null;

  let closed = false;
  // The panel's chunk loads on the first open (bundle headroom), so the menu can
  // be closed, or Settings asked for again, before it arrives: mount nothing once
  // this menu is closed, and one panel per load. A chunk that fails twice leaves
  // the pane empty and the menu usable; the next open tries again.
  let settingsLoading = false;
  const loadSettings = (): void => {
    if (settingsLoading || closed || mountedSettings) return;
    settingsLoading = true;
    void importWithRetry(() => import('./settings-panel')).then(
      ({ settingsPanel }) => {
        settingsLoading = false;
        if (closed || mountedSettings) return;
        mountedSettings = settingsPanel(settingsPane, deps.settings);
      },
      (err: unknown) => {
        settingsLoading = false;
        console.error('settings panel: its chunk did not load', err);
      }
    );
  };

  const showTab = (tab: Tab): void => {
    objPanel.el.hidden = tab !== 'objectives';
    settingsPane.hidden = tab !== 'settings';
    feedbackPane.hidden = tab !== 'feedback';
    objTabBtn.dataset.on = tab === 'objectives' ? '1' : '0';
    setTabBtn.dataset.on = tab === 'settings' ? '1' : '0';
    if (fbTabBtn) fbTabBtn.dataset.on = tab === 'feedback' ? '1' : '0';
    if (tab === 'settings' && !mountedSettings) loadSettings();
    if (tab === 'feedback' && deps.feedback) {
      mountedFeedback ??= feedbackForm(feedbackPane, {
        ...deps.feedback,
        source: 'pause',
        onBack: () => resumeAndClose(),
        onCancel: () => showTab('objectives'),
      });
      mountedFeedback.focus();
    }
  };
  objTabBtn.addEventListener('click', () => showTab('objectives'));
  setTabBtn.addEventListener('click', () => showTab('settings'));
  fbTabBtn?.addEventListener('click', () => showTab('feedback'));
  showTab('objectives');

  // --- actions --------------------------------------------------------------
  const actions = document.createElement('div');
  actions.className = 'rl-pause__actions';
  const resumeBtn = actionButton(t('pause.resume'), 'resume');
  const onRestart = deps.onRestart;
  const restartBtn = onRestart ? actionButton(t('pause.restart'), 'restart') : null;
  const settingsActBtn = actionButton(t('pause.settings'), 'settings');
  // In a room Surrender takes Quit's place: one seat cannot leave a match
  // without ending it for both, so the only way out says what it does.
  const onSurrender = deps.onSurrender;
  const quitBtn = onSurrender ? null : actionButton(deps.quitLabel ?? t('pause.quit'), 'quit');
  const surrenderBtn = onSurrender ? actionButton(t('pause.surrender'), 'surrender') : null;
  const onSave = deps.onSave;
  const saveBtn = onSave ? actionButton(t('pause.save'), 'save') : null;
  const onReport = deps.onReport;
  const reportBtn = onReport ? actionButton(t('report.open'), 'report') : null;
  const reportState = deps.reportState;
  const paintReport = (): void => {
    if (reportBtn === null) return;
    reportBtn.textContent = t(reportState?.sent() === true ? 'report.done' : 'report.open');
    reportBtn.disabled = reportState?.busy() === true;
  };
  const unwatchReport = reportBtn !== null && reportState !== undefined ? reportState.onChange(paintReport) : null;
  paintReport();
  actions.append(...[resumeBtn, restartBtn, settingsActBtn, saveBtn, quitBtn, surrenderBtn, reportBtn].filter((b) => b !== null));
  p.body.appendChild(actions);
  // The save's own line: reserved, polite, and empty until a save is refused.
  const saveMsg = document.createElement('p');
  saveMsg.className = 'rl-pause__save-msg';
  saveMsg.setAttribute('role', 'status');
  saveMsg.setAttribute('aria-live', 'polite');
  if (saveBtn) p.body.appendChild(saveMsg);

  const foot = document.createElement('p');
  foot.className = 'rl-settings__hint';
  foot.textContent = t('common.build', { build: deps.build });
  p.body.appendChild(foot);

  const finish = (): void => {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('keydown', onCaptureKey, true);
    unwatchReport?.();
    disposeTrap();
    mountedSettings?.dispose();
    mountedFeedback?.dispose();
    objPanel.dispose();
    scrim.remove();
    opener?.focus();
  };
  const resumeAndClose = (): void => {
    finish();
    deps.onResume();
  };

  resumeBtn.addEventListener('click', () => resumeAndClose());
  if (restartBtn && onRestart) restartBtn.addEventListener('click', () => onRestart());
  settingsActBtn.addEventListener('click', () => showTab('settings'));
  quitBtn?.addEventListener('click', () => deps.onQuit());
  if (saveBtn && onSave) {
    let saving = false;
    saveBtn.addEventListener('click', () => {
      if (saving) return;
      saving = true;
      saveBtn.disabled = true;
      saveMsg.textContent = t('pause.save.busy');
      delete saveMsg.dataset.tone;
      onSave().then(
        (outcome) => {
          if (closed) return; // the menu was left while the write was out: the caller's navigation owns what happens next
          saving = false;
          saveBtn.disabled = false;
          if (outcome !== null && typeof outcome === 'object') {
            // The player was asked whether to replace another mission's save and said no: nothing failed, so it is a plain line.
            saveMsg.textContent = t('pause.save.replace.declined');
            delete saveMsg.dataset.tone;
            return;
          }
          saveMsg.textContent = outcome ?? '';
          if (outcome !== null) saveMsg.dataset.tone = 'bad';
        },
        () => {
          if (closed) return;
          saving = false;
          saveBtn.disabled = false;
          saveMsg.textContent = t('save.err.encode_failed');
          saveMsg.dataset.tone = 'bad';
        },
      );
    });
  }
  if (surrenderBtn && onSurrender) surrenderBtn.addEventListener('click', () => onSurrender());
  if (reportBtn && onReport) reportBtn.addEventListener('click', () => {
    if (reportState?.busy() !== true) onReport();
  });

  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    // See the file header: a confirmDialog opened from Restart/Quit sits on
    // top of this modal and must get this Escape, not us.
    if (document.querySelector('.rl-confirm')) return;
    resumeAndClose();
  };
  // See confirm.ts's own header for the phase reasoning this mirrors. The
  // pan keys are a deliberate SECOND exemption confirm.ts has no need for:
  // the commit message this modal ships under is "a modal over a world that
  // keeps drawing while the sim stops", and camera panning is presentation
  // only (`renderer.camera.x/y`) -- it dispatches nothing, touches no sim
  // state, and stays correct under invariant 4 whether or not the modal is
  // up. Blocking it here would mean the world keeps drawing but the player
  // cannot look at it. `deps.isPanKey` (fix round 1) is the live answer,
  // built by `bootBattlefield` from its own `bindings` through
  // `resolveKey` -- see `PauseDeps.isPanKey`'s own doc comment.
  //
  // D18 (GH-464), ABOVE the pan exemption: a focused text field (the Feedback
  // tab's note) owns every key but Escape (this menu's own close) and Tab
  // (`focusTrap`'s). Enter included, so a newline never reaches a game
  // binding. Propagation stops here and the default action is left alone, so
  // the character still lands in the field -- before this, `w`/`a`/`s`/`d`
  // typed into a sentence panned the map behind the modal.
  const onCaptureKey = (e: KeyboardEvent): void => {
    if (isTextEntry(e.target) && e.key !== 'Escape' && e.key !== 'Tab') {
      e.stopPropagation();
      return;
    }
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Tab') return;
    if (deps.isPanKey(e)) return;
    e.stopPropagation();
  };
  scrim.addEventListener('click', (e) => {
    if (e.target === scrim) resumeAndClose();
  });
  window.addEventListener('keydown', onKey);
  window.addEventListener('keydown', onCaptureKey, true);

  scrim.appendChild(p.el);
  host.appendChild(scrim);
  // The tab is shown once the scrim is in the document, so the form's own
  // focus lands; without `openOn` this is the old `resumeBtn.focus()` alone.
  if (deps.openOn === 'feedback' && fbTabBtn) showTab('feedback');
  else resumeBtn.focus();

  return { close: finish };
}
