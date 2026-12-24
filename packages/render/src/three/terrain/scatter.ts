/**
 * Ground grain: limestone flecks, sward blades, bushes/tussocks, cover
 * rubble, knolls, ridges and slope-face dressing. Everything `buildGround`
 * deliberately leaves flat and untextured.
 *
 * Pixi draws every mark in screen pixels, relative to a tile's own centre --
 * it has no other coordinate system to draw in. Three.js needs those marks on
 * the ground plane, in world units. `screenOffsetToWorld` is the bridge: the
 * exact inverse of `isoX`/`isoY`, so every Pixi offset (`(a - 0.5) * 52`, a
 * blob radius, a rut's pixel depth -- all of it) can be fed straight through
 * and land in the same relative spot, at whatever elevation the tile itself
 * stands at.
 *
 * Every mark is a small flat quad on the tile's own ground plane (or, for
 * slope-face dressing, on the face's own vertical plane) -- never an
 * extruded shape. That matches Pixi's own choice for the ridge and knoll
 * scatter ("Rock, not height... flat within its own tile") and is simply
 * true of every other mark here too: Pixi never draws anything in this
 * module taller than a stroke on a 2D canvas, so there is no "true height"
 * to port. A sward blade's screen-space vertical stroke becomes a small quad
 * elongated in the direction `screenOffsetToWorld` sends "up the screen" --
 * it reads as a blade from the isometric view without literal 3D extrusion.
 */
import { FACE_ALPHA_EAST, FACE_ALPHA_SOUTH } from './ground';
import { TILE_W, TILE_H } from '../../project';
import { composite, quantise, groundTone, quantisePalette } from './tones';
import { tileHash } from '../../tile-hash';
import { CLAMP_LIMIT, clampCenterToTile } from './clamp';
import {
  DECOR_ROAD,
  DECOR_GROVE,
  DECOR_KNOLL,
  DECOR_RIDGE,
  MARK_EPSILON,
  WORLD_PER_LEVEL,
  hexToUnit,
  levelAt,
  screenOffsetToWorld,
  rectCorners as sharedRectCorners,
  pushPolygon,
} from './shared';
import { buildTerrainSurface, hasWall, markPlane, surfaceWorldY, type TerrainSurface } from './surface';
import { buildTiledMesh, spliceTiledMesh, type TiledMeshData, type TileEmitter, type TileSink } from './tiled-mesh';
import type { MeshData, TerrainInput } from './types';
import type { TerrainTones } from '../../api';

export type { MeshData, TerrainInput };

/**
 * Marks sit this far above their own tile's top, in world units, so they do
 * not z-fight the ground quad directly beneath them. `WORLD_PER_LEVEL` (one
 * elevation step) is about 0.255 world units, so 0.01 is under 4% of the
 * *smallest* terrace step -- comfortably below what reads as "floating" --
 * while the camera's fixed 30-degree elevation angle means a pure-Y offset
 * contributes only `sin(30deg) = 0.5` of itself to view-space depth; against
 * the orthographic depth range configured in `camera.ts` (near 0.1, far
 * 20,000, a 24-bit buffer) one buffer step is on the order of 0.0012 view
 * units, so 0.01 world units (0.005 of depth) clears it with room to spare.
 * (`MARK_EPSILON` itself now lives in `shared.ts`, shared with `grove.ts`
 * and `buildings.ts` -- this derivation is unchanged by that move.)
 */

/**
 * A second, taller epsilon for a highlight mark that is meant to sit in
 * front of a base mark it partially overlaps (the ridge/knoll/stone-fleck
 * blob-plus-highlight pairs). Camera pitch is
 * fixed and its view direction has a strictly positive Y component
 * (`VIEW_DIRECTION.y = sin(30deg) > 0`, `camera.ts`), so a higher world Y is
 * always closer to the camera along the view axis and always wins the depth
 * test -- independent of pan or zoom. Still tiny in absolute terms.
 */
export const HIGHLIGHT_EPSILON = 0.02;

/**
 * D9 (ground plan 2, G8 "confetti and polka dots at zoom 2.5"): stone-grain
 * limestone flecks halve to 2-4 a tile, rounded up so a tile never drops to
 * one lonely fleck. The old count was `3 + Math.floor(rnd * 5)` (3-7); this
 * is that count halved and ceiling-rounded, so the halving is checked
 * against the actual historical formula rather than a restatement of this
 * one (see `scatter.test.ts`'s "the flecks halve").
 */
export function stoneFleckCount(rnd: number): number {
  return Math.ceil((3 + Math.floor(rnd * 5)) / 2);
}

/** Slope-face dressing is pushed this far out along the face's own outward
 *  normal (+X for an east face, +Z for a south face -- the same signs
 *  `VIEW_DIRECTION` carries on both axes) so it does not z-fight the face
 *  quad it sits on. Same magnitude as `MARK_EPSILON`, same reasoning. */
const FACE_MARK_EPSILON = 0.01;

/**
 * Half-thickness, in world Y, of a strata line or the lit top edge -- thin
 * enough to read as a hairline against a ~0.255-unit elevation step.
 *
 * Exported (like `HIGHLIGHT_EPSILON`) for `scatter.test.ts`'s "puts marks on
 * the tile top when raised" test, which specifically needs to tell a grain
 * highlight's height apart from a face band's: `drawSlopeFace` computes a
 * raised tile's face height from `levelHere` directly, independent of
 * whatever a broken grain-height calculation might do, so on any map with
 * elevation *some* tile's face top edge reaches the correct height
 * regardless -- a plain "does the mesh reach this height at all" check
 * would pass even with grain itself silently buried at elevation 0. Only a
 * height strictly above `topY + FACE_BAND_HALF_Y` can be grain's doing.
 */
export const FACE_BAND_HALF_Y = 0.01;

/** Half the unit tile, minus a small margin. Grain-mark corners are clamped
 *  to this from their own tile centre -- see `pushMark`'s doc comment for
 *  why a raw port of Pixi's pixel bounds cannot skip this. Imported from
 *  `clamp.ts` (as is the clamp algorithm itself, below) rather than declared
 *  here: `grove.ts` needs the identical constant and math for its own
 *  tile-containment clamp, and a shape shared by two builders belongs to
 *  neither of them. */

/** Scree's base blob sits at the foot of a slope, inset this far off the
 *  exact shared edge and onto the lower tile -- reads as debris resting
 *  against the wall rather than a mark straddling the seam between two
 *  different heights. */
const SCREE_INSET = 0.05;
/**
 * The highlight blob (offset (-r*0.4, -r*0.4) from the base, per
 * `renderer.ts:1354`) needs a bigger inset than the base: that offset,
 * combined with the highlight shape's own corner furthest back toward the
 * face, reaches up to 0.0984 world units back past the base's own anchor at
 * scree's largest radius (checked numerically across the full r range,
 * [2, 3.5]) -- enough to land the highlight behind the face plane, where it
 * is occluded, if it used `SCREE_INSET` too. `SCREE_INSET` alone (0.05) is
 * what let two highlight centres land at x = 0.9954 / 0.9976 on a Task
 * B2.5 review -- behind the plane at x = 1. This clears that worst case
 * with margin.
 */
const SCREE_HIGHLIGHT_INSET = 0.11;
/** The hash-driven position along a slope's shared edge is clamped to this
 *  range before use, so a scree blob's own small radius cannot push it past
 *  the edge tile's far boundary even at the hash's extremes. */
const SCREE_A_MIN = 0.1;
const SCREE_A_MAX = 0.9;

/**
 * True if any of the 8 tiles surrounding `(x, y)` sits at a different
 * elevation level than `(x, y)` itself -- the one condition an unclamped
 * mark's containment actually needs to guard against (a mark floating over
 * a neighbour at the wrong height). Off-map counts as level 0, same as
 * `levelAt` everywhere else, so a raised rim tile correctly reads as having
 * an edge even though it has no on-map neighbour on that side.
 *
 * `pushMark`'s `clamp` argument reads this per tile rather than being a
 * blanket `true`: on a flat map (`input.elevation` absent, or present but
 * uniform -- every shipped map except Tel Marum) this is `false`
 * everywhere, so every mark keeps its raw, unclamped `screenOffsetToWorld`
 * position -- exactly Pixi's own placement, overhang and all, with zero
 * distortion. That overhang is real and matches Pixi on purpose: Pixi's own
 * road-rut ends run past their own tile's screen-space diamond
 * (`renderer.ts:1526-1530`, checked against the source directly -- at
 * `rut`'s 26px horizontal reach the diamond's own half-height is down to
 * ~3px), and it is invisible there because a flat run of road tiles has
 * nothing to float over. Clamping unconditionally, the way an earlier
 * version of this function did, punished every mark on every tile for a
 * risk that only exists near an actual drop -- measured at 30-75% of
 * marks materially repositioned even on ordinary open ground, and total
 * (100%) for road ruts specifically, which collapsed their two lines to
 * within 0.1 tile of each other against Pixi's authored 0.31-0.44.
 */
function hasElevationEdge(input: TerrainInput, x: number, y: number): boolean {
  if (!input.elevation) return false;
  const levelHere = levelAt(input, x, y);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      if (levelAt(input, x + dx, y + dy) !== levelHere) return true;
    }
  }
  return false;
}

/** GH-3109: cover rubble's piece size by level, as `[smallest half-length, spread]` in screen pixels. */
const COVER_PIECE: readonly (readonly [number, number])[] = [
  [2, 1],
  [3.2, 1.2],
  [4.6, 1.6],
];
/** How many of a level-3 tile's pieces are flat slabs of broken masonry. */
const COVER_SLABS = 2;

/**
 * GH-3109: stone outlines of radius 1, built once: 64 of each corner count, each corner pulled in and turned by its own
 * hash, clockwise on screen like every mark. The pull is at most a fifth of the radius and two neighbouring angles cannot
 * both be at their closest, which keeps every outline convex (the fan `pushPolygon` cuts it into cannot fold over). A
 * mark then costs two multiplications a corner, so a chunk re-cut after a collapse stays quick (GH-3100).
 */
const OUTLINE_VARIANTS = 64;
const OUTLINES: readonly (readonly (readonly (readonly [number, number])[])[])[] = [3, 4, 5, 6, 7].map((n) =>
  Array.from({ length: OUTLINE_VARIANTS }, (_, v) =>
    Array.from({ length: n }, (__, i) => {
      const turn = tileHash(v * 7 + i * 17 + 1, n * 13 + i * 5 + 3) - 0.5;
      const pull = 0.8 + 0.2 * tileHash(v * 3 + i * 11 + 7, n * 31 + i * 23 + 1);
      const at = -Math.PI / 2 + ((i + turn * 0.4) * 2 * Math.PI) / n;
      return [Math.cos(at) * pull, Math.sin(at) * pull] as const;
    })
  )
);

/** GH-3109: one of the built outlines, stretched to `rx` by `ry` screen pixels; `corners` 3 to 7, else 5 to 7 by hash. */
function stoneCorners(
  rx: number,
  ry: number,
  hx: number,
  hy: number,
  corners?: number
): readonly (readonly [number, number])[] {
  const h = tileHash(hx, hy);
  const n = corners ?? 5 + Math.floor(h * 3);
  const unit = OUTLINES[n - 3][Math.floor(h * OUTLINE_VARIANTS * 3) % OUTLINE_VARIANTS];
  return unit.map(([x, y]) => [x * rx, y * ry] as const);
}

/** GH-3109: a broken slab: a long, thin, four-cornered piece lying at its own angle, corners uneven. */
function slabCorners(rx: number, hx: number, hy: number): readonly (readonly [number, number])[] {
  const tilt = (tileHash(hx + 5, hy + 9) - 0.5) * 0.9;
  return (
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const
  ).map(([sx, sy], i) => {
    const pull = 0.8 + 0.2 * tileHash(hx + i * 13 + 2, hy + i * 29 + 4);
    const x = sx * rx * 1.15 * pull;
    const y = sy * rx * 0.52 * pull;
    return [x * Math.cos(tilt) - y * Math.sin(tilt), x * Math.sin(tilt) + y * Math.cos(tilt)] as const;
  });
}

/**
 * GH-3109: a dry tuft: five thin stems fanning up from one foot, each its own height, `tall` times the usual. ONE mark,
 * not five (a chunk re-cut pays per mark): the foot first, then tip, notch, tip and so on, clockwise on screen, so the
 * fan from the foot fills each stem and the little web between two of them. The tips keep their order round the foot.
 */
function tuftOutline(x: number, y: number, tall = 1): readonly (readonly [number, number])[] {
  const tips = [-0.9, -0.45, 0, 0.45, 0.9].map((fan, i) => {
    const at = fan + (tileHash(x + i * 9, y + i) - 0.5) * 0.24;
    const h = (2.4 + 2 * tileHash(x * 31 + i, y * 3 + i * 7)) * tall;
    return [Math.sin(at) * h, 1 - Math.cos(at) * h] as const;
  });
  const outline: (readonly [number, number])[] = [[0, 1]];
  tips.forEach((tip, i) => {
    if (i > 0) {
      const [px, py] = tips[i - 1];
      outline.push([(px + tip[0]) * 0.11, 1 + ((py + tip[1]) / 2 - 1) * 0.22]);
    }
    outline.push(tip);
  });
  return outline;
}

/** A rectangle's four corners in the same top/right/bottom/left-derived
 *  rotational order every mark uses -- top-left, top-right, bottom-right,
 *  bottom-left in screen space (y-down), which traces the same clockwise
 *  sense. `topDy`/`botDy` let a mark be asymmetric about its own anchor (the
 *  sward blade, whose "blade" runs from the ground up rather than being
 *  centred on it).
 *
 *  Thin wrapper around `shared.ts`'s `rectCorners(rMin, rMax, uMin, uMax)`
 *  -- this module's own symmetric-half-width, screen-y-down convention is
 *  the special case `rectCorners(-halfW, halfW, botDy, topDy)`, proven
 *  identical to this module's pre-consolidation implementation by
 *  `shared.test.ts`. Kept as a local wrapper (rather than rewriting every
 *  call site below to the 4-bound form directly) so nothing here changes
 *  except where the four corners come from. */
function rectCorners(
  halfW: number,
  topDy: number,
  botDy: number
): readonly (readonly [number, number])[] {
  return sharedRectCorners(-halfW, halfW, botDy, topDy);
}

/**
 * GH-1167 S5: what a scatter build may leave out. `swardMarks` (default `true`) is the flat sward strokes and the tussock on open
 * ground under `tones.scatter === 'sward'`; a node boot that draws the 3D grass field passes `false`, because the field replaces
 * them (design 2026-11-11, section 3.5). Every other mark, and every mark at the default, is today's byte for byte (pin P2,
 * `packages/app/src/grass-legacy-pins.test.ts`). The marks it drops draw from pure `tileHash` reads, so no other mark moves.
 */
export interface ScatterOptions {
  readonly swardMarks?: boolean;
}

export function buildScatter(input: TerrainInput, tones: TerrainTones, background: string, opts: ScatterOptions = {}): MeshData {
  return buildScatterTiled(input, tones, background, buildTerrainSurface(input), opts).mesh;
}

/** `buildScatter`, keeping where each tile's marks start, so a later rebuild
 *  can splice (`tiled-mesh.ts`). `surface` is `buildTerrainSurface(input)` --
 *  the drawn ground every mark is draped on, and the single source for
 *  whether a slope face exists at all, built from `input` exactly as
 *  `ground.ts` builds its own so the two cannot disagree about where a wall
 *  is or how high the ground is under a fleck. */
export function buildScatterTiled(
  input: TerrainInput,
  tones: TerrainTones,
  background: string,
  surface: TerrainSurface = buildTerrainSurface(input),
  opts: ScatterOptions = {}
): TiledMeshData {
  return buildTiledMesh(input.width, input.height, [], scatterTileEmitter(input, tones, background, surface, opts));
}

/** `buildScatterTiled`'s result with only the `dirty` tiles rebuilt -- see
 *  `spliceTiledMesh` for what makes that exact. */
export function spliceScatter(
  prev: TiledMeshData,
  dirty: Uint8Array,
  input: TerrainInput,
  tones: TerrainTones,
  background: string,
  surface: TerrainSurface,
  opts: ScatterOptions = {}
): TiledMeshData {
  return spliceTiledMesh(prev, dirty, scatterTileEmitter(input, tones, background, surface, opts));
}

/** One tile's marks: what the tile loop in `buildScatter` always ran per
 *  tile, unchanged, lifted into an emitter so the same code serves the full
 *  build and a splice. */
export function scatterTileEmitter(
  input: TerrainInput,
  tones: TerrainTones,
  background: string,
  surface: TerrainSurface,
  opts: ScatterOptions = {}
): TileEmitter {
  const { width, height } = input;
  const swardMarks = opts.swardMarks ?? true;
  let sink: TileSink = { positions: [], colors: [], indices: [] };

  // Computed once, outside the tile loop: both alphas are fixed, and the base
  // they composite against (`background`) does not vary per tile. Every
  // slope face on the map shares these two colours, same as `ground.ts`'s
  // own `faceEastHex`/`faceSouthHex` -- worth saying so a reviewer sampling a
  // single face pixel does not mistake a shared colour for a missing one.
  const faceEastHex = quantise(composite(background, tones.rock, FACE_ALPHA_EAST), quantisePalette(tones));
  const faceSouthHex = quantise(composite(background, tones.rock, FACE_ALPHA_SOUTH), quantisePalette(tones));

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    color: [number, number, number],
    flip: boolean
  ): void => pushPolygon(sink.positions, sink.colors, sink.indices, [p0, p1, p2, p3], color, flip);

  /**
   * Pushes one flat ground-plane mark: a centre at screen-pixel offset
   * `(offsetPxX, offsetPxY)` from the tile centre `(originX, originZ)`, with
   * `corners` (screen-pixel offsets from that centre) tracing its shape.
   * Both convert through `screenOffsetToWorld`; when `clamp` is set, the
   * whole mark is then kept inside `CLAMP_LIMIT` tiles of `(originX,
   * originZ)`.
   *
   * `clamp` is `needsContainment` at every real call site -- see
   * `hasElevationEdge`'s doc comment for why that is a per-tile condition
   * (an actual elevation drop nearby) rather than a blanket `true`. This
   * function does not decide WHETHER to contain a mark, only HOW, once
   * asked to: Pixi bounds each mark's own pixel offset against the
   * screen-space tile diamond by eye, one axis at a time -- but the two
   * axes are independent hashes, and the diamond is not a rectangle: a
   * stone fleck's worst case, both hashes at their extreme (offset
   * (26px, 13px), within the diamond on each axis alone), converts via
   * `screenOffsetToWorld` to a world offset of (0.8125, 0) -- 62% past the
   * tile's own edge. Left unclamped near an elevation drop, that mark would
   * sit on the *next* tile's ground, at this tile's height: exactly the
   * "floats" failure this task's brief warns about.
   *
   * Reposition first, shrink only as a fallback. The centre is clamped not
   * to `CLAMP_LIMIT` itself but to `CLAMP_LIMIT - <this mark's own
   * half-extent>`, which is exactly enough room for its full, unscaled
   * shape to still fit once the centre lands at that tighter bound -- so
   * `scale` stays 1 for every mark this module builds, INCLUDING a road
   * rut's rect, whose ~0.43-tile half-extent leaves only ~0.05 of headroom
   * under `CLAMP_LIMIT` (0.48): tight enough that an earlier version of
   * this design, which clamped every mark unconditionally rather than only
   * `needsContainment` ones, pinned every rut's centre at that same ~0.05
   * regardless of its intended ±5px/±7px offset -- collapsing two lines
   * meant to read as 0.31-0.44 tiles apart to within 0.1 of each other,
   * every time, on every road tile, not just at hash extremes. Reposition
   * (not shrink) is still the right shape of fix for when `clamp` IS
   * `true`; making that condition mean "an elevation edge is actually
   * nearby" is what stops it from being punitive everywhere else. Only a
   * shape whose own half-extent exceeded `CLAMP_LIMIT` outright -- nothing
   * here does -- would still need the shrink fallback below; the maths
   * stays correct if one ever does.
   *
   * Scaling uniformly -- one `scale` factor applied to both axes of every
   * corner, rather than clamping each corner independently -- matters
   * beyond cosmetics: an earlier version clamped per corner, and a mark
   * whose centre sat right at the boundary while its corners straddled it
   * left some corners clamped and others not, producing a near-degenerate
   * quad. Float32 rounding on that near-collinear triangle flipped its
   * winding sign under this task's own winding test. A uniform scale is an
   * orientation-preserving similarity transform -- it can only shrink a
   * mark toward its centre, cleanly to a single point in the extreme case
   * (a true, unambiguous zero-area degenerate, not a numerically-ambiguous
   * sliver) -- so winding can never flip. `clamp: false` unconditionally is
   * for scree, whose anchor is not a tile centre and whose bound the caller
   * has already handled by hand (its own inset plus a clamped edge
   * parameter) -- it sits right at an elevation drop by construction (drawn
   * only when one exists) but needs a different bound than this function's.
   */
  const pushMark = (
    originX: number,
    originZ: number,
    epsilon: number,
    offsetPxX: number,
    offsetPxY: number,
    corners: readonly (readonly [number, number])[],
    colorHex: string,
    clamp: boolean,
    /** GH-3109: clamp and lift as this outline (a stone's top goes where its whole stone goes). */
    drapeAs: readonly (readonly [number, number])[] = corners
  ): void => {
    const color = hexToUnit(colorHex);
    const center = screenOffsetToWorld(offsetPxX, offsetPxY);
    const cornerDeltas = corners.map(([cdx, cdy]) => screenOffsetToWorld(cdx, cdy));
    const drapeDeltas = drapeAs === corners ? cornerDeltas : drapeAs.map(([cdx, cdy]) => screenOffsetToWorld(cdx, cdy));

    let centerX = center.dx;
    let centerZ = center.dy;
    let scale = 1;
    if (clamp) {
      const clamped = clampCenterToTile(centerX, centerZ, drapeDeltas, CLAMP_LIMIT);
      centerX = clamped.centerX;
      centerZ = clamped.centerZ;
      scale = clamped.scale;
    }

    // The mark is DRAPED on the drawn ground: it lies on the surface's own
    // tangent plane at its centre (`markPlane`), lifted clear.
    //
    // It used to take an absolute `topY` -- its tile's integer level times
    // `WORLD_PER_LEVEL` -- because that is exactly what the tile top under
    // it was. It is not any more: open ground ramps (`terrain/surface.ts`),
    // and a flat mark pinned to its tile's centre height cuts into the
    // hillside on the uphill half of its own tile and floats off it on the
    // downhill half, by up to half a level -- 0.128 world units against a
    // `MARK_EPSILON` of 0.01.
    //
    // PLANAR rather than per-corner-sampled, and `markPlane`'s own doc
    // comment has the reason: one gradient per mark is a clampable quantity,
    // and clamping it is what makes "a decal always faces the camera" true
    // by construction. `lift` then raises the whole plane, uniformly, by
    // however far the real surface rises above it at its worst corner -- so
    // the mark clears a curved hillside without the plane ever tilting, and
    // a flat or terrace tile (gradient zero, lift zero) reproduces the
    // pre-2026-09-03 `topY + epsilon` exactly, to the bit.
    const plane = markPlane(surface, originX + centerX, originZ + centerZ);
    const draped = cornerDeltas.map((d) => {
      const wx = originX + centerX + d.dx * scale;
      const wz = originZ + centerZ + d.dy * scale;
      const planeY = plane.centerY + plane.gx * (d.dx * scale) + plane.gz * (d.dy * scale);
      // The rise is read here when the mark drapes as itself, which is every mark but a stone's top.
      const rise = drapeDeltas === cornerDeltas ? surfaceWorldY(surface, wx, wz) - planeY : 0;
      return { wx, wz, planeY, rise };
    });
    let lift = 0;
    for (const c of draped) if (c.rise > lift) lift = c.rise;
    if (drapeDeltas !== cornerDeltas) {
      for (const d of drapeDeltas) {
        const wx = originX + centerX + d.dx * scale;
        const wz = originZ + centerZ + d.dy * scale;
        const rise = surfaceWorldY(surface, wx, wz) - (plane.centerY + plane.gx * (d.dx * scale) + plane.gz * (d.dy * scale));
        if (rise > lift) lift = rise;
      }
    }
    const world = draped.map(
      (c) => [c.wx, c.planeY + lift + epsilon, c.wz] as [number, number, number]
    );
    pushPolygon(sink.positions, sink.colors, sink.indices, world, color, false);
  };

  /**
   * Pushes one strata/lit-top-edge band on a slope face -- pure world-space,
   * no `screenOffsetToWorld` involved. Unlike a ground mark, a face band's
   * position is not an offset from a tile centre: it is a height along an
   * edge `ground.ts`'s own face quad already establishes exactly (the shared
   * boundary between a tile and its lower neighbour), so it is placed
   * directly from that geometry rather than by inverting a screen pixel.
   * Vertex order and `flip` mirror `ground.ts`'s east/south face quads
   * exactly (same shape family, different Y-bounds and pushed out along the
   * face's own outward normal by `FACE_MARK_EPSILON`), which is what makes
   * their winding correct without re-deriving it.
   */
  const pushFaceBand = (faceTag: 0 | 1, x: number, y: number, bandY: number, colorHex: string): void => {
    const color = hexToUnit(colorHex);
    const top = bandY + FACE_BAND_HALF_Y;
    const bot = bandY - FACE_BAND_HALF_Y;
    if (faceTag === 0) {
      const ox = x + 1 + FACE_MARK_EPSILON;
      pushQuad([ox, top, y], [ox, top, y + 1], [ox, bot, y + 1], [ox, bot, y], color, true);
    } else {
      const oz = y + 1 + FACE_MARK_EPSILON;
      pushQuad([x, top, oz], [x + 1, top, oz], [x + 1, bot, oz], [x, bot, oz], color, false);
    }
  };

  /**
   * Slope-face dressing: strata bands, a lit top edge, and scree at the
   * foot. Ported from `drawSlopeFace` (`renderer.ts:1314-1356`). Runs for
   * every tile with a drop to a neighbour, independent of that tile's own
   * blocked/decor state -- `renderer.ts` computes it before the
   * blocked/open branch (`:1395-1436`), and so does this.
   */
  const drawSlopeFace = (
    faceTag: 0 | 1,
    x: number,
    y: number,
    levelHere: number,
    drop: number,
    faceHex: string,
    decorHere: number
  ): void => {
    // `topY` is still the terrace's own integer height here, and only here:
    // a slope face exists only where `hasWall` says one does, and every such
    // edge has a TERRACE on its upper side (`surface.ts`), so its bands sit
    // on a flat top by construction. `bottomY` is gone -- the scree at the
    // foot is a ground mark now and drapes itself.
    const topY = levelHere * WORLD_PER_LEVEL;

    // 1. Strata banding: one line per internal level boundary
    // (renderer.ts:1330-1334) -- but NOT on a `^` ridge any more.
    //
    // A ridge wall carries a real rock texture as of 2026-09-03
    // (`ground.ts`'s `rockMask`, `mesh.ts`'s `uRock`), and that image is
    // fractured limestone: it has horizontal strata and a crack network of
    // its own, at a finer pitch than one line per level. Drawing synthetic
    // bands over it puts two contradictory stratigraphies on the same face,
    // and the synthetic one wins because it is a hard palette edge.
    //
    // The other two pieces of this dressing STAY, and the split is
    // deliberate rather than a half-measure. The lit top edge marks where
    // THIS wall's top is, which no tiling texture can know, and it is the
    // silhouette cue that separates a cliff top from the ground beyond it.
    // The foot scree sits on the SAND below, not on the rock at all, and it
    // is the authored transition at the one place the two materials meet --
    // which is also the answer to "is the sand/rock boundary hard or
    // blended": it is hard, at the tile edge, because a cliff foot IS a
    // line, and the scree is what softens it where the drop is big enough
    // to throw any.
    //
    // A BUILDING's wall keeps its bands: it has no texture, so they are
    // still the only thing telling a three-storey face from a one-storey
    // one.
    const rockFaced = decorHere === DECOR_RIDGE;
    if (drop > 1 && !rockFaced) {
      const strataHex = quantise(composite(faceHex, tones.blocked, 0.35), quantisePalette(tones));
      for (let i = 1; i < drop; i++) {
        pushFaceBand(faceTag, x, y, topY - i * WORLD_PER_LEVEL, strataHex);
      }
    }

    // 2. Lit top edge: drawn regardless of drop (renderer.ts:1336-1338).
    const edgeHex = quantise(composite(faceHex, tones.rockLit, 0.45), quantisePalette(tones));
    pushFaceBand(faceTag, x, y, topY, edgeHex);

    // 3. Scree at the foot, drops of 2+ only (renderer.ts:1340-1355). Sits on
    // the ground at the neighbour's own height, not on the face itself, so
    // it uses `pushMark` like any other ground mark -- but anchored at the
    // shared-edge point, not a tile centre, so `clamp: false`; the edge
    // parameter is clamped by hand instead (`SCREE_A_MIN`/`MAX`).
    //
    // Composites against the NEIGHBOUR tile's own groundTone, not `faceHex`:
    // scree sits on the lower tile's ground, and the inherited rule is "the
    // tile beneath a mark", not "the face it dresses". A neighbour that is
    // off the map (a rim tile's own drop) has no groundTone to read, so it
    // falls back to `background` -- the same base groundTone itself starts
    // from, and consistent with nothing having been drawn there.
    if (drop < 2) return;
    const neighborX = faceTag === 0 ? x + 1 : x;
    const neighborY = faceTag === 0 ? y : y + 1;
    const neighborInBounds = neighborX >= 0 && neighborX < width && neighborY >= 0 && neighborY < height;
    const screeBaseHex = neighborInBounds
      ? groundTone(input, tones, neighborY * width + neighborX, quantisePalette(tones), background)
      : background;
    const hCount = tileHash(x * 29 + faceTag * 101 + drop, y * 31 + faceTag * 103);
    const n = 3 + (Math.floor(hCount * 1000) & 1);
    for (let k = 0; k < n; k++) {
      const a = tileHash(x * 37 + faceTag * 107 + k * 7, y * 41 + faceTag * 109 + k * 5);
      const bits = tileHash(x * 43 + faceTag * 113 + k * 3, y * 47 + faceTag * 127 + k * 11);
      const r = 2 + bits * 1.5;
      const aClamped = Math.max(SCREE_A_MIN, Math.min(SCREE_A_MAX, a));
      const screeHex = quantise(composite(screeBaseHex, tones.rock, 0.9), quantisePalette(tones));
      const hlHex = quantise(composite(screeHex, tones.rockLit, 0.5), quantisePalette(tones));
      // Onto the LOWER tile, off the exact shared edge -- SCREE_INSET's own
      // doc comment says so; a `- SCREE_INSET` sign here previously put it
      // on the RAISED tile's side instead, inside the wedge the face quad
      // itself covers, where it was occluded and invisible.
      const originX = faceTag === 0 ? x + 1 + SCREE_INSET : x + aClamped;
      const originZ = faceTag === 0 ? y + aClamped : y + 1 + SCREE_INSET;
      const scree = stoneCorners(r, r * 0.6, x * 37 + faceTag * 107 + k * 7, y * 41 + faceTag * 109 + k * 5);
      pushMark(originX, originZ, MARK_EPSILON, 0, 0, scree, screeHex, false);
      // The highlight needs its own, larger inset -- see
      // `SCREE_HIGHLIGHT_INSET`'s doc comment for the worked-out worst case.
      const hlOriginX = faceTag === 0 ? x + 1 + SCREE_HIGHLIGHT_INSET : x + aClamped;
      const hlOriginZ = faceTag === 0 ? y + aClamped : y + 1 + SCREE_HIGHLIGHT_INSET;
      pushMark(hlOriginX, hlOriginZ, HIGHLIGHT_EPSILON,
        -r * 0.4,
        -r * 0.4,
        scree.map(([dx, dy]) => [dx * 0.5, dy * 0.5] as const),
        hlHex,
        false
      );
    }
  };

  return (target: TileSink, x: number, y: number): void => {
    sink = target;
    const ti = y * width + x;
    const levelHere = levelAt(input, x, y);
    // Containment only matters where an unclamped mark could float over
    // a differently-elevated neighbour -- see `hasElevationEdge`'s doc
    // comment. Computed once per tile, used by every mark this tile emits.
    const needsContainment = hasElevationEdge(input, x, y);
    const cx = x + 0.5;
    const cz = y + 0.5;
    const rnd = tileHash(x, y);
    const decorHere = input.decor ? input.decor[ti] : 0;
    const coverHere = input.cover[ti];
    // A `^` tile draws no open-ground grain by its symbol, not by the mask --
    // see `tileSurface` (`control-map.ts`) for why.
    const blocked = input.blocked[ti] !== 0 || decorHere === DECOR_RIDGE;

    // The tile's own composited-and-quantised ground tone -- what every
    // mark on this tile composites over, per the rule this task inherits
    // (`groundTone`, not the raw background, is the base a mark alpha-fills
    // against).
    const baseHex = groundTone(input, tones, ti, quantisePalette(tones), background);

    if (blocked) {
      // A `^` ridge TOP draws no synthetic grain any more, for the same
      // reason its wall draws no synthetic strata: as of 2026-09-03 it
      // carries a real rock texture (`ground.ts`'s `rockMask`, `mesh.ts`'s
      // `uRock`), and that image is fractured limestone with its own
      // grain, crack network and ochre staining.
      //
      // This was not a judgement made from the code. Photographed on
      // `tel_marum`'s corridor walls at zoom 2 with both present, the five
      // blobs and their `rockLit` highlights (`#F2E8D5`, all but white)
      // read as pale confetti scattered over a photograph -- a hard
      // palette edge on top of a continuous-tone surface wins the eye and
      // looks like a rendering fault rather than like rock.
      //
      // A plain blocked (BUILDING) tile still gets none either, which it
      // never did: `drawBuildingTile` and the structure sprite own that
      // ground entirely.
      // Nothing here any more, for either kind of blocked tile.
      //
      // A plain blocked (BUILDING) tile never had grain: `drawBuildingTile`
      // and the structure sprite own that ground entirely in Pixi. A `^`
      // RIDGE had five rock blobs with `rockLit` highlights
      // (renderer.ts:1461-1477) and lost them on 2026-09-03, when it
      // gained a real rock texture instead (`ground.ts`'s `rockMask`,
      // `mesh.ts`'s `uRock`) -- fractured limestone with its own grain,
      // crack network and staining.
      //
      // That was not decided from the code. Photographed on `tel_marum`'s
      // corridor walls at zoom 2 with both present, the blobs' highlights
      // (`tones.rockLit`, `#F2E8D5` on the arid theme -- all but white)
      // read as pale confetti scattered over a photograph: a hard palette
      // edge on a continuous-tone surface wins the eye and looks like a
      // rendering fault rather than like rock. Same call as the strata
      // bands in `drawSlopeFace` above, for the same reason.
    } else {
      if (decorHere === DECOR_ROAD) {
        // Road ruts retired (#226): the road is a worn track drawn
        // straight from the control map's own distance field in the
        // ground shader now (`GroundMaterial`'s `uRoadTone`/`uRutTone`),
        // tone, shoulder and wheel-wear together. A synthetic dash pair
        // stamped on top of that procedural surface duplicated the wear
        // the shader already draws, disagreed with it (it was keyed to
        // this tile's own `DECOR_ROAD` flag and a Pixi-parity hash, not
        // to the shader's distance field, so it could not track a
        // two-wide street's collapsed centreline at all -- Task 6), and
        // read as a loud, out-of-register scatter of dashes over a
        // packed surface. No marks here now: the road owns its own
        // weathering.
      } else if (decorHere === DECOR_KNOLL) {
        // Knoll: 4 blobs with a highlight, smaller than a ridge's
        // (renderer.ts:1543-1553).
        for (let k = 0; k < 4; k++) {
          const a = tileHash(x * 11 + k, y * 17 + k);
          const b = tileHash(x * 23 + k, y * 5 + k);
          const px = (a - 0.5) * (TILE_W - 20);
          const py = (b - 0.5) * (TILE_H - 10);
          const r = 3 + a * 5;
          const blobHex = quantise(composite(baseHex, tones.rock, 0.95), quantisePalette(tones));
          const boulder = stoneCorners(r, r * 0.62, x * 11 + k, y * 17 + k);
          pushMark(cx, cz, MARK_EPSILON, px, py, boulder, blobHex, needsContainment);
          const hlHex = quantise(composite(blobHex, tones.rockLit, 0.8), quantisePalette(tones));
          pushMark(cx, cz, HIGHLIGHT_EPSILON,
            px - r * 0.2,
            py - r * 0.22,
            boulder.map(([dx, dy]) => [dx * 0.6, dy * 0.6] as const),
            hlHex,
            needsContainment
          );
        }
      } else if (decorHere === DECOR_GROVE) {
        // Trunk shadow + canopy (renderer.ts:1558-1564) are sprited/
        // depth-sorted tree geometry, not scatter -- out of this task's
        // table and out of scope here. Left flat rather than guessed at.
      } else {
        // Open hillside grain: stone or sward, per `tones.scatter`.
        // GH-1167 S5: where the 3D grass field grows (open ground: no cover, no boulder; `isOpenScatterAt`), it draws this ground
        // instead (`ScatterOptions.swardMarks`). A cover or boulder tile keeps its strokes (design decision 9: open tiles only).
        const fieldHere = !swardMarks && coverHere === 0 && !(input.boulder !== undefined && input.boulder !== null && input.boulder[ti] !== 0);
        if (tones.scatter === 'sward' && fieldHere) {
          // Nothing: the field's clumps stand here.
        } else if (tones.scatter === 'sward') {
          // Sward blades (renderer.ts:1577-1596).
          const n = 8 + Math.floor(rnd * 7);
          for (let k = 0; k < n; k++) {
            const a = tileHash(x * 19 + k * 7, y * 23 + k * 5);
            const b = tileHash(x * 41 + k * 3, y * 7 + k * 11);
            const px = (a - 0.5) * (TILE_W - 12);
            const py = (b - 0.5) * (TILE_H - 6);
            const bh = 2.6 + a * 1.8;
            const bladeHex = quantise(
              composite(baseHex, b > 0.4 ? tones.bladeLit : tones.bladeShade, 0.6 + a * 0.3),
              quantisePalette(tones)
            );
            // halfW 0.5 matches Pixi's own 1px stroke width exactly
            // (renderer.ts:1594's `width: 1`) -- not a rounder-looking
            // 0.75, which would read 50% thicker than the source.
            pushMark(cx, cz, MARK_EPSILON, px, py, rectCorners(0.5, -bh, 0), bladeHex, needsContainment);
          }
          // D9 (G8): the sward bare-earth patch retires. At zoom 2.5 a flat
          // earth-toned diamond dropped onto grass read as a polka dot, not
          // dirt -- the same complaint the stone-grain disc drew, for the
          // same reason (a hard-edged flat quad on a now-textured ground).
          if (rnd > 0.84 && coverHere === 0) {
            // Tussock: 3 fanning strokes, approximated as one mark
            // spanning their bounding box (renderer.ts:1606-1616).
            const a = tileHash(x * 31, y * 3);
            const bx = (a - 0.5) * 30;
            const by = (rnd - 0.9) * 18;
            const tussockHex = quantise(composite(baseHex, tones.low, 0.8), quantisePalette(tones));
            // GH-3109: a ragged tuft of thin stems. It used to be the filled box round three strokes, which read as a
            // flat grey square on the grass. A little taller than the stone maps' dry bush, as the strokes were.
            pushMark(cx, cz, MARK_EPSILON, bx, by, tuftOutline(x, y, 1.35), tussockHex, needsContainment);
          }
        } else {
          // Stone grain: limestone flecks (renderer.ts:1616-1641). D9 (G8):
          // the earth disc (the `b > 0.78` branch below) retires -- at zoom
          // 2.5 a flat earth-toned diamond on now-textured ground read as a
          // polka dot, not dirt -- so every mark this loop emits is a
          // fleck now, and the count halves (`stoneFleckCount`, 2-4 rather
          // than the old 3-7) to keep the ground from reading as confetti.
          const n = stoneFleckCount(rnd);
          for (let k = 0; k < n; k++) {
            const a = tileHash(x * 19 + k * 7, y * 23 + k * 5);
            const b = tileHash(x * 41 + k * 3, y * 7 + k * 11);
            const px = (a - 0.5) * (TILE_W - 12);
            const py = (b - 0.5) * (TILE_H - 6);
            // GH-3109: 1 to 2.6 px, so a fleck is always smaller than a cover stone.
            const r = 1 + a * 1.6;
            // Limestone fleck: a rock-toned blob against the ground,
            // never `tones.rockLit` blended straight onto `baseHex`.
            // That direct port of Pixi's `ellipse.fill({ color:
            // rockLit, alpha })` is a mathematical no-op wherever a
            // theme's `rockLit` coincides with its own `open` tone --
            // true of the shipped `arid` theme today (both
            // `limestone.3`): `composite(X, X, anyAlpha)` is `X`
            // exactly, in continuous colour and doubly so once
            // quantised back onto the palette entry it already started
            // from, for any alpha at all. Pixi never hits this: its
            // base wash is a continuous, non-quantised alpha blend
            // that keeps a faint but real gradient from the canvas
            // clear colour underneath no matter what `rockLit` equals
            // -- headroom this quantised, palette-snapped pipeline
            // cannot reproduce at that same contrast (checked
            // numerically: re-deriving that same per-tile jitter before
            // compositing still rounds back to the identical entry --
            // the palette's own step is coarser than the signal). So
            // this blob is built the way the knoll, ridge and slope-
            // scree marks a little above and below already are --
            // `tones.rock` as the base, `tones.rockLit` as a highlight
            // on top -- which stays visibly distinct from the ground
            // regardless of what any given theme's `rockLit` happens to
            // equal, rather than depending on a blend that can silently
            // collapse. Verified against the shipped `arid` values
            // directly (Task's own probe): this alpha range lands one
            // step down the limestone ramp, matching the modest, single-
            // step-darker tone Pixi's own continuous blend averages out
            // to -- not the much heavier tone a knoll/ridge blob uses,
            // which reads correctly as "impassable rock" rather than
            // "ordinary open ground with grain".
            const blobHex = quantise(composite(baseHex, tones.rock, 0.15 + b * 0.25), quantisePalette(tones));
            const fleck = stoneCorners(r, r * 0.62, x * 19 + k * 7, y * 23 + k * 5, 3);
            pushMark(cx, cz, MARK_EPSILON, px, py, fleck, blobHex, needsContainment);
            if (a > 0.72) {
              const hlHex = quantise(composite(blobHex, tones.rockLit, 0.5), quantisePalette(tones));
              pushMark(cx, cz, HIGHLIGHT_EPSILON,
                px - r * 0.3,
                py - r * 0.3,
                fleck.map(([dx, dy]) => [dx * 0.55, dy * 0.55] as const),
                hlHex,
                needsContainment
              );
            }
          }
          if (rnd > 0.84 && coverHere === 0) {
            // Dry bush (renderer.ts:1643-1650).
            const a = tileHash(x * 31, y * 3);
            const bushHex = quantise(composite(baseHex, tones.low, 0.55), quantisePalette(tones));
            // GH-3109: a ragged tuft of thin dry stems, not a flat diamond. Quieter than any cover piece.
            pushMark(cx, cz, MARK_EPSILON, (a - 0.5) * 30, (rnd - 0.9) * 18, tuftOutline(x, y), bushHex, needsContainment);
          }
        }

        if (coverHere > 0) {
          // Cover rubble (GH-3109): `cover + 2` pieces of stone and broken masonry, each with its own irregular outline.
          // Level reads by count AND size (`COVER_PIECE`), and level 3 adds flat slabs. A theme with `rubble` tones
          // (arid) draws each piece as a shaded stone with a paler top; the others keep their own cover tone, one face.
          const level = Math.min(coverHere, 3);
          const [rxMin, rxSpan] = COVER_PIECE[level - 1];
          const c = tones.cover[level - 1];
          const rubbleHex = quantise(composite(baseHex, c, 0.9), quantisePalette(tones));
          const lit = tones.rubble ? quantise(composite(baseHex, tones.rubble.lit, 0.9), quantisePalette(tones)) : null;
          const shade = tones.rubble ? quantise(composite(baseHex, tones.rubble.shade, 0.9), quantisePalette(tones)) : null;
          for (let k = 0; k < coverHere + 2; k++) {
            const a = tileHash(x * 7 + k, y * 13 + k);
            const b = tileHash(x * 31 + k, y * 3 + k);
            const px = (a - 0.5) * (TILE_W - 18);
            const py = (b - 0.5) * (TILE_H - 8);
            const rx = rxMin + a * rxSpan;
            const corners =
              level === 3 && k < COVER_SLABS
                ? slabCorners(rx, x * 7 + k, y * 13 + k)
                : stoneCorners(rx, rx * 0.62, x * 7 + k, y * 13 + k);
            if (lit === null || shade === null) {
              pushMark(cx, cz, MARK_EPSILON, px, py, corners, rubbleHex, needsContainment);
              continue;
            }
            pushMark(cx, cz, MARK_EPSILON, px, py, corners, shade, needsContainment);
            // The top is the same outline drawn smaller toward its own upper-left corner, so the shade shows along the
            // lower right and the top never leaves the stone (the outline is convex). It is draped AS the whole stone
            // (last argument), so no slope can put it under its own shade.
            const [ux, uy] = corners.reduce((best, c) => (c[0] + c[1] < best[0] + best[1] ? c : best));
            const top = corners.map(([dx, dy]) => [ux + (dx - ux) * 0.74, uy + (dy - uy) * 0.74] as const);
            pushMark(cx, cz, HIGHLIGHT_EPSILON, px, py, top, lit, needsContainment, corners);
          }
        }
      }
    }

    // Slope-face dressing runs wherever `ground.ts` actually emits a WALL,
    // independent of the blocked/decor branch above -- see
    // `drawSlopeFace`'s doc comment.
    //
    // `hasWall` (`surface.ts`) rather than a second `levelHere > levelX`
    // comparison, and that is the point of it existing: since open ground
    // ramps, a drop between two OPEN tiles has no wall under it any more,
    // and dressing it would hang a strata band and a lit top edge in mid
    // air over a smooth hillside. Two copies of the rule would drift apart
    // the first time either was touched; there is one, and both files read
    // it.
    const levelEast = levelAt(input, x + 1, y);
    const dropEast = levelHere - levelEast;
    if (dropEast > 0 && hasWall(surface, x, y, 0)) {
      drawSlopeFace(0, x, y, levelHere, dropEast, faceEastHex, decorHere);
    }
    const levelSouth = levelAt(input, x, y + 1);
    const dropSouth = levelHere - levelSouth;
    if (dropSouth > 0 && hasWall(surface, x, y, 1)) {
      drawSlopeFace(1, x, y, levelHere, dropSouth, faceSouthHex, decorHere);
    }
  };
}
