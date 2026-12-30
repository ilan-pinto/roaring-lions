// @vitest-environment jsdom
// GH-3387: at 115% and 130% text the unit cards keep one row that scrolls sideways.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { showCard, sidewaysWheel } from './card-row';

/** jsdom lays nothing out, so the widths and places are given. */
function row(scrollWidth: number, clientWidth: number): HTMLElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'scrollWidth', { value: scrollWidth });
  Object.defineProperty(el, 'clientWidth', { value: clientWidth });
  return el;
}
function at(el: HTMLElement, left: number, right: number): HTMLElement {
  el.getBoundingClientRect = () => ({ left, right, top: 0, bottom: 10, width: right - left, height: 10 }) as DOMRect;
  return el;
}
const wheel = (el: HTMLElement, init: WheelEventInit): boolean => !el.dispatchEvent(new WheelEvent('wheel', { cancelable: true, ...init }));

describe('a wheel over the cards', () => {
  it('scrolls an overfull row sideways and keeps the wheel from anything else', () => {
    const el = row(900, 500);
    sidewaysWheel(el);
    expect(wheel(el, { deltaY: 100 })).toBe(true);
    expect(el.scrollLeft).toBe(100);
    expect(wheel(el, { deltaY: -40 })).toBe(true);
    expect(el.scrollLeft).toBe(60);
  });

  it('counts a wheel that reports lines, not pixels', () => {
    const el = row(900, 500);
    sidewaysWheel(el);
    wheel(el, { deltaY: 3, deltaMode: 1 });
    expect(el.scrollLeft).toBe(48);
  });

  it('leaves alone a row that shows every card, a pinch and a sideways swipe', () => {
    const full = row(500, 500);
    sidewaysWheel(full);
    expect(wheel(full, { deltaY: 100 })).toBe(false);
    expect(full.scrollLeft).toBe(0);
    const el = row(900, 500);
    sidewaysWheel(el);
    expect(wheel(el, { deltaY: 100, ctrlKey: true })).toBe(false);
    expect(wheel(el, { deltaY: 10, deltaX: 80 })).toBe(false);
    expect(el.scrollLeft).toBe(0);
  });

  it('stops listening when told', () => {
    const el = row(900, 500);
    sidewaysWheel(el)();
    expect(wheel(el, { deltaY: 100 })).toBe(false);
    expect(el.scrollLeft).toBe(0);
  });
});

describe('a picked card', () => {
  const picked = (left: number, right: number, scrolled: number, width = 900): number => {
    const el = at(row(width, 500), 100, 600);
    el.scrollLeft = scrolled;
    showCard(el, at(document.createElement('div'), left, right));
    return el.scrollLeft;
  };

  it('comes into view from either side, and only that far', () => {
    expect(picked(620, 700, 0)).toBe(100);
    expect(picked(40, 120, 200)).toBe(140);
  });

  it('moves nothing when it is in view already, or when the row shows every card', () => {
    expect(picked(200, 280, 50)).toBe(50);
    expect(picked(620, 700, 0, 500)).toBe(0);
  });
});

describe('theme.css at the larger text sizes', () => {
  const css = readFileSync(resolve(__dirname, 'theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = (selector: string): string => {
    const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.trim().replace(/\s+/g, ' ') === selector);
    expect(found.length, selector).toBe(1);
    return found[0]![2]!.trim().replace(/\s+/g, ' ');
  };

  it('keeps the cards in one row that scrolls, and every card in reach', () => {
    const cluster = rule(":root[data-text='large'] .rl-cluster[data-view='chips']");
    expect(cluster).toContain('flex-wrap: nowrap;');
    expect(cluster).toContain('overflow-x: auto;');
    // Plain `center` would push the first cards off the left end, where no scroll reaches them.
    expect(cluster).toContain('justify-content: safe center;');
    // The scrollbar needs the pointer, and the focus ring needs room inside a box that clips.
    expect(cluster).toContain('pointer-events: auto;');
    expect(cluster).toContain('padding: var(--s1);');
    expect(rule(":root[data-text='large'] .rl-cluster[data-view='chips'] > .rl-chip")).toBe('flex: 0 0 auto;');
  });

  // One card alone must keep shrinking to the row, as at 100%: nothing that stops it may reach it.
  it('leaves the single unit’s card and the works card to their own rules', () => {
    const large = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)]
      .flatMap((m) => m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' ')))
      .filter((s) => s.startsWith(":root[data-text='large'] .rl-cluster"));
    expect(large.length).toBeGreaterThan(3);
    expect(large.filter((s) => !s.includes("[data-view='chips']"))).toEqual([]);
  });

  it('outweighs every other rule that sizes a card, so a card keeps its own width', () => {
    // Classes, attributes, `:root` and `:nth-child`: enough to weigh the selectors this sheet gives a card.
    const weight = (selector: string): number => (selector.match(/\.[a-z]|\[|:root|:nth-child/g) ?? []).length;
    const sizing = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => /(^|;)\s*flex\s*:/.test(m[2]!))
      .flatMap((m) => m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' ')))
      .filter((s) => /> \.rl-chip$/.test(s));
    const large = ":root[data-text='large'] .rl-cluster[data-view='chips'] > .rl-chip";
    const others = sizing.filter((s) => s !== large);
    expect(sizing).toContain(large);
    expect(others.length).toBeGreaterThan(0);
    expect(others.filter((s) => weight(s) >= weight(large))).toEqual([]);
  });

  it('drops the commander’s line under the hold clock at any width', () => {
    const up = ":root[data-text='large'] .rl-cmd:has(~ .rl-clock[data-up]:not([data-hud-hidden]))";
    expect(rule(`${up} .rl-cmd__quote`)).toBe('margin-top: var(--s3);');
    expect(rule(`${up} .rl-cmd__page`)).toBe('margin-inline-start: 0;');
  });
});
