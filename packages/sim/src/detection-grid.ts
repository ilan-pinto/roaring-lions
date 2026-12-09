// GH-24: a uniform bucket grid over tiles for stepDetection's observer x target scan.
//
// The grid changes WHICH pairs are looked at, never what a look decides. A pair is only ever visible when
// `distSqFx(target eye - observer eye) <= sightSq` (`Sim.detectionFrom`), so a target whose tile lies more than
// `ceil(sight) + 1` tiles (Chebyshev) from every tile the observer's eye can stand on is invisible to it by that very
// test, and skipping it changes nothing. The `+ 1` absorbs the 1/256-tile rounding of `distSqFx` and `fx.mul`.
//
// Exactness rests on four rules, each enforced in `Sim.stepDetection` and the equivalence test
// (`detection-grid.test.ts`):
//   1. The OUTER loop stays the observer loop in ascending id. Contact accrual `c += (1 - c) * p` is rounded per step,
//      and `bestObserver` keeps the FIRST observer with the highest p, so the order of observers per (side, target)
//      is load-bearing. The order of targets inside one observer is not: each target writes only its own slot.
//   2. A target in a building is seen at the window nearest the observer, not at its position, so it is never
//      bucketed: it goes on the overflow list, which every observer reads.
//   3. A target outside the map (position < 0 or >= width/height) also goes on the overflow list, so no position
//      ever relies on clamping.
//   4. An observer in a building looks out of any of its building's tiles, so its box is the building's tile
//      bounding box widened by the reach; an observer outside the map scans every target, as before.
// `distSqFx` floors `dx >> 8`, so on a map of width w the magnitude can reach 256 * w, and `x * x + y * y | 0` wraps
// negative once (256 w)^2 + (256 h)^2 reaches 2^31, i.e. once w^2 + h^2 >= 32768 (128 x 128 is the first square
// map: two units at opposite corners, a 256th of a tile in, read as point-blank to the old loop). On such a map a
// far pair can read as near, so the grid is off there and every observer scans every target, as before; `gridFits`
// is the exact condition.
//
// Allocation: every array is sized once at construction (cells from the map, the rest from capacity). `build` and
// `box` allocate nothing. Integers only; no Math.*.

/** Cells are 2^CELL_SHIFT tiles on a side. Correctness does not depend on it, only the work per observer does; the
 *  equivalence test also runs at shift 0 (one-tile cells), where the grid has no slack to hide a wrong bound. */
export const CELL_SHIFT = 2;
/** w^2 + h^2 must stay below this for distSqFx never to wrap between two in-map points (see the header). */
export const GRID_FIT_LIMIT = 32768;

/** True when no two in-map points of a w x h map can wrap distSqFx, so the grid is exact there. */
export function gridFits(width: number, height: number): boolean {
  return width * width + height * height < GRID_FIT_LIMIT;
}

export class DetectionGrid {
  /** False on a map where distSqFx can wrap (`gridFits`): every observer scans every target. */
  readonly on: boolean;
  private readonly width: number;
  private readonly height: number;
  private readonly gw: number;
  private readonly gh: number;
  private readonly shift: number;
  /** Counting-sort bucket starts: the targets of cell c are items[start[c] .. start[c + 1]). */
  readonly start: Int32Array;
  readonly items: Int32Array;
  /** Targets every observer reads: garrisoned, or standing outside the map. */
  readonly overflow: Int32Array;
  overflowN = 0;
  private readonly cursor: Int32Array;
  private readonly cellOf: Int32Array;
  /** `box`'s answer, inclusive cell ranges; empty when cx1 < cx0. */
  cx0 = 0;
  cx1 = -1;
  cy0 = 0;
  cy1 = -1;

  constructor(width: number, height: number, capacity: number, shift = CELL_SHIFT) {
    this.on = gridFits(width, height);
    this.width = width;
    this.height = height;
    this.shift = shift;
    const size = 1 << shift;
    this.gw = this.on ? ((width + size - 1) >> shift) : 0;
    this.gh = this.on ? ((height + size - 1) >> shift) : 0;
    const cells = this.gw * this.gh;
    this.start = new Int32Array(cells + 1);
    this.cursor = new Int32Array(cells);
    const n = this.on ? capacity : 0;
    this.items = new Int32Array(n);
    this.overflow = new Int32Array(n);
    this.cellOf = new Int32Array(n);
  }

  /** Bucket every observable target: alive and not underground (stepDetection's own target filter). Ascending id
   *  within each cell and on the overflow list. */
  build(
    count: number,
    alive: Uint8Array,
    tunnelIn: ArrayLike<number>,
    garrisonedIn: ArrayLike<number>,
    posX: Int32Array,
    posY: Int32Array,
  ): void {
    const start = this.start;
    start.fill(0);
    this.overflowN = 0;
    const wFx = this.width << 16;
    const hFx = this.height << 16;
    for (let t = 0; t < count; t++) {
      this.cellOf[t] = -1;
      if (alive[t] === 0 || tunnelIn[t] >= 0) continue;
      const x = posX[t];
      const y = posY[t];
      if (garrisonedIn[t] >= 0 || x < 0 || y < 0 || x >= wFx || y >= hFx) {
        this.overflow[this.overflowN++] = t;
        continue;
      }
      const c = ((y >> 16) >> this.shift) * this.gw + ((x >> 16) >> this.shift);
      this.cellOf[t] = c;
      start[c + 1]++;
    }
    const cells = this.gw * this.gh;
    for (let c = 0; c < cells; c++) {
      start[c + 1] += start[c];
      this.cursor[c] = start[c];
    }
    for (let t = 0; t < count; t++) {
      const c = this.cellOf[t];
      if (c < 0) continue;
      this.items[this.cursor[c]++] = t;
    }
  }

  /** The cells holding every in-map tile within `reach` tiles (Chebyshev) of the tile box [tx0, tx1] x [ty0, ty1],
   *  into cx0..cx1, cy0..cy1. */
  box(tx0: number, ty0: number, tx1: number, ty1: number, reach: number): void {
    let x0 = tx0 - reach;
    let y0 = ty0 - reach;
    let x1 = tx1 + reach;
    let y1 = ty1 + reach;
    if (x0 < 0) x0 = 0;
    if (y0 < 0) y0 = 0;
    if (x1 > this.width - 1) x1 = this.width - 1;
    if (y1 > this.height - 1) y1 = this.height - 1;
    if (x1 < x0 || y1 < y0) {
      this.cx0 = 0;
      this.cx1 = -1;
      this.cy0 = 0;
      this.cy1 = -1;
      return;
    }
    this.cx0 = x0 >> this.shift;
    this.cx1 = x1 >> this.shift;
    this.cy0 = y0 >> this.shift;
    this.cy1 = y1 >> this.shift;
  }

  /** Index of cell (cx, cy) into `start`. */
  cell(cx: number, cy: number): number {
    return cy * this.gw + cx;
  }
}

/** Whole tiles an observer's sight can reach, rounded up, plus one tile for distSqFx's rounding. `sight` is Fx. */
export function reachTiles(sight: number): number {
  return ((sight + 0xffff) >> 16) + 1;
}
