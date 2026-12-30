// @vitest-environment jsdom
/**
 * GH-3384: below 1600 wide the objective in hand has its own row under the top strip.
 *
 * jsdom lays nothing out and applies no media query, so the rules are read from `theme.css` as text, against literals.
 * What makes them reach the strip is the markup: the objective lines and the list control have to be flex items of
 * `.rl-strip` itself (their wrapper is `display: contents`), and the strip a direct child of `body`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { Hud, type HudDeps, type MissionView } from './hud';

// Comments blanked first: prose never counts as a declaration.
const css = readFileSync(join(__dirname, 'theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** The body of the one `@media` block that carries the second row, and the sheet with it cut out. */
function narrowBlock(): { inside: string; outside: string } {
  const open = '@media (max-width: 1599px) {';
  for (let at = css.indexOf(open); at >= 0; at = css.indexOf(open, at + 1)) {
    let depth = 1;
    let i = at + open.length;
    for (; i < css.length && depth > 0; i++) depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0;
    const inside = css.slice(at + open.length, i - 1);
    if (inside.includes('::after') && inside.includes('.rl-strip__right')) return { inside, outside: css.slice(0, at) + css.slice(i) };
  }
  throw new Error('theme.css has no narrow block for the strip');
}

const rules = (text: string): [selector: string, decls: Map<string, string>][] =>
  [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [
    squash(m[1]!),
    new Map(
      m[2]!
        .split(';')
        .map(squash)
        .filter((d) => d !== '')
        .map((d): [string, string] => [d.slice(0, d.indexOf(':')).trim(), squash(d.slice(d.indexOf(':') + 1))])
    ),
  ]);

const { inside, outside } = narrowBlock();
/** Every strip but a sandbox's, which carries the "Free play" label (GH-3384). */
const S = '.rl-strip:not(:has([data-free-play]))';
const HEIGHT = 'body:has(> .rl-strip :is(.rl-strip__obj:not([data-free-play]), .rl-strip__more))';
/** Every declaration the narrow block gives exactly this selector (alone or in a list), later rules winning. */
const narrow = (selector: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [sel, decls] of rules(inside)) {
    const list = sel.includes(':is(') ? [sel] : sel.split(',').map(squash);
    if (list.includes(selector)) for (const [k, v] of decls) out[k] = v;
  }
  return out;
};

describe('the second row of the top strip on a narrow window (GH-3384)', () => {
  it('has no rule that reaches a sandbox strip', () => {
    const all = rules(inside).flatMap(([sel]) => (sel.includes(':is(') ? [sel] : sel.split(',').map(squash)));
    expect(all.length).toBeGreaterThan(8);
    expect(all.filter((sel) => sel !== HEIGHT && !sel.startsWith(S))).toEqual([]);
  });

  it('makes the strip one row taller only while it has something for that row', () => {
    expect(narrow(HEIGHT)).toEqual({
      '--hud-strip-h': 'calc(var(--hud-strip-row) + var(--hud-strip-row-2))',
    });
  });

  it('leaves the height alone at 1600 and wider: one row of 2.625rem', () => {
    expect(outside).toContain('--hud-strip-row: 2.625rem;');
    expect(outside).toContain('--hud-strip-h: var(--hud-strip-row);');
    const wide = rules(outside).filter(([sel]) => sel.split(',').some((s) => /^\.rl-strip(__(obj|deadline|limit|tally|more|name|right))?$/.test(squash(s))));
    expect(wide.filter(([, d]) => d.has('order') || d.has('flex-wrap'))).toEqual([]);
  });

  it('breaks the line before the second row and keeps the first row its old height', () => {
    expect(narrow(S)).toEqual({ 'flex-wrap': 'wrap', 'align-content': 'flex-start', 'row-gap': '0' });
    expect(narrow(`${S}::after`)).toEqual({ content: "''", order: '1', flex: '0 0 100%' });
    expect(narrow(`${S} .rl-strip__right`)).toEqual({ height: 'calc(var(--hud-strip-row) - 1px)' });
  });

  it('puts the objective lines and the list control after the break', () => {
    expect(narrow(`${S} .rl-strip__obj`).order).toBe('2');
    expect(narrow(`${S} .rl-strip__limit`)).toEqual({ order: '2', flex: 'none' });
    expect(narrow(`${S} .rl-strip__tally`)).toEqual({ order: '2', flex: 'none' });
    expect(narrow(`${S} .rl-strip__more`)).toEqual({ order: '2', flex: 'none' });
  });

  it('gives the objective in hand the room first, and cuts a long line instead of wrapping it', () => {
    expect(narrow(`${S} .rl-strip__obj`)).toEqual({
      order: '2',
      flex: '100 1 0',
      'max-width': 'max-content',
      'line-height': 'var(--hud-strip-row-2)',
    });
    expect(narrow(`${S} .rl-strip__deadline`)).toEqual({ 'flex-grow': '1', 'min-width': '9rem' });
    // Same specificity: the deadline's and the limit's rules have to come after the shared one to win.
    const at = (name: string): number => rules(inside).findIndex(([s]) => s.split(',').map(squash).includes(`${S} .rl-strip__${name}`));
    expect(at('obj')).toBeGreaterThanOrEqual(0);
    expect(at('deadline')).toBeGreaterThan(at('obj'));
    expect(at('limit')).toBeGreaterThan(at('obj'));
  });

  it('lets the mission name give way before a button leaves the screen', () => {
    expect(narrow(`${S} .rl-strip__name`)).toEqual({
      flex: '1 1 0',
      'min-width': '6rem',
      'max-width': 'max-content',
      overflow: 'hidden',
      'text-overflow': 'ellipsis',
    });
  });
});

describe('the strip markup the second row relies on (GH-3384)', () => {
  /** A flex item of `.rl-strip`: its child, or a child of one of its `display: contents` runs. */
  const flexItem = (strip: Element, el: Element): boolean =>
    el.parentElement === strip ||
    (el.parentElement?.parentElement === strip && el.parentElement.style.display === 'contents');

  it('keeps the objective lines, the list control, the name and the right group as flex items of the strip', () => {
    const sim = new Sim({ seed: 1, width: 8, height: 8, capacity: 8 });
    sim.spawn(sim.addUnitType(units.inf_squad as unknown as UnitTypeJson), 0, fx.from(1), fx.from(1));
    const m: MissionView = {
      name: 'Tel Marum II',
      result: 'ongoing',
      objectives: [
        { id: 'a', text: 'Hold the west', primary: true, status: 'active' },
        { id: 'b', text: 'Bring down the shaft', primary: true, status: 'active', type: 'collapse', ticksLeft: 900 },
      ],
    };
    const hud = new Hud(document.body, {
      sim,
      getSelection: () => [],
      getMission: () => m,
      hoverStructure: () => -1,
      hoverEntity: () => -1,
      gameVersion: '0.1',
      commander: {
        shai: { name: 'Shai Hammai', plate: 'Hammai', rank: 'Captain', stars: 2 },
        idit: { name: 'Idit Zohar', plate: 'Zohar' },
      },
    });
    try {
      hud.onTick();
      const strip = document.body.querySelector(':scope > .rl-strip')!;
      expect(strip).not.toBeNull();
      for (const [selector, count] of [
        ['.rl-strip__obj', 2],
        ['.rl-strip__deadline', 1],
        ['.rl-strip__more', 1],
        ['.rl-strip__name', 1],
        ['.rl-strip__right', 1],
      ] as const) {
        const found = [...strip.querySelectorAll(selector)];
        expect(found.length, selector).toBe(count);
        expect(found.filter((el) => !flexItem(strip, el)), selector).toEqual([]);
      }
    } finally {
      hud.destroy();
    }
  });

  // The visual gate's frames are sandboxes: a row given to their label covered a strip of the ground (GH-3384).
  it('gives a sandbox nothing of the second row, and a mission or a versus room its row', () => {
    const sim = new Sim({ seed: 1, width: 8, height: 8, capacity: 8 });
    const rowFor = (over: Partial<HudDeps>, lines = 1): [boolean, boolean] => {
      const hud = new Hud(document.body, {
        sim,
        getSelection: () => [],
        getMission: () => null,
        hoverStructure: () => -1,
        hoverEntity: () => -1,
        gameVersion: '0.1',
        commander: {
          shai: { name: 'Shai Hammai', plate: 'Hammai', rank: 'Captain', stars: 2 },
          idit: { name: 'Idit Zohar', plate: 'Zohar' },
        },
        placeName: 'Beit Sahwan',
        ...over,
      });
      try {
        hud.onTick();
        const strip = document.body.querySelector(':scope > .rl-strip')!;
        expect(strip.querySelectorAll('.rl-strip__obj').length).toBe(lines);
        return [document.body.matches(HEIGHT), strip.matches(S)];
      } finally {
        hud.destroy();
        document.body.replaceChildren();
      }
    };
    expect(rowFor({})).toEqual([false, false]);
    expect(rowFor({ versusFaction: 'kdf' })).toEqual([true, true]);
    // A mission with no objective line yet (the tutorial's first steps) keeps the first-row rules and gets no height.
    expect(rowFor({ getMission: () => ({ name: 'Tel Marum II', result: 'ongoing', objectives: [] }) }, 0)).toEqual([false, true]);
    const mission: MissionView = { name: 'Tel Marum II', result: 'ongoing', objectives: [{ id: 'a', text: 'Hold the west', primary: true, status: 'active' }] };
    expect(rowFor({ getMission: () => mission })).toEqual([true, true]);
  });

  it('is mounted straight on the body by the game, which the height rule needs', () => {
    expect(readFileSync(join(__dirname, '..', 'main.ts'), 'utf8')).toMatch(/new Hud\(document\.body, \{/);
  });
});
