/**
 * The minimap's steel bezel (GH-2992) is PAINT, and this file is what keeps it paint.
 *
 * `Minimap.pointAt` reads a pointer as `clientX - rect.left`, scaled by `clientWidth`: the canvas's border box
 * and its content width. So anything that moves or resizes that box moves every click, drag, order and ping
 * with it: a thicker border, padding, a margin, `box-sizing`, a transform, a wrapper. The gesture tests in
 * `minimap.test.ts` hand the canvas its rectangle; a stylesheet is the one thing that can change the real one
 * behind their back, and jsdom lays nothing out. So the box is pinned here against literals: the frame may only
 * be drawn with `box-shadow` (which takes no room and no pointer) and the 1 px border the box has always had.
 *
 * The frame's width is one token, `--minimap-frame`, and everything that has to clear the frame reads it: the
 * control-group bar above the map and the three centred rows beside it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Comments blanked first: prose never counts as a declaration.
const css = readFileSync(join(__dirname, 'theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');

interface Rule {
  selectors: string[];
  decls: [prop: string, value: string][];
}

const squash = (s: string): string => s.replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim();

/** Every flat rule in the sheet. An at-rule's own prelude is never a selector here: `[^{}]` cannot cross its brace. */
const RULES: Rule[] = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: m[1].split(',').map(squash),
  decls: m[2]
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d !== '')
    .map((d): [string, string] => [d.slice(0, d.indexOf(':')).trim(), squash(d.slice(d.indexOf(':') + 1))]),
}));

/** Rules with a selector that names the class itself (`.rl-minimap`, never `.rl-minimap-x`). */
const naming = (cls: string): Rule[] => RULES.filter((r) => r.selectors.some((s) => new RegExp(`\\${cls}(?![\\w-])`).test(s)));

const only = (selector: string): Map<string, string> => {
  const hits = RULES.filter((r) => r.selectors.length === 1 && r.selectors[0] === selector);
  if (hits.length !== 1) throw new Error(`theme.css has ${hits.length} rules for exactly "${selector}", not 1`);
  return new Map(hits[0].decls);
};

/** Split on commas (or spaces) that sit outside every parenthesis, so `color-mix(in srgb, a, b)` stays one piece. */
function splitTop(text: string, sep: ',' | ' '): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === sep && depth === 0) {
      if (cur.trim() !== '') out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim() !== '') out.push(cur.trim());
  return out;
}

/** A `box-shadow` layer as written: x, y, blur, spread, colour. */
const layers = (value: string): string[][] => splitTop(value, ',').map((l) => splitTop(l, ' '));

const FRAME = 'var(--minimap-frame)';

describe('the minimap box is where it has always been (GH-2992)', () => {
  it('is styled by one rule, and no other rule reaches the canvas', () => {
    expect(naming('.rl-minimap').map((r) => r.selectors.join(', '))).toEqual(['.rl-minimap']);
  });

  it('is reached by no rule that does not name it: no tag or partial-class selector, and no bare `*` that moves a box', () => {
    // The rule above only sees selectors that spell the class. These are the other ways a declaration could land on
    // the element: by its tag, by an attribute selector that matches part of a class name, or by `*`.
    const byTag = (s: string): boolean => /(^|[\s>+~(])canvas(?![\w-])/.test(s) || /\[class[~|^$*]?=/.test(s);
    expect(RULES.flatMap((r) => r.selectors.filter(byTag))).toEqual([]);
    // A `*` under a named `.rl-` container cannot reach the canvas, which hangs off <body> itself. The bare ones can,
    // and each is listed with what it sets: motion only, nothing that takes room.
    const bare = (s: string): boolean => /(^|[\s>+~(])\*/.test(s) && !/\.rl-/.test(s);
    expect(RULES.flatMap((r) => r.selectors.filter(bare).map((sel) => `${sel} => ${r.decls.map(([p]) => p).sort().join(' ')}`))).toEqual([
      '* => animation-duration animation-iteration-count transition-duration',
      '*::before => animation-duration animation-iteration-count transition-duration',
      '*::after => animation-duration animation-iteration-count transition-duration',
      ":root[data-motion='reduce'] * => animation-duration animation-iteration-count transition-duration",
      ":root[data-motion='reduce'] *::before => animation-duration animation-iteration-count transition-duration",
      ":root[data-motion='reduce'] *::after => animation-duration animation-iteration-count transition-duration",
    ]);
  });

  it('keeps its place, its size and its 1 px border', () => {
    const box = only('.rl-minimap');
    expect(box.get('position')).toBe('absolute');
    expect(box.get('right')).toBe('var(--s2)');
    expect(box.get('bottom')).toBe('var(--s2)');
    expect(box.get('width')).toBe('var(--minimap)');
    expect(box.get('height')).toBe('var(--minimap)');
    expect(box.get('border')).toMatch(/^1px solid var\(--[a-z-]+\)$/);
  });

  it('declares nothing that could move or resize it: the frame is drawn with box-shadow alone', () => {
    // An allow-list on purpose. Padding, a margin, box-sizing, a transform, an outline-offset, a second border
    // property: each one is a new name here, and each one is a pointer position that moved.
    expect([...only('.rl-minimap').keys()].sort()).toEqual(
      ['border', 'bottom', 'box-shadow', 'cursor', 'height', 'position', 'right', 'touch-action', 'width', 'z-index'].sort()
    );
    // The three the list lets through with a value that still matters to a gesture or to what is drawn over what.
    const box = only('.rl-minimap');
    expect([box.get('z-index'), box.get('touch-action'), box.get('cursor')]).toEqual(['5', 'none', 'crosshair']);
  });

  it('has no CSS background (the SwiftShader fog note above the rule) and still takes the pointer', () => {
    const box = only('.rl-minimap');
    expect([...box.keys()].filter((p) => p.startsWith('background'))).toEqual([]);
    expect(box.has('pointer-events')).toBe(false);
  });
});

describe('the steel bezel (GH-2992)', () => {
  const shadow = (): string[][] => layers(only('.rl-minimap').get('box-shadow') ?? '');

  it('is one token wide: the band (--s1) and its 1 px outer line', () => {
    // Declared once in the whole sheet: a second value under a media query or a setting would move the bar
    // and the rows without moving the layers below, which spell the band out.
    const said = RULES.flatMap((r) => r.decls.filter(([p]) => p === '--minimap-frame').map(([, v]) => `${r.selectors.join(', ')} => ${v}`));
    expect(said).toEqual([':root => calc(var(--s1) + 1px)']);
  });

  it('is six layers outside the box: the band, its lit edge, its shaded edge, the corner fill, the outer line, the cast shadow', () => {
    const got = shadow();
    expect(got).toHaveLength(6);
    for (const l of got) {
      expect(l).toHaveLength(5);
      expect(l).not.toContain('inset');
    }
    // x, y, blur, spread of each, as written. The colours are read below.
    expect(got.map((l) => l.slice(0, 4).join(' '))).toEqual([
      '0 0 0 calc(var(--s1) - 1px)',
      '-1px -1px 0 calc(var(--s1) - 1px)',
      '1px 1px 0 calc(var(--s1) - 1px)',
      '0 0 0 var(--s1)',
      `0 0 0 ${FRAME}`,
      `0 0.125rem 0.5rem ${FRAME}`,
    ]);
  });

  it('never draws a hard edge past the token the bar and the rows clear', () => {
    // Every hard-edged layer (blur 0) reaches at most offset + spread. The widest is the outer line, at the token.
    const hard = shadow().filter((l) => l[2] === '0');
    expect(hard.map((l) => l[3])).toContain(FRAME);
    for (const l of hard) {
      const reach = l[3] === FRAME ? 'frame' : l[3] === 'var(--s1)' ? 'band' : l[3] === 'calc(var(--s1) - 1px)' ? 'inner' : 'unknown';
      expect(reach).not.toBe('unknown');
      // An offset layer is drawn one step in, so its 1 px offset never carries it past the band.
      if (l[0] !== '0' || l[1] !== '0') expect(reach).toBe('inner');
    }
  });

  it('is lit from the top-left: the light edge is offset up and left, the dark one down and right', () => {
    const [, lit, shade] = shadow();
    expect(lit[4]).toBe('color-mix(in srgb, var(--frame-steel-hi) 85%, var(--minimap-frame-band))');
    expect(shade[4]).toBe('color-mix(in srgb, var(--minimap-frame-shade) 85%, var(--minimap-frame-band))');
  });

  it('takes every colour from a semantic token, never a palette name or a literal', () => {
    const box = only('.rl-minimap');
    const text = `${box.get('border')} ${box.get('box-shadow')}`;
    const names = [...text.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]);
    expect([...new Set(names)].sort()).toEqual(['--frame-steel-hi', '--minimap-frame', '--minimap-frame-band', '--minimap-frame-shade', '--panel-bg-solid', '--s1']);
    expect(text).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    // Every layer's colour as written, so a named colour, another colour function or a fallback inside a `var()` is a
    // difference here even though it is none of the literals the line above knows.
    expect(shadow().map((l) => l[4])).toEqual([
      'var(--minimap-frame-band)',
      'color-mix(in srgb, var(--frame-steel-hi) 85%, var(--minimap-frame-band))',
      'color-mix(in srgb, var(--minimap-frame-shade) 85%, var(--minimap-frame-band))',
      'var(--minimap-frame-band)',
      'var(--panel-bg-solid)',
      'color-mix(in srgb, var(--panel-bg-solid) 55%, transparent)',
    ]);
  });

  it('is the steel it has been unless the system asks for more contrast (GH-3033)', () => {
    // Every declaration of the band's two colours in the sheet, in order. The first of each is the :root alias onto the
    // steel the frame was built from, so without the setting each layer resolves to the palette key it always did. The
    // second is the `prefers-contrast: more` block, one rung up the same ramp (`tools/src/prefers-contrast.test.ts`).
    const said = (name: string): string[] => RULES.flatMap((r) => r.decls.filter(([p]) => p === name).map(([, v]) => `${r.selectors.join(', ')} => ${v}`));
    expect(said('--minimap-frame-band')).toEqual([':root => var(--frame-steel-mid)', ':root => var(--rl-gunmetal-1)']);
    expect(said('--minimap-frame-shade')).toEqual([':root => var(--frame-steel-lo)', ':root => var(--rl-gunmetal-2)']);
    // The steel itself, said once each: the alias ends where the frame's colours came from before it had tokens of its own.
    expect(said('--frame-steel-hi')).toEqual([':root => var(--rl-gunmetal-0)']);
    expect(said('--frame-steel-mid')).toEqual([':root => var(--rl-gunmetal-2)']);
    expect(said('--frame-steel-lo')).toEqual([':root => var(--rl-gunmetal-3)']);
    // `RULES` flattens an at-rule, so a second entry here says only that the value is declared again somewhere:
    // `tools/src/prefers-contrast.test.ts` is what holds it to the `prefers-contrast: more` block. Nothing but the two
    // colours answers to the setting: a rule for the box inside that block is a second `.rl-minimap` rule (the first
    // test here), and a second width is a second `--minimap-frame` (the bezel's first test).
  });

  it('has a dark gap between the map and the steel: the border is the plate colour', () => {
    expect(only('.rl-minimap').get('border')).toBe('1px solid var(--panel-bg-solid)');
  });
});

describe('what stands beside the minimap clears the frame (GH-2992)', () => {
  it('the control-group bar sits one gap above the frame, on the map\'s own right edge and width', () => {
    const bar = only('.rl-group-bar');
    expect(bar.get('bottom')).toBe(`calc(var(--minimap) + ${FRAME} + var(--s2) * 2)`);
    expect(bar.get('right')).toBe('var(--s2)');
    expect(bar.get('width')).toBe('var(--minimap)');
  });

  it('the three centred rows stop one gap short of the frame, not of the map', () => {
    const bound = `calc(100vw - 2 * var(--minimap) - 2 * ${FRAME} - 4 * var(--s2) - 2 * var(--hud-centre-offset))`;
    expect(only('.rl-hint').get('max-width')).toBe(bound);
    const rows = RULES.filter((r) => r.selectors.join(', ') === '.rl-orders, .rl-cluster');
    expect(rows).toHaveLength(1);
    expect(new Map(rows[0].decls).get('max-width')).toBe(bound);
    // GH-3347: the lines that hold those rows keep the same bound.
    const lines = RULES.filter((r) => r.selectors.join(', ') === '.rl-sel__orders, .rl-sel__cards');
    expect(lines).toHaveLength(1);
    expect(new Map(lines[0].decls).get('max-width')).toBe(bound);
  });
});
