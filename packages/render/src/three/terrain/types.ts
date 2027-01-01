/**
 * Shared types every terrain builder uses.
 *
 * Pulled out of `ground.ts` (which Task B2.3 creates) because `tones.ts`
 * (Task B2.2) needs `TerrainInput` and runs first -- a task cannot import a
 * type from a file that does not exist yet. `ground.ts` imports both of
 * these rather than redeclaring them.
 */
import type { GroveFamily, OpenScatter, TerrainTones } from '../../api';
import type { RoundStrength } from './cliff-round';

import type { LandField } from './land-field';

/** Plain-array geometry. No three.js types, so builders stay headless. */
export interface MeshData {
  /** xyz triples, three.js world space: game tile (x, y) -> (x, height, y). */
  positions: Float32Array;
  /** rgb triples in 0..1, one per vertex. A palette entry, except the vertices
   *  of a marsh's shoreline tiles, which carry a mix of the open and marsh
   *  tones (`shoreline.ts`; wetland maps only). */
  colors: Float32Array;
  indices: Uint32Array;
  /**
   * xyz triples, one per vertex, same length and vertex order as `colors` --
   * the world-space surface normal the scene sun shades this surface by.
   *
   * OPTIONAL, and only `ground.ts`'s `buildGround` computes one today: its
   * analytic heightfield normals are smoother than any face average of the
   * same triangles. Every OTHER layer still ends up with a normal, because
   * every layer is lit now -- `toGeometry` fills one in, either straight up
   * (flat marks, canopy billboards) or computed from the faces (the extruded
   * structure boxes, whose walls must shade as walls). See `GeometryOptions`
   * in `mesh.ts` for which builder takes which.
   */
  normals?: Float32Array;
  /**
   * xy pairs, one per vertex: the WORLD-space coordinates the ground albedo
   * is sampled at, before the per-texture repeat scale.
   *
   * Needed because `vWorldPos.xz` is only the right projection for a
   * HORIZONTAL surface. A rock wall is vertical: an east face has a constant
   * world X, so an XZ projection would smear one column of the texture down
   * its whole height. So the builder emits the projection it knows is right
   * for each piece of geometry -- `(x, z)` for a tile top or an interpolated
   * patch, `(z, y)` for an east wall, `(x, y)` for a south wall -- rather
   * than the shader guessing from a normal that walls deliberately do not
   * carry (they carry the up normal, so the shade term stays exactly 1.0 on
   * them).
   *
   * OPTIONAL, `ground.ts` only.
   */
  groundUv?: Float32Array;
  /**
   * One float per vertex, same length and vertex order as `colors` --
   * `ground.ts`'s `WALL_ALBEDO_TOP` (-1) on every top, `WALL_ALBEDO_ROCK` (1)
   * on a ridge's cliff face, `WALL_ALBEDO_NONE` (0) on a building's wall.
   *
   * The one per-vertex surface fact left once `GroundMaterial` reads the
   * control map (R-5): a top samples the map, and a wall -- which sits exactly
   * on a texel boundary and cannot -- takes this instead. OPTIONAL,
   * `buildGround` only; absent, the attribute reads 0 in the shader, which is
   * the untextured building-wall case, so a geometry without it draws its
   * flat palette tone rather than anything invented.
   */
  wallAlbedo?: Float32Array;
}

/** Everything a terrain builder is allowed to read. */
/**
 * GH-3389: the corners of the tile grid where a hump touches other rock and the two other tiles are open. The sim lets no
 * unit through one, so the rock is drawn whole across it.
 */
export interface HumpJoins {
  /** Per corner, `(width + 1)` to a row: 0, or 1 where the rock is north-west and south-east of it, or 2 where it is
   *  north-east and south-west. */
  readonly corner: Uint8Array;
  /** The least the two rocks' own levels are, per corner, where one of the two is cut rock: the join stands no higher
   *  there. 0 where both are humps. */
  readonly under: Uint8Array;
}

/**
 * GH-3187: the map's one-tile ridges as humps. `mask` is 1 on each such tile; `top` is the hump's summit there in LEVELS
 * (read on `mask` tiles only).
 */
export interface RidgeHumps {
  readonly mask: Uint8Array;
  readonly top: Float32Array;
  /** Per tile, 1 where the tile is rock (`^`) and NOT a hump: a hump's flank never runs into it (`surface.ts`). */
  readonly rock: Uint8Array;
  /** Where the rock touches at a corner alone, and is drawn joined (`crown.ts` `humpJoins`). Absent: nowhere. */
  readonly joins?: HumpJoins;
  /** How much the mounds' outline curves (`TerrainInput.cliffsRound`). Absent: they stand on their tiles' lines. */
  readonly bend?: RoundStrength;
}

export interface TerrainInput {
  width: number;
  height: number;
  /** Per tile, TERRAIN_DECOR values. */
  decor: Uint8Array | null;
  /** Per tile, 0-9. Absent means flat. */
  elevation: Uint8Array | null;
  blocked: Uint8Array;
  cover: Uint8Array;
  /**
   * Per tile, 1 = a boulder tile (`Sim.boulder`): open on foot, a wall to
   * wheels and tracks. Optional, like `decor`/`elevation` -- most maps have
   * none, and only `decorPlacements` (the `boulder` family) reads it; every
   * other builder in this directory is indifferent to it, the same reason a
   * ridge's `^` blocks without needing its own layer here. Absent or all-zero
   * both mean "no boulders", so an existing fixture that omits this field
   * keeps testing exactly what it tested before this field existed.
   */
  boulder?: Uint8Array | null;
  /**
   * Crown summits (`crown.ts`): 1 on every tile drawn as a smooth dome
   * rather than a terrace. Read only by `decorPlacements`, which seats the
   * rocks around a crown on its slope (`CROWN_SEAT_TILES`). Optional; absent
   * or null means no crown, so every fixture that omits it is unchanged.
   */
  crown?: Uint8Array | null;
  /**
   * GH-3187: ridges one tile wide drawn as a HUMP (`crown.ts` `ridgeHumps`, `surface.ts`). Absent or
   * null on every map that has none, so every fixture that omits it is unchanged. `blocked` has these tiles cleared, as it
   * has a crown's, and `elevation` holds the ground level beside the ridge there, not the ridge's own.
   */
  humps?: RidgeHumps | null;
  /**
   * Which family a grove tile draws -- `TerrainTones.groveFamily`, passed
   * through by `composeTerrain`.
   *
   * Optional, and ABSENT MEANS `'desert_tree'`, which mirrors
   * `map.schema.json`'s own `"default": "arid"` for `terrain`: a fixture that
   * declares no theme is an arid map, and an arid map's grove is a desert
   * tree. That makes every pre-existing fixture correct rather than stale,
   * and it is the one default under which forgetting to thread this field
   * cannot put a Mediterranean olive back on a dune.
   */
  groveFamily?: GroveFamily;
  /**
   * Extra open-ground decor -- `TerrainTones.openScatter`, passed through by
   * `composeTerrain` (GH-322). Absent means none: open ground carries only
   * the clustered grass and sand, as it did before the field existed.
   */
  openScatter?: OpenScatter;
  /**
   * The theme's grass/bush remap -- `TerrainTones.familyRemap`, passed
   * through by `composeTerrain` (GH-871). Absent means no remap: grass and
   * bush draw as themselves. The decor pass reads it.
   */
  familyRemap?: TerrainTones['familyRemap'];
  /**
   * The theme's waterside tree -- `TerrainTones.waterside`, passed through
   * by `composeTerrain` (GH-871). Absent means none. The decor pass reads
   * it.
   */
  waterside?: TerrainTones['waterside'];
  /**
   * True when the ground is drawn under rain (GH-871 P4): `ThreeRenderer`
   * sets it from `opts.weather === 'rain'` and from nothing else, so no
   * shipped map carries the key at all. `buildControlMap` allocates control C
   * (the marsh water and puddle masks) only when it is true. Absent means dry;
   * `false` is never written, so a dry input is byte-for-byte what it was.
   */
  wet?: true;
  /**
   * GH-3187: true cuts every `^` cliff edge into stepped blocks (`cliff.ts`) and lays part of the ridge tops' slabs at the
   * foot as low fallen stone (`decor-place.ts`). Set from a map's `land.cliffs: "blocks"` (`TerrainTones.cliffs`); absent on
   * every other map, and `false` is never written, so their input is byte-for-byte what it was.
   */
  cliffs?: true;
  /** GH-3389: with `cliffs`, the cut is a wind-worn bank (`cliff.ts`, THE WORN BANK). From a map's `land.cliffs: "worn"`. */
  cliffsWorn?: true;
  /**
   * GH-3187: the outline of the cut cliffs and of the one-tile mounds curves (a map's `land.outline`, `cliff-round.ts`).
   * Absent: they stand on their tiles' lines.
   */
  cliffsRound?: RoundStrength;
  /**
   * GH-3187: how much of the land block's small growth is placed (`TerrainTones.landDetail`, from the player's preset).
   * Absent: all of it, which is High and every map without a block. `medium` keeps the first bush of each group of scrub at
   * a wall's foot; `low` places no scrub there and nothing on the rims (`decor-place.ts`). Counted on the three Tel Marum
   * maps: each object is a draw of its own in every pass on ANGLE.
   */
  landDetail?: 'medium' | 'low';
  /**
   * GH-3187: true gathers the open ground's grass, scrub, trees and loose stones at cliff feet, benches and boulder fields
   * and thins them on the open field (`clumps.ts`, `decor-place.ts`). Set from a map's `land.plants: "clumps"`
   * (`TerrainTones.clumps`); absent on every other map, and `false` is never written.
   */
  clumps?: true;
  /**
   * GH-3187: true lays the ground out by the land field (`land-field.ts`): a flat rock top holds low shrubs where the field
   * puts earth in its joints (`decor-place.ts`). Set from a map's `land.ground: "calm"` (`TerrainTones.landform`); absent on
   * every other map, and `false` is never written.
   */
  landform?: true;
  /** GH-3325 (the coastal plain's ground): the land field lays out field soil and house dust, not earth at cliff feet (`land-field.ts`). */
  landFields?: true;
  /** GH-3389 (the olive basin): tilled earth under a grove and a little past its edge (`land-field.ts`, `landOrchardAt`), and a
   *  grove tile's ground is the open ground's slot, so that earth is drawn on it (`control-map.ts`, `tileSurface`). */
  landOrchard?: true;
  /** GH-3389: a worked orchard's floor carries no wild shrub (`decor-place.ts`, `tilledFloor`). From `TerrainTones.landTilled`. */
  landTilled?: true;
  /** GH-3394: with `landFields`, the field's two bytes lie on the map's low ground instead (`low-ground.ts`): a wadi's bars and
   *  bed, or a salt flat's crust and damp rim. */
  lowGround?: 'gravel' | 'salt';
  /** GH-3392: with `landFields`, the field holds a green hill's limestone and its damp hollows (`pasture.ts`), and the grass keeps
   *  off the stone. */
  pasture?: true;
  /**
   * GH-3325: the mission's own land field, on a preset whose ground program does not read it (`TerrainTones.landBake`): the
   * ground builder lays the field soil and the house dust into the vertex colours. Built once, at the first terrain build
   * (`composeTerrainFrom`), so it names the buildings the map started with, as the land program's texture does.
   */
  landBake?: LandField;
  /**
   * GH-3187: per tile, not 0 where no tree of a clump group may stand: the map's start positions, objectives and lanes,
   * grown by the reach of a tree's crown and shadow (the app's `treeClearMask`). Its second bit (2) marks a camp's ground,
   * where a grove tile draws a low shrub for its tree. Read only with `clumps`. Absent or null keeps no tile clear. It is
   * made from the map's data alone and never changes in a mission.
   */
  treeClear?: Uint8Array | null;
  /**
   * The theme's own yard and roadside prop mixes -- `TerrainTones.propMix`, passed through by
   * `composeTerrain` (GH-871 P3). Absent means the shared mixes. `propPlacements` reads it.
   */
  propMix?: TerrainTones['propMix'];
}
