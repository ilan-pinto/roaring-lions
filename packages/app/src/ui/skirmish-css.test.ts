/**
 * GH-2969: Start stays on screen on the Skirmish screen at large text, and the face-off never pushes the setup panel
 * sideways. jsdom lays nothing out, so this reads theme.css (as `settings-css.test.ts` does) and pins the rules; where
 * the button lands was measured in a browser (see the PR). It cannot tell that a rule works, only that it is still there.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./theme.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the rule whose selector starts a line. */
function body(selector: string): string {
  const i = css.indexOf(`\n${selector} {`);
  expect(i, `no rule for ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf('}', i));
}

describe('the Skirmish screen keeps Start in view (GH-2969)', () => {
  it('holds the Start block to the foot of the screen, over an opaque fill', () => {
    const go = body('.rl-skirmish__go');
    expect(go).toContain('position: sticky');
    expect(go).toContain('bottom: 0');
    expect(go).toContain('z-index: 1');
    expect(go).toContain('background: var(--well)');
  });

  it('leaves the screen as the only scroller, or the sticky block holds to a panel body that never scrolls', () => {
    expect(body('.rl-menu--skirmish .rl-panel__body')).toContain('overflow: visible');
  });

  it('keeps a keyboard focus from landing behind the Start block', () => {
    expect(body('.rl-menu.rl-menu--skirmish')).toMatch(/scroll-padding-bottom: \d/);
  });

  it('stacks each seat of the face-off when the setup panel is narrow', () => {
    expect(body('.rl-skirmish__rail')).toContain('container: skirmish-rail / inline-size');
    expect(css).toMatch(/@container skirmish-rail \(max-width: 24rem\) \{[^{}]*\.rl-skirmish__seat[^{}]*\{[^}]*flex-direction: column/);
  });
});
