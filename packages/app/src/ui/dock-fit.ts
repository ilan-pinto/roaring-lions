/**
 * GH-3384: the reinforcements dock never starts higher than the bottom of what stands above it in the left column,
 * the radio box, or the top strip while the box is closed. When there is not room for every row, the dock gives way:
 * its grid keeps the whole rows that fit and scrolls (theme.css, `.rl-dock__grid[data-scroll]`).
 *
 * The two boxes are positioned on their own, one from the top and one from the bottom, so no style rule can relate
 * them: the limit is measured.
 *
 * Nobody's button moves under them. While the pointer or the keyboard is in the dock it never grows; when it must
 * shrink (the box opens), the tiles still in view stay where they are.
 */
import type { Disposer } from '../shell/router';

/** The grid's height that holds only whole rows within `available`, or null when every row fits. `rowBottoms` are
 *  each row's bottom edge measured from the grid's top, ascending. One row is always kept: a button is never cut. */
export function gridLimit(rowBottoms: readonly number[], available: number): number | null {
  const all = rowBottoms[rowBottoms.length - 1];
  const first = rowBottoms[0];
  if (all === undefined || first === undefined || all <= available + 0.5) return null;
  let limit = first;
  for (const bottom of rowBottoms) if (bottom <= available + 0.5) limit = bottom;
  return limit;
}

function rowBottomsOf(grid: HTMLElement): number[] {
  const first = grid.firstElementChild;
  if (!first) return [];
  const top = first.getBoundingClientRect().top;
  const bottoms = new Set<number>();
  for (const child of grid.children) bottoms.add(Math.round((child.getBoundingClientRect().bottom - top) * 10) / 10);
  return [...bottoms].sort((a, b) => a - b);
}

/** Is somebody about to press a button here: the pointer over the dock, or the keyboard on one of its buttons. */
function engaged(dock: HTMLElement): boolean {
  if (dock.matches(':hover')) return true;
  const focused = dock.ownerDocument.activeElement;
  if (!focused || !dock.contains(focused)) return false;
  // A button clicked with the mouse keeps focus without a ring; only the keyboard's focus counts.
  try {
    return focused.matches(':focus-visible');
  } catch {
    return true; // no `:focus-visible` in this engine: hold still
  }
}

/** Set the grid's limit once, from where things are now. */
export function fitDock(dock: HTMLElement, grid: HTMLElement, above: readonly (Element | null)[]): void {
  const box = dock.getBoundingClientRect();
  if (box.height === 0) return; // the dock is off screen; there is nothing to measure
  const ceiling = Math.max(0, ...above.map((e) => e?.getBoundingClientRect().bottom ?? 0));
  const gap = parseFloat(getComputedStyle(dock).bottom) || 0;
  // What the dock holds besides the grid (its header, the camps' rows) does not change with the grid's height.
  const chrome = box.height - grid.getBoundingClientRect().height;
  const limit = gridLimit(rowBottomsOf(grid), box.bottom - ceiling - gap - chrome);

  const now = grid.hasAttribute('data-scroll') ? parseFloat(grid.style.maxHeight) : null;
  if (limit === now) return;
  const held = engaged(dock);
  if (held && now !== null && (limit === null || limit > now)) return; // grow later, when they have left

  const height = grid.getBoundingClientRect().height;
  const scrolled = grid.scrollTop;
  grid.toggleAttribute('data-scroll', limit !== null);
  grid.style.maxHeight = limit === null ? '' : `${limit}px`;
  // The grid's foot does not move, so what leaves leaves at the top: scroll by the same amount and the rest stay put.
  if (held && limit !== null) grid.scrollTop = scrolled + (height - limit);
}

/**
 * Keep `dock` under the radio box for as long as it stands. `host` is the element both were appended to; the box and
 * the strip are looked up there on every pass, and watched when they exist.
 */
export function watchDockFit(dock: HTMLElement, grid: HTMLElement, host: HTMLElement): Disposer {
  const above = (): (Element | null)[] => [host.querySelector('.rl-strip'), host.querySelector('.rl-cmd')];
  let frame = 0;
  // Measured on the next frame: writing sizes inside a ResizeObserver callback makes the browser report a loop.
  const later = (): void => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      fitDock(dock, grid, above());
    });
  };
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
  for (const el of [host, dock, ...above()]) if (el) sizes?.observe(el);
  dock.addEventListener('pointerleave', later);
  dock.addEventListener('focusout', later);
  later();
  return () => {
    sizes?.disconnect();
    dock.removeEventListener('pointerleave', later);
    dock.removeEventListener('focusout', later);
    cancelAnimationFrame(frame);
    frame = 0;
  };
}
