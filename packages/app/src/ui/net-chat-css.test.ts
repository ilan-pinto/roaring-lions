/**
 * GH-2968: a long member name in Mute, Block and Report squeezed the typing box to 18 px and pushed the controls past the chat box.
 * jsdom lays nothing out, so this reads theme.css the way `settings-css.test.ts` does and pins the three rules that stop it: the row
 * wraps, the typing box has a floor, and a control may shrink and break its label. The widths themselves were measured in a browser
 * (see the PR).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./theme.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the rule whose selector list is exactly `selector`, as its own lines. */
function declarations(selector: string): string[] {
  const i = css.indexOf(`\n${selector} {`);
  expect(i, `no rule for ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i)).split(';').map((d) => d.trim()).filter((d) => d !== '');
}

describe('the chat row (GH-2968)', () => {
  it('wraps, so controls go to a second line rather than past the box', () => {
    expect(declarations('.rl-chat__entry')).toContain('flex-wrap: wrap');
  });

  it('keeps the typing box at least 12.5rem (200 px at scale 1) wide, or the whole box if that is narrower', () => {
    const input = declarations('.rl-chat__input');
    expect(input).toContain('flex: 1 1 14rem');
    expect(input).toContain('min-width: min(12.5rem, 100%)');
    expect(input.filter((d) => d.startsWith('min-width') || d.startsWith('width:'))).toEqual(['min-width: min(12.5rem, 100%)']);
  });

  it('lets Mute, Block and Report shrink and break a long name instead of leaving the box', () => {
    const buttons = declarations('.rl-chat__mute,\n.rl-chat__block,\n.rl-chat__report');
    for (const d of ['flex: 0 1 auto', 'min-width: 0', 'max-width: 100%', 'overflow-wrap: anywhere']) expect(buttons).toContain(d);
  });
});
