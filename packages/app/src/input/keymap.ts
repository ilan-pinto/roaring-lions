/**
 * The keyboard, as data. `main.ts`'s keydown listener used to be an if-chain
 * of literals and `selection-model.ts`'s ORDERS carried a second copy of the
 * same letters for display; nothing kept them in step and nothing could
 * rebind either. Both read this table now. Keys are stored lower-case as
 * `KeyboardEvent.key` reports them (`'h'`, `'arrowup'`, `'escape'`).
 *
 * Deliberately NOT in the table: the control groups (ctrl+digit assigns, digit
 * recalls), which every RTS player expects on exactly those keys, and the
 * digit keys are refused as bindings for that reason.
 */
import type { SupportKind } from '@lions/sim';
import { OFFICERS_OPEN } from '@lions/data';
import { t } from '../i18n/t';

export type Action =
  | 'halt' | 'move' | 'patrol' | 'smoke' | 'load' | 'unload' | 'overlay' | 'production' | 'mute'
  // GH-859 P1a: the three combat formations, armed like Move (R column, T attack, Y ambush).
  | 'formationColumn' | 'formationAttack' | 'formationAmbush'
  | 'selectAll' | 'cycleChips' | 'jumpToAlert' | 'keysOverlay' | 'idleNext'
  | 'panUp' | 'panDown' | 'panLeft' | 'panRight' | 'pause' | 'veto'
  // S-F Task 3: the four fire-support calls, Z Q C V, in the dock's left-to-right order.
  | 'supportScreen' | 'supportBarrage' | 'supportSweep' | 'supportStrike'
  // GH-2845: the field commander: select him, his first order, his second.
  | 'officerSelect' | 'officerOrder1' | 'officerOrder2';

export interface ActionSpec {
  id: Action;
  /** A catalogue KEY (`'keymap.halt'`), not the label text. Resolved with
   *  `t()` where it is rendered (`settings-keymap.ts`'s Controls rows,
   *  `hud.ts`'s order row via `ORDERS[].label`'s own identical convention) --
   *  not here, and not at module load: a table resolved once at import time
   *  would freeze in whatever locale was active before `main.ts`'s boot ever
   *  calls `setCatalogue`, and render plain English under `?pseudo=1`
   *  forever (the bug `role.ts`'s `ROLE_LABEL` fix round 1 closed). Keeping
   *  `ACTIONS` as plain, keyed data is what lets `bindingsFrom`/`rebind`/
   *  `holder` go on comparing `id`s with no locale in the loop at all. */
  label: string;
  key: string;
  rebindable: boolean;
  /** The action fires only with ctrl (or cmd on a Mac) held. */
  modifier?: 'ctrl';
  /** Bound and live, but never LISTED to a player: not in F1's key card and
   *  not in the Controls settings. Only the diagnostics panel (`o`, the
   *  render package's `DebugOverlay`) carries it -- an instrument kept on a
   *  key for bug reports, which read as a dev build in the player's own key
   *  list (PA-01). Its label is still player-safe, because a rebind that
   *  collides with it names it in "Already used by …". */
  hidden?: true;
}

/** GH-2845 (D11): the officer's three keys. In the table only once officers are open. Until then the table does not hold
 *  them at all, not even hidden: a player who has put an order of their own on E, J or K must keep it. */
export const OFFICER_ACTIONS: readonly ActionSpec[] = [
  { id: 'officerSelect', label: 'keymap.officerSelect', key: 'e', rebindable: true },
  { id: 'officerOrder1', label: 'keymap.officerOrder1', key: 'j', rebindable: true },
  { id: 'officerOrder2', label: 'keymap.officerOrder2', key: 'k', rebindable: true },
];

/** The officer action `key` stands for in the `&officers` sandbox while officers are closed: a key the player's own
 *  bindings have not spoken for (`resolveKey` is asked first). */
export function officerDevKey(ev: { key: string; ctrlKey: boolean; metaKey: boolean }): Action | null {
  if (ev.ctrlKey || ev.metaKey) return null;
  return OFFICER_ACTIONS.find((a) => a.key === ev.key.toLowerCase())?.id ?? null;
}

export const ACTIONS: readonly ActionSpec[] = [
  { id: 'halt', label: 'keymap.halt', key: 'h', rebindable: true },
  // L1 reopened (2026-10-11): the plain move. `m` was the obvious key and is
  // taken by mute (h f g u o b m, ctrl+a, tab, space, f1, i, w s a d, z x c v, r t y
  // and escape are the whole of what is bound), so this sits on `n`, the key
  // beside it. Free, and not a pan or digit key.
  { id: 'move', label: 'keymap.move', key: 'n', rebindable: true },
  // Lane A mock (Q6, the lead, 22 Oct): patrol, armed like Move. `p` was free on main and on
  // every open branch (h n f g u o b m, ctrl+a, tab, space, f1, i, w s a d, z q c v, r t y, x and
  // escape are what is bound), and P is the patrol key every RTS player already knows.
  { id: 'patrol', label: 'keymap.patrol', key: 'p', rebindable: true },
  // GH-859 P1a (the formations HUD mock, approved by the lead): R column, T attack, Y ambush, armed like
  // Move and Patrol. Free before this (h n p f g u o b m, ctrl+a, tab, space, f1, i, w s a d, z q c v, x
  // and escape were what was bound), and the three sit together on the keys beside the pan cluster.
  { id: 'formationColumn', label: 'keymap.formationColumn', key: 'r', rebindable: true },
  { id: 'formationAttack', label: 'keymap.formationAttack', key: 't', rebindable: true },
  { id: 'formationAmbush', label: 'keymap.formationAmbush', key: 'y', rebindable: true },
  { id: 'smoke', label: 'keymap.smoke', key: 'f', rebindable: true },
  { id: 'load', label: 'keymap.load', key: 'g', rebindable: true },
  { id: 'unload', label: 'keymap.unload', key: 'u', rebindable: true },
  { id: 'overlay', label: 'keymap.overlay', key: 'o', rebindable: true, hidden: true },
  { id: 'production', label: 'keymap.production', key: 'b', rebindable: true },
  { id: 'mute', label: 'keymap.mute', key: 'm', rebindable: true },
  { id: 'selectAll', label: 'keymap.selectAll', key: 'a', rebindable: true, modifier: 'ctrl' },
  { id: 'cycleChips', label: 'keymap.cycleChips', key: 'tab', rebindable: false },
  // The space bar, the one key on this table that is not a letter, a word or
  // an arrow. It is free: h f g u o b m, ctrl+a, tab, w s a d, z x c v and
  // escape are the whole of what was taken, and space is the key a hand resting on the
  // keyboard can reach without looking -- which is the point of an alert jump.
  { id: 'jumpToAlert', label: 'keymap.jumpToAlert', key: 'space', rebindable: true },
  // F1 is the browser's own help key everywhere else on the page, and free
  // here: h f g u o b m, ctrl+a, tab, space, w s a d, z x c v and escape are the
  // whole of what was taken. `unassignable` only refuses digits, the four arrows
  // and the empty string, so f1 is also a legal REBIND target for something
  // else -- there is nothing about a function key that this table treats
  // specially.
  { id: 'keysOverlay', label: 'keymap.keysOverlay', key: 'f1', rebindable: true },
  // Task 11: the idle-unit finder. Free -- h f g u o b m, ctrl+a, tab, space,
  // f1, w s a d, z x c v and escape are the whole of what was taken -- and `i` sits
  // beside the letters this table already uses without reaching for a
  // modifier or a function key.
  { id: 'idleNext', label: 'keymap.idleNext', key: 'i', rebindable: true },
  { id: 'panUp', label: 'keymap.panUp', key: 'w', rebindable: true },
  { id: 'panDown', label: 'keymap.panDown', key: 's', rebindable: true },
  { id: 'panLeft', label: 'keymap.panLeft', key: 'a', rebindable: true },
  { id: 'panRight', label: 'keymap.panRight', key: 'd', rebindable: true },
  // S-F Task 3: the fire-support calls in the dock's own order (cheapest
  // first), under the left hand. Free -- h n f g u o b m, ctrl+a, tab, space,
  // f1, i, w s a d, escape and N4a's hidden veto on x are the whole of what
  // was taken. The barrage sat on x until N4a's veto (D11, lead-ruled) took
  // it on merge; it moved to q, above a and beside the pan keys. Digits stay
  // the control groups.
  { id: 'supportScreen', label: 'keymap.supportScreen', key: 'z', rebindable: true },
  { id: 'supportBarrage', label: 'keymap.supportBarrage', key: 'q', rebindable: true },
  { id: 'supportSweep', label: 'keymap.supportSweep', key: 'c', rebindable: true },
  { id: 'supportStrike', label: 'keymap.supportStrike', key: 'v', rebindable: true },
  { id: 'pause', label: 'keymap.pause', key: 'escape', rebindable: false },
  // N4a (D11): the veto for an advisor's `assist` proposal, while one shows.
  // `x` was free (PR 535; `n` is move-only). Hidden because it means
  // nothing outside a versus room with an advisor beside you, so single-player's
  // Controls list and F1 card are unchanged; rebindable all the same, and the
  // key falls through (`AdvisorPanel.veto()` answers false) when nothing shows.
  { id: 'veto', label: 'keymap.veto', key: 'x', rebindable: true, hidden: true },
  ...(OFFICERS_OPEN ? OFFICER_ACTIONS : []),
];

/** The actions a player is SHOWN -- F1's card and the Controls settings
 *  both list exactly these. `ACTIONS` stays the table every key lookup and
 *  conflict check walks, hidden rows included. */
export const PLAYER_ACTIONS: readonly ActionSpec[] = ACTIONS.filter((a) => a.hidden !== true);

/** The arrow keys pan alongside WASD whatever the bindings say. */
const ARROWS: Readonly<Record<string, Action>> = { arrowup: 'panUp', arrowdown: 'panDown', arrowleft: 'panLeft', arrowright: 'panRight' };

/** Never assignable, the same way a digit never is. An arrow key already has
 *  a fixed meaning (`ARROWS` above) that does not go through a binding at
 *  all -- if a rebind could park, say, `halt` on `'arrowup'`, `resolveKey`'s
 *  `holder` lookup would find that binding and return `'halt'` before ever
 *  reaching the `ARROWS` fallback, so pressing the physical Up arrow would
 *  halt instead of pan. Reusing `ARROWS`' own keys rather than a second
 *  literal list keeps the two enumerations from drifting apart. */
const RESERVED = new Set<string>(Object.keys(ARROWS));

export type Bindings = Readonly<Record<Action, string>>;

export const isAction = (s: string): s is Action => ACTIONS.some((a) => a.id === s);
const spec = (id: Action): ActionSpec => ACTIONS.find((a) => a.id === id) as ActionSpec;
/**
 * `KeyboardEvent.key` for the space bar is a single SPACE character, and a
 * binding stored as `' '` would be invisible in the Controls rows and
 * indistinguishable from an empty one. It is stored as `'space'` and mapped
 * here, so the event and the table agree at the one point every lookup goes
 * through -- `resolveKey`, `rebind`, `bindingsFrom` and `keyLabel` all call
 * this, so neither spelling can reach any of them unconverted.
 */
const norm = (key: string): string => (key === ' ' ? 'space' : key.toLowerCase());
const DIGIT = /^[0-9]$/;
/**
 * What a stored binding may be (security review review 559, F3): one printable
 * character (a letter, digit, punctuation mark or symbol, any script) or a
 * `KeyboardEvent.key` NAME (`space`, `f5`, `pageup`) -- lower-cased, as `norm`
 * leaves it. `lions.settings` is player-editable storage, and a binding is
 * shown on screen, so a value that is neither is dropped rather than kept.
 */
const KEY_NAME = /^(?:[\p{L}\p{N}\p{P}\p{S}]|[a-z][a-z0-9]{1,19})$/u;
export const isKeyName = (key: string): boolean => KEY_NAME.test(norm(key));
const unassignable = (k: string): boolean => DIGIT.test(k) || RESERVED.has(k) || k.length === 0;

function holder(b: Bindings, key: string, modifier: 'ctrl' | undefined, except?: Action): Action | null {
  for (const a of ACTIONS) {
    if (a.id === except) continue;
    if (b[a.id] === key && a.modifier === modifier) return a.id;
  }
  return null;
}

/** The first two actions, in `ACTIONS` order, bound to one key with one modifier; `null` when the table has none. */
function firstClash(b: Bindings): [Action, Action] | null {
  for (let i = 0; i < ACTIONS.length; i++) {
    const a = ACTIONS[i];
    const later = holder(b, b[a.id], a.modifier, a.id);
    if (later !== null) return [a.id, later];
  }
  return null;
}

/**
 * The stored overrides (`lions.settings`), laid over the defaults (GH-2560). Every valid override goes on first, and
 * collisions are resolved in the FINAL table, the one `rebind` checked when the player made them: applied one at a
 * time against the defaults, Mute to K then Halt to M read Halt's M as Mute's and dropped it on every reload. A
 * collision sends the overridden action back to its default, and when both are overridden, the later one in `ACTIONS`
 * order. Each revert removes one override and the all-defaults table has no collision (pinned in keymap.test.ts), so
 * the loop ends.
 */
export function bindingsFrom(overrides: Record<string, string>): Bindings {
  const out = Object.fromEntries(ACTIONS.map((a) => [a.id, a.key])) as Record<Action, string>;
  const moved = new Set<Action>();
  for (const a of ACTIONS) {
    if (!a.rebindable || !Object.hasOwn(overrides, a.id)) continue;
    const k = norm(overrides[a.id]);
    if (!isKeyName(k) || unassignable(k) || k === a.key) continue;
    out[a.id] = k;
    moved.add(a.id);
  }
  for (let clash = firstClash(out); clash !== null; clash = firstClash(out)) {
    const [early, late] = clash;
    const back = moved.has(late) ? late : early;
    // Never reached while the defaults are collision-free; a guard against looping if that pin is ever broken.
    if (!moved.has(back)) break;
    out[back] = spec(back).key;
    moved.delete(back);
  }
  return out;
}

export function resolveKey(b: Bindings, ev: { key: string; ctrlKey: boolean; metaKey: boolean }): Action | null {
  const k = norm(ev.key);
  const mod = ev.ctrlKey || ev.metaKey ? 'ctrl' : undefined;
  const hit = holder(b, k, mod);
  if (hit) return hit;
  if (mod === undefined && k in ARROWS) return ARROWS[k];
  return null;
}

/**
 * S-F Task 3 (fix round 1): which fire-support tile, if any, does this key
 * press? `null` is "do nothing at all" -- no note, no cue, no arming.
 *
 * Two silences, both deliberate. A HIDDEN dock is inert, its keys included
 * (GH-345, the same rule as `production`'s `b`): `shown` is `isShown('dock')`.
 * And an auto-repeat is ignored, because `ReinforcementDock.press` TOGGLES --
 * a held Z would flip armed/cancelled at the repeat rate and, short of intel,
 * spam the deny cue.
 *
 * Takes the action's `SupportKind` lookup as a parameter so this file keeps
 * importing nothing from `ui/`.
 */
export function supportKeyTarget<K>(
  action: Action | null,
  shown: boolean,
  repeat: boolean,
  kindOf: (action: Action) => K | undefined
): K | null {
  if (action === null || !shown || repeat) return null;
  return kindOf(action) ?? null;
}

/**
 * May this action still reach the game while a modal -- a confirm, or the pause
 * menu -- is open?
 *
 * Only the four camera pans, and they are not a game verb at all: panning
 * writes `renderer.camera.x/y` and nothing else. It dispatches no intent,
 * touches no sim state, and stays correct under invariant 4 whether or not a
 * modal is up. `ui/pause.ts` already exempts them from its own capture guard
 * for that reason ("a modal over a world that keeps drawing while the sim
 * stops"); this is the same rule stated once, in a place both halves can read.
 *
 * I1 (final review): `main.ts`'s bubble keydown listener guarded only
 * `case 'pause'`. Everything else -- halt, select-all, overlay, load/unload,
 * smoke, reinforcements, mute and the control-group digits -- was protected
 * solely by the modals' own capture-phase `stopPropagation()`, which is to say
 * by exactly the listener C1 showed can go missing. Tab was worse than
 * unprotected: both modals deliberately PASS Tab through so the browser's
 * native focus traversal works inside the dialog, and `main.ts` bound Tab to
 * `cycleChips` -- so a Tab pressed in the pause menu walked the lime focus
 * frame along the HUD chips BEHIND the modal and then `preventDefault()`ed the
 * focus move the dialog needed. The `aria-modal="true"` both dialogs claim was
 * false for the one key a keyboard player needs most.
 *
 * Defence in depth rather than a second copy of the modal's guard: this one
 * holds whether or not the modal's listener is alive.
 */
export function passesThroughModal(action: Action | null): boolean {
  return action === 'panUp' || action === 'panDown' || action === 'panLeft' || action === 'panRight';
}

/**
 * Fix wave I1. What the `pause` action (Escape) should do right now, given
 * the in-mission objectives tracker (`main.ts`'s `objectivesOpen`, the
 * strip's `+N` popover) and whether a modal already owns the key.
 *
 * The tracker had no keyboard dismiss of its own: opened from the strip, its
 * only other close path was clicking `.rl-strip__more` again, which sits
 * inside `stripBody` and loses focus every ~250 ms to `renderStrip`'s own
 * 4 Hz rebuild. Before this, Escape ignored it entirely and stacked the
 * pause menu ON TOP of an open tracker instead of closing the tracker --
 * two panels for one key, and the one the player actually meant left
 * dangling underneath. The tracker now owns Escape first: closing it is one
 * clear action, and it must never have to compete with opening a second
 * modal over itself.
 *
 * `dialogOpen` mirrors `case 'pause':`'s own kept (if, by the time this runs,
 * already-redundant) guard -- the handler-wide `isDialogOpen()` check ahead
 * of the whole switch already filters every dialog-open keydown before this
 * ever runs, and that comment's own reasoning for keeping it anyway ("this
 * case's own stated contract") applies here just the same.
 *
 * GH-264: `armed` is whether ANYTHING is currently armed and awaiting a click
 * on the map -- an attack-move or smoke order from the order row
 * (`main.ts`'s `armedOrder`), or a fire-support call from the dock
 * (`armedSupport`). Before this, arming any of the three had no Escape rung
 * at all -- only clicking the same control again (`production.setArmed` for
 * a call, the mutual-exclusion reset for an order) disarmed it. The issue
 * that opened this fix named only the support half; its own premise that
 * the other two already had a rung was checked and was wrong, so all three
 * are fixed together rather than leaving one behind. It ranks BELOW the
 * tracker and dialog rungs above (a bare Escape must not reach past either
 * just because something happens to be armed) and ABOVE `pause`: disarming
 * an in-progress action is the same kind of "undo the thing Escape usually
 * undoes" as closing the tracker, and a player who armed something by
 * mistake should get that back, not a menu on top of it.
 *
 * This function does not need to know WHICH of the three is armed -- Escape
 * cancels whatever it is, the same single action either way -- so it takes
 * one boolean rather than one rung per kind. `anyArmed` below is what turns
 * the three separate armed states into that boolean, and carries the
 * per-kind detail instead.
 */
export function escapeTarget(
  trackerOpen: boolean,
  dialogOpen: boolean,
  armed: boolean
): 'closeTracker' | 'pause' | 'none' | 'disarm' {
  if (trackerOpen) return 'closeTracker';
  if (dialogOpen) return 'none';
  if (armed) return 'disarm';
  return 'pause';
}

/**
 * Is anything armed and awaiting a click on the map right now -- an
 * attack-move/smoke order (`main.ts`'s `armedOrder`) or a fire-support call
 * (`armedSupport`)? Pulled out of `escapeTarget`'s single boolean so each of
 * the three kinds gets its own falsifiable test: a regression that wires up
 * `armedSupport` but forgets `armedOrder` (or vice versa) fails on its own
 * assertion here instead of being hidden behind the other two passing.
 */
export function anyArmed(
  armedOrder: 'attackMove' | 'move' | 'smoke' | 'patrol' | 'unload' | null,
  armedSupport: SupportKind | null,
  armedRally: number | null,
  /** Field works (GH-277): an armed works type, the fifth source. */
  armedWorks: string | null = null,
  /** GH-859 P1a: an armed combat formation (the row's R/T/Y), the sixth source. */
  armedFormation: string | null = null,
  /** GH-2845: an officer's armed order (the priority call, smoke and bound), the seventh source. */
  armedOfficer: string | null = null
): boolean {
  // F4: Set rally armed on a camp's row is the fourth source -- Escape
  // disarms it like the others.
  return armedOrder !== null || armedSupport !== null || armedRally !== null || armedWorks !== null || armedFormation !== null || armedOfficer !== null;
}

/**
 * GH-698 unload-at-point: what U (or the Unload button) does. Armed already: put the mode down and
 * unload where each carrier is (`unloadHere`). A loaded air carrier selected: `arm`, so the next map
 * click is where it lands. Otherwise today's immediate unload (`unloadHere`).
 */
export function unloadPress(armedUnload: boolean, airCarrierLoaded: boolean): 'arm' | 'disarmAndUnload' | 'unloadHere' {
  if (armedUnload) return 'disarmAndUnload';
  return airCarrierLoaded ? 'arm' : 'unloadHere';
}

/**
 * Does a key bound to the SPACE bar have to stand down right now?
 *
 * Space is not an ordinary game letter: it is the activation key of every
 * focused control on the screen. `production.focusFirst()` (the `b` key)
 * moves focus into the reinforcements dock and Tab walks the HUD chips, so a
 * player buying a unit with the keyboard is holding focus on a button at the
 * exact moment `jumpToAlert` would fire -- and the camera flying off on every
 * purchase reads as the camera being broken rather than as two features
 * meeting.
 *
 * The answer is to YIELD, never to `preventDefault()`: swallowing the key
 * would keep the camera still and break the button instead, which is strictly
 * worse. The caller returns and the control gets its own key.
 *
 * Deliberately NOT a handler-wide guard. Every other bound key is a letter no
 * control claims, and stopping `h` from halting because a chip has focus
 * would be a regression dressed as a fix.
 *
 * `tagName` is upper-case on a real element and lower-case on an XML one, so
 * it is folded rather than compared raw -- a `=== 'button'` here would be
 * false for every button in the game and the guard would be silently inert.
 */
export function shouldYieldSpace(el: Element | null): boolean {
  if (el === null) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'button' || tag === 'input' || tag === 'select' || tag === 'textarea') return true;
  // An anchor is only focusable with an href, and `contenteditable="false"`
  // is the attribute whose whole job is to say this element does not type.
  if (tag === 'a') return el.hasAttribute('href');
  const editable = el.getAttribute('contenteditable');
  return editable !== null && editable !== 'false';
}

/** Input types that take typed text. A checkbox, radio, range or button
 *  `<input>` does not: a key pressed on one is not a character. */
const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number']);

/**
 * D18 (GH-464): is `el` a field the player TYPES into -- a `<textarea>`, a text
 * `<input>`, or a `contenteditable` element? Narrower than `shouldYieldSpace`,
 * which also yields to buttons and links: a focused button still lets a pan
 * key move the camera behind the pause menu, while a focused text field owns
 * every key, because each letter is a character the player meant to write.
 */
export function isTextEntry(el: EventTarget | null): boolean {
  if (el === null || typeof Element === 'undefined' || !(el instanceof Element)) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') return true;
  if (tag === 'input') return TEXT_INPUT_TYPES.has((el.getAttribute('type') ?? '').toLowerCase());
  const editable = el.getAttribute('contenteditable');
  return editable !== null && editable !== 'false';
}

export function rebind(b: Bindings, action: Action, key: string): { ok: true; bindings: Bindings } | { ok: false; takenBy: Action } {
  const k = norm(key);
  const s = spec(action);
  if (!s.rebindable || !isKeyName(k) || unassignable(k)) return { ok: false, takenBy: action };
  const taken = holder(b, k, s.modifier, action);
  if (taken) return { ok: false, takenBy: taken };
  return { ok: true, bindings: { ...b, [action]: k } };
}

/**
 * Is ANY physical key in `keys` currently a pan direction for `action`?
 *
 * The render loop tracks physical keys (`ev.key.toLowerCase()`), not action
 * ids, because a modifier-free pan key has no per-key state of its own to
 * lose track of -- and, more to the point, W and the physical Up arrow are
 * two different keys that both mean `panUp`. Storing the resolved ACTION
 * instead of the key would collapse them onto one Set entry, so releasing
 * either one (whichever's `keyup` happened to fire) would delete the entry
 * and stop the pan while the OTHER key was still held. Checking with no
 * modifier is correct for every action this is used for: every pan action's
 * `modifier` is `undefined`, and a key that was added while a modifier was
 * held would have resolved to a DIFFERENT action at add-time (`resolveKey`'s
 * own modifier-aware lookup) and never reached the pan case at all. */
export function heldAction(b: Bindings, keys: Iterable<string>, action: Action): boolean {
  for (const k of keys) {
    if (resolveKey(b, { key: k, ctrlKey: false, metaKey: false }) === action) return true;
  }
  return false;
}

export function overridesOf(b: Bindings): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of ACTIONS) if (b[a.id] !== a.key) out[a.id] = b[a.id];
  return out;
}

// Keyed by the NORMALISED spelling: `keyLabel` calls `norm` first.
//
// Glyph keycaps are symbols and stay literal; the WORD keycaps are chrome and
// go through `t()` (`keymap.key.*`), resolved per call and never at module load.
const GLYPHS: Readonly<Record<string, string>> = {
  arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', backspace: '⌫',
};
const WORD_KEYS: Readonly<Record<string, string>> = {
  space: 'keymap.key.space', escape: 'keymap.key.escape', tab: 'keymap.key.tab',
  enter: 'keymap.key.enter', delete: 'keymap.key.delete',
};

export function keyLabel(key: string): string {
  const k = norm(key);
  if (GLYPHS[k] !== undefined) return GLYPHS[k];
  if (WORD_KEYS[k] !== undefined) return t(WORD_KEYS[k]);
  return (k.length === 1 ? k.toUpperCase() : k.charAt(0).toUpperCase() + k.slice(1));
}
