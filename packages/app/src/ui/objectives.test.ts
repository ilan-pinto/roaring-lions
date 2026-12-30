// packages/app/src/ui/objectives.test.ts
// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clockText } from './hud-model';
import { objectivesPanel, type ObjectiveRow } from './objectives';

const rows: ObjectiveRow[] = [
  { id: 'a', text: 'Take the crossroads', primary: true, carries: false, status: 'active' },
  { id: 'b', text: 'Hold it', primary: true, carries: false, status: 'complete' },
  { id: 'c', text: 'Do not level the clinic', primary: true, carries: false, status: 'failed' },
  { id: 'd', text: 'Mark the cache', primary: false, carries: true, status: 'active' },
  { id: 'e', text: 'Bring the jeep home', primary: false, carries: false, status: 'active' },
];

describe('objectivesPanel', () => {
  it('shows every objective of a five-objective mission, primaries first', () => {
    const host = document.createElement('div');
    const p = objectivesPanel(host, { rows: () => rows, paysCredits: true });
    const items = [...p.el.querySelectorAll('.rl-obj')];
    expect(items).toHaveLength(5);
    expect(items.map((el) => el.getAttribute('data-primary'))).toEqual(['1', '1', '1', '0', '0']);
    expect(items.map((el) => el.querySelector('.rl-obj__text')?.textContent)).toEqual(rows.map((r) => r.text));
    p.dispose();
  });

  it('names the reward on a secondary and never on a primary', () => {
    const host = document.createElement('div');
    const p = objectivesPanel(host, { rows: () => rows, paysCredits: true });
    const reward = (id: string): string | null =>
      p.el.querySelector(`.rl-obj[data-id="${id}"] .rl-obj__reward`)?.textContent ?? null;
    expect(reward('a')).toBeNull();
    expect(reward('d')).toContain('40');
    expect(reward('e')).toBe('Optional');
    p.dispose();
  });

  // GH-417 B-04. Falsified: `deps.briefing ?` -> `false ?` reads "In
  // progress" / "Complete" / "Failed" and goes red; dropping the reward guard
  // prints "Optional" twice on row e.
  it('on the briefing, names each row by kind and does not say Optional twice', () => {
    const host = document.createElement('div');
    const p = objectivesPanel(host, { rows: () => rows, paysCredits: true, briefing: true });
    const status = (id: string): string | null | undefined =>
      p.el.querySelector(`.rl-obj[data-id="${id}"] .rl-obj__status`)?.textContent;
    expect(['a', 'b', 'c', 'd', 'e'].map(status)).toEqual(['Primary', 'Primary', 'Primary', 'Optional', 'Optional']);
    expect(p.el.querySelector('.rl-obj[data-id="e"] .rl-obj__reward')).toBeNull();
    expect(p.el.querySelector('.rl-obj[data-id="d"] .rl-obj__reward')?.textContent).toContain('40');
    p.dispose();
  });

  it('draws each status as its GH-261 mark, not a character', () => {
    const host = document.createElement('div');
    const p = objectivesPanel(host, { rows: () => rows, paysCredits: true });
    const mark = (id: string): string | null | undefined =>
      p.el.querySelector(`.rl-obj[data-id="${id}"] .rl-obj__glyph svg`)?.getAttribute('data-symbol');
    expect(mark('a')).toBe('objectiveOpen');
    expect(mark('b')).toBe('objectiveDone');
    expect(mark('c')).toBe('objectiveFailed');
    expect(p.el.textContent).not.toMatch(/[☑☒☐]/);
    p.dispose();
  });

  it('a status word is the catalogue label, never the sim enum', () => {
    const host = document.createElement('div');
    const p = objectivesPanel(host, { rows: () => rows, paysCredits: true });
    const words = [...p.el.querySelectorAll('.rl-obj__status')].map((el) => el.textContent);
    expect(words).not.toContain('complete');
    expect(words).toContain('Complete');
    p.dispose();
  });

  it('refresh() repaints from the thunk without remounting', () => {
    const host = document.createElement('div');
    let live = rows;
    const p = objectivesPanel(host, { rows: () => live, paysCredits: true });
    const el = p.el;
    live = [{ ...rows[0], status: 'complete' }];
    p.refresh();
    expect(p.el).toBe(el);
    expect(p.el.querySelectorAll('.rl-obj')).toHaveLength(1);
    p.dispose();
  });

  it('dispose takes it off the host and is idempotent', () => {
    const host = document.createElement('div');
    const p = objectivesPanel(host, { rows: () => rows, paysCredits: true });
    p.dispose();
    p.dispose();
    expect(host.childElementCount).toBe(0);
  });

  // Fix round 1: nothing exercised the ticksLeft branch -- every row above
  // omits it, so `.rl-obj__clock` never got built in any test even though
  // task 6's in-mission mount depends on exactly this rendering.
  it('shows a clock for a timed objective and none for an untimed one', () => {
    const host = document.createElement('div');
    const timed: ObjectiveRow[] = [
      { id: 'hold', text: 'Hold the crossroads', primary: true, carries: false, status: 'active', ticksLeft: 1500 },
      { id: 'sweep', text: 'Sweep the block', primary: false, carries: false, status: 'active' },
    ];
    const p = objectivesPanel(host, { rows: () => timed, paysCredits: true });
    const clock = (id: string): string | null =>
      p.el.querySelector(`.rl-obj[data-id="${id}"] .rl-obj__clock`)?.textContent ?? null;
    expect(clock('hold')).toBe(clockText(1500));
    expect(clock('sweep')).toBeNull();
    p.dispose();
  });

  // Fix round 1 (task 6 review, I1): a mount with no other way for a
  // keyboard user to dismiss it -- the in-mission tracker over a battlefield
  // -- passes `onClose`; the pause tab (Resume/Escape already closes the
  // whole modal) and the briefing (read once, never dismissed) do not.
  it('renders a close button only when onClose is given, and clicking it calls back', () => {
    const host = document.createElement('div');
    const closed: number[] = [];
    const withClose = objectivesPanel(host, { rows: () => rows, paysCredits: true, onClose: () => closed.push(1) });
    const btn = withClose.el.querySelector<HTMLButtonElement>('.rl-obj-close');
    expect(btn).not.toBeNull();
    btn?.click();
    expect(closed).toEqual([1]);
    withClose.dispose();

    const host2 = document.createElement('div');
    const noClose = objectivesPanel(host2, { rows: () => rows, paysCredits: true });
    expect(noClose.el.querySelector('.rl-obj-close')).toBeNull();
    noClose.dispose();
  });
});

describe('objectivesPanel — the refuge jump (GH-279)', () => {
  const evac: ObjectiveRow[] = [
    { id: 'hold', text: 'Hold the ward', primary: true, carries: false, status: 'active' },
    {
      id: 'get_four_in',
      text: 'Get four in (1/4)',
      primary: true,
      carries: false,
      status: 'active',
      jumpTo: { x: 24.5, y: 22.5 },
    },
  ];

  it('puts the camera on the refuge when the row carries one', () => {
    const host = document.createElement('div');
    const jumps: [number, number][] = [];
    const p = objectivesPanel(host, { rows: () => evac, paysCredits: true, onJump: (x, y) => jumps.push([x, y]) });
    const buttons = [...p.el.querySelectorAll<HTMLButtonElement>('.rl-obj__jump')];
    expect(buttons).toHaveLength(1);
    expect(buttons[0].closest('.rl-obj')?.getAttribute('data-id')).toBe('get_four_in');
    expect(buttons[0].textContent).toBe('Show refuge');
    buttons[0].click();
    expect(jumps).toEqual([[24.5, 22.5]]);
    p.dispose();
  });

  it('draws no jump on a mount with nowhere to jump -- the briefing', () => {
    const host = document.createElement('div');
    const p = objectivesPanel(host, { rows: () => evac, paysCredits: true });
    expect(p.el.querySelector('.rl-obj__jump')).toBeNull();
    p.dispose();
  });
});

describe('objectivesPanel — the refuge jump survives a refresh (GH-279 review)', () => {
  const evacRow = (ticksLeft: number, text = 'Get four in (1/4)'): ObjectiveRow => ({
    id: 'get_four_in',
    text,
    primary: true,
    carries: false,
    status: 'active',
    ticksLeft,
    jumpTo: { x: 24.5, y: 22.5 },
  });

  // The in-mission mount refreshes every 5 ticks while the clock ticks down.
  // A press and a release that straddle one must still be ONE button, or the
  // browser never dispatches the click at all.
  it('keeps the same button between mousedown and click while only the clock moves', () => {
    let left = 5000;
    const jumps: [number, number][] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const p = objectivesPanel(host, { rows: () => [evacRow(left)], paysCredits: true, onJump: (x, y) => jumps.push([x, y]) });
    const pressed = p.el.querySelector<HTMLButtonElement>('.rl-obj__jump');
    pressed?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    left -= 20;
    p.refresh();
    const released = p.el.querySelector<HTMLButtonElement>('.rl-obj__jump');
    expect(released).toBe(pressed);
    released?.click();
    expect(jumps).toEqual([[24.5, 22.5]]);
    // The clock still moved, in place.
    expect(p.el.querySelector('.rl-obj__clock')?.textContent).toBe(clockText(left));
    p.dispose();
    host.remove();
  });

  it('keeps focus on the button across a refresh, so the focus trap does not lose it', () => {
    let left = 5000;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const p = objectivesPanel(host, { rows: () => [evacRow(left)], paysCredits: true, onJump: () => {} });
    p.el.querySelector<HTMLButtonElement>('.rl-obj__jump')?.focus();
    left -= 20;
    p.refresh();
    expect(document.activeElement?.classList.contains('rl-obj__jump')).toBe(true);
    p.dispose();
    host.remove();
  });

  it('a real change rebuilds the row and still hands focus to its button', () => {
    let text = 'Get four in (1/4)';
    const jumps: [number, number][] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const p = objectivesPanel(host, { rows: () => [evacRow(5000, text)], paysCredits: true, onJump: (x, y) => jumps.push([x, y]) });
    p.el.querySelector<HTMLButtonElement>('.rl-obj__jump')?.focus();
    text = 'Get four in (2/4)';
    p.refresh();
    expect(p.el.querySelector('.rl-obj__text')?.textContent).toBe('Get four in (2/4)');
    expect(document.activeElement?.classList.contains('rl-obj__jump')).toBe(true);
    (document.activeElement as HTMLElement).click();
    expect(jumps).toEqual([[24.5, 22.5]]);
    p.dispose();
    host.remove();
  });
});

// GH-3374: a collapse objective over more than one route counts them under its row.
describe('the tunnel count under an objective', () => {
  const collapse = (found: number, down: number): ObjectiveRow => ({
    id: 'seal', text: 'Close the routes', primary: true, carries: false, status: 'active', tunnels: { total: 4, found, down },
  });

  it('says each state in words, and repaints when only the count changes', () => {
    const host = document.createElement('div');
    let now = collapse(0, 0);
    const p = objectivesPanel(host, { rows: () => [now], paysCredits: true });
    const line = (): string | null => p.el.querySelector('.rl-obj__tally')?.textContent ?? null;
    expect(line()).toBe('0 of 4 tunnels found');
    const states: [number, number, string][] = [
      [2, 0, '2 of 4 tunnels found'],
      [3, 1, '3 of 4 tunnels found · 1 down'],
      [4, 4, '4 of 4 tunnels down'],
    ];
    for (const [found, down, words] of states) {
      now = collapse(found, down);
      p.refresh();
      expect(line()).toBe(words);
    }
    p.dispose();
  });

  it('starts the count under the words, not under the icon', () => {
    const host = document.createElement('div');
    const p = objectivesPanel(host, { rows: () => [collapse(2, 0)], paysCredits: true });
    expect(p.el.querySelector('.rl-obj__tally')?.parentElement?.className).toBe('rl-obj__text');
    const css = readFileSync(resolve(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
    expect(css.match(/\n\.rl-obj__tally \{([^}]*)\}/)?.[1]).toMatch(/display:\s*block;/);
    p.dispose();
  });

  it('adds no line to an objective without a count', () => {
    const host = document.createElement('div');
    const p = objectivesPanel(host, { rows: () => rows, paysCredits: true });
    expect(p.el.querySelector('.rl-obj__tally')).toBeNull();
    p.dispose();
  });
});
