/**
 * Task B4.1: the fog-of-war computation, extracted to plain functions.
 *
 * `updateFog`/`hasSight`/`isVisible` (`renderer.ts:1020-1197`) read
 * `this.sim` directly because Pixi has one sitting right there, but nothing
 * in the algorithm itself needs a `Sim` instance -- only its dimensions,
 * `alive`, `side`, `typeIdx`, `posX`/`posY`, a per-type sight radius,
 * `blocked`, and a low-profile predicate over structures. Every one of those
 * is a plain array or a plain function, so the whole model is portable and,
 * critically, testable under `environment: 'node'` -- `ThreeRenderer`
 * constructs a `WebGLRenderer` and cannot be built there at all, and fog is
 * the one subsystem where a subtle error stays invisible until a player
 * complains an enemy appeared out of nowhere. There is no screenshot that
 * catches an off-by-one in a sight radius.
 *
 * Ported faithfully from `renderer.ts`; the three load-bearing details
 * (decay-before-reveal, viewer-side-only, the low-profile exemption) are called
 * out at each function below, matching the source's own comments rather than
 * re-deriving them.
 */

/**
 * Everything `computeFog` needs for one tick, in the struct-of-arrays shape
 * the sim itself already keeps (`Sim`'s own `alive`/`side`/`typeIdx`/`posX`/
 * `posY`, `renderer.ts:836-840`). `typeIdx` and the per-type sight radius are
 * kept as two separate arrays -- `typeIdx` per entity, `sightByType` indexed
 * BY that type index -- rather than a single per-entity `sight` array,
 * because sight is a property of the unit TYPE (`UnitType.sight`,
 * `packages/sim/src/sim.ts:348`), identical for every living entity of that
 * type; a caller building `sightByType` once per frame (or once per mission,
 * since it never changes) is strictly cheaper than re-resolving `fx.toNumber
 * (unitTypes[typeIdx[i]].sight)` per entity per tick the way `updateFog`
 * itself does, and behaviourally identical.
 *
 * `posX`/`posY` are left as raw Q16.16 ints (`Sim`'s own storage,
 * `renderer.ts:672-673`), not `Fx` -- this module has no reason to import
 * `@lions/sim`'s `Fx` type alias for what is, at the boundary, still just
 * `number`; the `/ 65536` conversion below is the same one `updateFog`
 * itself performs inline (`renderer.ts:1030-1031`).
 */
export interface FogInput {
  readonly width: number;
  readonly height: number;
  readonly entityCount: number;
  readonly alive: Uint8Array;
  readonly side: Uint8Array;
  readonly typeIdx: Uint16Array;
  /** Q16.16. */
  readonly posX: Int32Array;
  /** Q16.16. */
  readonly posY: Int32Array;
  /** Sight radius in tiles, indexed by `typeIdx`, already `fx.toNumber`'d. */
  readonly sightByType: Float64Array;
  readonly blocked: Uint8Array;
  readonly isLowProfile: (x: number, y: number) => boolean;
  /** GH-3054: the ground a sight line must clear. Required, so no caller can forget it; `fogReliefOf` builds it from a `Sim`. */
  readonly relief: FogRelief;
  /** GH-3064: the window unit `i` looks from, null when it stands in the open. Required, for the same reason; `fogWindowOf` builds it. */
  readonly windowOf: (i: number) => FogWindow | null;
  /** The side whose units reveal (network design §5.1); 0 in single-player. */
  readonly viewerSide: number;
  /** Field works (#277): fixed eyes that are not entities -- a complete own
   *  sensor structure. Tile
   *  coordinates (centre, may be fractional), sight in tiles. Absent or empty
   *  is today's behaviour exactly. */
  readonly extraObservers?: readonly { readonly x: number; readonly y: number; readonly sight: number }[];
}

/** GH-3054: what the sim's sight line reads off the ground, with the sim's own two heights (`EYE_HEIGHT`, `BLOCK_RISE`), in levels. */
export interface FogRelief {
  /** Levels per tile (`Sim.elevation`), row-major. All zero on a flat map. */
  readonly elevation: ArrayLike<number>;
  /** How far above its ground a unit sees from, and is seen at. */
  readonly eyeHeight: number;
  /** What a wall or a rock adds to the ground it stands on. */
  readonly blockRise: number;
}

/** GH-3064: how a man in a building looks out, as the sim has it (`Sim.lookoutOf`, `Sim.lookoutTile`). */
export interface FogWindow {
  /** His sight from inside, in tiles. */
  readonly sight: number;
  /** Levels his floor lifts his eye above the ground of the window's tile. */
  readonly lift: number;
  /** The building's footprint box, in tiles, both ends included: no window is outside it. */
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  /** The tile he looks from toward the centre of tile (x, y), row-major. */
  readonly tileToward: (x: number, y: number) => number;
}

/**
 * One tick of fog-of-war (`updateFog`, `renderer.ts:1020-1050`). Per tile: 0
 * never seen, 1 explored but not currently observed, 2 in sight right now.
 *
 * Returns a NEW array rather than mutating `prev` in place -- this module is
 * pure functions, not a class with an owned `this.fog`; the caller (a later
 * task's `ThreeRenderer`) owns the array identity and reassigns it, exactly
 * the way `entityFrame` (`units/frame-state.ts`) returns a fresh result
 * rather than writing through a passed-in one. `prev` itself is never
 * written to.
 *
 * Two things happen in a fixed order, and the order is the point:
 *
 * 1. **Decay before reveal.** Every tile currently at 2 drops to 1 FIRST,
 *    unconditionally, before any unit re-reveals anything this tick
 *    (`renderer.ts:1024-1025`, "Anything currently visible decays to
 *    'explored' before we re-reveal"). Skip this and a tile a unit has
 *    walked away from never dims -- fog would only ever grow, not track
 *    where the player currently is. Explored (>=1) is still monotonic: this
 *    step never sets a tile back to 0.
 * 2. **Only living units on the VIEWER's side reveal.** `alive[i] === 0 ||
 *    side[i] !== viewerSide` skips the entity outright (`renderer.ts:1029`)
 *    -- fog is what the PLAYER can see, and the player is `viewerSide` (0 in
 *    single-player, so the rule did not change there); a dead unit has no
 *    eyes either.
 *
 * For each qualifying entity, scans a `ceil(sight)` square around its tile
 * (cheap bounding box) and rejects anything outside the true circular sight
 * radius on squared distance (`renderer.ts:1041-1043`) -- the square is
 * necessarily looser than the circle it bounds, so a tile at the SQUARE's
 * corner is exactly the case the squared-distance check exists to reject;
 * `fog.test.ts` asserts this directly, not merely that revealing happens
 * somewhere.
 */
export function computeFog(prev: Uint8Array, input: FogInput): Uint8Array {
  const {
    entityCount,
    alive,
    side,
    typeIdx,
    posX,
    posY,
    sightByType,
    viewerSide,
    extraObservers,
  } = input;
  const fog = prev.slice();

  // 1. Decay: 2 -> 1, before anything re-reveals this tick.
  for (let t = 0; t < fog.length; t++) if (fog[t] === 2) fog[t] = 1;

  // 2. Reveal: only living units on the viewer's side.
  for (let i = 0; i < entityCount; i++) {
    if (alive[i] === 0 || side[i] !== viewerSide) continue;
    const window = input.windowOf(i);
    if (window === null) revealFrom(fog, input, posX[i] / 65536, posY[i] / 65536, sightByType[typeIdx[i]]);
    else revealFromWindow(fog, input, window);
  }

  if (extraObservers !== undefined) {
    for (const o of extraObservers) revealFrom(fog, input, o.x, o.y, o.sight);
  }

  return fog;
}

/** Marks every tile a viewer at (ux, uy) tiles with `sight` tiles of sight
 *  can see as 2, in place on `fog`. */
function revealFrom(fog: Uint8Array, input: FogInput, ux: number, uy: number, sight: number): void {
  const { width, height, blocked, isLowProfile, relief } = input;
  const tx = ux | 0;
  const ty = uy | 0;
  const r = Math.ceil(sight);
  for (let y = ty - r; y <= ty + r; y++) {
    if (y < 0 || y >= height) continue;
    for (let x = tx - r; x <= tx + r; x++) {
      if (x < 0 || x >= width) continue;
      const t = y * width + x;
      if (fog[t] === 2) continue;
      const dx = x + 0.5 - ux;
      const dy = y + 0.5 - uy;
      if (dx * dx + dy * dy > sight * sight) continue;
      if (hasSight(blocked, width, isLowProfile, relief, tx, ty, x, y)) fog[t] = 2;
    }
  }
}

/** GH-3064: `revealFrom` for a man in a building. Each tile is looked at from the window the sim would pick for it, lifted to his
 *  floor, and his reach is measured from there. His own walls need no exception: the window is the building's nearest tile to the one
 *  looked at, and every step of the line is nearer still. */
function revealFromWindow(fog: Uint8Array, input: FogInput, window: FogWindow): void {
  const { width, height, blocked, isLowProfile, relief } = input;
  const { sight, lift } = window;
  const r = Math.ceil(sight);
  for (let y = Math.max(0, window.minY - r); y <= Math.min(height - 1, window.maxY + r); y++) {
    for (let x = Math.max(0, window.minX - r); x <= Math.min(width - 1, window.maxX + r); x++) {
      const t = y * width + x;
      if (fog[t] === 2) continue;
      const eye = window.tileToward(x, y);
      const ex = eye % width;
      const ey = (eye - ex) / width;
      if ((x - ex) * (x - ex) + (y - ey) * (y - ey) > sight * sight) continue;
      if (hasSight(blocked, width, isLowProfile, relief, ex, ey, x, y, lift)) fog[t] = 2;
    }
  }
}

/**
 * Bresenham line-of-sight over `blocked` and the ground (`renderer.ts:1052-1071`): walls
 * and rising ground cast fog shadows. The wall tile itself is always visible (you can see the
 * building you're standing next to) -- both the start and end checks below
 * return `true` before the blocked check is ever consulted for that tile.
 *
 * `isLowProfile(x, y)` exempts a tile from blocking even when `blocked[t]`
 * is set. `renderer.ts:1073-1075`'s own comment is why this exists and is
 * reproduced here rather than re-derived: "A chest-high wall casts no fog
 * shadow, because the sim lets sight and fire cross it. Without this the
 * compound's own garrison would be shooting at men the fog swears they
 * cannot see." Drop the exemption and every low-profile structure (a fence,
 * a compound wall) becomes a full sight blocker in the fog model while
 * remaining transparent to the sim's own `losRay` -- the two would disagree
 * about what a unit standing right there can see.
 *
 * GH-3054: the ground, by the sim's own comparison (`Sim.losRay`). The line runs from eye height over the first tile to eye
 * height over the last; a tile between them hides what is behind it when its ground, plus `blockRise` if a wall stands on it,
 * is above the line there. Cross-multiplied by the step count, so it stays in integers as the sim's does. On flat ground it is
 * the old rule exactly: a wall blocks, nothing else does. `lift` raises the eye over the first tile: a garrison's floors above the
 * ground (GH-3064). What it leaves out of the sim's rule is smoke. `fog_height.test.ts` and `fog_window.test.ts` hold it against
 * `Sim.canObserve` on every shipped map.
 */
export function hasSight(
  blocked: Uint8Array,
  w: number,
  isLowProfile: (x: number, y: number) => boolean,
  relief: FogRelief,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  lift = 0
): boolean {
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  const { elevation, eyeHeight, blockRise } = relief;
  const total = dx > dy ? dx : dy;
  const h0 = elevation[y0 * w + x0] + eyeHeight + lift;
  const rise = elevation[y1 * w + x1] + eyeHeight - h0;
  /** The line's height over the tile the loop is on, times `total`. */
  let line = h0 * total;
  let err = dx - dy;
  let x = x0;
  let y = y0;
  for (;;) {
    if (x === x1 && y === y1) return true;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
    if (x === x1 && y === y1) return true;
    line += rise;
    const t = y * w + x;
    const ground = elevation[t] * total;
    if (ground > line) return false;
    if (blocked[t] !== 0 && ground + blockRise * total > line && !isLowProfile(x, y)) return false;
  }
}

/**
 * True when the player can currently (not merely "ever") see this world
 * position -- `PixiRenderer.isVisible` (`renderer.ts:1193-1197`): fog value
 * exactly 2. Off-map is always `false`, matching the source's own bounds
 * check.
 */
export function isFogVisible(fog: Uint8Array, w: number, h: number, wx: number, wy: number): boolean {
  const x = wx | 0;
  const y = wy | 0;
  if (x < 0 || y < 0 || x >= w || y >= h) return false;
  return fog[y * w + x] === 2;
}
