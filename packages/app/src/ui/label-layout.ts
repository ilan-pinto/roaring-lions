// Town-label collision avoidance for the campaign board (both renderers).
//
// A dozen towns can project close enough together -- on the 3D board, as the
// basin turns; on the flat board, wherever two of `world.json`'s `at` points
// sit near each other -- that their name labels overlap into an unreadable
// smear. `nudgeLabels` computes a per-town vertical offset that clears every
// collision, greedily, so a caller can apply it as one CSS custom property
// per label rather than reflowing the DOM.

export interface LabelBox {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Greedy top-down: sort by y, and push each label below every already-placed
 *  label whose horizontal span it shares. Offsets are downward only, so a pin
 *  keeps its label near it and the pass is stable frame to frame. O(n²) over
 *  a dozen towns, called once per frame while the board turns. */
export function nudgeLabels(items: readonly LabelBox[], gap: number): ReadonlyMap<string, number> {
  const placed: { x0: number; x1: number; y1: number }[] = [];
  const out = new Map<string, number>();
  for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    let top = it.y;
    for (const p of placed) {
      const sharesX = it.x < p.x1 && it.x + it.w > p.x0;
      if (sharesX && top < p.y1 + gap) top = p.y1 + gap;
    }
    out.set(it.id, top - it.y);
    placed.push({ x0: it.x, x1: it.x + it.w, y1: top + it.h });
  }
  return out;
}

export interface LabelPlacement {
  /** Signed vertical offset of the label from its pin's own row (px). */
  readonly dy: number;
  /** True when the label stands LEFT of its pin instead of right. */
  readonly flip: boolean;
}

/** How many label rows a label may be moved from its pin, each way. Caps the
 *  leader: 17 labels in one column fit in 6 rows up and 6 down on two sides. */
export const MAX_ROWS = 6;

/**
 * Two-sided, two-direction placement for the 3D board, where the PIN stays on
 * its point and only the label moves. `items` are `pinLabelBox` boxes: `x`,`y`
 * are the pin's point (label centred vertically on `y`), `w` is reach + label
 * + pad, `h` the label height. Each label tries, in cost order, its own row on
 * the right, then rows up and down on the right, then the same on the left
 * (a flip costs `FLIP_ROWS` rows of leader), and takes the first slot that
 * overlaps no label already placed. A pin's ring is a tie-breaker only. `prev` is last frame's result, kept while still clear (hysteresis). If no
 * slot within `MAX_ROWS` is clear (it cannot be for any real board), the
 * least-overlapping slot wins rather than a runaway leader.
 */
export function placeLabels(
  items: readonly LabelBox[],
  gap: number,
  prev?: ReadonlyMap<string, LabelPlacement>
): ReadonlyMap<string, LabelPlacement> {
  const FLIP_ROWS = 1.5;
  // Ring avoidance is a TIE-BREAKER only (a quarter of a step): a label stays on
  // its own row whenever that row is free, as PA-20 requires.
  const RING_FRACTION = 0.25;
  // Hysteresis: a label keeps last frame's slot while it is still clear and no
  // more than this many rows worse than the best one, so the board turning a
  // degree does not make labels hop between rows and sides.
  const HOLD_ROWS = 1;
  const RING_HALF = 9;
  const out = new Map<string, LabelPlacement>();
  const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const order = [...items].sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const it of order) {
    const row = it.h + gap;
    const step = row / 2;
    let best: { dy: number; flip: boolean; area: number; cost: number } | null = null;
    let held: { dy: number; flip: boolean; area: number; cost: number } | null = null;
    const before = prev?.get(it.id);
    for (const flip of [false, true]) {
      for (let k = -MAX_ROWS * 2; k <= MAX_ROWS * 2; k++) {
        const dy = k * step;
        const x0 = flip ? it.x - it.w : it.x;
        const x1 = x0 + it.w;
        const y0 = it.y + dy - it.h / 2;
        const y1 = y0 + it.h;
        let area = 0;
        for (const p of placed) {
          const ox = Math.min(x1, p.x1) - Math.max(x0, p.x0);
          const oy = Math.min(y1 + gap, p.y1) - Math.max(y0 - gap, p.y0);
          // Strictly closer than `gap` is a collision, even for a zero-height box.
          if (ox > 0 && y1 + gap > p.y0 && y0 - gap < p.y1) area += ox * Math.max(oy, 1);
        }
        let cost = Math.abs(dy) + (flip ? FLIP_ROWS * row : 0);
        for (const o of items) {
          if (o.id === it.id) continue;
          if (o.x + RING_HALF > x0 && o.x - RING_HALF < x1 && o.y + RING_HALF / 2 > y0 && o.y - RING_HALF / 2 < y1) cost += RING_FRACTION * step;
        }
        const better =
          best === null ||
          (area === 0 ? best.area !== 0 || cost < best.cost : best.area !== 0 && area < best.area);
        if (better) best = { dy, flip, area, cost };
        if (before && area === 0 && before.flip === flip && Math.abs(before.dy - dy) < 1e-6) held = { dy, flip, area, cost };
      }
    }
    const pick = held && best && best.area === 0 && held.cost - best.cost <= HOLD_ROWS * row ? held : (best ?? { dy: 0, flip: false });
    out.set(it.id, { dy: pick.dy, flip: pick.flip });
    const x0 = pick.flip ? it.x - it.w : it.x;
    const y0 = it.y + pick.dy - it.h / 2;
    placed.push({ x0, x1: x0 + it.w, y0, y1: y0 + it.h });
  }
  return out;
}

/**
 * The box a 3D-board pin occupies on screen, for `nudgeLabels` (PA-20).
 *
 * The pin's own point is where the ring sits; the label is `reach` pixels to
 * its right (`translate(0.875rem, ...)` in theme.css) and then `labelW` wide.
 * `onFrame` used to hand `nudgeLabels` the pin point and the LABEL's width, a
 * span that starts at the ring and ends `reach` short of where the label
 * really ends -- so a neighbour whose ring stood within `reach` of this
 * label's tail read as clear, and "Beit Sahwan 0/15" ran into "Qarn Hadid".
 * `pad` keeps two labels on one row from touching end to end.
 */
export function pinLabelBox(
  id: string,
  point: { x: number; y: number },
  label: { w: number; h: number },
  reach: number,
  pad: number
): LabelBox {
  return { id, x: point.x, y: point.y, w: reach + label.w + pad, h: label.h };
}
