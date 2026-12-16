// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLAYER_ACTIONS, bindingsFrom, type Bindings } from '../input/keymap';
import { t } from '../i18n/t';
import { keymapRows, type KeymapDeps } from './settings-keymap';

function deps(initial: Bindings = bindingsFrom({})) {
  let b = initial;
  const set = vi.fn((next: Bindings) => {
    b = next;
  });
  return { bindings: (): Bindings => b, set };
}

function mount(d: ReturnType<typeof deps>): { table: HTMLElement; rows: KeymapDeps } {
  const table = document.createElement('div');
  const rows = keymapRows(d);
  rows.mount(table);
  document.body.appendChild(table);
  return { table, rows };
}

function rowFor(table: HTMLElement, label: string): HTMLElement {
  const row = [...table.querySelectorAll<HTMLElement>('.rl-settings__row')].find((r) =>
    r.textContent?.includes(label)
  );
  if (!row) throw new Error(`no row for "${label}"`);
  return row;
}

function changeBtn(row: HTMLElement): HTMLButtonElement {
  const btn = row.querySelector<HTMLButtonElement>('button');
  if (!btn) throw new Error('no Change button on the row');
  return btn;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('keymapRows', () => {
  it('renders one row per action with its current keycap', () => {
    const { table } = mount(deps());
    const rows = [...table.querySelectorAll('.rl-settings__row')];
    // PLAYER_ACTIONS.length rows plus the trailing "Reset to defaults" row.
    // The diagnostics panel is bound but not listed (PA-01).
    expect(rows.length).toBe(PLAYER_ACTIONS.length + 1);
    expect(rowFor(table, 'Halt').querySelector('kbd')?.textContent).toBe('H');
  });

  // Fix wave I4: this row used to spell the ctrl prefix as a bare `ctrl + `
  // literal, its own uncaught copy of the catalogue string
  // `keymap.modifier.ctrl` ("Ctrl + ") that `keys-overlay.ts` already reads
  // correctly for the same binding.
  //
  // Falsified by hand: restoring the `ctrl + ${key}` literal turns this red
  // -- the lower-case `c` no longer matches the catalogue's `t()` value.
  it('spells the ctrl modifier from the catalogue, not a hardcoded literal', () => {
    const { table } = mount(deps());
    const kbd = rowFor(table, 'Select every unit').querySelector('kbd');
    expect(kbd?.textContent).toBe(`${t('keymap.modifier.ctrl')}A`);
    expect(kbd?.textContent?.startsWith(t('keymap.modifier.ctrl'))).toBe(true);
  });

  // KS-10 (keyboard-and-saves): fourteen buttons all named "Change" -- a
  // sighted player reads the row, a screen reader heard "Change" fourteen
  // times. Each names its action now.
  it('names each Change button for its action', () => {
    const { table } = mount(deps());
    expect(changeBtn(rowFor(table, 'Halt')).getAttribute('aria-label')).toBe('Change Halt');
    const labels = [...table.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent === 'Change').map((b) => b.getAttribute('aria-label'));
    expect(labels.length).toBeGreaterThan(1);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('rebinds through a captured keydown and calls set with the new table', () => {
    const d = deps();
    const { table } = mount(d);
    const row = rowFor(table, 'Halt');
    changeBtn(row).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // The kbd goes into capture mode before the next key lands.
    expect(row.querySelector('kbd')?.textContent).toBe('press a key…');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    expect(d.set).toHaveBeenCalledTimes(1);
    expect(d.set.mock.calls[0][0].halt).toBe('j');
    expect(row.querySelector('kbd')?.textContent).toBe('J');
  });

  it('refuses a key another action holds, names the holder, and never calls set', () => {
    const d = deps();
    const { table } = mount(d);
    const row = rowFor(table, 'Halt');
    changeBtn(row).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f' })); // smoke's key
    expect(d.set).not.toHaveBeenCalled();
    expect(row.querySelector('.rl-settings__hint')?.textContent).toBe(
      'Already used by Smoke at the cursor'
    );
    // The kbd reverts to the action's own (unchanged) binding.
    expect(row.querySelector('kbd')?.textContent).toBe('H');
  });

  it('Escape cancels the capture and calls set with nothing changed', () => {
    const d = deps();
    const { table } = mount(d);
    const row = rowFor(table, 'Halt');
    changeBtn(row).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(d.set).not.toHaveBeenCalled();
    expect(row.querySelector('kbd')?.textContent).toBe('H');
  });

  it('offers no Change button for a non-rebindable action', () => {
    const { table } = mount(deps());
    const row = rowFor(table, 'Pause');
    expect(row.querySelector('button')).toBeNull();
  });

  it('"Reset to defaults" calls set with the shipped bindings', () => {
    const d = deps(bindingsFrom({ halt: 'j' }));
    const { table } = mount(d);
    const resetBtn = [...table.querySelectorAll('button')].find(
      (b) => b.textContent === 'Reset to defaults'
    );
    if (!resetBtn) throw new Error('no Reset to defaults button');
    resetBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(d.set).toHaveBeenCalledTimes(1);
    expect(d.set.mock.calls[0][0]).toEqual(bindingsFrom({}));
  });

  it('"Reset to defaults" repaints every row, not just the one that changed', () => {
    // A rebind repaints its OWN row inline; reset changes every binding at
    // once, so leaving the other rows unpainted would show a stale "J" next
    // to Halt until the panel was remounted.
    const d = deps(bindingsFrom({ halt: 'j', smoke: 'k' }));
    const { table } = mount(d);
    expect(rowFor(table, 'Halt').querySelector('kbd')?.textContent).toBe('J');
    const resetBtn = [...table.querySelectorAll('button')].find(
      (b) => b.textContent === 'Reset to defaults'
    );
    if (!resetBtn) throw new Error('no Reset to defaults button');
    resetBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(rowFor(table, 'Halt').querySelector('kbd')?.textContent).toBe('H');
    expect(rowFor(table, 'Smoke at the cursor').querySelector('kbd')?.textContent).toBe('F');
  });

  it('a second "Change" cancels the first pending capture -- one rebind, only the second row changes', () => {
    const d = deps();
    const { table } = mount(d);
    const haltRow = rowFor(table, 'Halt');
    const smokeRow = rowFor(table, 'Smoke at the cursor');
    changeBtn(haltRow).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(haltRow.querySelector('kbd')?.textContent).toBe('press a key…');
    changeBtn(smokeRow).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // The first capture is cancelled and its row reverts -- nothing is armed
    // for Halt any more, only for Smoke.
    expect(haltRow.querySelector('kbd')?.textContent).toBe('H');
    expect(smokeRow.querySelector('kbd')?.textContent).toBe('press a key…');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' }));
    expect(d.set).toHaveBeenCalledTimes(1);
    expect(d.set.mock.calls[0][0].smoke).toBe('k');
    expect(d.set.mock.calls[0][0].halt).toBe('h'); // untouched by the cancelled capture
    expect(haltRow.querySelector('kbd')?.textContent).toBe('H');
    expect(smokeRow.querySelector('kbd')?.textContent).toBe('K');
  });

  it('dispose cancels a pending capture, so a later keydown on window does nothing', () => {
    const d = deps();
    const { table, rows } = mount(d);
    const row = rowFor(table, 'Halt');
    changeBtn(row).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(row.querySelector('kbd')?.textContent).toBe('press a key…');
    rows.dispose();
    expect(row.querySelector('kbd')?.textContent).toBe('H'); // reverted by dispose
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    expect(d.set).not.toHaveBeenCalled();
  });

  it('a captured keydown never reaches a bubble-phase listener on window', () => {
    // The scenario this guards: Task 6 mounts this panel as a pause overlay
    // over a running mission, and `main.ts`'s own keydown listener is
    // bubble-phase on the same `window`. Without stopPropagation/
    // stopImmediatePropagation, capturing a key for a rebind would ALSO
    // drive the battlefield underneath it.
    const spy = vi.fn();
    window.addEventListener('keydown', spy);
    try {
      const d = deps();
      const { table } = mount(d);
      const row = rowFor(table, 'Halt');
      changeBtn(row).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', cancelable: true }));
      expect(spy).not.toHaveBeenCalled();
      expect(d.set).toHaveBeenCalledTimes(1);
      expect(d.set.mock.calls[0][0].halt).toBe('h');
    } finally {
      window.removeEventListener('keydown', spy);
    }
  });
});

describe('the key capture waits past a bare modifier or dead key (GH-2561)', () => {
  it('Change on Halt, then Shift, then J: Halt is bound to J, once', () => {
    const d = deps();
    const { table } = mount(d);
    const row = rowFor(table, 'Halt');
    changeBtn(row).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true }));
    expect(d.set).not.toHaveBeenCalled();
    expect(row.querySelector('.rl-settings__hint')?.textContent ?? '').toBe('');
    expect(row.querySelector('kbd')?.textContent).toBe('press a key…');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    expect(d.set).toHaveBeenCalledTimes(1);
    expect(d.set.mock.calls[0][0].halt).toBe('j');
  });

  it('Change on Select every unit, then Control, then b with ctrl held: Select all is bound to B', () => {
    const d = deps();
    const { table } = mount(d);
    changeBtn(rowFor(table, 'Select every unit')).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }));
    expect(d.set).toHaveBeenCalledTimes(1);
    expect(d.set.mock.calls[0][0].selectAll).toBe('b');
  });

  it('every modifier-only or composing key is passed over, and the next real key is the one bound', () => {
    const keys = ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'Super', 'Hyper', 'CapsLock', 'NumLock', 'ScrollLock', 'Fn', 'FnLock'];
    keys.push('Symbol', 'SymbolLock', 'Dead', 'Process', 'Compose', 'Unidentified'); // every NOT_A_BINDING entry
    for (const key of keys) {
      const d = deps();
      const { table } = mount(d);
      changeBtn(rowFor(table, 'Halt')).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key }));
      expect(d.set, key).not.toHaveBeenCalled();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
      expect(d.set.mock.calls.map((c) => c[0].halt), key).toEqual(['j']);
      document.body.replaceChildren();
    }
  });

  it('a passed-over modifier is still swallowed: no bubble-phase listener on window sees it', () => {
    const d = deps();
    const { table } = mount(d);
    const seen: string[] = [];
    const spy = (ev: KeyboardEvent): void => void seen.push(ev.key);
    window.addEventListener('keydown', spy);
    try {
      changeBtn(rowFor(table, 'Halt')).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const shift = new KeyboardEvent('keydown', { key: 'Shift', cancelable: true });
      window.dispatchEvent(shift);
      expect(shift.defaultPrevented).toBe(true);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
      expect(seen).toEqual([]);
    } finally {
      window.removeEventListener('keydown', spy);
    }
  });

  it('a second Change after a skipped modifier still captures once, onto the newest row', () => {
    const d = deps();
    const { table } = mount(d);
    changeBtn(rowFor(table, 'Halt')).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    changeBtn(rowFor(table, 'Halt')).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    expect(d.set.mock.calls.map((c) => c[0].halt)).toEqual(['j']);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' }));
    expect(d.set).toHaveBeenCalledTimes(1);
  });

  it('dispose after a skipped modifier cancels the capture: a later key binds nothing', () => {
    const d = deps();
    const { table, rows } = mount(d);
    const row = rowFor(table, 'Halt');
    changeBtn(row).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    rows.dispose();
    expect(row.querySelector('kbd')?.textContent).toBe('H');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    expect(d.set).not.toHaveBeenCalled();
  });

  it('Escape after a bare Shift still cancels, with nothing changed', () => {
    const d = deps();
    const { table } = mount(d);
    const row = rowFor(table, 'Halt');
    changeBtn(row).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(d.set).not.toHaveBeenCalled();
    expect(row.querySelector('kbd')?.textContent).toBe('H');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    expect(d.set).not.toHaveBeenCalled();
  });
});
