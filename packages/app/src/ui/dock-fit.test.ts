// @vitest-environment jsdom
/**
 * GH-3384: the reinforcements dock never starts higher than the radio box above it.
 *
 * jsdom lays nothing out, so every rectangle here is a stub, in the numbers of a 1280x720 window: a 70px strip, a
 * radio box from 80 down, a dock standing on 712 with 30px above its grid, and eight rows of 60px tiles 4px apart.
 * The stubbed grid and dock follow the grid's `max-height`, as a browser's would.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitDock, gridLimit, watchDockFit } from './dock-fit';
import { ReinforcementDock, type ProductionRuntime } from './production';

const EIGHT_ROWS = [60, 124, 188, 252, 316, 380, 444, 508];

function stub(el: Element, rect: () => { top: number; bottom: number }): void {
  el.getBoundingClientRect = (): DOMRect => {
    const { top, bottom } = rect();
    return { top, bottom, height: bottom - top, width: 0, left: 0, right: 0, x: 0, y: top, toJSON: () => ({}) };
  };
}

/** A body with the strip, the radio box and a dock of eight tiles, one column; `set.box` is the box's foot, 0 = gone. */
function screen(boxBottom: number) {
  document.body.innerHTML = '';
  const set = { box: boxBottom, strip: 70 };
  const make = (cls: string, parent: Element, tag = 'div'): HTMLElement => {
    const el = document.createElement(tag);
    el.className = cls;
    parent.appendChild(el);
    return el;
  };
  const strip = make('rl-strip', document.body);
  const box = make('rl-cmd', document.body);
  const dock = make('rl-dock', document.body);
  dock.style.bottom = '8px';
  const grid = make('rl-dock__grid', dock);
  const tiles = EIGHT_ROWS.map(() => make('rl-tile', grid, 'button'));
  const gridHeight = (): number => (grid.style.maxHeight ? parseFloat(grid.style.maxHeight) : 508);
  stub(strip, () => ({ top: 0, bottom: set.strip }));
  stub(box, () => (set.box ? { top: 80, bottom: set.box } : { top: 0, bottom: 0 }));
  stub(dock, () => ({ top: 712 - 30 - gridHeight(), bottom: 712 }));
  stub(grid, () => ({ top: 712 - gridHeight(), bottom: 712 }));
  tiles.forEach((t, i) => stub(t, () => ({ top: 204 + i * 64, bottom: 264 + i * 64 })));
  let scrollTop = 0;
  Object.defineProperty(grid, 'scrollTop', { configurable: true, get: () => scrollTop, set: (v: number) => (scrollTop = v) });
  const fit = (): void => fitDock(dock, grid, [strip, box]);
  return { set, strip, box, dock, grid, tiles, fit };
}

/** jsdom has no pointer: answer `:hover` for this one element. */
function hover(el: HTMLElement): void {
  Object.defineProperty(el, 'matches', { configurable: true, value: (sel: string): boolean => sel === ':hover' });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('gridLimit', () => {
  it('is no limit while every row fits', () => {
    expect(gridLimit(EIGHT_ROWS, 508)).toBeNull();
    expect(gridLimit(EIGHT_ROWS, 900)).toBeNull();
    expect(gridLimit([], 0)).toBeNull();
  });

  it('keeps the whole rows that fit, never part of one', () => {
    expect(gridLimit(EIGHT_ROWS, 507)).toBe(444);
    expect(gridLimit(EIGHT_ROWS, 444)).toBe(444);
    expect(gridLimit(EIGHT_ROWS, 443)).toBe(380);
  });

  it('keeps one row where not even one fits', () => {
    expect(gridLimit(EIGHT_ROWS, 10)).toBe(60);
    expect(gridLimit(EIGHT_ROWS, -40)).toBe(60);
  });

  it('reads rows of different heights as they are', () => {
    expect(gridLimit([14, 78, 142], 100)).toBe(78);
  });
});

describe('the dock under the radio box', () => {
  it('under a five-line quote keeps six rows, and starts below the box', () => {
    const s = screen(261);
    s.fit();
    expect(s.grid.style.maxHeight).toBe('380px');
    expect(s.grid.hasAttribute('data-scroll')).toBe(true);
    expect(s.dock.getBoundingClientRect().top).toBe(302); // 8px and more under the box at 261
  });

  it('under a three-line quote keeps seven', () => {
    const s = screen(209);
    s.fit();
    expect(s.grid.style.maxHeight).toBe('444px');
  });

  it('has its full height when the box is closed, and still stays under the strip', () => {
    const s = screen(0);
    s.fit();
    expect(s.grid.style.maxHeight).toBe('');
    expect(s.grid.hasAttribute('data-scroll')).toBe(false);
    s.set.strip = 300;
    s.fit();
    expect(s.grid.style.maxHeight).toBe('316px');
  });

  it('takes the height back when the box goes, once nobody is on it', () => {
    const s = screen(261);
    s.fit();
    s.set.box = 0;
    s.fit();
    expect(s.grid.style.maxHeight).toBe('');
    expect(s.grid.hasAttribute('data-scroll')).toBe(false);
  });

  it('does not grow while the keyboard is on a button, and grows when it has left', () => {
    const s = screen(261);
    s.fit();
    s.tiles[0]!.focus();
    s.set.box = 0;
    s.fit();
    expect(s.grid.style.maxHeight).toBe('380px');
    s.tiles[0]!.blur();
    s.fit();
    expect(s.grid.style.maxHeight).toBe('');
  });

  it('does not grow while the pointer is over it', () => {
    const s = screen(261);
    s.fit();
    hover(s.dock);
    s.set.box = 144;
    s.fit();
    expect(s.grid.style.maxHeight).toBe('380px');
  });

  it('shrinks under the pointer all the same, and keeps the tiles in view where they are', () => {
    const s = screen(209);
    s.fit();
    s.grid.scrollTop = 64;
    hover(s.dock);
    s.set.box = 261;
    s.fit();
    expect(s.grid.style.maxHeight).toBe('380px');
    expect(s.grid.scrollTop).toBe(128); // one row left at the top, so the scroll moves one row
  });

  it('leaves the scroll at the top where nobody is on it', () => {
    const s = screen(209);
    s.fit();
    s.set.box = 261;
    s.fit();
    expect(s.grid.scrollTop).toBe(0);
  });

  it('measures nothing while the dock is off screen', () => {
    const s = screen(261);
    stub(s.dock, () => ({ top: 0, bottom: 0 }));
    s.fit();
    expect(s.grid.style.maxHeight).toBe('');
  });
});

describe('watching', () => {
  const observers: { seen: Element[]; fire: () => void; gone: boolean }[] = [];
  const stubObserver = (): void => {
    observers.length = 0;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly me: (typeof observers)[number];
        constructor(cb: () => void) {
          this.me = { seen: [], fire: cb, gone: false };
          observers.push(this.me);
        }
        observe(el: Element): void {
          this.me.seen.push(el);
        }
        disconnect(): void {
          this.me.gone = true;
        }
      }
    );
  };

  it('fits on the next frame, again when the box resizes, and when the pointer leaves', () => {
    vi.useFakeTimers();
    stubObserver();
    const s = screen(209);
    const off = watchDockFit(s.dock, s.grid, document.body);
    expect(observers[0]!.seen).toEqual([document.body, s.dock, s.strip, s.box]);
    vi.advanceTimersToNextFrame();
    expect(s.grid.style.maxHeight).toBe('444px');
    s.set.box = 261;
    observers[0]!.fire();
    vi.advanceTimersToNextFrame();
    expect(s.grid.style.maxHeight).toBe('380px');
    s.set.box = 0;
    s.dock.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersToNextFrame();
    expect(s.grid.style.maxHeight).toBe('');
    off();
  });

  it('lets go of everything when disposed', () => {
    vi.useFakeTimers();
    stubObserver();
    const s = screen(209);
    watchDockFit(s.dock, s.grid, document.body)();
    expect(observers[0]!.gone).toBe(true);
    s.dock.dispatchEvent(new Event('focusout'));
    vi.advanceTimersToNextFrame();
    expect(s.grid.style.maxHeight).toBe('');
  });

  it('is what the dock itself sets up, and takes down', () => {
    stubObserver();
    document.body.innerHTML = '<div class="rl-cmd"></div>';
    const runtime: ProductionRuntime = {
      logistics: 1000,
      intel: 100,
      supportCost: () => 10,
      production: [],
      buildBlockedReason: () => null,
      popCapped: () => false,
      populationView: () => null,
      canBuild: () => true,
    };
    const dock = new ReinforcementDock(document.body, {
      units: [],
      runtime,
      note: () => {},
      onArm: () => {},
      dispatch: () => {},
    });
    const seen = observers[0]!.seen;
    expect(seen).toContain(document.querySelector('.rl-cmd'));
    expect(seen).toContain(document.querySelector('.rl-dock'));
    expect(observers[0]!.gone).toBe(false);
    dock.destroy();
    expect(observers[0]!.gone).toBe(true);
  });
});

describe('the scrolling grid in the stylesheet', () => {
  // Comments blanked first: prose never counts as a declaration.
  const css = readFileSync(join(__dirname, 'theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const rule = (selector: string): string => {
    const at = css.indexOf(`\n${selector} {`);
    if (at < 0) throw new Error(`no rule for ${selector}`);
    return css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at)).replace(/\s+/g, ' ').trim();
  };

  it('scrolls, snaps to rows and takes the wheel', () => {
    const grid = rule('.rl-dock__grid[data-scroll]');
    for (const d of ['overflow: hidden auto;', 'scroll-snap-type: y mandatory;', 'pointer-events: auto;', 'overscroll-behavior: contain;']) {
      expect(grid).toContain(d);
    }
    expect(rule('.rl-dock__grid[data-scroll] > *')).toBe('scroll-snap-align: start;');
    expect(rule('.rl-dock__grid[data-scroll] > .rl-dock__group')).toContain('min-height: var(--tile);');
  });

  it('cuts nothing at its edges: room on the right for a long lock word and the bar, the focus ring inward', () => {
    const grid = rule('.rl-dock__grid[data-scroll]');
    expect(grid).toContain('padding-inline-end: var(--s1);');
    expect(grid).toContain('scrollbar-gutter: stable;');
    expect(rule('.rl-dock__grid[data-scroll] .rl-tile:focus-visible')).toBe('outline-offset: -2px;');
  });
});
