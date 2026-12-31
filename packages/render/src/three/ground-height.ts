/**
 * The ground-height query units, FX, wrecks, shadows and the camera all
 * stand on, plus the world-Y conversion the ground mesh's own height is
 * derived through.
 *
 * ## It used to sample terraces; it samples the drawn surface now
 *
 * Task B3.2 wrote this to sample the CONTAINING TILE and return its integer
 * level, "matching Pixi's `groundOffset` and B2's terraced ground mesh
 * exactly: both sample by `Math.floor`, deliberately, so a unit crossing a
 * terrace steps up rather than ramping across a cliff face with no geometry
 * there to stand on."
 *
 * `terrain/ground.ts` no longer draws terraces on open ground, so that
 * reasoning now argues for the opposite answer: there IS geometry there to
 * stand on, and sampling the integer would float a unit above every valley
 * and sink it into every hill. The rule is unchanged in spirit -- **sample
 * what is drawn** -- and `terrain/surface.ts` is what is drawn.
 *
 * ## Two callers' worth of type, one function
 *
 * The first parameter accepts either shape:
 *
 *  - A `TerrainSurface`. What `ThreeRenderer` holds and what production
 *    always passes; `retained.elevation` is typed as one, so the compiler
 *    guarantees it.
 *  - A raw `Uint8Array` elevation grid, or null. The pre-existing shape,
 *    kept because a good deal of this backend's test suite constructs one by
 *    hand and because the answer it gives -- the containing tile's integer
 *    level -- is still exactly right for a TERRACE and for flat ground.
 *    A raw grid gets the pre-2026-09-03 terraced answer, deliberately and
 *    with no smoothing, because a bare grid does not carry the `blocked`
 *    mask the terrace rule needs and guessing one would be worse than
 *    answering the older question honestly.
 *
 * `groundLevelAt` therefore returns a FLOAT now where it used to return an
 * integer. Its one arithmetic consumer, `units/pick.ts`, multiplies it by
 * `ELEV_STEP` to get a lift in screen pixels, which is strictly better for a
 * fractional level: picking mid-slope now hits the ground the player can
 * see rather than the terrace that is no longer drawn.
 */
import { levelAt, WORLD_PER_LEVEL } from './terrain/shared';
import { humpRiseAt, smoothWorldY, surfaceLevel, type TerrainSurface } from './terrain/surface';
import { cliffMarkY, type CliffContext } from './terrain/cliff';
import type { TerrainInput } from './terrain/types';

/** Never mutated, never indexed past its own zero length -- `levelAt` only
 *  reads `blocked`/`cover` array identity, never their contents, so one
 *  shared empty array for both fields is safe to reuse across every call. */
const EMPTY_BYTES = new Uint8Array(0);

/**
 * What every ground-height consumer in this backend accepts.
 *
 * A union rather than a straight swap to `TerrainSurface` so the change
 * stays a widening: every existing call site and every existing fixture
 * keeps compiling and keeps meaning what it meant. `ThreeRenderer`'s own
 * `retained.elevation` is typed as the narrow `TerrainSurface | null`, which
 * is what makes "production always samples the drawn surface" a compiler
 * guarantee rather than a convention.
 */
export type ElevationSource = Uint8Array | TerrainSurface | null;

function isSurface(src: ElevationSource): src is TerrainSurface {
  return src !== null && !(src instanceof Uint8Array);
}

/**
 * Height of the drawn ground under world point `(x, y)`, in ELEVATION
 * LEVELS -- fractional over interpolated ground, exactly the tile's own
 * integer over a terrace or flat ground, and 0 off the map (the rule
 * `levelAt` has always used, and what makes a rim tile show its full face).
 */
export function groundLevelAt(
  elevation: ElevationSource,
  width: number,
  height: number,
  x: number,
  y: number
): number {
  if (isSurface(elevation)) return surfaceLevel(elevation, x, y);
  const input: TerrainInput = {
    width,
    height,
    decor: null,
    elevation,
    blocked: EMPTY_BYTES,
    cover: EMPTY_BYTES,
  };
  return levelAt(input, Math.floor(x), Math.floor(y));
}

/**
 * World-space Y (three.js height) of the ground under world point `(x,
 * y)`. Derived through `WORLD_PER_LEVEL`, not an independent constant --
 * if the two ever disagreed, a unit would float above or sink into its own
 * tile.
 */
export function groundWorldY(
  elevation: ElevationSource,
  width: number,
  height: number,
  x: number,
  y: number
): number {
  return groundLevelAt(elevation, width, height, x, y) * WORLD_PER_LEVEL;
}

/**
 * World-space Y of TILE `(tx, ty)` itself -- for a whole-tile decal (a fog
 * quad, a smoke puff, a trail mark) rather than for a point on the ground.
 *
 * Samples the tile's CENTRE, and the distinction only started existing on
 * 2026-09-03. While the ground was terraced, `groundWorldY(elevation, w, h,
 * tx, ty)` with integer arguments floored into tile `(tx, ty)` and returned
 * its own flat height, so the three tile-loop builders passed integers and
 * got exactly what they wanted. Against an interpolated surface those same
 * integers name the tile's top-left CORNER, which on a slope is up to HALF A
 * LEVEL from the tile's own height -- and a fog quad half a level out
 * separates from the ground it is supposed to be lying on.
 *
 * Photographed before it was fixed: on `qarn_hadid`'s massif the unexplored
 * half of the frame broke into a lattice of lit slivers where the ground
 * showed between mis-set fog quads.
 *
 * The tile centre is also exactly where the surface passes through the sim's
 * own integer (`terrain/surface.ts`), so on any given tile this returns the
 * identical number the pre-2026-09-03 code did -- which is why fog, smoke and
 * trails are unmoved by the smoothing rather than merely close to it.
 */
export function tileGroundWorldY(
  elevation: ElevationSource,
  width: number,
  height: number,
  tx: number,
  ty: number
): number {
  return groundWorldY(elevation, width, height, tx + 0.5, ty + 0.5);
}

/**
 * The height a ground DECAL's grid vertex takes (fix wave I-4) -- the drawn
 * surface's SMOOTH field, not `groundWorldY`'s terrace dispatch.
 *
 * On open ground the two are the same function. They differ in exactly the
 * two places a decal grid overhangs: over a terrace, where `groundWorldY`
 * reads the pad or ridge top (a wall a vertex would climb) and the smooth
 * field reads the ground `buildTerrainSurface` fills in under it from the
 * open tiles around, so a chord from a ridge foot follows the apron and runs
 * on under the terrace, hidden by the wall's own depth; and off the map,
 * where `groundWorldY` reads 0 and the smooth field replicates the rim, so a
 * mark near a raised edge stays on its level instead of diving. The decal
 * shader discards what then hangs past the edge. Before a surface exists
 * (`Uint8Array` or null) this is `groundWorldY`.
 *
 * GH-3187: on a map that cuts its cliffs (`cliff`, else null) a wall's face may stand back from its tile's line, with the
 * open ground carried in to it as a floor. That floor rises a little toward the face, so the smooth field under the tile
 * lies UNDER it and a crater stopped on the tile's line, a ruled edge a metre short of the rock. Over the floor a vertex
 * takes the floor's own height; over the rock it keeps the smooth field, sunk where a low ledge would let it show
 * (`cliffMarkY`).
 */
export function decalGroundY(
  elevation: ElevationSource,
  width: number,
  height: number,
  x: number,
  y: number,
  cliff: CliffContext | null = null
): number {
  if (isSurface(elevation)) {
    const under = smoothWorldY(elevation, x, y);
    if (cliff === null) return under;
    return cliffMarkY(cliff, x, y, under) ?? under;
  }
  return groundWorldY(elevation, width, height, x, y);
}

/** GH-3187: how far over the ground under its unit's centre a unit's ring may stand on a ridge's flank, in world units:
 *  a tenth of a tile, 0.3 m. */
export const RING_RISE_LIMIT = 0.1;

/**
 * GH-3187 (the manager, 29 Dec 2026): the height a unit's RING takes at `(x, y)`, where `centreY` is the height of a mark
 * under the unit's own centre (`decalGroundY` there).
 *
 * A ring is a mark about a unit, not on the land: on a ridge's flank it does not climb with the ground as a scorch does.
 * Where the ridge's rise would carry it more than `RING_RISE_LIMIT` over the ground under the unit's centre it stays at
 * that height and runs on UNDER the ridge, hidden by the ridge's own depth: it is never lifted over the ground and never
 * drawn through it (the ring material tests depth and writes none).
 *
 * Only a ridge's rise is held: over the limit the ring takes the ground's height LESS the ridge's rise there, and no less
 * than the limit. On a plain hillside the rise is 0 and the ring follows the slope as it does on every map: there the
 * unit stands on the slope with it, and a ring held level would dig into the hill on one side and hang in the air on the
 * other. So where the hillside a ridge stands on is itself over the limit, the ring lies on that hillside. On a surface
 * with no one-tile ridge, and on a raw grid, this is `decalGroundY` and nothing else is read.
 */
export function ringGroundY(
  elevation: ElevationSource,
  width: number,
  height: number,
  x: number,
  y: number,
  centreY: number,
  cliff: CliffContext | null = null
): number {
  const drawn = decalGroundY(elevation, width, height, x, y, cliff);
  if (!isSurface(elevation) || elevation.humps === undefined) return drawn;
  const top = centreY + RING_RISE_LIMIT;
  if (drawn <= top) return drawn;
  return Math.max(top, drawn - humpRiseAt(elevation, x, y) * WORLD_PER_LEVEL);
}
